// meshy-ultra.js — Đội B: JS lõi viewport + tải model cho trang Meshy mới.
// ES module. Trang tools/meshy.html (Đội A) load file này ĐẦU TIÊN và phải có
// importmap three@0.160.0 ("three" + "three/addons/") trước khi load module.
// Tái dùng logic đã có: viewport/lights/grid/frameCamera theo
// js/meshy-pipeline.js (§viewport, ~dòng 128-175); load GLB/FBX + decoder
// meshopt/Draco theo js/import.js (loadCharacterFile); progress + ETA đo thật
// theo js/meshy-progress.js (estimateETA — chỉ hiện ETA khi đo được tốc độ);
// mô hình task queued/processing/succeeded/failed + poll theo
// js/meshy-cloud.js (createTaskQueue). Không copy nguyên file nào.
//
// Mọi lỗi hiển thị bằng tiếng Việt trong #mu-status + #mu-log, không alert.
// Mọi nút bấm khi chưa có model chỉ báo "chưa có model", không throw.
// File gốc không bao giờ bị ghi đè: backup() chỉ giữ bản sao bytes trong bộ
// nhớ; rollback() parse lại bản sao đó.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'; // redesign 2026-12-06: nạp .obj thật (chỉ geometry, không MTL)
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { dedupeFbxEmbeddedFilenames, detectFbxCreator, applyFbxTextureFlipY, auditModelTextures, formatTextureAudit } from './meshy-fbx-texture-fix.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { fixModelMaterials, formatMaterialFixReport, summarizePixels } from './meshy-material-fix.js';
import { isMeshyFile, decodeMeshyFile, decodedFileName, describeMeshyError } from './meshy-meshy-decode.js';

// ---------------------------------------------------------------- hằng số
export const CASE_URL = '../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb';
export const CASE_SIZE_BYTES = 1332924; // kích thước thật trên đĩa (đo 2026-12-06)
export const CASE_BONES = 59; // xương Mixamo (57 + 2 ShoulderHelper), đo từ GLB
// Thời lượng đo thật từ GLB (accessor max của sampler đầu mỗi clip).
// Dùng để đối chiếu với clip.duration sau khi loader parse — lệch thì báo log.
export const CASE_CLIPS_EXPECTED = [
  { name: 'Idle', duration: 3.2 },
  { name: 'Walk', duration: 1.0 },
  { name: 'Run', duration: 0.667 },
  { name: 'Attack', duration: 1.9 },
  { name: 'ThieuLam_HoQuyen_Ho', duration: 10 },
  { name: 'ThieuLam_HacQuyen_Hac', duration: 10 },
  { name: 'ThieuLam_BaoQuyen_Bao', duration: 10 },
  { name: 'ThieuLam_XaQuyen_Ran', duration: 10 },
  { name: 'ThieuLam_LongQuyen_Rong', duration: 10 },
];
export const CASE_CLIP_NOTE =
  'Clip là keyframe + IK tự sinh, KHÔNG phải mocap (không thu từ võ sư).';
export const SAMPLE_NOTE = 'Nhân vật mẫu procedural (khối/capsule tự sinh), không phải file thật.';
// Chiều cao chuẩn hóa khi nạp model (sửa 2026-12-06, P0): FBX đơn vị cm cao
// ~170 m sẽ scale về 1,7 m — khớp Engine (DEFAULT_TARGET_HEIGHT).
export const TARGET_HEIGHT = 1.7;
export const PHASES = ['Pending', 'Queued', 'Processing', 'Completed', 'Failed', 'Cancelled'];
const PHASE_VI = {
  Pending: 'Chờ',
  Queued: 'Đã xếp hàng',
  Processing: 'Đang xử lý',
  Completed: 'Hoàn thành',
  Failed: 'Thất bại',
  Cancelled: 'Đã hủy',
};
const FPS_OPTIONS = [24, 30, 60];

// ---------------------------------------------------------------- DOM helper
const $ = (id) => document.getElementById(id);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clamp01 = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const fmtBytes = (n) => {
  if (n == null || !Number.isFinite(n)) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
};
const fmtTime = (d = new Date()) => d.toLocaleTimeString('vi-VN', { hour12: false });
const fmtDur = (s) => `${Number(s).toFixed(s < 10 ? 1 : 0)}s`;

// ---------------------------------------------------------------- state
const S = {
  ready: false,
  status: 'Pending', // Pending | Queued | Processing | Completed | Failed | Cancelled
  loaded: false,
  fileName: null,
  sourceKind: null, // 'file' | 'sample' | 'case'
  bytes: null, // ArrayBuffer gốc (file/case) — để backup/rollback, không ghi đè file gốc
  clips: [], // THREE.AnimationClip[]
  currentClip: null,
  fps: 30,
  playing: false,
  loop: true, // lặp clip (nút 🔁 ở timeline)
  speed: 1, // tốc độ phát — mixer.timeScale (nút tốc độ ở timeline)
  loadToken: 0, // tăng mỗi lần load — kết quả load cũ bị bỏ qua
  cancelRequested: false,
  backupData: null, // { bytes, fileName, sourceKind, clipNames, at }
  progress: null, // { startedAt, done, total, label }
  lastScaleFactor: 1, // hệ số scale chuẩn hóa của lần adoptModel gần nhất
  lastFaceAngleDeg: 0, // góc quay mặt +Z của lần adoptModel gần nhất
  lastTextureAudit: null, // kết quả kiểm texture lần nạp gần nhất (Đội MÀU)
  lastMaterialFix: null, // report fixModelMaterials() lần nạp gần nhất (Đội ĐEN 2026-12-07)
  lastMaterialRisks: [], // nguy cơ đen còn lại — hiện tab Material (Đội ĐEN)
  brightnessBoost: 0, // số lần đã tăng sáng (tự động + nút "Tăng sáng")
  lastBrightness: null, // kết quả đo độ sáng vùng nhân vật lần gần nhất
  // File .meshy đã giải mã (Đội .MESHY 2026-12-07): GLB thật từ bộ giải mã
  // Meshy — { bytes: ArrayBuffer, fileName: '*_decoded.glb',
  // sourceFileName, byteLength }. Để nút 'Tải GLB/FBX đã giải mã' tải về.
  decodedGlb: null,
  decodeAbort: null, // AbortController của lần giải mã đang chạy (để hủy)
};
// Cường độ đèn gốc của ultra (để nút "Tăng sáng" nhân lên khi không có engine).
const BASE_LIGHT_INTENSITY = { hemi: 1.1, key: 1.6, fill: 0.6, rim: 0.8 };
let _pmrem = null; // PMREMGenerator cho scene.environment (Đội ĐEN 2026-12-07)
let rimLight = null;

let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let clock = null;
let charGroup = null;
let mixer = null;
let currentAction = null;
let progressTimer = null;
let progressHideTimer = null; // timer ẩn-trễ 4 s của hideProgress (xóa khi load mới / khi lỗi)
// View helpers (Đội 2): grid/skeleton/weight cho toolbar studio.
let gridHelper = null;
let skeletonHelper = null;
const weightBackup = new Map(); // SkinnedMesh -> material gốc (cho setWeightVisible)
const logLines = [];

// ---------------------------------------------------------------- log/status
function log(msg) {
  const line = `[${fmtTime()}] ${msg}`;
  logLines.push(line);
  const el = $('mu-log');
  if (el) {
    el.textContent = logLines.slice(-200).join('\n');
    el.scrollTop = el.scrollHeight;
  }
}
function setPhase(phase, detail = '') {
  if (!PHASES.includes(phase)) phase = 'Pending';
  S.status = phase;
  const label = detail ? `${PHASE_VI[phase]} — ${detail}` : PHASE_VI[phase];
  const statusEl = $('mu-status');
  if (statusEl) statusEl.textContent = label;
  // Đội B chỉ sở hữu Phase 1 (Model Generation / upload) — chỉ cập nhật span
  // data-phase="1", KHÔNG động vào data-phase (số phase của Đội A) và không
  // đổi trạng thái các phase 2–6 của đội khác. setPhaseState(n, ...) cho đội khác.
  setPhaseState(1, phase, detail);
}
// Cập nhật trạng thái hiển thị của 1 phase (n = 1..6, theo data-phase của Đội A).
// Lưu trạng thái vào dataset.state để không ghi đè data-phase (số phase).
function setPhaseState(n, phase, detail = '') {
  if (!PHASES.includes(phase)) phase = 'Pending';
  const label = detail ? `${PHASE_VI[phase]} — ${detail}` : PHASE_VI[phase];
  const el = document.querySelector(`.mu-phase-state[data-phase="${n}"]`);
  if (el) {
    el.textContent = label;
    el.dataset.state = phase;
  }
}
function setStatus(msg) {
  const el = $('mu-status');
  if (el) el.textContent = msg;
}
function fail(msg, err) {
  setPhase('Failed', msg);
  log(`Lỗi: ${msg}${err ? ` (${err.message || err})` : ''}`);
  if (err) console.error('[MeshyUltra]', msg, err);
  showViewportToast(msg);
  resetProgress(); // lỗi: reset tiến độ về 0 + ẩn hẳn thanh + ẩn nút Hủy (Đội B 2026-12-07: trước đây giữ thanh ở % dở 5%/65% kèm nút Hủy còn hiện sau lỗi decode — lỗi cosmetic đã báo; thông báo lỗi vẫn hiện ở #mu-status + log + toast viewport)
}
// Toast lỗi ngay tại viewport (mobile: #mu-status ở header có thể khuất sau
// khi cuộn; toast nổi trên viewport thì thấy ngay). Tự ẩn sau 8 s.
function showViewportToast(msg) {
  const vp = $('mu-viewport');
  if (!vp) return;
  let toast = vp.querySelector('.mu-viewport-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'mu-viewport-toast';
    toast.setAttribute('role', 'alert');
    vp.appendChild(toast);
  }
  toast.textContent = `⚠ ${msg}`;
  toast.style.display = '';
  clearTimeout(showViewportToast._t);
  showViewportToast._t = setTimeout(() => { if (toast) toast.style.display = 'none'; }, 8000);
}

