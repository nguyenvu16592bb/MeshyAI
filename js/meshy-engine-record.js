// ===========================================================================
// meshy-engine-record.js — quay video render từ canvas 3D (canvas.captureStream
// + MediaRecorder) + chụp PNG frame hiện tại. ES module, KHÔNG truy cập DOM
// ở top-level (chỉ trong panel), `node --check` được.
//
// Chạy thật trong trình duyệt (Chrome Android có MediaRecorder + WebM VP8/VP9).
// Video là RENDER của khung hình — KHÔNG phải dữ liệu animation 3D (không có
// xương/clip/keyframe bên trong), chỉ để xem lại/chia sẻ.
// ===========================================================================
import { downloadBlob, formatBytes } from './meshy-ultra-export.js';

export const RECORD_HONESTY_NOTE =
  'Video là bản quay render từ canvas (WebM), không phải dữ liệu animation 3D — '
  + 'không chứa xương, clip hay keyframe; chỉ xem lại/chia sẻ. '
  + 'Độ phân giải quay = kích thước pixel thật của canvas (canvas.width × canvas.height), '
  + 'không phóng to được 720p/1080p nếu canvas nhỏ hơn — muốn 1080p thì trang phải render canvas 1920×1080 trước.';

// Thứ tự ưu tiên codec (Chrome Android: VP9 thường có, VP8 fallback).
export const RECORD_MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
];
export const RECORD_LIMITS = Object.freeze({
  timesliceMs: 250,          // gom chunk mỗi 250 ms
  defaultDurationSec: 10,
  maxDurationSec: 300,      // 5 phút — tránh file WebM quá nặng trên điện thoại
  defaultFps: 30,
  targetHeights: [720, 1080],
  note: 'Quay tại kích thước canvas thật; không upscale. MediaRecorder cần quyền canvas.captureStream() của trình duyệt.',
});

const S = { host: null, canvas: null };
export function initRecord(deps = {}) {
  if (deps.host) S.host = deps.host;
  else if (typeof window !== 'undefined' && window.MeshyUltra) S.host = window.MeshyUltra;
  if (deps.canvas) S.canvas = deps.canvas;
  return { ok: true, host: !!S.host, canvas: !!S.canvas, supported: getSupportedMimeTypes() };
}

// Kiểm tra codec THẬT qua MediaRecorder.isTypeSupported. Node / trình duyệt
// không có MediaRecorder → { ok:false, error:'NO_MEDIARECORDER' }.
// Không codec nào trong danh sách được hỗ trợ → { ok:false, error:'NO_CODEC' }.
export function getSupportedMimeTypes() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function')
    return { ok: false, error: 'NO_MEDIARECORDER', supported: [], reason: 'Trình duyệt này không có MediaRecorder — không quay video được.' };
  const supported = RECORD_MIME_CANDIDATES.filter((m) => {
    try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; }
  });
  if (!supported.length)
    return { ok: false, error: 'NO_CODEC', supported: [], reason: 'Trình duyệt không hỗ trợ codec WebM VP9/VP8 hay MP4 nào trong danh sách — không quay video được, không giả vờ quay.' };
  return { ok: true, supported, preferred: supported[0] };
}
export function pickMimeType(preferred) {
  const probe = getSupportedMimeTypes();
  if (!probe.ok) return probe;
  if (preferred && probe.supported.includes(preferred)) return { ok: true, supported: probe.supported, preferred };
  return probe;
}

