// meshy-video-recorder.js — Quay video render (.webm) + chụp PNG frame hiện tại.
// Đội 2, 2026-12-06.
//
// "Video quay ra là video render, KHÔNG phải dữ liệu animation 3D":
// module quay lại những gì viewport đang hiển thị (canvas thật) thành file
// .webm qua canvas.captureStream + MediaRecorder. Muốn animation 3D thì xuất
// GLB / FBX / BVH ở Phase 6.
//
// - Nguồn: canvas ĐANG RENDER THẬT (engine đã init thì canvas engine,
//   không thì canvas renderer của MeshyUltra); bỏ qua #meshy-engine-canvas
//   trống 300×150 khi engine chưa init — quay từ canvas trống cho 0 frame.
// - Độ phân giải: "theo canvas" hoặc 720p/1080p — 720p/1080p phóng viewport
//   (class CSS) trước khi quay để renderer resize thật, khôi phục sau khi
//   dừng/hủy. Trên điện thoại, max-width 100% nên độ phân giải thực tế bằng
//   kích thước canvas khi quay — ghi rõ trong kết quả.
// - Clip: chọn clip rồi phát (MeshyUltra.playClip / MeshyEngine.playClip);
//   độ dài "theo clip" = tự dừng khi hết clip, hoặc số giây nhập tay.
// - Skeleton/grid khi quay: bật/tắt qua engine/MeshyUltra rồi KHÔI PHỤC
//   trạng thái cũ sau khi dừng/hủy. Chưa có API thì ô chọn bị khóa + ghi rõ.
// - Tiến độ: % + đã quay/còn lại (interval 100ms); Dừng = lưu file, xem lại
//   ngay trong trang + nút tải .webm; Hủy = bỏ file.
// - Chụp PNG: render 1 frame rồi toBlob NGAY trong cùng task (đáng tin cả
//   khi preserveDrawingBuffer=false) + kiểm tra ảnh trống bằng mẫu pixel;
//   ImageCapture.grabFrame chỉ là dự phòng khi toBlob trả null. Ảnh trống
//   thì báo lỗi rõ, không tải file đen xuống như trước (1.572 B).
// - Không ghi đè file gốc: chỉ tạo Blob mới để tải xuống.

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  '',
];
const BITRATES = { '1080p': 8000000, '720p': 5000000, native: 2500000 };

const S = {
  recording: false,
  mediaRecorder: null,
  stream: null,
  chunks: [],
  timer: null,
  startedAt: 0,
  totalMs: 0,
  clipName: null,
  prevSkeleton: null,
  prevGrid: null,
  prevViewportCls: [],
  lastBlobUrl: null,
  lastFileName: null,
};