// ---------------------------------------------------------------- progress
// % + bước + ETA ước tính từ tốc độ đo thật (theo meshy-progress.js:
// estimateETA chỉ trả số khi đã đo được tốc độ, chưa đo được thì không hiện).
function progressStart(label, total) {
  progressStopTimer();
  S.progress = { startedAt: Date.now(), done: 0, total: total || 0, label };
  S.cancelRequested = false;
  const bar = $('mu-progress');
  if (bar) bar.style.display = '';
  const cancelBtn = $('mu-progress-cancel');
  if (cancelBtn) cancelBtn.disabled = false;
  paintProgress();
  progressTimer = setInterval(paintProgress, 250);
}
function progressSet(done, total, label) {
  if (!S.progress) return;
  if (total != null) S.progress.total = total;
  S.progress.done = done;
  if (label != null) S.progress.label = label;
  paintProgress();
}
function progressETA() {
  const p = S.progress;
  if (!p || !p.total || p.done <= 0) return '';
  const elapsedSec = (Date.now() - p.startedAt) / 1000;
  if (elapsedSec <= 0) return '';
  const rate = p.done / elapsedSec; // đơn vị/giây
  if (!rate || !Number.isFinite(rate)) return '';
  const remain = (p.total - p.done) / rate;
  if (!Number.isFinite(remain) || remain <= 0) return 'sắp xong';
  if (remain < 60) return `còn ~${Math.ceil(remain)} giây`;
  return `còn ~${Math.floor(remain / 60)} phút ${Math.round(remain % 60)} giây`;
}
function paintProgress() {
  const p = S.progress;
  if (!p) return;
  const pct = p.total > 0 ? clamp01(p.done / p.total) * 100 : 0;
  const pctEl = $('mu-progress-pct');
  if (pctEl) pctEl.textContent = `${pct.toFixed(0)}%`;
  const labelEl = $('mu-progress-label');
  if (labelEl) {
    const elapsed = ((Date.now() - p.startedAt) / 1000).toFixed(1);
    const eta = progressETA();
    labelEl.textContent = `${pct.toFixed(0)}% — ${p.label} · đã chạy ${elapsed} giây${eta ? ` · ${eta}` : ' · chưa đo được thời gian còn lại'}`;
  }
  const fillEl = $('mu-progress-fill');
  if (fillEl) fillEl.style.width = `${pct}%`;
  // Thanh tiến độ của Đội A: #mu-progress-bar là fill (width % + aria-valuenow).
  const barA = $('mu-progress-bar');
  if (barA) {
    barA.style.width = `${pct}%`;
    barA.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  const timeEl = $('mu-progress-time');
  if (timeEl) {
    const elapsed = ((Date.now() - p.startedAt) / 1000).toFixed(1);
    const eta = progressETA();
    timeEl.textContent = `đã chạy ${elapsed} giây${eta ? ` · ${eta}` : ' · chưa đo được thời gian còn lại'}`;
  }
}
function progressStopTimer() {
  if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  // Xóa cả timer ẩn-trễ cũ (sửa 2026-12-06, P2): timer 4 s của lần load
  // thành công trước mà còn treo sẽ ẩn mất thanh tiến độ đang hiện lỗi.
  if (progressHideTimer) { clearTimeout(progressHideTimer); progressHideTimer = null; }
}
function hideProgress(keepVisible = false) {
  progressStopTimer();
  S.progress = null;
  const bar = $('mu-progress');
  if (bar) {
    if (keepVisible) return; // lỗi: giữ thanh tiến độ hiện để còn đọc được
    // Ẩn sau 4 giây để người dùng kịp đọc "100% — xong", theo meshy-pipeline.js.
    progressHideTimer = setTimeout(() => { if (!S.progress && bar) bar.style.display = 'none'; }, 4000);
  }
}
// Reset tiến độ về 0 + ẩn hẳn thanh tiến độ + ẩn/vô hiệu nút Hủy — dùng
// sau MỌI lỗi load/decode (qua fail()) và sau khi hủy (ABORTED/cancelled).
// Đội B, 2026-12-07: thay cho hideProgress(true) (giữ thanh ở % dở) và
// hideProgress() trễ 4 s (thanh kẹt ở 5%/65%/100% + nút Hủy còn hiện trong
// 4 s sau khi hủy). Idempotent: gọi được cả khi chưa từng progressStart
// (vd lỗi sai định dạng trước khi đọc file); progressStart lần sau tự hiện
// lại thanh + bật lại nút Hủy. Không động vào #mu-status/log/toast —
// thông báo lỗi vẫn hiện đủ ở đó (giữ nguyên mọi mã lỗi).
function resetProgress() {
  progressStopTimer();
  S.progress = null;
  const bar = $('mu-progress');
  if (bar) bar.style.display = 'none';
  const pctEl = $('mu-progress-pct');
  if (pctEl) pctEl.textContent = '0%';
  const labelEl = $('mu-progress-label');
  if (labelEl) labelEl.textContent = '0% — chưa chạy.';
  const fillEl = $('mu-progress-fill');
  if (fillEl) fillEl.style.width = '0%';
  // Thanh tiến độ của Đội A: #mu-progress-bar là fill (width % + aria-valuenow).
  const barA = $('mu-progress-bar');
  if (barA) {
    barA.style.width = '0%';
    barA.setAttribute('aria-valuenow', '0');
  }
  const timeEl = $('mu-progress-time');
  if (timeEl) timeEl.textContent = '';
  const cancelBtn = $('mu-progress-cancel');
  if (cancelBtn) cancelBtn.disabled = true;
}
function progressDone(msg) {
  const pctEl = $('mu-progress-pct');
  if (pctEl) pctEl.textContent = '100%';
  const labelEl = $('mu-progress-label');
  if (labelEl) labelEl.textContent = `100% — ${msg}`;
  const fillEl = $('mu-progress-fill');
  if (fillEl) fillEl.style.width = '100%';
  const barA = $('mu-progress-bar');
  if (barA) {
    barA.style.width = '100%';
    barA.setAttribute('aria-valuenow', '100');
  }
  hideProgress();
}
function requestCancel() {
  S.cancelRequested = true;
  // Hủy cả lần giải mã .meshy đang chạy (AbortSignal của decodeMeshyFile).
  if (S.decodeAbort) { try { S.decodeAbort.abort(); } catch (e) { /* bỏ qua */ } }
  const cancelBtn = $('mu-progress-cancel');
  if (cancelBtn) cancelBtn.disabled = true;
  setStatus('Đã yêu cầu hủy — dừng sau bước hiện tại…');
  log('Người dùng bấm Hủy — dừng sau bước hiện tại.');
}

// ---------------------------------------------------------------- viewport
function initViewport() {
  const container = $('mu-viewport');
  if (!container) {
    console.warn('[MeshyUltra] Không thấy #mu-viewport — viewport chưa khởi tạo.');
    return false;
  }
  // preserveDrawingBuffer: true (sửa 2026-12-06, P0-4): bắt buộc để chụp
  // PNG 1 frame (canvas.toBlob/toDataURL) và quay video (captureStream)
  // hoạt động — không có cờ này, drawing buffer có thể bị xóa sau khi
  // composite nên chụp ngoài lúc render ra ảnh đen (Đội 4 đo 1.572 B).
  // Chi phí: xem ghi chú tương tự ở js/meshy-engine.js (giữ color buffer
  // tốn thêm băng thông bộ nhớ, thường chỉ chậm vài % FPS).
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181f);
  camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  camera.position.set(0.9, 1.1, 1.6);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.5, 0);
  controls.enableDamping = true;
  // Ánh sáng (theo meshy-pipeline.js): hemisphere + key + fill + rim.
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(2, 3, 2);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.6);
  fill.position.set(-2, 1, -1);
  scene.add(fill);
  // Rim light (Đội ĐEN 2026-12-07, P1-4 — như engine :325): tách nhân vật
  // khỏi nền tối khi nhìn từ trước; đặt tên để ensureSceneLighting() tìm lại
  // được khi nạp model mới (đèn không bị mất).
  rimLight = new THREE.DirectionalLight(0xffffff, 0.8);
  rimLight.name = 'MeshyUltra:RimLight';
  rimLight.position.set(0, 2, -3);
  scene.add(rimLight);
  // Environment (Đội ĐEN 2026-12-07, P0-1): TRƯỚC ĐÂY trang live KHÔNG có
  // scene.environment — engine chỉ tạo PMREM RoomEnvironment trong nhánh
  // `if (!adoptedScene)` mà live luôn nhận nuôi scene ultra nên nhánh bị
  // skip; ultra thì không bao giờ set. Vật liệu kim loại (metalness>0)
  // không có env để phản xạ -> đen trên GPU thật. Tạo env ngay tại đây để
  // mọi model nạp vào đều có env, kể cả khi scene đã có model.
  ensureSceneLighting();
  // Lưới + mặt đất y=0.
  const grid = new THREE.GridHelper(4, 20, 0x3a4356, 0x232a38);
  gridHelper = grid;
  scene.add(grid);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(2, 48),
    // metalness: 0 (Đội ĐEN 2026-12-07, P0-2): bản ultra thiếu metalness
    // nên mặc định 1.0 — đĩa đất kim loại không env sẽ đen; khớp bản engine.
    new THREE.MeshStandardMaterial({ color: 0x1c222c, roughness: 1, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.001; // dưới lưới 1mm để không z-fight
  ground.receiveShadow = true;
  scene.add(ground);
  charGroup = new THREE.Group();
  scene.add(charGroup);
  clock = new THREE.Clock();
  const resize = () => {
    const w = container.clientWidth || 640;
    const h = container.clientHeight || 420;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(container);
  window.addEventListener('resize', resize);
  resize();
  const animate = () => {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (mixer && S.playing) mixer.update(dt);
    controls.update();
    renderer.render(scene, camera);
    updateTimeline();
  };
  animate();
  return true;
}

// ---------------------------------------------------------------- chống-đen (Đội ĐEN 2026-12-07)
// Đảm bảo scene có environment + rim light — idempotent, gọi được sau mỗi
// lần nạp (đèn/env không bị mất khi nạp model mới). Trả về trạng thái thật.
function ensureSceneLighting() {
  if (!scene || !renderer) return { environment: false, rim: false };
  let envOk = !!scene.environment;
  if (!envOk) {
    try {
      if (!_pmrem) _pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = _pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
      envOk = !!scene.environment;
    } catch (e) { console.warn('[MeshyUltra] Không tạo được scene.environment:', e); }
  }
  let rimOk = false;
  scene.traverse((o) => {
    if (o && o.isDirectionalLight && o.name === 'MeshyUltra:RimLight') rimLight = o;
  });
  if (rimLight && rimLight.parent === scene) rimOk = true;
  else {
    rimLight = new THREE.DirectionalLight(0xffffff, BASE_LIGHT_INTENSITY.rim * Math.pow(1.4, S.brightnessBoost));
    rimLight.name = 'MeshyUltra:RimLight';
    rimLight.position.set(0, 2, -3);
    scene.add(rimLight);
    rimOk = true;
  }
  return { environment: envOk, rim: rimOk };
}

// Đo độ sáng vùng nhân vật từ canvas đang hiển thị (đo thật bằng readPixels,
// cùng cách đo của báo cáo chẩn đoán: hộp giữa x 30–70%, y 5–95%).
// Ưu tiên engine (canvas #meshy-engine-canvas đang hiển thị); fallback
// canvas ultra (vẫn render dù bị ẩn khi có engine).
function measureViewportBrightness() {
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine.measureBrightness === 'function') {
      const r = window.MeshyEngine.measureBrightness();
      if (r && r.ok !== false) { S.lastBrightness = r; return r; }
    }
  } catch (e) { /* fallback sang canvas ultra */ }
  if (!renderer || !scene || !camera) return { ok: false, reason: 'no_viewport' };
  try {
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const x0 = Math.floor(w * 0.3), y0 = Math.floor(h * 0.05);
    const cw = Math.floor(w * 0.4), ch = Math.floor(h * 0.9);
    const pixels = new Uint8Array(cw * ch * 4);
    gl.readPixels(x0, y0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const stats = summarizePixels(pixels);
    const r = { ok: true, source: 'ultra', exposure: renderer.toneMappingExposure, ...stats };
    S.lastBrightness = r;
    return r;
  } catch (e) {
    return { ok: false, reason: 'read_failed', error: String(e && e.message ? e.message : e) };
  }
}

// Nút "🔆 Tăng sáng" (và tự động sau nạp): engine trước (exposure ACES),
// ultra sau (renderer ultra đang NoToneMapping nên đổi sang ACES + tăng
// exposure — chỉ chạy khi không có engine, lúc đó canvas ultra mới là
// canvas đang hiển thị). Mỗi lần x1.4, tối đa x2.6.
function increaseBrightness() {
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine.boostBrightness === 'function') {
      const r = window.MeshyEngine.boostBrightness();
      if (r && r.ok !== false) {
        S.brightnessBoost = r.steps;
        const msg = `Đã tăng sáng ×${S.brightnessBoost} (exposure ${r.exposure}).`;
        setStatus(msg);
        log(`Tăng sáng: ${msg}`);
        return { ok: true, source: 'engine', steps: r.steps, exposure: r.exposure };
      }
    }
  } catch (e) { /* fallback ultra */ }
  if (!renderer) return { ok: false, reason: 'no_viewport' };
  S.brightnessBoost++;
  const exposure = +(1.0 * Math.pow(1.4, S.brightnessBoost)).toFixed(2);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = Math.min(exposure, 2.6);
  const msg = `Đã tăng sáng ×${S.brightnessBoost} (exposure ${renderer.toneMappingExposure}).`;
  setStatus(msg);
  log(`Tăng sáng (ultra): ${msg}`);
  return { ok: true, source: 'ultra', steps: S.brightnessBoost, exposure: renderer.toneMappingExposure };
}