// Quay canvas.
// opts: { canvas, durationSec (mặc định 10, tối đa 300), fps (mặc định 30),
//         mimeType, targetHeight (720|1080 — chỉ ghi nhận mục tiêu; quay theo
//         canvas thật, trả actual vs target), onProgress({pct, elapsedSec,
//         remainingSec, bytes}), onResizeRequest(w,h) (host hook để đổi kích
//         thước canvas TRƯỚC khi quay), setOverlays({skeleton, grid}) (host
//         hook hiện/ẩn khi quay; không có thì quay y như hiển thị),
//         onStateChange('recording'|'stopped'|'cancelled'|'error') }
// Trả controller { promise, stop(), cancel() } — promise resolve
// { blob, url, durationSec, bytes, mimeType, width, height, targetHeight,
//   resolutionNote, framesRecorded } hoặc reject (lỗi thật / 'CANCELLED').
// Hủy (cancel): không tạo Blob dở, thu hồi URL, trả lỗi code 'CANCELLED'.
export function startRecording(opts = {}) {
  const canvas = opts.canvas || S.canvas || S.host?.canvas || S.host?.renderer?.domElement || null;
  if (!canvas || typeof canvas.captureStream !== 'function')
    return controllerReject(new Error('Không lấy được canvas 3D (canvas.captureStream không có) — mở model trong trang trước khi quay.'));
  const mimeProbe = pickMimeType(opts.mimeType);
  if (!mimeProbe.ok) return controllerReject(new Error(mimeProbe.reason || 'Không quay video được.'));
  const mimeType = mimeProbe.preferred;
  const durationSec = Math.min(Math.max(1, opts.durationSec || RECORD_LIMITS.defaultDurationSec), RECORD_LIMITS.maxDurationSec);
  const fps = Math.min(Math.max(1, opts.fps || RECORD_LIMITS.defaultFps), 60);
  const targetHeight = opts.targetHeight || null;
  if (targetHeight && typeof opts.onResizeRequest === 'function') {
    try { opts.onResizeRequest(canvas.width, targetHeight); } catch (e) { /* host hook lỗi: quay tiếp ở kích thước hiện tại */ }
  }
  const width = canvas.width, height = canvas.height;
  const resolutionNote = targetHeight
    ? (height >= targetHeight
      ? `Quay ở ${width}×${height} (canvas thật, ≥ mục tiêu ${targetHeight}p).`
      : `Canvas thật ${width}×${height} nhỏ hơn mục tiêu ${targetHeight}p — video quay ở kích thước thật, KHÔNG upscale. Muốn ${targetHeight}p thì trang phải render canvas đủ lớn trước.`)
    : `Quay ở kích thước canvas thật ${width}×${height}.`;
  if (opts.setOverlays) {
    try { opts.setOverlays({ skeleton: opts.showSkeleton, grid: opts.showGrid }); } catch (e) { /* quay tiếp y như hiển thị */ }
  }
  const stream = canvas.captureStream(fps);
  const chunks = [];
  let recorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    return controllerReject(new Error(`Không tạo được MediaRecorder (${mimeType}): ${e?.message || e}`));
  }
  const t0 = Date.now();
  const elapsedSec = () => (Date.now() - t0) / 1000;
  let timer = null, settled = false, frames = 0;
  let resolveP, rejectP;
  const promise = new Promise((res, rej) => { resolveP = res; rejectP = rej; });
  const finish = (kind) => {
    if (settled) return; settled = true;
    if (timer) clearInterval(timer);
    stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* bỏ qua */ } });
    if (opts.setOverlays) { try { opts.setOverlays({ skeleton: undefined, grid: undefined }); } catch (e) { /* bỏ qua */ } }
    if (kind === 'cancelled') {
      const e = new Error('Đã hủy quay — không tạo file video dở.');
      e.code = 'CANCELLED';
      opts.onStateChange?.('cancelled');
      rejectP(e);
      return;
    }
    const blob = new Blob(chunks, { type: mimeType });
    const url = (typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : null;
    opts.onStateChange?.('stopped');
    resolveP({ blob, url, durationSec: elapsedSec(), bytes: blob.size, mimeType, width, height, targetHeight, resolutionNote, framesRecorded: frames });
  };
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) { chunks.push(e.data); frames++; } };
  recorder.onerror = (e) => {
    if (settled) return; settled = true;
    if (timer) clearInterval(timer);
    stream.getTracks().forEach((t) => { try { t.stop(); } catch (err) { /* bỏ qua */ } });
    opts.onStateChange?.('error');
    rejectP(new Error(`MediaRecorder lỗi giữa chừng: ${e?.error?.message || e?.message || 'không rõ nguyên nhân'} — file có thể dở, đã bỏ.`));
  };
  recorder.onstop = () => finish('stopped');
  const emitProgress = () => {
    const el = elapsedSec(), rem = Math.max(0, durationSec - el);
    const pct = Math.min(100, Math.round((el / durationSec) * 100));
    try { opts.onProgress?.({ pct, elapsedSec: el, remainingSec: rem, bytes: chunks.reduce((s, c) => s + c.size, 0) }); } catch (e) { /* UI lỗi: không giết quay */ }
  };
  try { recorder.start(RECORD_LIMITS.timesliceMs); } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    return controllerReject(new Error(`Không bắt đầu quay được: ${e?.message || e}`));
  }
  opts.onStateChange?.('recording');
  emitProgress();
  timer = setInterval(() => {
    emitProgress();
    if (elapsedSec() >= durationSec) { try { recorder.stop(); } catch (e) { finish('stopped'); } }
  }, 250);
  const controller = {
    promise,
    stop() { if (!settled && recorder.state !== 'inactive') { try { recorder.stop(); } catch (e) { finish('stopped'); } } },
    cancel() {
      if (settled) return;
      settled = true;
      if (timer) clearInterval(timer);
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch (e) { /* bỏ qua */ }
      stream.getTracks().forEach((t) => { try { t.stop(); } catch (err) { /* bỏ qua */ } });
      if (opts.setOverlays) { try { opts.setOverlays({ skeleton: undefined, grid: undefined }); } catch (e) { /* bỏ qua */ } }
      const e = new Error('Đã hủy quay — không tạo file video dở.');
      e.code = 'CANCELLED';
      opts.onStateChange?.('cancelled');
      rejectP(e);
    },
  };
  return controller;
}
function controllerReject(err) {
  return { promise: Promise.reject(err), stop() {}, cancel() {} };
}