function $(id) { return document.getElementById(id); }
function muLog(msg) {
  try { if (window.MeshyUltra && typeof window.MeshyUltra.log === 'function') window.MeshyUltra.log(msg); } catch (e) { /* bỏ qua */ }
  console.log('[MeshyVideoRecorder]', msg);
}
function fmtSec(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} giây`;
  return `${Math.floor(s / 60)} phút ${s % 60} giây`;
}
function fmtBytes(n) {
  if (!(n >= 0)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Canvas đang render THẬT trong viewport (sửa P0-3b, 2026-12-06).
// Trước đây: lấy canvas visible đầu tiên trong #mu-viewport — đó là
// #meshy-engine-canvas 300×150 TRỐNG (engine chưa init, chưa có WebGL
// context, chưa vẽ gì) vì nó đứng trước canvas ultra trong DOM; quay video
// từ canvas trống đó cho 0 frame ("Không ghi được frame nào — video trống").
// Thứ tự mới:
//   1. Engine đã init → canvas của engine (boot đã ẩn canvas ultra khi
//      engine nối; canvas này preserveDrawingBuffer:true).
//   2. Canvas renderer của MeshyUltra (đang vẽ nhân vật).
//   3. Fallback: canvas visible trong viewport, BỎ QUA #meshy-engine-canvas
//      khi engine chưa init (canvas mặc định 300×150, trống).
// Không còn canvas thật nào → trả null (không trả canvas trống để "quay cho
// có" nữa); startRecord/snapshot sẽ báo rõ "chưa có canvas".
function getActiveCanvas() {
  try {
    const eng = window.MeshyEngine;
    if (eng && eng.initialized && typeof eng.getCanvas === 'function') {
      const c = eng.getCanvas();
      if (c && c.offsetWidth > 0 && c.offsetHeight > 0) return c;
    }
  } catch (e) { /* rơi xuống ultra */ }
  try {
    const r = window.MeshyUltra && window.MeshyUltra.renderer;
    const c = r && r.domElement;
    if (c && c.isConnected && c.offsetWidth > 0 && c.offsetHeight > 0) return c;
  } catch (e) { /* rơi xuống fallback */ }
  const vp = $('mu-viewport');
  if (!vp) return null;
  const canvases = Array.from(vp.querySelectorAll('canvas'));
  for (const c of canvases) {
    // Engine chưa init: #meshy-engine-canvas chỉ là thẻ canvas trống
    // 300×150 mặc định — bỏ qua, không bao giờ chọn làm nguồn quay/chụp.
    if (c.id === 'meshy-engine-canvas') continue;
    const cs = window.getComputedStyle ? getComputedStyle(c) : null;
    if (c.offsetWidth > 0 && c.offsetHeight > 0 && (!cs || cs.display !== 'none')) return c;
  }
  return null;
}
function getClips() {
  try {
    if (window.MeshyUltra && typeof window.MeshyUltra.getClips === 'function') return window.MeshyUltra.getClips();
  } catch (e) { /* bỏ qua */ }
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine.getClips === 'function') return window.MeshyEngine.getClips();
  } catch (e) { /* bỏ qua */ }
  return [];
}
function playClip(name) {
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine.playClip === 'function') {
      const r = window.MeshyEngine.playClip(name);
      if (r && r.ok === false) throw new Error(r.reason || 'engine playClip thất bại');
      return { ok: true };
    }
  } catch (e) { /* rơi xuống MeshyUltra */ }
  try {
    if (window.MeshyUltra && typeof window.MeshyUltra.playClip === 'function') return window.MeshyUltra.playClip(name);
  } catch (e) { return { ok: false, reason: String(e && e.message ? e.message : e) }; }
  return { ok: false, reason: 'no_player' };
}
function setToggle(which, on) {
  // which: 'skeleton' | 'grid'. Trả true nếu áp được.
  const engineFn = which === 'skeleton' ? 'setSkeletonVisible' : 'setGridVisible';
  const ultraFn = engineFn;
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine[engineFn] === 'function') {
      const r = window.MeshyEngine[engineFn](on);
      if (!(r && r.ok === false)) return true;
    }
  } catch (e) { /* thử MeshyUltra */ }
  try {
    if (window.MeshyUltra && typeof window.MeshyUltra[ultraFn] === 'function') {
      const r = window.MeshyUltra[ultraFn](on);
      return !(r && r.ok === false);
    }
  } catch (e) { return false; }
  return false;
}
function toggleSupported(which) {
  const fn = which === 'skeleton' ? 'setSkeletonVisible' : 'setGridVisible';
  return !!((window.MeshyEngine && typeof window.MeshyEngine[fn] === 'function')
    || (window.MeshyUltra && typeof window.MeshyUltra[fn] === 'function'));
}
function readPressed(id) {
  const el = $(id);
  return el ? el.getAttribute('aria-pressed') === 'true' : null;
}

function refreshClipList() {
  const sel = $('mu-record-clip');
  if (!sel) return;
  const clips = getClips();
  const prev = sel.value;
  sel.innerHTML = '';
  if (!clips.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = '(không có clip — quay viewport tĩnh)';
    sel.appendChild(o);
    return;
  }
  for (const c of clips) {
    const o = document.createElement('option');
    o.value = c.name;
    o.textContent = `${c.name} (${(c.duration || 0).toFixed(1)}s)`;
    sel.appendChild(o);
  }
  if (prev && Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
}

function setRecordUi(recording, label) {
  const startBtn = $('mu-record-start');
  const stopBtn = $('mu-record-stop');
  const cancelBtn = $('mu-record-cancel');
  const track = $('mu-record-track');
  const bar = $('mu-record-bar');
  const lab = $('mu-record-label');
  const panel = $('mu-record-panel');
  if (startBtn) startBtn.disabled = recording;
  if (stopBtn) stopBtn.disabled = !recording;
  if (cancelBtn) cancelBtn.disabled = !recording;
  if (track) track.style.display = recording ? '' : 'none';
  if (bar && !recording) { bar.style.width = '0%'; bar.setAttribute('aria-valuenow', '0'); }
  if (lab && label !== undefined) lab.textContent = label;
  if (panel) panel.classList.toggle('mu-recording', recording);
}
function paintRecordProgress() {
  if (!S.recording) return;
  const elapsed = Date.now() - S.startedAt;
  const bar = $('mu-record-bar');
  const lab = $('mu-record-label');
  if (S.totalMs > 0) {
    const pct = Math.min(100, (elapsed / S.totalMs) * 100);
    if (bar) { bar.style.width = `${pct.toFixed(1)}%`; bar.setAttribute('aria-valuenow', String(Math.round(pct))); }
    if (lab) lab.textContent = `${pct.toFixed(0)}% — đã quay ${fmtSec(elapsed)} · còn ${fmtSec(S.totalMs - elapsed)} (clip: ${S.clipName || 'viewport tĩnh'})`;
    if (elapsed >= S.totalMs) { stopRecord(true); return; }
  } else if (lab) {
    lab.textContent = `Đang quay… đã quay ${fmtSec(elapsed)} (không giới hạn — bấm Dừng để lưu)`;
  }
}

function restoreAfterRecord() {
  // Khôi phục kích thước viewport.
  const vp = $('mu-viewport');
  if (vp) {
    vp.classList.remove('mu-viewport-rec-720p', 'mu-viewport-rec-1080p');
    for (const cls of S.prevViewportCls) vp.classList.add(cls);
  }
  // Khôi phục skeleton/grid về trạng thái trước khi quay.
  if (S.prevSkeleton !== null) setToggle('skeleton', S.prevSkeleton);
  if (S.prevGrid !== null) setToggle('grid', S.prevGrid);
  S.prevSkeleton = null;
  S.prevGrid = null;
  S.prevViewportCls = [];
}

async function startRecord() {
  if (S.recording) return { ok: false, reason: 'already_recording' };
  const canvas = getActiveCanvas();
  const resEl = $('mu-record-result');
  const setResult = (html) => { if (resEl) resEl.innerHTML = html; };
  if (!canvas) {
    setResult('❌ Không tìm thấy canvas viewport để quay — tải model trước rồi thử lại.');
    muLog('Quay video thất bại: không có canvas.');
    return { ok: false, reason: 'no_canvas' };
  }
  if (typeof MediaRecorder === 'undefined') {
    setResult('❌ Trình duyệt này không hỗ trợ MediaRecorder — không quay được video. Thử Chrome/Edge trên điện thoại.');
    muLog('Quay video thất bại: thiếu MediaRecorder.');
    return { ok: false, reason: 'no_media_recorder' };
  }
  if (!canvas.captureStream) {
    setResult('❌ Canvas này không hỗ trợ captureStream — không quay được video.');
    return { ok: false, reason: 'no_capture_stream' };
  }
  const clips = getClips();
  const clipSel = $('mu-record-clip');
  const clipName = clipSel ? clipSel.value : '';
  const clip = clips.find((c) => c.name === clipName) || null;
  const durMode = (document.querySelector('input[name="mu-record-dur-mode"]:checked') || {}).value || 'clip';
  const seconds = Math.max(1, Math.min(300, parseInt(($('mu-record-seconds') || {}).value || '10', 10) || 10));
  let totalMs = 0;
  if (durMode === 'seconds') totalMs = seconds * 1000;
  else if (clip && clip.duration > 0) totalMs = Math.round(clip.duration * 1000);
  else totalMs = 10000; // không có clip: mặc định 10s, ghi rõ
  const res = ($('mu-record-res') || {}).value || 'native';
  const fps = parseInt(($('mu-record-fps') || {}).value || '30', 10) || 30;
  const wantSkeleton = $('mu-record-show-skeleton')?.checked || false;
  const wantGrid = $('mu-record-show-grid')?.checked !== false;

  // Ghi nhớ trạng thái trước khi quay để khôi phục.
  S.prevSkeleton = readPressed('mu-toggle-skeleton');
  S.prevGrid = readPressed('mu-toggle-grid');
  const vp = $('mu-viewport');
  S.prevViewportCls = vp ? ['mu-viewport-rec-720p', 'mu-viewport-rec-1080p'].filter((c) => vp.classList.contains(c)) : [];
  if (vp) {
    vp.classList.remove('mu-viewport-rec-720p', 'mu-viewport-rec-1080p');
    if (res === '720p') vp.classList.add('mu-viewport-rec-720p');
    if (res === '1080p') vp.classList.add('mu-viewport-rec-1080p');
  }
  // Áp skeleton/grid cho lúc quay (ghi rõ nếu không áp được).
  let toggleNote = '';
  if (!setToggle('skeleton', wantSkeleton)) toggleNote += ' Skeleton không áp được (chưa có API engine/ultra).';
  if (!setToggle('grid', wantGrid)) toggleNote += ' Grid không áp được (chưa có API engine/ultra).';
  // Chờ renderer resize theo class mới (ResizeObserver của ultra) rồi mới quay.
  await new Promise((r) => setTimeout(r, 400));
  const canvasNow = getActiveCanvas() || canvas;
  // Phát clip (nếu có) ngay trước khi bấm ghi để clip chạy từ đầu.
  if (clip) {
    const pr = playClip(clip.name);
    if (!pr.ok) muLog(`Quay video: không phát được clip "${clip.name}" (${pr.reason}) — vẫn quay viewport tĩnh.`);
  }
  const mimeType = MIME_CANDIDATES.find((m) => m === '' || (window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m))) || '';
  let stream;
  try {
    stream = canvasNow.captureStream(fps);
  } catch (e) {
    restoreAfterRecord();
    setResult(`❌ Không capture được canvas: ${e && e.message ? e.message : e}`);
    return { ok: false, reason: 'capture_failed' };
  }
  let mr;
  try {
    mr = new MediaRecorder(stream, { mimeType: mimeType || undefined, videoBitsPerSecond: BITRATES[res] || BITRATES.native });
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    restoreAfterRecord();
    setResult(`❌ Không tạo được MediaRecorder: ${e && e.message ? e.message : e}`);
    return { ok: false, reason: 'recorder_failed' };
  }
  S.recording = true;
  S.mediaRecorder = mr;
  S.stream = stream;
  S.chunks = [];
  S.startedAt = Date.now();
  S.totalMs = totalMs;
  S.clipName = clip ? clip.name : null;
  mr.ondataavailable = (e) => { if (e.data && e.data.size) S.chunks.push(e.data); };
  mr.onstop = () => finishRecord();
  try { mr.start(250); } catch (e) { /* một số trình duyệt không nhận timeslice */ try { mr.start(); } catch (e2) { /* bỏ qua */ } }
  setRecordUi(true, `0% — đang quay ${clip ? `"${clip.name}"` : 'viewport tĩnh'} · ${fmtSec(totalMs)}${toggleNote ? ' ·' + toggleNote : ''}`);
  setResult(`● Đang quay ${clip ? `"${clip.name}"` : 'viewport tĩnh'} — độ phân giải ${res} (canvas ${canvasNow.width}×${canvasNow.height}) · ${fps} fps · ${fmtSec(totalMs)}.${toggleNote}`);
  muLog(`Bắt đầu quay ${clip ? `"${clip.name}"` : 'viewport tĩnh'} (${res}, ${fps} fps, ${fmtSec(totalMs)}).`);
  S.timer = setInterval(paintRecordProgress, 100);
  return { ok: true };
}

function stopRecord(save) {
  if (!S.recording) return { ok: false, reason: 'not_recording' };
  if (S.timer) { clearInterval(S.timer); S.timer = null; }
  S.recording = false;
  S._saveOnStop = !!save;
  try { if (S.mediaRecorder && S.mediaRecorder.state !== 'inactive') S.mediaRecorder.stop(); } catch (e) { finishRecord(); }
  if (S.stream) { try { S.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* bỏ qua */ } S.stream = null; }
  setRecordUi(false, save ? 'Đang lưu video…' : 'Đã hủy quay — không lưu file.');
  return { ok: true };
}

function finishRecord() {
  const save = S._saveOnStop !== false;
  S._saveOnStop = undefined;
  S.mediaRecorder = null;
  const resEl = $('mu-record-result');
  const setResult = (html) => { if (resEl) resEl.innerHTML = html; };
  const elapsedMs = Date.now() - S.startedAt;
  const canvas = getActiveCanvas();
  const resNote = canvas ? `${canvas.width}×${canvas.height}` : 'không rõ';
  restoreAfterRecord();
  setRecordUi(false);
  if (!save) {
    S.chunks = [];
    setResult('Đã hủy quay — không lưu file. Viewport + skeleton/grid đã khôi phục.');
    muLog('Đã hủy quay video.');
    return;
  }
  if (!S.chunks.length) {
    setResult('❌ Không ghi được frame nào — video trống. Thử quay lại khi clip đang phát, hoặc kiểm tra quyền trình duyệt.');
    muLog('Quay video xong nhưng 0 chunk.');
    return;
  }
  const blob = new Blob(S.chunks, { type: 'video/webm' });
  S.chunks = [];
  if (S.lastBlobUrl) { try { URL.revokeObjectURL(S.lastBlobUrl); } catch (e) { /* bỏ qua */ } }
  const url = URL.createObjectURL(blob);
  S.lastBlobUrl = url;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeClip = (S.clipName || 'viewport').replace(/[^\w.-]+/g, '_');
  S.lastFileName = `meshy-quay-${safeClip}-${stamp}.webm`;
  const preview = $('mu-record-preview');
  if (preview) { preview.src = url; preview.style.display = ''; }
  const actions = $('mu-record-actions');
  if (actions) actions.style.display = '';
  const dl = $('mu-record-download');
  if (dl) { dl.href = url; dl.setAttribute('download', S.lastFileName); dl.textContent = `⬇ Tải video .webm (${fmtBytes(blob.size)})`; }
  const lab = $('mu-record-label');
  if (lab) lab.textContent = `100% — đã quay xong ${fmtSec(elapsedMs)}.`;
  setResult(`✓ Đã quay xong <strong>${fmtBytes(blob.size)}</strong> · ${fmtSec(elapsedMs)} · độ phân giải thực tế ${resNote} · clip: ${S.clipName || 'viewport tĩnh'}. Xem lại ngay ở video trên, bấm “Tải video .webm” để lưu. <strong>Đây là video render, KHÔNG phải dữ liệu animation 3D.</strong>`);
  muLog(`Quay xong: ${fmtBytes(blob.size)} · ${fmtSec(elapsedMs)} · ${resNote}.`);
}

// Kiểm tra blob PNG có phải ảnh trống (mọi pixel giống hệt nhau) không.
// Vẽ blob lên canvas 2D nhỏ, lấy mẫu pixel: ảnh render thật (nhân vật +
// grid + nền) luôn có nhiều màu; ảnh đen/trống thì mọi mẫu bằng nhau.
// Trả true khi ảnh CÓ nội dung (không trống).
async function pngHasContent(blob) {
  try {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => rej(new Error('load image failed'));
        im.src = url;
      });
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 36;
      const ctx = cv.getContext('2d');
      if (!ctx) return true; // không đọc được pixel thì không kết luận trống
      ctx.drawImage(img, 0, 0, 64, 36);
      const d = ctx.getImageData(0, 0, 64, 36).data;
      let first = null, varied = false;
      for (let i = 0; i < d.length; i += 4) {
        const px = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
        if (first === null) first = px;
        else if (px !== first) { varied = true; break; }
      }
      return varied;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (e) { return true; } // lỗi kiểm tra thì không chặn tải xuống
}

async function snapshotPng() {
  const canvas = getActiveCanvas();
  const resEl = $('mu-record-result');
  const setResult = (html) => { if (resEl) resEl.innerHTML = html; };
  if (!canvas) {
    setResult('❌ Không tìm thấy canvas viewport để chụp — tải model trước rồi thử lại.');
    return { ok: false, reason: 'no_canvas' };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `meshy-frame-${stamp}.png`;
  // Cách 1 (chính, sửa P0-4): render 1 frame rồi toBlob NGAY trong cùng
  // task — đáng tin cả khi renderer không preserveDrawingBuffer (buffer
  // chưa bị xóa vì chưa composite). Trước đây: ImageCapture.grabFrame
  // thất bại rồi fallback toDataURL ngoài lúc render trên canvas ultra
  // không preserveDrawingBuffer → ảnh đen 1.572 B mà vẫn báo "✓ Đã chụp".
  // Từ vòng này canvas ultra cũng đã preserveDrawingBuffer:true
  // (js/meshy-ultra.js) và canvas engine vốn đã có cờ đó — toBlob sau
  // render là đường chắc nhất.
  try {
    const ultra = window.MeshyUltra;
    if (ultra && ultra.renderer && ultra.scene && ultra.camera
      && canvas === ultra.renderer.domElement) {
      ultra.renderer.render(ultra.scene, ultra.camera);
    }
    const blob = await new Promise((res) => { try { canvas.toBlob(res, 'image/png'); } catch (e) { res(null); } });
    if (blob) {
      const hasContent = await pngHasContent(blob);
      if (!hasContent) {
        setResult('❌ Ảnh chụp ra trống (toàn 1 màu) — canvas chưa render frame nào. Thử phát clip rồi chụp lại khi nhân vật đang hiện.');
        muLog('Chụp PNG: blob toàn 1 màu (ảnh trống) — không tải file đen xuống.');
        return { ok: false, reason: 'blank_frame' };
      }
      downloadBlob(blob, filename);
      setResult(`✓ Đã chụp PNG frame hiện tại (${canvas.width}×${canvas.height}) — file <strong>${filename}</strong> (${fmtBytes(blob.size)}).`);
      muLog(`Đã chụp PNG ${filename} (${fmtBytes(blob.size)}).`);
      return { ok: true };
    }
    muLog('Chụp PNG: toBlob trả null — thử ImageCapture.');
  } catch (e) {
    muLog(`Chụp PNG bằng render+toBlob lỗi (${e && e.message ? e.message : e}) — thử ImageCapture.`);
  }
  // Cách 2 (dự phòng): ImageCapture.grabFrame từ captureStream.
  try {
    if (canvas.captureStream && 'ImageCapture' in window) {
      const stream = canvas.captureStream(1);
      const track = stream.getVideoTracks()[0];
      if (track) {
        const ic = new ImageCapture(track);
        const bitmap = await ic.grabFrame();
        track.stop();
        const cv = document.createElement('canvas');
        cv.width = bitmap.width; cv.height = bitmap.height;
        const ctx = cv.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        if (bitmap.close) bitmap.close();
        const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
        if (blob) {
          const hasContent = await pngHasContent(blob);
          if (!hasContent) {
            setResult('❌ Ảnh chụp ra trống (toàn 1 màu) — canvas chưa render frame nào. Thử phát clip rồi chụp lại khi nhân vật đang hiện.');
            return { ok: false, reason: 'blank_frame' };
          }
          downloadBlob(blob, filename);
          setResult(`✓ Đã chụp PNG frame hiện tại (${bitmap.width}×${bitmap.height}) — file <strong>${filename}</strong> (${fmtBytes(blob.size)}).`);
          muLog(`Đã chụp PNG ${filename}.`);
          return { ok: true };
        }
      } else {
        stream.getTracks().forEach((t) => t.stop());
      }
    }
  } catch (e) {
    muLog(`Chụp PNG bằng ImageCapture lỗi (${e && e.message ? e.message : e}).`);
  }
  setResult('❌ Không chụp được PNG: canvas trống hoặc trình duyệt không cho đọc frame. Thử phát clip rồi chụp lại.');
  return { ok: false, reason: 'snapshot_failed' };
}

export function init() {
  const startBtn = $('mu-record-start');
  const stopBtn = $('mu-record-stop');
  const cancelBtn = $('mu-record-cancel');
  const snapBtn = $('mu-snapshot-btn');
  const refreshBtn = $('mu-record-refresh-clips');
  const resEl = $('mu-record-result');
  if (!startBtn) return { ok: false, reason: 'no_panel' };
  startBtn.addEventListener('click', () => { void startRecord(); });
  if (stopBtn) stopBtn.addEventListener('click', () => { void stopRecord(true); });
  if (cancelBtn) cancelBtn.addEventListener('click', () => { void stopRecord(false); });
  if (snapBtn) snapBtn.addEventListener('click', () => { void snapshotPng(); });
  if (refreshBtn) refreshBtn.addEventListener('click', () => { refreshClipList(); muLog('Đã nạp lại danh sách clip cho panel quay video.'); });
  if (typeof MediaRecorder === 'undefined') {
    startBtn.disabled = true;
    if (resEl) resEl.textContent = '❌ Trình duyệt này không hỗ trợ MediaRecorder — không quay được video. Thử Chrome/Edge.';
  }
  // Khóa ô skeleton/grid nếu không có API nào áp được.
  const skelBox = $('mu-record-show-skeleton');
  if (skelBox && !toggleSupported('skeleton')) {
    skelBox.disabled = true;
    skelBox.title = 'Chưa có API hiện skeleton (cần MeshyEngine.setSkeletonVisible hoặc MeshyUltra đã patch).';
  }
  const gridBox = $('mu-record-show-grid');
  if (gridBox && !toggleSupported('grid')) {
    gridBox.disabled = true;
    gridBox.title = 'Chưa có API hiện grid (cần MeshyEngine.setGridVisible hoặc MeshyUltra đã patch).';
  }
  refreshClipList();
  setInterval(() => { if (!S.recording) refreshClipList(); }, 5000);
  return { ok: true };
}

if (typeof window !== 'undefined') {
  window.MeshyVideoRecorder = {
    init, start: startRecord, stop: () => stopRecord(true), cancel: () => stopRecord(false),
    snapshot: snapshotPng, refreshClipList, getActiveCanvas,
  };
}