// Tự kiểm độ sáng sau nạp: nếu vùng nhân vật quá tối (gần-đen > 25% hoặc
// pixel sáng < 5%) thì tự tăng sáng tối đa 3 nấc rồi báo rõ cho user.
// Ngưỡng lấy từ báo cáo chẩn đoán: file bình thường có sáng 17–23%,
// gần-đen 0,6–2,8% — vượt xa ngưỡng này mới coi là tối.
function checkBrightnessAfterLoad() {
  setTimeout(() => {
    if (!S.loaded) return;
    let m = measureViewportBrightness();
    if (!m || m.ok === false) { log(`Tự kiểm độ sáng: không đo được (${m && m.reason ? m.reason : '?'}) — bấm nút "🔆 Tăng sáng" nếu thấy nhân vật tối.`); return; }
    let boosted = 0;
    while ((m.nearBlackPct > 25 || m.brightPct < 5) && boosted < 3) {
      const r = increaseBrightness();
      if (!r || r.ok === false) break;
      boosted++;
      m = measureViewportBrightness();
      if (!m || m.ok === false) break;
    }
    S.lastBrightness = m;
    if (boosted > 0) {
      const msg = `Nhân vật quá tối — đã tự tăng sáng ×${boosted} (sáng ${m.brightPct}% · gần-đen ${m.nearBlackPct}% · exposure ${m.exposure}). Nếu vẫn tối, bấm nút "🔆 Tăng sáng" thêm hoặc bấm "📷 Chụp PNG" gửi lại cho đội kiểm.`;
      setStatus(msg);
      log(msg);
    } else {
      log(`Tự kiểm độ sáng: nhân vật sáng ${m.brightPct}% · ấm ${m.warmPct}% · gần-đen ${m.nearBlackPct}% · exposure ${m.exposure} — bình thường, không cần tăng sáng.`);
    }
  }, 700);
}
function frameCamera() {
  if (!charGroup || !camera || !controls) return;
  const box = new THREE.Box3().setFromObject(charGroup);
  if (box.isEmpty()) return;
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const s = Math.max(size.x, size.y, size.z, 0.2);
  controls.target.set(c.x, c.y, c.z);
  camera.position.set(c.x + s * 0.9, c.y + s * 0.7, c.z + s * 1.4);
  // far ≥ 10× kích thước model (sửa 2026-12-06): model chưa chuẩn hóa (vd FBX
  // cm-scale cao 170 m) vẫn nằm trong tầm nhìn thay vì bị cắt ở far=100.
  camera.far = Math.max(100, s * 10);
  camera.updateProjectionMatrix();
  controls.minDistance = s * 0.25;
  controls.maxDistance = s * 8;
  controls.update();
}
function clearCharacter() {
  stopClip();
  if (skeletonHelper) {
    if (scene) scene.remove(skeletonHelper);
    skeletonHelper.geometry?.dispose?.();
    skeletonHelper.material?.dispose?.();
    skeletonHelper = null;
  }
  weightBackup.clear();
  if (mixer) { mixer.stopAllAction(); mixer = null; }
  if (charGroup) {
    while (charGroup.children.length) {
      const o = charGroup.children.pop();
      o.traverse((n) => {
        if (n.geometry) n.geometry.dispose?.();
        if (n.material) {
          (Array.isArray(n.material) ? n.material : [n.material]).forEach((m) => m.dispose?.());
        }
      });
    }
  }
  S.clips = [];
  S.currentClip = null;
  S.loaded = false;
  S.fileName = null;
  S.sourceKind = null;
  S.bytes = null;
  const fb = document.querySelector('#mu-viewport .mu-viewport-fallback');
  if (fb) fb.style.display = '';
  renderClipList();
}

// ---------------------------------------------------------------- loaders
let _gltfLoader = null;
function getGLTFLoader() {
  if (_gltfLoader) return _gltfLoader;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder); // theo js/import.js
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/');
  loader.setDRACOLoader(draco);
  _gltfLoader = loader;
  return loader;
}
function isCancelled(token) {
  return S.cancelRequested || token !== S.loadToken;
}

// Đo hướng mặt từ xương bàn chân -> ngón chân (trung bình 2 chân, mặt XZ)
// — cùng logic Engine._measureFacing (js/meshy-engine.js), sao chép để ultra
// tự quay mặt +Z mà không phụ thuộc engine đã init hay chưa. Trả { dir } hoặc null.
const normBoneName = (name) => String(name || '').replace(/\s/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
function measureFacing(object) {
  const bones = {};
  object.traverse((o) => { if (o.isBone) bones[normBoneName(o.name)] = o; });
  const pick = (names) => { for (const n of names) { const b = bones[normBoneName(n)]; if (b) return b; } return null; };
  const footL = pick(['mixamorig:LeftFoot', 'LeftFoot']);
  const toeL = pick(['mixamorig:LeftToeBase', 'LeftToeBase']);
  const footR = pick(['mixamorig:RightFoot', 'RightFoot']);
  const toeR = pick(['mixamorig:RightToeBase', 'RightToeBase']);
  const dirs = [];
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  for (const [f, t] of [[footL, toeL], [footR, toeR]]) {
    if (!f || !t) continue;
    f.getWorldPosition(v);
    t.getWorldPosition(w);
    const dx = w.x - v.x, dz = w.z - v.z;
    if (Math.hypot(dx, dz) > 1e-4) dirs.push([dx, dz]);
  }
  if (!dirs.length) return null;
  const avg = dirs.reduce((a, d) => [a[0] + d[0], a[1] + d[1]], [0, 0]);
  const len = Math.hypot(avg[0], avg[1]);
  if (len < 1e-6) return null;
  return { dir: [avg[0] / len, 0, avg[1] / len] };
}

// Đưa object + clip vào scene, đo thật, CHUẨN HÓA SCALE về cao 1,7 m,
// quay mặt +Z, căn chân y=0, frame camera.
function adoptModel(object, animations, fileName, sourceKind, bytes) {
  // 1) Quay mặt +Z: đo thật từ xương Foot -> ToeBase (như Engine).
  const facing = measureFacing(object);
  let faceAngleDeg = 0;
  if (facing) {
    const angle = Math.atan2(facing.dir[0], facing.dir[2]);
    if (Number.isFinite(angle)) {
      object.rotation.y = -angle;
      faceAngleDeg = (-angle * 180) / Math.PI;
    }
  }
  // 2) Chuẩn hóa scale theo chiều cao + chân chạm sàn y=0 + căn giữa x/z
  // (cùng guard như Engine._adoptModel: box hữu hạn, height > 1e-6).
  // Áp cho cả 3 loại GLB/FBX/OBJ — FBX cm-scale (cao ~170 m) về 1,7 m.
  object.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(object);
  const boxFinite = Number.isFinite(box.min.x) && Number.isFinite(box.min.y) && Number.isFinite(box.min.z)
    && Number.isFinite(box.max.x) && Number.isFinite(box.max.y) && Number.isFinite(box.max.z);
  let scaleFactor = 1;
  let heightBefore = 0;
  if (!box.isEmpty() && boxFinite) {
    heightBefore = box.max.y - box.min.y;
    if (heightBefore > 1e-6 && TARGET_HEIGHT > 0) {
      scaleFactor = TARGET_HEIGHT / heightBefore;
      object.scale.multiplyScalar(scaleFactor);
      object.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(object);
    } else {
      log('Không đo được chiều cao (bounding box rỗng) — giữ nguyên scale gốc.');
    }
    object.position.x -= (box.min.x + box.max.x) / 2;
    object.position.z -= (box.min.z + box.max.z) / 2;
    object.position.y -= box.min.y; // chân chạm y=0 SAU khi scale
    object.updateMatrixWorld(true);
  } else {
    log('Bounding box rỗng hoặc chứa giá trị không hữu hạn — giữ nguyên vị trí/scale gốc.');
  }
  charGroup.add(object);
  charGroup.updateMatrixWorld(true);
  // Chống-đen (Đội ĐEN 2026-12-07): đảm bảo env + rim trước khi sửa material
  // (normalize cần biết đã có env chưa để quyết giữ hay hạ metalness), rồi
  // chuẩn hóa metalness + guard vertexColors đen cho chính model vừa nạp.
  const lighting = ensureSceneLighting();
  const matFix = fixModelMaterials(object, { hasEnvironment: !!scene.environment });
  S.lastMaterialFix = matFix;
  S.lastMaterialRisks = matFix.risks || [];
  if (!lighting.environment) log('Cảnh báo: không tạo được scene.environment — material kim loại đã bị hạ metalness về 0 để tránh đen.');
  for (const c of matFix.normalize.changed) log(`Material chống-đen: ${c.mesh} / ${c.material} — ${c.field} ${c.from}→${c.to} (${c.reason}).`);
  for (const f of matFix.vertexColors.fixed) log(`Material chống-đen: ${f.mesh} / ${f.material} — attribute color toàn ~0 (max ${f.maxComponent}) nên đã tắt vertexColors.`);
  for (const r of matFix.risks) log(`⚠ Nguy cơ đen: ${r.mesh} / ${r.material} — ${r.reason}.`);
  log(formatMaterialFixReport(matFix));
  S.loaded = true;
  S.fileName = fileName;
  S.sourceKind = sourceKind;
  S.bytes = bytes || null;
  S.clips = Array.isArray(animations) ? animations : [];
  S.lastScaleFactor = scaleFactor;
  S.lastFaceAngleDeg = faceAngleDeg;
  mixer = new THREE.AnimationMixer(charGroup);
  if (S.speed && S.speed !== 1) mixer.timeScale = S.speed; // giữ tốc độ đã chọn khi nạp model mới
  // Ẩn chữ "Chưa có model để hiển thị" của Đội A trong #mu-viewport.
  const fb = document.querySelector('#mu-viewport .mu-viewport-fallback');
  if (fb) fb.style.display = 'none';
  frameCamera();
  // Frame lại camera ENGINE (canvas thật đang hiển thị là #meshy-engine-canvas):
  // engine nhận nuôi scene ultra nhưng _modelRoot của nó trống nên tự nó
  // không đo được model — gọi frameOn(charGroup) để nó đo đúng object vừa nạp.
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine.frameOn === 'function') {
      window.MeshyEngine.frameOn(charGroup);
    }
  } catch (e) { console.warn('[MeshyUltra] frameOn engine lỗi:', e); }
  renderClipList();
  // Tự phát clip Idle (hoặc clip đầu tiên nếu không có Idle) — đo st SAU khi
  // phát để st.currentClip ghi đúng clip đang phát.
  if (S.clips.length) {
    const idle = S.clips.find((c) => /^idle$/i.test(c.name))
      || S.clips.find((c) => /^idle/i.test(c.name))
      || S.clips[0];
    playClip(idle.name);
  }
  const st = measureState();
  log(`Đã tải ${fileName}: cao ${st.heightM.toFixed(2)} m (gốc ${heightBefore.toFixed(2)} m, scale ×${scaleFactor.toFixed(4)}) · ${st.vertexCount.toLocaleString('vi-VN')} đỉnh · ${st.boneCount} xương · ${st.clipNames.length} clip.`);
  // Tự kiểm độ sáng sau nạp (Đội ĐEN): đo pixel vùng nhân vật, tối quá thì
  // tự tăng sáng + báo rõ — vì lỗi đen gốc chỉ lộ trên GPU máy thật.
  checkBrightnessAfterLoad();
  return st;
}
// Kiểm texture sau nạp (Đội MÀU 2026-12-07): texture FBX tải bất đồng bộ
// qua TextureLoader nên poll tối đa 12 s — đủ thì log "giữ đủ", hết hạn mà
// còn thiếu thì log rõ tên texture/kênh/lý do để user biết thay vì hiện
// màu sai im lặng. Không throw, không đổi phase.
function reportTexturesAsync(object, fileName) {
  const startedAt = Date.now();
  const token = S.loadToken; // nạp file mới thì bỏ kiểm của lần cũ
  const timer = setInterval(() => {
    if (token !== S.loadToken) { clearInterval(timer); return; }
    let audit;
    try { audit = auditModelTextures(object); } catch (e) { clearInterval(timer); return; }
    const done = audit.total === 0 || audit.okCount === audit.total;
    if (done || Date.now() - startedAt > 12000) {
      clearInterval(timer);
      S.lastTextureAudit = audit;
      if (audit.total === 0) { log(`Texture ${fileName}: không dùng texture nào (chỉ màu trơn).`); return; }
      log(`Texture ${fileName}: ${formatTextureAudit(audit)}`);
      if (audit.missing.length) log(`Cảnh báo màu: còn ${audit.missing.length} texture thiếu — phần dùng texture đó có thể hiện sai màu, kiểm tra file gốc có kèm ảnh ngoài không.`);
    }
  }, 500);
}