// Chụp PNG frame hiện tại.
// Cần render 1 frame rồi toBlob ngay trong cùng requestAnimationFrame — nếu
// renderer KHÔNG preserveDrawingBuffer thì toBlob ngoài frame sẽ ra ảnh đen.
// opts.renderOnce: hàm host gọi renderer.render(scene, camera) trước khi chụp.
export function captureFramePng(canvas, opts = {}) {
  const cv = canvas || S.canvas || S.host?.canvas || S.host?.renderer?.domElement || null;
  if (!cv || typeof cv.toBlob !== 'function') return Promise.reject(new Error('Không lấy được canvas để chụp PNG.'));
  return new Promise((resolve, reject) => {
    const snap = () => {
      try { opts.renderOnce?.(); } catch (e) { /* render lại lỗi: chụp frame hiện tại */ }
      cv.toBlob((blob) => {
        if (!blob) return reject(new Error('Chụp PNG thất bại (canvas trống — renderer có thể không preserveDrawingBuffer; thử chụp ngay sau khi frame vừa render).'));
        const url = (typeof URL !== 'undefined' && URL.createObjectURL) ? URL.createObjectURL(blob) : null;
        resolve({ blob, url, width: cv.width, height: cv.height, bytes: blob.size });
      }, 'image/png');
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(snap);
    else snap();
  });
}

export function downloadRecording(result, filename) {
  if (!result || !result.blob) return { ok: false, reason: 'no_blob', message: 'Chưa có video nào để tải — quay xong trước.' };
  downloadBlob(result.blob, filename || `meshy-record-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`);
  return { ok: true, filename, bytes: result.blob.size };
}

// ---------------------------------------------------------------------------
// UI panel (tùy chọn) + public API
// ---------------------------------------------------------------------------
const PANEL_CSS = `
.mu-record{font:14px/1.5 system-ui,sans-serif;color:#e5e7eb;background:#111827;border:1px solid #374151;border-radius:10px;padding:14px;margin:12px 0;max-width:1100px}
.mu-record h2{font-size:18px;margin:0 0 4px}.mu-record .mu-note{font-size:12px;color:#9ca3af}.mu-record .mu-bad{color:#f87171}.mu-record .mu-ok{color:#4ade80}
.mu-record button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 12px;margin:4px 4px 4px 0;cursor:pointer}
.mu-record button:disabled{opacity:.45;cursor:default}.mu-record button.mu-ghost{background:#374151}.mu-record button.mu-danger{background:#dc2626}
.mu-record select,.mu-record input[type=number]{background:#1f2937;color:#e5e7eb;border:1px solid #4b5563;border-radius:6px;padding:6px 8px}
.mu-record label{margin-right:10px}
.mu-record .mu-progress-track{height:14px;background:#0f1216;border:1px solid #2a313c;border-radius:999px;overflow:hidden}
.mu-record .mu-progress-fill{height:100%;width:0%;background:#2563eb;transition:width .2s}
.mu-record video{max-width:100%;border:1px solid #374151;border-radius:8px;margin-top:8px}
`;
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}
export function initRecordPanel(mount, deps = {}) {
  if (deps.host || deps.canvas) initRecord(deps);
  if (typeof document === 'undefined') return { ok: false, reason: 'no_dom', message: 'Không có DOM — panel chỉ chạy trong trình duyệt.' };
  const root = typeof mount === 'string' ? document.querySelector(mount) : mount;
  if (!root) return { ok: false, reason: 'no_mount', message: 'Không tìm thấy mount point cho panel quay video.' };
  root.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = PANEL_CSS;
  root.appendChild(style);
  root.appendChild(el('h2', null, 'Quay video render (WebM)'));
  root.appendChild(el('p', 'mu-note', RECORD_HONESTY_NOTE));
  const probe = getSupportedMimeTypes();
  const codecLine = el('p', probe.ok ? 'mu-ok' : 'mu-bad',
    probe.ok ? `Codec hỗ trợ: ${probe.supported.join(', ')} (ưu tiên ${probe.preferred}).`
      : `Không quay được: ${probe.reason}`);
  root.appendChild(codecLine);
  // Tùy chọn.
  const durInput = el('input'); durInput.type = 'number'; durInput.min = '1'; durInput.max = String(RECORD_LIMITS.maxDurationSec); durInput.value = '10';
  root.appendChild(el('label', null, 'Thời lượng (giây, tối đa 300): ')); root.appendChild(durInput);
  const fpsInput = el('input'); fpsInput.type = 'number'; fpsInput.min = '1'; fpsInput.max = '60'; fpsInput.value = '30';
  root.appendChild(el('label', null, 'FPS: ')); root.appendChild(fpsInput);
  const resSel = el('select');
  for (const [v, l] of [['', 'Độ phân giải: theo canvas thật'], ['720', 'Mục tiêu 720p (ghi theo canvas thật)'], ['1080', 'Mục tiêu 1080p (ghi theo canvas thật)']]) {
    const o = el('option', null, l); o.value = v; resSel.appendChild(o);
  }
  root.appendChild(el('label', null, ' ')); root.appendChild(resSel);
  root.appendChild(el('br'));
  const skelChk = el('input'); skelChk.type = 'checkbox'; skelChk.checked = true;
  root.appendChild(skelChk); root.appendChild(el('label', null, 'Hiện skeleton khi quay'));
  const gridChk = el('input'); gridChk.type = 'checkbox'; gridChk.checked = true;
  root.appendChild(gridChk); root.appendChild(el('label', null, 'Hiện grid khi quay'));
  root.appendChild(el('br'));
  const bar = el('div', 'mu-progress-track'); const fill = el('div', 'mu-progress-fill'); bar.appendChild(fill);
  const status = el('p', 'mu-note', 'Chưa quay.');
  const video = el('video'); video.controls = true; video.style.display = 'none';
  const dlLink = el('a'); dlLink.style.display = 'none'; dlLink.textContent = 'Tải video .webm';
  let controller = null, lastResult = null;
  const startBtn = el('button', null, 'Bắt đầu quay');
  startBtn.onclick = () => {
    if (!probe.ok) { status.textContent = probe.reason; return; }
    if (controller) { status.textContent = 'Đang quay — dừng hoặc hủy trước khi quay lại.'; return; }
    fill.style.width = '0%';
    video.style.display = 'none'; dlLink.style.display = 'none';
    const setOverlays = (typeof deps.setOverlays === 'function') ? deps.setOverlays : null;
    controller = startRecording({
      durationSec: parseFloat(durInput.value) || 10,
      fps: parseFloat(fpsInput.value) || 30,
      targetHeight: resSel.value ? parseInt(resSel.value, 10) : null,
      showSkeleton: skelChk.checked, showGrid: gridChk.checked,
      setOverlays,
      onProgress: ({ pct, elapsedSec, remainingSec, bytes }) => {
        fill.style.width = pct + '%';
        status.textContent = `Đang quay ${pct}% — đã ${elapsedSec.toFixed(1)}s / còn ${remainingSec.toFixed(1)}s · ${formatBytes(bytes)}`;
      },
      onStateChange: (st) => { if (st === 'recording') status.textContent = 'Đang quay…'; },
    });
    startBtn.disabled = true;
    controller.promise.then((res) => {
      lastResult = res;
      fill.style.width = '100%';
      status.textContent = `Xong: ${formatBytes(res.bytes)} · ${res.width}×${res.height} · ${res.durationSec.toFixed(1)}s · ${res.mimeType}. ${res.resolutionNote}`;
      if (res.url) { video.src = res.url; video.style.display = ''; }
      dlLink.href = res.url; dlLink.download = `meshy-record-${Date.now()}.webm`; dlLink.style.display = '';
      controller = null; startBtn.disabled = false;
    }).catch((e) => {
      status.textContent = e?.code === 'CANCELLED' ? 'Đã hủy quay — không có file dở.' : `Lỗi quay: ${e?.message || e}`;
      controller = null; startBtn.disabled = false;
    });
  };
  root.appendChild(startBtn);
  const stopBtn = el('button', 'mu-ghost', 'Dừng (lưu video)');
  stopBtn.onclick = () => { if (controller) controller.stop(); else status.textContent = 'Không có buổi quay nào đang chạy.'; };
  root.appendChild(stopBtn);
  const cancelBtn = el('button', 'mu-danger', 'Hủy (không lưu)');
  cancelBtn.onclick = () => { if (controller) controller.cancel(); else status.textContent = 'Không có buổi quay nào đang chạy.'; };
  root.appendChild(cancelBtn);
  const snapBtn = el('button', 'mu-ghost', 'Chụp PNG frame hiện tại');
  snapBtn.onclick = async () => {
    status.textContent = 'Đang chụp PNG…';
    try {
      const shot = await captureFramePng(null, { renderOnce: deps.renderOnce });
      const a = document.createElement('a');
      a.href = shot.url; a.download = `meshy-frame-${Date.now()}.png`; a.click();
      status.textContent = `Đã chụp PNG ${shot.width}×${shot.height} (${formatBytes(shot.bytes)}) — đã tải xuống.`;
    } catch (e) { status.textContent = `Chụp PNG lỗi: ${e?.message || e}`; }
  };
  root.appendChild(snapBtn);
  const dlBtn = el('button', 'mu-ghost', 'Tải video vừa quay');
  dlBtn.onclick = () => {
    const r = downloadRecording(lastResult);
    status.textContent = r.ok ? `Đã tải video (${formatBytes(r.bytes)}).` : r.message;
  };
  root.appendChild(dlBtn);
  root.appendChild(bar);
  root.appendChild(status);
  root.appendChild(video);
  root.appendChild(el('br'));
  root.appendChild(dlLink);
  return { ok: true, supported: probe };
}

export const MeshyEngineRecord = {
  initRecord, initRecordPanel, startRecording, captureFramePng, downloadRecording,
  getSupportedMimeTypes, pickMimeType,
  RECORD_MIME_CANDIDATES, RECORD_LIMITS, RECORD_HONESTY_NOTE,
};

if (typeof window !== 'undefined') window.MeshyEngineRecord = MeshyEngineRecord;
export default MeshyEngineRecord;