function measureState() {
  let vertexCount = 0;
  let boneCount = 0;
  if (charGroup) {
    charGroup.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) vertexCount += o.geometry?.attributes?.position?.count || 0;
      if (o.isBone) boneCount += 1;
    });
  }
  // Số đo thật sau chuẩn hóa (cao bao nhiêu m, kích thước bbox, hệ số scale).
  let heightM = 0;
  let sizeM = [0, 0, 0];
  if (charGroup && charGroup.children.length) {
    const box = new THREE.Box3().setFromObject(charGroup);
    if (!box.isEmpty()) {
      const size = box.getSize(new THREE.Vector3());
      sizeM = [+size.x.toFixed(4), +size.y.toFixed(4), +size.z.toFixed(4)];
      heightM = sizeM[1];
    }
  }
  return {
    loaded: S.loaded,
    fileName: S.fileName,
    clipNames: S.clips.map((c) => c.name),
    currentClip: S.currentClip,
    status: S.status,
    boneCount,
    vertexCount,
    heightM,
    sizeM,
    scaleFactor: S.lastScaleFactor ?? 1,
    textures: S.lastTextureAudit ? {
      total: S.lastTextureAudit.total,
      ok: S.lastTextureAudit.okCount,
      missing: S.lastTextureAudit.missing.map((m) => `${m.mesh}/${m.material}/${m.slot}`),
      sharedMapNormal: S.lastTextureAudit.sharedMapNormal,
    } : null,
    materialFix: S.lastMaterialFix ? {
      changed: S.lastMaterialFix.normalize.changed.length,
      vertexColorsFixed: S.lastMaterialFix.vertexColors.fixed.length,
      risks: S.lastMaterialFix.risks.length,
      hasEnvironment: S.lastMaterialFix.hasEnvironment,
    } : null,
    brightness: S.lastBrightness,
    decodedGlb: S.decodedGlb ? { fileName: S.decodedGlb.fileName, sourceFileName: S.decodedGlb.sourceFileName, bytes: S.decodedGlb.byteLength } : null,
  };
}

// Xóa model khỏi scene, reset mixer, hiện lại fallback (nút "Xóa model").
// Không đụng bytes gốc/backup — chỉ dọn scene hiện tại.
function clearModel() {
  clearCharacter();
  S.decodedGlb = null;
  refreshDecodedButtons();
  S.fileName = null;
  S.sourceKind = null;
  S.bytes = null;
  S.lastScaleFactor = 1;
  S.lastFaceAngleDeg = 0;
  const fb = document.querySelector('#mu-viewport .mu-viewport-fallback');
  if (fb) fb.style.display = '';
  try {
    if (window.MeshyEngine && typeof window.MeshyEngine.setCameraView === 'function') {
      window.MeshyEngine.setCameraView('persp');
    }
  } catch (e) { /* engine chưa sẵn — bỏ qua */ }
  renderClipList();
  setPhase('Pending', 'Đã xóa model — upload file hoặc tải nhân vật mẫu / case study để bắt đầu.');
  log('Đã xóa model khỏi scene.');
  return { ok: true };
}

// Parse bytes GLB/GLTF/FBX/OBJ. Hủy bằng cờ: kiểm tra trước và sau parse
// (bản thân parse là đồng bộ nên không cắt được giữa chừng — hủy có hiệu lực
// ngay trước/sau bước parse, không treo, không đưa model nửa vời vào scene).
async function parseModelBytes(buf, fileName, token) {
  if (isCancelled(token)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
  const lower = fileName.toLowerCase();
  if (/\.glb$|\.gltf$/i.test(lower)) {
    const res = await getGLTFLoader().parseAsync(buf, '');
    if (isCancelled(token)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    return { object: res.scene, animations: res.animations || [] };
  }
  if (/\.fbx$/i.test(lower)) {
    // Đội MÀU 2026-12-07: FBX có 2 texture nhúng trùng tên sẽ bị FBXLoader
    // ghi đè blob lên nhau (map màu thành ảnh normal -> tím/xanh) — đổi tên
    // trùng TRƯỚC khi parse (xem js/meshy-fbx-texture-fix.js).
    const fixed = dedupeFbxEmbeddedFilenames(buf);
    if (fixed.applied) {
      for (const r of fixed.renamed) if (r.to) log(`FBX: texture nhúng trùng tên "${r.from}" -> đổi thành "${r.to}" để không ghi đè nhau (map màu giữ đúng).`);
    } else if (fixed.error) {
      log(`FBX: không kiểm được tên texture nhúng (${fixed.error}) — vẫn nạp như cũ.`);
    }
    const obj = new FBXLoader().parse(fixed.bytes, '');
    // Đội MÀU: file do exporter "Meshy Ultra Pro" (js/meshy-fbx-export.js)
    // viết ghi UV không lật V -> texture phải đọc flipY=false như glTF;
    // file Blender/Mixamo giữ flipY=true mặc định (đo thật cả 2 loại).
    const creator = detectFbxCreator(buf);
    if (creator && creator.includes('Meshy Ultra Pro')) {
      const n = applyFbxTextureFlipY(obj, false);
      log(`FBX: exporter "${creator}" — đặt flipY=false cho ${n} texture (UV không lật V).`);
    }
    if (isCancelled(token)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    return { object: obj, animations: obj.animations || [] };
  }
  if (/\.obj$/i.test(lower)) {
    // OBJ không kèm MTL: OBJLoader chỉ đọc geometry, texture sẽ thiếu (xem js/meshy-engine.js).
    const text = new TextDecoder().decode(buf);
    const obj = new OBJLoader().parse(text);
    if (isCancelled(token)) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    return { object: obj, animations: [] };
  }
  throw new Error(`Định dạng không hỗ trợ: ${fileName} — chỉ nhận .glb, .gltf, .fbx, .obj.`);
}

// ---------------------------------------------------------------- loadFile
async function loadFile(file) {
  if (!file) { setStatus('Chưa chọn file nào.'); return { ok: false, reason: 'no_file' }; }
  if (!/\.(glb|gltf|fbx|obj|meshy)$/i.test(file.name)) {
    fail(`Không nhập được ${file.name} — chỉ nhận file .glb, .gltf, .fbx, .obj, .meshy (file mã hóa của Meshy — nhận diện bằng magic, đuôi .glb cũng nhận nếu trong file là .meshy).`);
    return { ok: false, reason: 'bad_format' };
  }
  const token = ++S.loadToken;
  // File mới: xóa GLB đã giải mã của lần trước (nhánh .meshy bên dưới sẽ
  // đặt lại nếu file mới cũng là .meshy) để nút tải không trỏ nhầm file cũ.
  S.decodedGlb = null;
  refreshDecodedButtons();
  backupCurrent('trước khi tải file mới');
  setPhase('Queued', `Đã xếp hàng: ${file.name}`);
  log(`Xếp hàng tải file ${file.name} (${fmtBytes(file.size)}).`);
  setPhase('Processing', `Đang đọc ${file.name}`);
  progressStart(`Đang đọc ${file.name}`, file.size || 1);
  let buf;
  try {
    // FileReader để có % đọc file thật (arrayBuffer không báo tiến độ).
    buf = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onprogress = (e) => {
        if (e.lengthComputable) progressSet(e.loaded, e.total, `Đang đọc ${file.name}`);
      };
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Không đọc được file (FileReader lỗi).'));
      reader.onabort = () => reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }));
      reader.readAsArrayBuffer(file);
      // Hủy: cờ + abort reader nếu đang đọc.
      const watch = setInterval(() => {
        if (S.cancelRequested && reader.readyState === FileReader.LOADING) {
          clearInterval(watch);
          reader.abort();
        } else if (reader.readyState === FileReader.DONE) clearInterval(watch);
      }, 100);
    });
  } catch (err) {
    if (err.code === 'cancelled' || S.cancelRequested) {
      setPhase('Cancelled', 'Đã hủy khi đang đọc file.');
      log(`Đã hủy tải ${file.name} ở bước đọc file.`);
      resetProgress();
      return { ok: false, reason: 'cancelled' };
    }
    fail(`Không đọc được file ${file.name}.`, err);
    return { ok: false, reason: 'read_error', error: err };
  }
  if (isCancelled(token)) {
    setPhase('Cancelled', 'Đã hủy trước khi parse.');
    log(`Đã hủy tải ${file.name} trước bước parse.`);
    resetProgress();
    return { ok: false, reason: 'cancelled' };
  }
  // ---- Nhánh .meshy (Đội .MESHY 2026-12-07): nhận diện bằng magic 8 byte
  // 'MESHY.AI' (đuôi file không đáng tin) rồi giải mã thành GLB thật bằng
  // bộ giải mã của Meshy, sau đó đi đúng luồng nạp GLB sẵn có bên dưới
  // (parseModelBytes -> adoptModel: normalize 1,7 m, texture, material-fix,
  // rig, clip) nên xương/clip được giữ nguyên như file GLB thường.
  let parseName = file.name;
  let decodedFromMeshy = false;
  if (isMeshyFile(new Uint8Array(buf))) {
    decodedFromMeshy = true;
    const abort = new AbortController();
    S.decodeAbort = abort;
    setPhase('Processing', `Đang giải mã ${file.name} (.meshy → GLB)`);
    progressStart(`Đang giải mã ${file.name}`, 100);
    try {
      const glb = await decodeMeshyFile(new Uint8Array(buf), {
        signal: abort.signal,
        onProgress: (p) => {
          if (!isCancelled(token)) progressSet(p.pct, 100, `${p.label}${p.source ? ` (nguồn: ${p.source === 'cdn' ? 'CDN meshy.ai' : 'same-origin'})` : ''}`);
        },
      });
      const decName = decodedFileName(file.name);
      const decBuf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
      S.decodedGlb = { bytes: decBuf, fileName: decName, sourceFileName: file.name, byteLength: decBuf.byteLength };
      buf = decBuf;
      parseName = decName;
      log(`Đã giải mã ${file.name} → ${decName} (${fmtBytes(decBuf.byteLength)}, GLB thật, magic glTF, version 2).`);
      refreshDecodedButtons();
    } catch (err) {
      S.decodeAbort = null;
      if ((err && err.code === 'ABORTED') || S.cancelRequested) {
        setPhase('Cancelled', `Đã hủy khi đang giải mã ${file.name}.`);
        log(`Đã hủy giải mã ${file.name}.`);
        resetProgress();
        return { ok: false, reason: 'cancelled' };
      }
      const d = describeMeshyError(err);
      log(`Giải mã .meshy thất bại [${d.code}]: ${d.remedy}`);
      fail(d.title, err);
      return { ok: false, reason: d.code, error: err };
    }
    S.decodeAbort = null;
    if (isCancelled(token)) {
      setPhase('Cancelled', 'Đã hủy sau khi giải mã.');
      resetProgress();
      return { ok: false, reason: 'cancelled' };
    }
  }
  progressSet(file.size, file.size, `Đang phân tích ${parseName}`);
  setPhase('Processing', `Đang phân tích ${parseName}`);
  let parsed;
  try {
    parsed = await parseModelBytes(buf, parseName, token);
  } catch (err) {
    if (err.code === 'cancelled' || S.cancelRequested) {
      setPhase('Cancelled', 'Đã hủy khi đang phân tích file.');
      log(`Đã hủy tải ${file.name} ở bước phân tích.`);
      resetProgress();
      return { ok: false, reason: 'cancelled' };
    }
    fail(`Không phân tích được ${file.name} — file có thể hỏng hoặc dùng nén không hỗ trợ (KTX2 chưa hỗ trợ).`, err);
    return { ok: false, reason: 'parse_error', error: err };
  }
  if (isCancelled(token)) {
    setPhase('Cancelled', 'Đã hủy trước khi đưa vào scene.');
    resetProgress();
    return { ok: false, reason: 'cancelled' };
  }
  clearCharacter();
  const st = adoptModel(parsed.object, parsed.animations, parseName, 'file', buf);
  reportTexturesAsync(parsed.object, parseName);
  progressDone(`Đã tải xong ${parseName}`);
  setPhase('Completed', `${parseName} — cao ${st.heightM.toFixed(2)} m · ${st.vertexCount.toLocaleString('vi-VN')} đỉnh · ${st.boneCount} xương · ${st.clipNames.length} clip${st.currentClip ? ` · đang phát "${st.currentClip}"` : ''}${decodedFromMeshy ? ` · đã giải mã từ ${file.name} — bấm "Tải GLB/FBX đã giải mã" ở tab Assets để tải file.` : ''}`);
  return { ok: true, state: st };
}

// ---------------------------------------------------------------- file .meshy đã giải mã: tải về
// Ghi kết quả tải GLB/FBX đã giải mã ra #mu-meshy-download-result (tab Assets).
function setDecodedResult(html) {
  const el = $('mu-meshy-download-result');
  if (el) el.innerHTML = html;
}
// Bật/tắt 2 nút tải theo S.decodedGlb (có file đã giải mã mới bật).
function refreshDecodedButtons() {
  const d = S.decodedGlb;
  const glbBtn = $('mu-meshy-download-glb-btn');
  const fbxBtn = $('mu-meshy-download-fbx-btn');
  if (glbBtn) {
    glbBtn.disabled = !d;
    glbBtn.title = d ? `Tải ${d.fileName} (${fmtBytes(d.byteLength)}) — GLB thật từ bộ giải mã Meshy` : 'Chưa có file .meshy nào được giải mã';
  }
  if (fbxBtn) {
    fbxBtn.disabled = !d;
    fbxBtn.title = d ? `Chuyển ${d.fileName} → FBX 7.4 (giữ skin + clip + texture nhúng)` : 'Chưa có file .meshy nào được giải mã';
  }
  if (!d) setDecodedResult('Chưa có file .meshy nào được giải mã — upload file .meshy để bật 2 nút này.');
  else setDecodedResult(`Đã giải mã: <strong>${d.fileName}</strong> (${fmtBytes(d.byteLength)}) từ ${d.sourceFileName} — bấm 1 trong 2 nút trên để tải về.`);
}
function getDecodedGlb() {
  if (!S.decodedGlb) return null;
  return { fileName: S.decodedGlb.fileName, sourceFileName: S.decodedGlb.sourceFileName, bytes: S.decodedGlb.byteLength };
}
function downloadBlobLocal(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
// Tải GLB đã giải mã: bytes gốc từ bộ giải mã, không qua exporter nên giữ
// nguyên 100% skin + animation + texture của file gốc.
function downloadDecodedGlb() {
  const d = S.decodedGlb;
  if (!d) {
    setDecodedResult('❌ Chưa có file .meshy nào được giải mã — upload file .meshy trước.');
    setStatus('Chưa có file .meshy nào được giải mã.');
    return { ok: false, reason: 'no_decoded_glb' };
  }
  const blob = new Blob([d.bytes], { type: 'model/gltf-binary' });
  downloadBlobLocal(blob, d.fileName);
  setDecodedResult(`⬇ Đã tải <strong>${d.fileName}</strong> (${fmtBytes(d.byteLength)}) — GLB thật từ bộ giải mã Meshy (giữ nguyên skin + animation + texture).`);
  log(`Đã tải GLB đã giải mã ${d.fileName} (${fmtBytes(d.byteLength)}).`);
  return { ok: true, filename: d.fileName, bytes: d.byteLength };
}
// Tải FBX đã giải mã: xuất từ model đang mở trong scene bằng bộ xuất FBX
// 7.4 sẵn có của trang (js/meshy-fbx-export.js — exportFbx): giữ Skin /
// Cluster / BindPose + AnimStack cho từng clip (clipScope 'all'), texture
// nhúng re-encode từ texture đã decode trong scene — ảnh màu JPEG q90,
// normal map giữ PNG (Đội B 2026-12-07, xem textureImageBytes). Model tĩnh
// (0 xương 0 clip, vd ngựa/quái Meshy) vẫn xuất được — không xương thì
// không có skin, không clip thì không có AnimStack, file vẫn hợp lệ
// (validateFbx đọc ngược kiểm lại trước khi báo xong).
async function downloadDecodedFbx() {
  const d = S.decodedGlb;
  if (!d) {
    setDecodedResult('❌ Chưa có file .meshy nào được giải mã — upload file .meshy trước.');
    setStatus('Chưa có file .meshy nào được giải mã.');
    return { ok: false, reason: 'no_decoded_glb' };
  }
  if (!S.loaded || !charGroup || !charGroup.children.length) {
    setDecodedResult('❌ Model đã giải mã không còn trong scene (đã bấm "Xóa model") — upload lại file .meshy rồi bấm tải FBX.');
    return { ok: false, reason: 'no_model' };
  }
  // Đếm mesh: bộ xuất FBX của trang chỉ xuất mesh đầu tiên — báo rõ nếu
  // model có nhiều mesh để không tưởng là đủ.
  let meshCount = 0;
  charGroup.traverse((o) => { if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) meshCount++; });
  setDecodedResult(`⏳ Đang xuất FBX 7.4 từ ${d.fileName}… (ghi geometry + skin + ${S.clips.length} clip, rồi đọc ngược để kiểm).`);
  setStatus(`Đang xuất FBX 7.4 từ ${d.fileName}…`);
  try {
    const { exportFbx, validateFbx } = await import('./meshy-fbx-export.js');
    const res = await exportFbx({
      model: charGroup,
      clips: S.clips.slice(),
      options: { clipScope: 'all', embedTextures: true, keepSkin: true, unit: 'cm', mixamoNames: true },
    });
    if (!res.ok) {
      setDecodedResult(`❌ Không xuất được FBX từ file đã giải mã: ${res.message || res.reason}`);
      log(`Xuất FBX đã giải mã thất bại: ${res.message || res.reason}`);
      return { ok: false, reason: res.reason || 'fbx_error', message: res.message };
    }
    const st = res.stats;
    downloadBlobLocal(res.blob, res.filename);
    const val = await validateFbx(res.buffer, st);
    const rows = val.checks.map((c) => `${c.pass ? '✓' : '✗'} ${c.label}: kỳ vọng ${c.expected} → đọc lại ${c.actual}`).join('<br>');
    setDecodedResult(`<b class="${val.ok ? 'mu-ok' : 'mu-bad'}">FBX round-trip: ${val.ok ? 'PASS' : 'FAIL'}</b> — ${res.filename} (${fmtBytes(st.bytes)}) · ${st.verts.toLocaleString('vi-VN')} đỉnh · ${st.tris.toLocaleString('vi-VN')} tris · ${st.bones} xương · ${st.clusters} cluster · ${st.clips.length} clip (${st.clips.map((c) => c.name).join(', ') || 'không có clip'}) · texture nhúng ${st.texturesEmbedded}/${st.texturesTotal} · đơn vị ${st.unit} · Y-up · từ ${d.fileName}.<br>${rows}${meshCount > 1 ? `<br>⚠ Model có ${meshCount} mesh — bộ xuất FBX của trang chỉ xuất mesh đầu tiên.` : ''}${st.multiMaterial ? '<br>⚠ Model có nhiều material — chỉ xuất material đầu tiên.' : ''}`);
    log(`Đã tải FBX đã giải mã ${res.filename} (${fmtBytes(st.bytes)}) — round-trip ${val.ok ? 'PASS' : 'FAIL'} (${st.bones} xương, ${st.clips.length} clip, texture ${st.texturesEmbedded}/${st.texturesTotal}).`);
    return { ok: true, filename: res.filename, bytes: st.bytes, stats: st, validation: val };
  } catch (e) {
    setDecodedResult(`❌ Xuất FBX lỗi: ${e && e.message ? e.message : e}`);
    log(`Xuất FBX đã giải mã lỗi: ${e && e.message ? e.message : e}`);
    return { ok: false, reason: 'fbx_error', error: e };
  }
}

// ---------------------------------------------------------------- loadSample
// Nhân vật mẫu procedural: đầu + cổ + thân + tay/chân tách rời, A-pose
// (tay dang ~30° so với thân, tay tách thân để demo rig), chân chạm y=0.
//
// CÓ XƯƠNG THẬT (sửa 2026-12-07, mục tồn 1): 22 xương THREE.Bone tên
// Mixamo đã lược dấu ':' (mixamorigHips/Spine/Spine2/Neck/Head/Shoulder/
// Arm/ForeArm/Hand/UpLeg/Leg/Foot/ToeBase 2 bên — như GLB case) — mesh
// được parent vào xương (tay chia upper/forearm + bàn tay, chân chia đùi/
// cẳng + bàn chân) nên clip xoay xương làm mesh cử động thật. A-pose được tạo BẰNG VỊ TRÍ xương
// (khuỷu/cổ tay lệch ra ngoài), quaternion nghỉ = identity, để clip
// procedural (góc tuyệt đối quanh trục) phát đúng như trên case Mixamo.
// Kèm 4 clip procedural thật (Idle/Walk/Run/Attack, từ js/packs.js qua
// buildThreeClipFromProcedural) — nút ▶ phát được ngay, timeline không
// còn báo "Model này không có clip nào để phát".
const SAMPLE_CLIP_IDS = [
  { id: 'basic_idle', name: 'Idle' },
  { id: 'basic_walk', name: 'Walk' },
  { id: 'basic_run', name: 'Run' },
  { id: 'basic_attack', name: 'Attack' },
];
function buildSampleGroup() {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0xe8b98a, roughness: 0.75 });
  const shirt = new THREE.MeshStandardMaterial({ color: 0x7b5cff, roughness: 0.8 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x2f3b52, roughness: 0.85 });
  const bone = (name, x, y, z, parent) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    (parent || g).add(b);
    return b;
  };
  const H = 1.7;
  const headR = 0.11;
  const armAng = THREE.MathUtils.degToRad(30); // A-pose: tay dang 30°
  const armSeg = 0.31; // mỗi đoạn tay (upper/forearm) dài 0,31 m
  const armDX = Math.sin(armAng) * armSeg;
  const armDY = -Math.cos(armAng) * armSeg;
  // --- Xương (22 xương, rest quaternion = identity) ---
// Tên xương KHÔNG dấu ':' (mixamorigHips, mixamorigLeftArm…) — đúng như
// GLB case: three.js r160 coi ':' là dấu phân tách thư mục trong tên
// track (PropertyBinding.parseTrackName — 'mixamorig:LeftArm' bị đọc thành
// thư mục 'mixamorig:' + node 'LeftArm') nên track tên có ':' KHÔNG BAO
// GIỜ bind được vào xương (đo 2026-12-07: 5/5 binding node null, mixer
// chạy nhưng xương đứng yên). buildThreeClipFromProcedural resolve tên
// theo scene nên tên lược vẫn khớp map procedural.
  const hips = bone('mixamorigHips', 0, 0.95, 0, g);
  const spine = bone('mixamorigSpine', 0, 0.15, 0, hips); // y 1,10
  const spine2 = bone('mixamorigSpine2', 0, 0.16, 0, spine); // y 1,26
  const neck = bone('mixamorigNeck', 0, 0.12, 0, spine2); // y 1,38
  const head = bone('mixamorigHead', 0, 0.09, 0, neck); // y 1,47
  bone('mixamorigHeadTop_End', 0, 0.12, 0, head); // y 1,59
  const sideBones = {};
  for (const side of [-1, 1]) {
    const L = side < 0 ? 'Left' : 'Right';
    const sh = bone(`mixamorig${L}Shoulder`, side * 0.22, 0.12, 0, spine2); // y 1,38
    const arm = bone(`mixamorig${L}Arm`, 0, 0, 0, sh);
    const fore = bone(`mixamorig${L}ForeArm`, armDX, armDY, 0, arm); // khuỷu y 1,11
    const hand = bone(`mixamorig${L}Hand`, armDX, armDY, 0, fore); // cổ tay y 0,84
    const upLeg = bone(`mixamorig${L}UpLeg`, side * 0.09, -0.05, 0, hips); // y 0,90
    const leg = bone(`mixamorig${L}Leg`, 0, -0.45, 0, upLeg); // gối y 0,45
    const foot = bone(`mixamorig${L}Foot`, 0, -0.42, 0, leg); // cổ chân y 0,03
    bone(`mixamorig${L}ToeBase`, 0, -0.015, 0.08, foot);
    sideBones[side] = { sh, arm, fore, hand, upLeg, leg, foot };
  }
  // --- Mesh (parent vào xương, vị trí local theo xương) ---
  const addTo = (parent, geo, mat, x, y, z, rz = 0, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    m.rotation.x = rx;
    parent.add(m);
    return m;
  };
  addTo(head, new THREE.SphereGeometry(headR, 24, 18), skin, 0, 0.12, 0); // đầu (tâm y 1,59)
  addTo(neck, new THREE.CylinderGeometry(0.045, 0.05, 0.09, 12), skin, 0, 0.055, 0); // cổ (tâm y 1,435)
  addTo(spine, new THREE.CapsuleGeometry(0.16, 0.42, 6, 16), shirt, 0, -0.02, 0); // thân (tâm y 1,08)
  for (const side of [-1, 1]) {
    const { arm, fore, hand, upLeg, leg, foot } = sideBones[side];
    // Cánh tay trên: capsule dọc theo hướng xương (nghiêng 30°).
    addTo(arm, new THREE.CapsuleGeometry(0.045, armSeg - 0.09, 4, 12), skin,
      armDX / 2, armDY / 2, 0, side * armAng);
    // Cẳng tay: capsule dọc theo hướng xương.
    addTo(fore, new THREE.CapsuleGeometry(0.04, armSeg - 0.08, 4, 12), skin,
      armDX / 2, armDY / 2, 0, side * armAng);
    addTo(hand, new THREE.SphereGeometry(0.05, 12, 10), skin, 0, -0.03, 0); // bàn tay
    addTo(upLeg, new THREE.CapsuleGeometry(0.06, 0.33, 4, 12), pants, 0, -0.225, 0); // đùi (0,90..0,45)
    addTo(leg, new THREE.CapsuleGeometry(0.05, 0.30, 4, 12), pants, 0, -0.20, 0); // cẳng (0,45..0,05)
    addTo(foot, new THREE.BoxGeometry(0.09, 0.05, 0.22), pants, 0, -0.005, 0.05); // bàn chân
  }
  void H;
  return g;
}
async function loadSample() {
  const token = ++S.loadToken;
  backupCurrent('trước khi tạo nhân vật mẫu');
  setPhase('Processing', 'Đang tạo nhân vật mẫu procedural');
  log('Tạo nhân vật mẫu procedural (A-pose, tay tách thân, 22 xương Mixamo + 4 clip).');
  try {
    clearCharacter();
    if (isCancelled(token)) {
      setPhase('Cancelled', 'Đã hủy khi đang tạo mẫu.');
      resetProgress();
      return { ok: false, reason: 'cancelled' };
    }
    const g = buildSampleGroup();
    // Dựng 4 clip procedural thật cho nhân vật mẫu (Idle/Walk/Run/Attack).
    let sampleClips = [];
    try {
      const rig = await import('./meshy-ultra-rig.js');
      const packs = await import('./packs.js');
      for (const def of SAMPLE_CLIP_IDS) {
        const base = rig.listClips().find((c) => c.id === def.id);
        if (!base) { log(`Nhân vật mẫu: không tìm thấy clip procedural "${def.id}" trong packs.`); continue; }
        const proc = packs.generateProceduralClip(base);
        proc.name = def.name;
        const built = rig.buildThreeClipFromProcedural(THREE, proc, g);
        if (built.ok) sampleClips.push(built.clip);
        else log(`Nhân vật mẫu: không dựng được clip ${def.name} (${built.reason}).`);
      }
    } catch (e) {
      log(`Nhân vật mẫu: không dựng được clip procedural (${e.message}) — vẫn nạp model 22 xương, 0 clip.`);
    }
    const st = adoptModel(g, sampleClips, 'nhan-vat-mau-procedural', 'sample', null);
    setPhase('Completed', `${SAMPLE_NOTE} Cao 1,70 m · ${st.vertexCount.toLocaleString('vi-VN')} đỉnh · ${st.boneCount} xương · ${st.clipNames.length} clip${st.currentClip ? ` · đang phát "${st.currentClip}"` : ''}`);
    log(SAMPLE_NOTE);
    return { ok: true, state: st };
  } catch (err) {
    fail('Không tạo được nhân vật mẫu.', err);
    return { ok: false, reason: 'sample_error', error: err };
  }
}

// ---------------------------------------------------------------- loadCase
// Nạp 1 case học rig (mặc định Hòa Thượng 3). Tra bảng RIG_CASES (rig.js) để
// lấy URL/file/dung lượng — chỉ dùng số liệu đã biết; file .glb chỉ chạy
// local (assets/meshy-case-*/), không đi kèm bản text-only trên Pages.
async function loadCase(caseId = 'hoathuong3') {
  let c = null;
  try {
    const rig = await import('./meshy-ultra-rig.js');
    c = rig.RIG_CASES?.[caseId] || null;
  } catch (e) { /* fallback HT3 bên dưới */ }
  const caseUrl = c ? c.url : CASE_URL;
  const caseSize = c ? c.bytes : CASE_SIZE_BYTES;
  const caseFile = c ? c.file : 'hoathuong_rig_anim.glb';
  const caseName = c ? c.name : 'Hòa Thượng 3';
  const token = ++S.loadToken;
  backupCurrent(`trước khi tải case ${caseName}`);
  setPhase('Queued', `Đã xếp hàng: case ${caseName} (${caseFile})`);
  log(`Xếp hàng tải case ${caseName}: ${caseUrl} (${fmtBytes(caseSize)}, ${c ? `${c.clips} clip` : '9 clip'}, ${c && typeof c.bones === 'number' ? `${c.bones} xương` : 'số xương chưa đo'}).`);
  setPhase('Processing', `Đang tải case ${caseName}`);
  progressStart(`Đang tải case ${caseName}`, caseSize);
  let buf;
  try {
    const res = await fetch(caseUrl);
    if (!res.ok) throw new Error(`Máy chủ trả HTTP ${res.status} — kiểm tra đường dẫn ${caseUrl}.`);
    const total = Number(res.headers.get('content-length')) || caseSize;
    if (!res.body) {
      buf = await res.arrayBuffer();
      progressSet(total, total, `Đã tải xong case ${caseName}`);
    } else {
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      const startedAt = Date.now();
      for (;;) {
        if (S.cancelRequested || token !== S.loadToken) {
          await reader.cancel().catch(() => {});
          throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        }
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        progressSet(received, total, `Đang tải case ${caseName}`);
        void startedAt;
      }
      buf = new Uint8Array(received);
      let off = 0;
      for (const chunk of chunks) { buf.set(chunk, off); off += chunk.length; }
      buf = buf.buffer;
    }
  } catch (err) {
    if (err.code === 'cancelled' || S.cancelRequested) {
      setPhase('Cancelled', `Đã hủy khi đang tải case ${caseName}.`);
      log(`Đã hủy tải case ${caseName}.`);
      resetProgress();
      return { ok: false, reason: 'cancelled' };
    }
    fail(`Không tải được case ${caseName} (${caseUrl}). File case chỉ chạy local (assets/meshy-case-*/), không đi kèm bản text-only trên GitHub Pages — tải file .glb về máy rồi dùng nút Upload file.`, err);
    return { ok: false, reason: 'fetch_error', error: err };
  }
  if (isCancelled(token)) {
    setPhase('Cancelled', 'Đã hủy trước khi phân tích case.');
    resetProgress();
    return { ok: false, reason: 'cancelled' };
  }
  progressSet(caseSize, caseSize, `Đang phân tích case ${caseName}`);
  setPhase('Processing', `Đang phân tích case ${caseName}`);
  let parsed;
  try {
    parsed = await parseModelBytes(buf, caseFile, token);
  } catch (err) {
    if (err.code === 'cancelled' || S.cancelRequested) {
      setPhase('Cancelled', 'Đã hủy khi đang phân tích case.');
      resetProgress();
      return { ok: false, reason: 'cancelled' };
    }
    fail(`Không phân tích được file case ${caseName}.`, err);
    return { ok: false, reason: 'parse_error', error: err };
  }
  if (isCancelled(token)) {
    setPhase('Cancelled', 'Đã hủy trước khi đưa case vào scene.');
    resetProgress();
    return { ok: false, reason: 'cancelled' };
  }
  clearCharacter();
  const st = adoptModel(parsed.object, parsed.animations, caseFile, 'case', buf);
  reportTexturesAsync(parsed.object, caseFile);
  S.caseId = caseId; // case đang nạp — renderClipList dùng để chọn ghi chú đúng
  // Đối chiếu 9 clip đo thật với bảng kỳ vọng — CHỈ cho Hòa Thượng 3 (case
  // duy nhất đã đo đủ); các case khác chưa có thời lượng chuẩn, không check.
  if (caseId === 'hoathuong3') {
    const got = new Map(st.clipNames.map((n, i) => [n, S.clips[i]?.duration]));
    const missing = CASE_CLIPS_EXPECTED.filter((cc) => !got.has(cc.name)).map((cc) => cc.name);
    const wrongDur = CASE_CLIPS_EXPECTED.filter((cc) => {
      const d = got.get(cc.name);
      return d != null && Math.abs(d - cc.duration) > 0.05;
    }).map((cc) => `${cc.name} (đo ${got.get(cc.name)?.toFixed(3)}s, kỳ vọng ${cc.duration}s)`);
    if (missing.length) log(`Cảnh báo case: thiếu clip so với kỳ vọng: ${missing.join(', ')}.`);
    if (wrongDur.length) log(`Cảnh báo case: thời lượng lệch kỳ vọng: ${wrongDur.join('; ')}.`);
  }
  const clipNote = caseId === 'hoathuong3' ? CASE_CLIP_NOTE : 'Clip chưa đối chiếu thời lượng (chưa đo — chờ bảng so sánh 4 case).';
  progressDone(`Đã tải xong case ${caseName}`);
  setPhase('Completed', `Case ${caseName} — cao ${st.heightM.toFixed(2)} m · ${st.vertexCount.toLocaleString('vi-VN')} đỉnh · ${st.boneCount} xương Mixamo · ${st.clipNames.length} clip${st.currentClip ? ` · đang phát "${st.currentClip}"` : ''}. ${clipNote}`);
  log(clipNote);
  return { ok: true, state: st };
}

// Nạp case học rig theo id ('hoathuong3' | 'tangnhan1' | 'lenhhoxung' |
// 'hoathuong4') — dùng cho mục "Case học rig" ở tab Rig (rig.js gọi qua
// dynamic import). Trả về cùng dạng {ok, state} như loadCase.
export async function loadRigCase(caseId) {
  return loadCase(caseId);
}

// ---------------------------------------------------------------- clip list
function renderClipList() {
  const el = $('mu-clip-list');
  if (!el) return;
  if (!S.loaded || !S.clips.length) {
    el.innerHTML = S.loaded
      ? `<li class="mu-clip-empty">Model này không có clip nào.${S.sourceKind === 'sample' ? ` ${SAMPLE_NOTE}` : ''}</li>`
      : '<li class="mu-clip-empty">Chưa có model — tải file, nhân vật mẫu hoặc case Hòa thượng để xem clip.</li>';
    return;
  }
  // Ghi chú clip: chỉ HT3 đã đo đủ mới dùng CASE_CLIP_NOTE; case khác chưa đo.
  const caseClipNote = S.sourceKind === 'case'
    ? (S.caseId === 'hoathuong3' ? CASE_CLIP_NOTE : 'Clip chưa đối chiếu thời lượng (chưa đo — chờ bảng so sánh 4 case).')
    : '';
  el.innerHTML = S.clips.map((c) => {
    const expected = S.sourceKind === 'case' && S.caseId === 'hoathuong3'
      ? CASE_CLIPS_EXPECTED.find((e) => e.name === c.name) : null;
    const dur = c.duration;
    const durText = fmtDur(dur);
    const note = expected ? ` · kỳ vọng ${fmtDur(expected.duration)}` : '';
    const active = S.currentClip === c.name ? ' mu-clip-active' : '';
    return `<li><button type="button" class="mu-clip-item${active}" data-clip="${c.name.replace(/"/g, '&quot;')}" title="${c.name} — ${durText}${S.sourceKind === 'case' ? ` · ${caseClipNote}` : ''}">${c.name} <span class="mu-clip-dur">${durText}${note}</span></button></li>`;
  }).join('') + (S.sourceKind === 'case'
    ? `<li class="mu-clip-note">${caseClipNote}</li>` : '');
}
function onClipListClick(e) {
  const btn = e.target?.closest?.('[data-clip]');
  if (!btn) return;
  playClip(btn.dataset.clip);
}

// ---------------------------------------------------------------- playback
function requireModel(action) {
  if (!S.loaded || !charGroup || !charGroup.children.length) {
    setStatus('Chưa có model — hãy tải file, nhân vật mẫu hoặc case Hòa thượng trước.');
    log(`Không ${action} được: chưa có model.`);
    return false;
  }
  return true;
}
function playClip(name) {
  if (!requireModel('phát clip')) return { ok: false, reason: 'no_model' };
  const clip = S.clips.find((c) => c.name === name);
  if (!clip) {
    setStatus(`Không tìm thấy clip "${name}" trong model này.`);
    log(`Không phát được: không có clip "${name}" (đang có: ${S.clips.map((c) => c.name).join(', ') || 'không có clip nào'}).`);
    return { ok: false, reason: 'clip_not_found' };
  }
  if (!mixer) mixer = new THREE.AnimationMixer(charGroup);
  if (S.speed && S.speed !== 1) mixer.timeScale = S.speed;
  const action = mixer.clipAction(clip);
  if (currentAction && currentAction !== action) currentAction.fadeOut(0.25);
  currentAction = action;
  action.reset().fadeIn(0.25).play();
  action.setLoop(S.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
  action.paused = false;
  S.currentClip = clip.name;
  S.playing = true;
  renderClipList();
  setStatus(`Đang phát "${clip.name}" (${fmtDur(clip.duration)} · ${clip.duration * S.fps | 0} frame @ ${S.fps} fps).`);
  log(`Phát clip "${clip.name}" (${fmtDur(clip.duration)}).`);
  return { ok: true, clip: clip.name };
}
function pauseClip() {
  if (!requireModel('tạm dừng')) return { ok: false, reason: 'no_model' };
  if (!currentAction) {
    setStatus('Chưa phát clip nào để tạm dừng.');
    return { ok: false, reason: 'no_clip' };
  }
  currentAction.paused = true;
  S.playing = false;
  setStatus(`Đã tạm dừng "${S.currentClip}".`);
  return { ok: true };
}
function resumeClip() {
  if (!requireModel('phát tiếp')) return { ok: false, reason: 'no_model' };
  if (!currentAction) {
    // Chưa phát clip nào: phát clip đầu tiên nếu có.
    if (S.clips.length) return playClip(S.clips[0].name);
    setStatus('Model này không có clip nào để phát.');
    return { ok: false, reason: 'no_clip' };
  }
  currentAction.paused = false;
  S.playing = true;
  setStatus(`Đang phát "${S.currentClip}".`);
  return { ok: true };
}
function stopClip() {
  if (currentAction) { currentAction.stop(); currentAction = null; }
  S.playing = false;
  S.currentClip = null;
}

// --- Tua / lặp / tốc độ (redesign 2026-12-06) ---
// Slider #mu-timeline trước đây không có listener nào nên kéo không tua
// được. Giờ tua thật qua currentAction.time + mixer.update(0) để áp pose
// ngay cả khi đang tạm dừng. updateTimeline() bỏ qua lúc đang kéo (cờ
// scrubbing) để vòng render không giật lại giá trị slider.
let scrubbing = false;
function totalFramesOf() {
  if (!currentAction) return 0;
  return Math.max(1, Math.round(currentAction.getClip().duration * S.fps));
}
function seekTo(frame) {
  if (!requireModel('tua')) return { ok: false, reason: 'no_model' };
  if (!currentAction) { setStatus('Chưa phát clip nào để tua.'); return { ok: false, reason: 'no_clip' }; }
  const total = totalFramesOf();
  const f = Math.max(1, Math.min(total, Math.round(Number(frame) || 1)));
  currentAction.time = (f - 1) / S.fps;
  if (mixer) mixer.update(0);
  updateTimeline();
  return { ok: true, frame: f, total };
}
function setLoop(on) {
  S.loop = !!on;
  if (currentAction) currentAction.setLoop(S.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  return { ok: true, loop: S.loop };
}
function setSpeed(rate) {
  const r = Number(rate);
  S.speed = Number.isFinite(r) && r > 0 ? r : 1;
  if (mixer) mixer.timeScale = S.speed;
  return { ok: true, speed: S.speed };
}
function setFps(fps) {
  const n = parseInt(fps, 10);
  if (!FPS_OPTIONS.includes(n)) {
    setStatus(`FPS phải là một trong ${FPS_OPTIONS.join(' / ')} (nhận ${fps}).`);
    return { ok: false, reason: 'invalid_fps' };
  }
  S.fps = n;
  log(`Đổi FPS hiển thị timeline sang ${n} (chỉ đổi cách đếm frame, không đổi tốc độ phát).`);
  updateTimeline();
  return { ok: true, fps: n };
}
function updateTimeline() {
  const el = $('mu-timeline');
  if (scrubbing) return; // đang kéo slider — để yên giá trị người dùng đang chọn
  if (!el || !currentAction) {
    if (el && !currentAction && S.loaded) {
      if (el.tagName === 'INPUT') { el.value = 0; }
      else el.textContent = 'Chưa phát clip nào.';
    }
    return;
  }
  const clip = currentAction.getClip();
  const t = currentAction.time;
  const totalFrames = Math.max(1, Math.round(clip.duration * S.fps));
  const frame = Math.min(totalFrames, Math.floor(t * S.fps) + 1);
  if (el.tagName === 'INPUT') {
    el.max = String(totalFrames);
    el.value = String(frame);
    el.setAttribute('aria-valuetext', `Frame ${frame}/${totalFrames} · ${t.toFixed(2)}s/${clip.duration.toFixed(2)}s`);
  } else {
    el.textContent = `Frame ${frame}/${totalFrames} · ${t.toFixed(2)}s / ${clip.duration.toFixed(2)}s · ${clip.name} @ ${S.fps} fps`;
  }
}

// ---------------------------------------------------------------- backup / rollback
// backup() LƯU BẢN SAO bytes gốc + danh sách clip vào bộ nhớ (không ghi đè
// file gốc, không sửa âm thầm). Mọi thao tác sửa sau này PHẢI gọi backup()
// trước — hàm này expose cho các đội khác dùng chung.
// Trả { ok, fileName, clipNames, bytes, at } hoặc { ok:false, reason }.
function backup() {
  if (!S.loaded) {
    setStatus('Chưa có model để backup.');
    log('Backup thất bại: chưa có model.');
    return { ok: false, reason: 'no_model' };
  }
  S.backupData = {
    bytes: S.bytes ? S.bytes.slice(0) : null, // bản sao — bytes gốc không bị động vào
    fileName: S.fileName,
    sourceKind: S.sourceKind,
    clipNames: S.clips.map((c) => c.name),
    at: new Date().toISOString(),
  };
  log(`Đã backup ${S.fileName} (${S.backupData.bytes ? fmtBytes(S.backupData.bytes.byteLength) : 'mẫu procedural, không có bytes'} · ${S.backupData.clipNames.length} clip).`);
  setStatus(`Đã backup ${S.fileName} — có thể rollback về bản này.`);
  return { ok: true, ...S.backupData, bytes: S.backupData.bytes?.byteLength ?? 0 };
}
// Tự backup model hiện tại trước khi thay bằng model mới (để rollback được).
function backupCurrent(context) {
  if (!S.loaded) return null;
  const r = backup();
  if (r.ok) log(`Tự backup ${context || ''}.`);
  return r;
}
async function rollback() {
  if (!S.backupData) {
    setStatus('Chưa có bản backup nào để khôi phục — hãy bấm Backup trước khi sửa.');
    log('Rollback thất bại: chưa có bản backup nào.');
    return { ok: false, reason: 'no_backup' };
  }
  const b = S.backupData;
  const token = ++S.loadToken;
  setPhase('Processing', `Đang khôi phục bản backup ${b.fileName}`);
  log(`Rollback về bản backup ${b.fileName} (lưu lúc ${b.at}).`);
  try {
    if (b.sourceKind === 'sample' || !b.bytes) {
      clearCharacter();
      if (isCancelled(token)) return { ok: false, reason: 'cancelled' };
      const st = adoptModel(buildSampleGroup(), [], 'nhan-vat-mau-procedural', 'sample', null);
      setPhase('Completed', `Đã khôi phục nhân vật mẫu procedural (bản backup lúc ${b.at}).`);
      return { ok: true, state: st };
    }
    const parsed = await parseModelBytes(b.bytes.slice(0), b.fileName, token);
    if (isCancelled(token)) return { ok: false, reason: 'cancelled' };
    clearCharacter();
    const st = adoptModel(parsed.object, parsed.animations, b.fileName, b.sourceKind, b.bytes.slice(0));
    reportTexturesAsync(parsed.object, b.fileName);
    setPhase('Completed', `Đã khôi phục ${b.fileName} từ bản backup (${st.clipNames.length} clip).`);
    log(`Rollback xong: ${b.fileName} — ${st.clipNames.length} clip (${st.clipNames.join(', ')}).`);
    return { ok: true, state: st };
  } catch (err) {
    fail(`Không khôi phục được bản backup ${b.fileName}.`, err);
    return { ok: false, reason: 'rollback_error', error: err };
  }
}

// ---------------------------------------------------------------- fullscreen
function toggleFullscreen() {
  const container = $('mu-viewport');
  if (!container) { setStatus('Không thấy viewport để mở toàn màn hình.'); return; }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else container.requestFullscreen?.().catch(() => {
    setStatus('Trình duyệt không cho mở toàn màn hình.');
  });
}

// ---------------------------------------------------------------- view helpers (Đội 2)
// Góc camera / hiển thị cho toolbar studio. Engine (Đội 1) dùng các hàm này
// làm fallback khi chưa có implement riêng; HTML gọi engine trước, MeshyUltra sau.
// Không có model vẫn đổi được góc nhìn (tâm mặc định) — không throw.
function setCameraView(view) {
  if (!camera || !controls) return { ok: false, reason: 'no_viewport' };
  let c = new THREE.Vector3(0, 0.9, 0);
  let s = 1.7;
  if (charGroup && charGroup.children.length) {
    const box = new THREE.Box3().setFromObject(charGroup);
    if (!box.isEmpty()) {
      c = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      s = Math.max(size.x, size.y, size.z, 0.2);
    }
  }
  const d = s * 1.6;
  const pos = {
    front: [c.x, c.y, c.z + d],
    back: [c.x, c.y, c.z - d],
    left: [c.x - d, c.y, c.z],
    right: [c.x + d, c.y, c.z],
    top: [c.x, c.y + d, c.z + 0.001],
    iso: [c.x + s * 0.9, c.y + s * 0.7, c.z + s * 1.4],
  }[view] || [c.x + s * 0.9, c.y + s * 0.7, c.z + s * 1.4];
  controls.target.set(c.x, c.y, c.z);
  camera.position.set(pos[0], pos[1], pos[2]);
  controls.update();
  return { ok: true, view };
}
function setWireframe(on) {
  if (!charGroup || !charGroup.children.length) return { ok: false, reason: 'no_model' };
  let n = 0;
  charGroup.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
      if (m && 'wireframe' in m) { m.wireframe = !!on; n++; }
    });
  });
  return { ok: true, wireframe: !!on, materials: n };
}
function setSkeletonVisible(on) {
  if (!charGroup || !charGroup.children.length) return { ok: false, reason: 'no_model' };
  if (on && !skeletonHelper) {
    skeletonHelper = new THREE.SkeletonHelper(charGroup);
    if (scene) scene.add(skeletonHelper);
  }
  if (skeletonHelper) skeletonHelper.visible = !!on;
  return { ok: true, visible: !!on };
}
// Weight: tô màu từng đỉnh theo xương ảnh hưởng mạnh nhất (màu = hash tên xương
// qua chỉ số xương). Bật: thay material bằng MeshBasicMaterial vertexColors
// (lưu material gốc để khôi phục); tắt: trả material gốc + xóa attribute color.
function setWeightVisible(on) {
  if (!charGroup || !charGroup.children.length) return { ok: false, reason: 'no_model' };
  let n = 0;
  charGroup.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const geo = o.geometry;
    if (on) {
      if (weightBackup.has(o)) return;
      const si = geo.attributes.skinIndex;
      const sw = geo.attributes.skinWeight;
      const pos = geo.attributes.position;
      if (!si || !sw || !pos) return;
      const colors = new Float32Array(pos.count * 3);
      const c = new THREE.Color();
      const comps = Math.min(4, sw.itemSize || 4);
      for (let i = 0; i < pos.count; i++) {
        let bi = 0;
        let bw = -1;
        for (let k = 0; k < comps; k++) {
          const w = sw.getComponent(i, k);
          if (w > bw) { bw = w; bi = si.getComponent(i, k); }
        }
        c.setHSL((((bi * 47) % 360) / 360), 0.75, 0.55);
        colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      weightBackup.set(o, o.material);
      o.material = new THREE.MeshBasicMaterial({ vertexColors: true });
      n++;
    } else if (weightBackup.has(o)) {
      o.material = weightBackup.get(o);
      weightBackup.delete(o);
      geo.deleteAttribute('color');
      n++;
    }
  });
  return { ok: true, visible: !!on, meshes: n };
}
function setGridVisible(on) {
  if (!gridHelper) return { ok: false, reason: 'no_viewport' };
  gridHelper.visible = !!on;
  return { ok: true, visible: !!on };
}
function getClips() { return S.clips.slice(); }

// ---------------------------------------------------------------- init / wiring
function wireButtons() {
  $('mu-progress-cancel')?.addEventListener('click', requestCancel);
  $('mu-play-btn')?.addEventListener('click', () => { void resumeClip(); });
  $('mu-pause-btn')?.addEventListener('click', () => { void pauseClip(); });
  $('mu-backup-btn')?.addEventListener('click', () => { void backup(); });
  $('mu-rollback-btn')?.addEventListener('click', () => { void rollback(); });
  $('mu-fullscreen-btn')?.addEventListener('click', toggleFullscreen);
  $('mu-clip-list')?.addEventListener('click', onClipListClick);
  const fpsEl = $('mu-fps');
  if (fpsEl) {
    if (!FPS_OPTIONS.includes(parseInt(fpsEl.value, 10))) fpsEl.value = '30';
    S.fps = parseInt(fpsEl.value, 10) || 30;
    fpsEl.addEventListener('change', () => setFps(fpsEl.value));
  }
  // Timeline scrub (redesign 2026-12-06): slider #mu-timeline trước đây
  // không có listener input/change nào — kéo không tua được.
  const tlEl = $('mu-timeline');
  if (tlEl) {
    tlEl.addEventListener('pointerdown', () => { scrubbing = true; });
    tlEl.addEventListener('input', () => { scrubbing = true; seekTo(parseInt(tlEl.value, 10) || 1); });
    tlEl.addEventListener('change', () => { scrubbing = false; });
    tlEl.addEventListener('pointerup', () => { scrubbing = false; });
  }
  // Nút tải — id thật của Đội A (tools/meshy.html) + id dự phòng theo brief.
  // Upload: #mu-upload (input file) + #mu-upload-btn (mở hộp chọn file).
  // Reset value sau mỗi lần xử lý (sửa 2026-12-06, P1): không reset thì chọn
  // lại đúng file vừa lỗi sẽ không bắn sự kiện change, trông như nút chết.
  const onUploadChange = (e) => {
    const f = e.target.files?.[0];
    if (!f) { e.target.value = ''; return; }
    void loadFile(f).finally(() => { e.target.value = ''; });
  };
  $('mu-upload')?.addEventListener('change', onUploadChange);
  $('mu-upload-btn')?.addEventListener('click', () => $('mu-upload')?.click());
  $('mu-file-input')?.addEventListener('change', onUploadChange);
  // Kéo-thả file vào viewport (sửa 2026-12-06, P2): dùng chung loadFile.
  const vp = $('mu-viewport');
  if (vp) {
    vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('mu-drop-over'); });
    vp.addEventListener('dragleave', () => { vp.classList.remove('mu-drop-over'); });
    vp.addEventListener('drop', (e) => {
      e.preventDefault();
      vp.classList.remove('mu-drop-over');
      const f = e.dataTransfer?.files?.[0];
      if (f) void loadFile(f);
      else setStatus('Không nhận được file từ thao tác kéo-thả — thử bấm nút Upload.');
    });
  }
  // Nút tải file .meshy đã giải mã (Đội .MESHY 2026-12-07): GLB bytes gốc
  // + FBX 7.4 xuất từ model đang mở (giữ skin/clip/texture). Disabled
  // cho tới khi giải mã xong 1 file (refreshDecodedButtons).
  $('mu-meshy-download-glb-btn')?.addEventListener('click', () => { downloadDecodedGlb(); });
  $('mu-meshy-download-fbx-btn')?.addEventListener('click', () => { void downloadDecodedFbx(); });
  refreshDecodedButtons();
  // Nút "Xóa model / Nạp lại" (sửa 2026-12-06, P1): xóa model khỏi scene,
  // reset mixer, hiện lại fallback; xong thì upload lại file khác như thường.
  $('mu-clear-model-btn')?.addEventListener('click', () => { clearModel(); });
  // Mẫu procedural: #mu-sample-btn (Đội A).
  $('mu-sample-btn')?.addEventListener('click', () => { void loadSample(); });
  $('mu-load-sample-btn')?.addEventListener('click', () => { void loadSample(); });
  // Case Hòa thượng: #mu-case-btn (khu viewport) + #mu-case-load-btn (khu case study).
  $('mu-case-btn')?.addEventListener('click', () => { void loadCase(); });
  $('mu-case-load-btn')?.addEventListener('click', () => { void loadCase(); });
  $('mu-load-case-btn')?.addEventListener('click', () => { void loadCase(); });
}
function init() {
  if (S.ready) return window.MeshyUltra;
  const ok = initViewport();
  wireButtons();
  setPhase('Pending', 'Chưa có model — tải file, nhân vật mẫu hoặc case Hòa thượng.');
  renderClipList();
  if (!ok) log('Cảnh báo: không thấy #mu-viewport — viewport chưa khởi tạo, các hàm load vẫn chạy khi HTML có đủ id.');
  else log('MeshyUltra đã khởi tạo viewport (OrbitControls, grid, ground y=0).');
  S.ready = true;
  return window.MeshyUltra;
}

function getState() {
  return measureState();
}

// Đăng ký thêm 1 clip THREE.AnimationClip vào danh sách clip của model
// đang mở (BVH import, clip procedural, clip T2M gộp...). Trùng tên thì
// thay thế clip cũ (để phát BVH cùng tên với clip GLB mà không nhân đôi
// danh sách). Clip đăng ký xong phát được qua playClip/timeline như clip
// gốc của model. Trả về { ok, name, clips }.
function registerClip(clip) {
  if (!clip || typeof clip.name !== 'string' || !Array.isArray(clip.tracks)) {
    return { ok: false, reason: 'bad_clip', message: 'Clip không hợp lệ (cần THREE.AnimationClip có name + tracks).' };
  }
  if (!S.loaded || !charGroup) {
    return { ok: false, reason: 'no_model', message: 'Chưa có model — nạp model/case trước khi đăng ký clip.' };
  }
  const idx = S.clips.findIndex((c) => c.name === clip.name);
  if (idx >= 0) S.clips[idx] = clip; else S.clips.push(clip);
  renderClipList();
  log(`Đã đăng ký clip "${clip.name}" (${clip.duration.toFixed(2)}s, ${clip.tracks.length} track) — danh sách hiện có ${S.clips.length} clip.`);
  return { ok: true, name: clip.name, duration: clip.duration, tracks: clip.tracks.length, clips: S.clips.map((c) => c.name) };
}

// ---------------------------------------------------------------- public API
const MeshyUltra = {
  init,
  loadFile,
  loadSample,
  loadCase,
  loadRigCase,
  registerClip, // đăng ký clip ngoài (BVH / procedural / T2M) vào danh sách clip
  playClip,
  pause: pauseClip,
  play: resumeClip,
  stop: () => { if (!requireModel('dừng')) return { ok: false, reason: 'no_model' }; stopClip(); renderClipList(); setStatus('Đã dừng phát.'); return { ok: true }; },
  setFps,
  seekTo,
  setLoop,
  setSpeed,
  backup,
  rollback,
  getState,
  cancel: requestCancel,
  // File .meshy đã giải mã (Đội .MESHY 2026-12-07): xem + tải GLB/FBX.
  getDecodedGlb,
  downloadDecodedGlb,
  downloadDecodedFbx,
  refreshDecodedButtons,
  setPhaseState,
  toggleFullscreen,
  setCameraView,
  frameCamera, // đưa camera về vừa khung model (nút "Vừa khung" ở toolbar)
  clearModel, // xóa model khỏi scene, reset mixer, hiện lại fallback
  setWireframe,
  setSkeletonVisible,
  setWeightVisible,
  setGridVisible,
  getClips,
  // Chống-đen (Đội ĐEN 2026-12-07): đo/tăng sáng + xem report material.
  measureBrightness: measureViewportBrightness,
  increaseBrightness,
  checkBrightness: checkBrightnessAfterLoad,
  ensureSceneLighting,
  getMaterialRisks: () => (S.lastMaterialRisks || []).slice(),
  getMaterialFix: () => S.lastMaterialFix,
  getBrightness: () => ({ steps: S.brightnessBoost, last: S.lastBrightness }),
  log,
  setStatus,
  // Expose scene/model cho module khác (FBX export, Rig scanBones, inspector).
  // Chỉ đọc — không cho module khác ghi đè scene.
  get scene() { return scene; },
  get model() { return charGroup; },
  get mixer() { return mixer; },
  get camera() { return camera; },
  get renderer() { return renderer; },
  get controls() { return controls; },
  CASE_URL,
  CASE_CLIPS_EXPECTED,
  CASE_CLIP_NOTE,
  SAMPLE_NOTE,
  get status() { return S.status; },
  get loaded() { return S.loaded; },
  get clipNames() { return S.clips.map((c) => c.name); },
  get currentClip() { return S.currentClip; },
  get fps() { return S.fps; },
};
window.MeshyUltra = MeshyUltra;

// Tự khởi tạo khi DOM sẵn sàng (HTML load module này đầu tiên nên DOM có thể
// chưa xong — chờ DOMContentLoaded; nếu script load sau thì init ngay).
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
export default MeshyUltra;
