// meshy-engine.js — Đội 1: Engine lõi Three.js cho trang Meshy.
// ES module. Class MeshyEngine — trung tâm duy nhất cho viewport 3D của
// tools/meshy.html. Dùng importmap three@0.160.0 jsDelivr đã có trong
// meshy.html ("three", "three/addons/"). KHÔNG sửa tools/meshy-pipeline.html,
// KHÔNG đẩy GitHub.
//
// TRUNG THỰC:
// - Mọi số trong inspect()/getStats() đều ĐO THẬT từ scene đã load
//   (renderer.info, traverse geometry/bone/texture). Chưa load model thì
//   các số model là null, không bịa.
// - FPS đo thật từ requestAnimationFrame (cửa sổ 60 frame gần nhất).
// - ETA chỉ hiện khi đã đo được tốc độ tải (bytes/giây); chưa đo được thì
//   etaMs = null, không đoán.
// - Normalize "quay mặt +Z": hướng mặt đo thật từ xương bàn chân -> ngón
//   chân (Foot -> ToeBase) khi model có skeleton Mixamo; model không có
//   xương ngón chân thì GIỮ nguyên hướng gốc của file và ghi rõ
//   facing.method = 'unknown' (không đoán hướng mặt từ hình học).
// - QUAY VIDEO / CHỤP FRAME (bổ sung 2026-12-06 16:56): renderer tạo với
//   preserveDrawingBuffer: true để canvas.captureStream() (quay video qua
//   MediaRecorder) + canvas.toDataURL('image/png') (chụp 1 frame PNG) hoạt
//   động — không có cờ này, drawing buffer có thể bị xóa sau khi composite
//   nên chụp PNG ngoài lúc render sẽ ra ảnh trống. Lấy canvas/renderer qua
//   getCanvas() / getRenderer(). CHI PHÍ: trình duyệt không dùng được tối
//   ưu swap-buffer — mỗi frame phải giữ lại color buffer nên tốn thêm băng
//   thông bộ nhớ; thường chỉ chậm vài % FPS trên desktop, rõ hơn trên GPU
//   mobile tile-based (tốn pin hơn). Nếu sau này chỉ cần chụp PNG mà không
//   quay video liên tục, có thể đổi sang render-on-demand rồi chụp ngay
//   trong cùng frame thay vì giữ cờ này — nhưng quay video bằng
//   captureStream() thì nên giữ nguyên.
// - OBJ load KHÔNG kèm MTL (OBJLoader chỉ đọc geometry); texture OBJ sẽ
//   thiếu — ghi rõ trong info.notes.
// - FBX/GLB parse là bước đồng bộ: hủy (cancel) chỉ có hiệu lực ngay
//   TRƯỚC/SAU bước parse, không cắt được giữa chừng; engine không đưa
//   model nửa vời vào scene.
//
// Cách kiểm cú pháp (repo không có package.json nên .js mặc định là CJS):
//   cp js/meshy-engine.js /tmp/meshy-engine.check.mjs && node --check /tmp/meshy-engine.check.mjs
// (chỉ kiểm parse; import tương đối không được resolve ở bước này.)

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { dedupeFbxEmbeddedFilenames, detectFbxCreator, applyFbxTextureFlipY, auditModelTextures, formatTextureAudit } from './meshy-fbx-texture-fix.js';
import { fixModelMaterials, formatMaterialFixReport, summarizePixels } from './meshy-material-fix.js';
import { isMeshyFile, decodeMeshyFile, decodedFileName } from './meshy-meshy-decode.js';

// ---------------------------------------------------------------- hằng số
export const CASE_URL = '../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb';
export const CASE_SIZE_BYTES = 1332924; // kích thước thật trên đĩa (đo 2026-12-06)
export const CASE_NAME = 'hoathuong_rig_anim.glb';
export const DEFAULT_TARGET_HEIGHT = 1.7; // m — chiều cao chuẩn hóa (case Hòa Thượng 3 cao 1,69–1,7 m)
export const SUPPORTED_EXTENSIONS = ['.glb', '.gltf', '.fbx', '.obj', '.meshy'];
export const DRACO_DECODER_PATH = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/';

const clamp01 = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);
const fmtBytes = (n) => {
  if (n == null || !Number.isFinite(n)) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
};
// GLTFLoader (three r160, createUniqueName) sanitize tên node theo
// PropertyBinding.sanitizeNodeName: khoảng trắng -> '_', bỏ ký tự đặc biệt
// (vd 'mixamorig:LeftFoot' trong file thành 'mixamorigLeftFoot' sau khi
// load). Mọi tra cứu tên xương phải so sánh sau khi chuẩn hóa cả 2 phía.
const normBoneName = (name) => String(name || '').replace(/\s/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
const extOf = (name) => {
  const clean = String(name || '').split('?')[0].split('#')[0];
  const i = clean.lastIndexOf('.');
  return i >= 0 ? clean.slice(i).toLowerCase() : '';
};
const basePathOf = (url) => {
  const clean = String(url).split('?')[0].split('#')[0];
  const i = clean.lastIndexOf('/');
  return i >= 0 ? clean.slice(0, i + 1) : '';
};

// ---------------------------------------------------------------- loaders
// Dùng chung 1 GLTFLoader (meshopt + Draco) như js/meshy-ultra.js.
let _gltfLoader = null;
function getGLTFLoader() {
  if (_gltfLoader) return _gltfLoader;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const draco = new DRACOLoader();
  draco.setDecoderPath(DRACO_DECODER_PATH);
  loader.setDRACOLoader(draco);
  _gltfLoader = loader;
  return loader;
}

// ===========================================================================
// MeshyEngine
// ===========================================================================
export class MeshyEngine {
  /**
   * @param {Object} [options]
   * @param {string} [options.caseUrl] — URL case study mặc định cho loadCaseStudy().
   * @param {number} [options.targetHeight=1.7] — chiều cao (m) chuẩn hóa khi load model.
   * @param {number} [options.background=0x14181f] — màu nền scene.
   * @param {number} [options.pixelRatioMax=2] — trần devicePixelRatio.
   * @param {number} [options.toneMappingExposure=1.0]
   * @param {function} [options.onProgress] — callback tiến độ mặc định.
   * @param {function} [options.onEvent] — callback sự kiện mặc định (type, payload).
   * @param {function} [options.onSelect] — callback khi chọn mesh/bone bằng chạm/click.
   * @param {function} [options.onError] — callback lỗi mặc định.
   */
  constructor(options = {}) {
    this.options = {
      caseUrl: CASE_URL,
      targetHeight: DEFAULT_TARGET_HEIGHT,
      background: 0x14181f,
      pixelRatioMax: 2,
      toneMappingExposure: 1.0,
      ...options,
    };
    this._listeners = new Map(); // event -> Set<fn>
    if (typeof this.options.onProgress === 'function') this.on('progress', this.options.onProgress);
    if (typeof this.options.onEvent === 'function') this.on('event', this.options.onEvent);
    if (typeof this.options.onSelect === 'function') this.on('select', this.options.onSelect);
    if (typeof this.options.onError === 'function') this.on('error', this.options.onError);

    // Trạng thái render
    this._initialized = false;
    this._disposed = false;
    this._canvas = null;
    this._container = null;
    this._ownCanvas = false;
    this._renderer = null;
    this._scene = null;
    this._camera = null;
    this._controls = null;
    this._clock = null;
    this._pmrem = null;
    this._resizeObserver = null;
    this._rafId = 0;
    this._frameTimes = []; // ms — cửa sổ đo FPS thật
    this._fps = 0;
    this._raycaster = new THREE.Raycaster();
    this._pointerDown = null; // {x, y} — phân biệt chạm chọn vs kéo xoay

    // Trạng thái model
    this._modelRoot = null; // THREE.Group chứa model đang load
    this._modelObject = null; // object gốc loader trả về
    this._modelInfo = null; // kết quả inspect() — null khi chưa có model
    this._mixer = null;
    this._clips = []; // THREE.AnimationClip[]
    this._currentAction = null;
    this._currentClip = null;
    this._playing = false;
    this._skeletonHelper = null;
    this._wireframe = false;

    // Trạng thái load
    this._loadToken = 0;
    this._loadAbort = null; // AbortController của lần load hiện tại
    this._loading = false;
    this._progress = null; // { startedAt, step, label, loaded, total }
    this._textureAudit = null; // kết quả kiểm texture lần nạp gần nhất (Đội MÀU)
    this._textureAuditTimer = null;
    // Chống-đen (Đội ĐEN 2026-12-07): report material + độ sáng lần nạp gần nhất.
    this._lastMaterialFix = null;
    this._lastBrightness = null;
    this._brightnessSteps = 0; // số nấc tăng sáng (mỗi nấc exposure x1.4)
    this._envCreatedByEngine = false; // env do engine tạo trên scene nhận nuôi
  }

  // ---------------------------------------------------------- events
  on(event, fn) {
    if (typeof fn !== 'function') return this;
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(fn);
    return this;
  }
  off(event, fn) {
    this._listeners.get(event)?.delete(fn);
    return this;
  }
  _emit(event, payload) {
    for (const fn of this._listeners.get(event) || []) {
      try { fn(payload); } catch (e) { console.warn('[MeshyEngine] listener lỗi:', event, e); }
    }
    // onEvent nhận mọi sự kiện (trừ chính nó để tránh vòng lặp).
    if (event !== 'event') {
      for (const fn of this._listeners.get('event') || []) {
        try { fn(event, payload); } catch (e) { console.warn('[MeshyEngine] onEvent lỗi:', e); }
      }
    }
  }
  _emitError(message, err) {
    const payload = { message, error: err || null };
    console.error('[MeshyEngine]', message, err || '');
    this._emit('error', payload);
    return payload;
  }

  // ---------------------------------------------------------- progress
  // percent: 0–100 khi đo được tổng, null khi chưa biết tổng (bước parse).
  // etaMs: ms ước tính còn lại, null khi chưa đo được tốc độ.
  _emitProgress(step, label, loaded, total) {
    const p = this._progress;
    if (!p) return;
    p.step = step;
    p.label = label;
    if (loaded != null) p.loaded = loaded;
    if (total != null) p.total = total;
    const elapsedMs = Date.now() - p.startedAt;
    let etaMs = null;
    if (p.total > 0 && p.loaded > 0 && elapsedMs > 0) {
      const rate = p.loaded / (elapsedMs / 1000); // bytes/giây đo thật
      if (rate > 0) {
        const remain = (p.total - p.loaded) / rate;
        etaMs = Number.isFinite(remain) && remain >= 0 ? Math.round(remain * 1000) : null;
      }
    }
    const percent = p.total > 0 ? clamp01(p.loaded / p.total) * 100 : null;
    this._emit('progress', {
      percent: percent == null ? null : Math.round(percent * 10) / 10,
      step, label, loaded: p.loaded, total: p.total, etaMs,
      elapsedMs, cancellable: true,
    });
  }
  _progressStart(label, total) {
    this._progress = { startedAt: Date.now(), step: 'start', label, loaded: 0, total: total || 0 };
    this._emitProgress('start', label, 0, total || 0);
  }
  _progressDone(label) {
    if (!this._progress) return;
    const total = this._progress.total || this._progress.loaded || 1;
    this._emitProgress('done', label, total, total);
    this._progress = null;
  }

  // ---------------------------------------------------------- init
  /**
   * Khởi tạo renderer/scene/camera/controls.
   * @param {HTMLCanvasElement|HTMLElement|{canvas,container}} target — canvas
   *   có sẵn, container, hoặc object {canvas, container} (dạng boot của
   *   tools/meshy.html gọi: window.MeshyEngine.init({canvas, container})).
   * @returns {MeshyEngine} this (để chain).
   */
  init(target) {
    if (this._disposed) throw new Error('MeshyEngine đã dispose — tạo instance mới.');
    if (this._initialized) return this; // init 2 lần: giữ nguyên instance cũ
    // Dạng {canvas, container} mà boot trang gọi.
    if (target && typeof target === 'object' && !target.appendChild && target.tagName !== 'CANVAS'
      && (target.canvas || target.container)) {
      target = target.canvas || target.container;
    }
    if (!target || typeof target !== 'object' || !target.appendChild && target.tagName !== 'CANVAS') {
      throw new Error('init() cần 1 canvas, 1 container element, hoặc {canvas, container}.');
    }
    const isCanvas = target.tagName === 'CANVAS';
    this._canvas = isCanvas ? target : document.createElement('canvas');
    this._container = isCanvas ? (target.parentElement || document.body) : target;
    this._ownCanvas = !isCanvas;
    if (!isCanvas) this._container.appendChild(this._canvas);

    // --- Renderer: antialias + ACES + sRGB + shadow (theo brief) ---
    // preserveDrawingBuffer: true — bắt buộc để quay video viewport
    // (canvas.captureStream() + MediaRecorder) và chụp PNG 1 frame
    // (canvas.toDataURL) hoạt động; chi phí: xem ghi chú đầu file.
    const renderer = new THREE.WebGLRenderer({ canvas: this._canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.options.pixelRatioMax));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = this.options.toneMappingExposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this._renderer = renderer;

    // --- Scene: dùng scene của MeshyUltra nếu có (P2a, chống hồi quy) ---
    // Boot trang ẩn canvas riêng của ultra sau khi engine init; nếu engine
    // tạo scene mới trống thì nhân vật ultra load vào (charGroup trong
    // scene ultra) sẽ biến mất khỏi màn hình. Nên engine "nhận nuôi" scene
    // ultra: cùng 1 scene, 2 renderer (ultra + engine) cùng vẽ — nút tải
    // case/upload của trang (đi qua ultra) vẫn hiện trên canvas engine.
    // Ultra scene đã có sẵn grid/ground/đèn riêng nên bỏ qua bước tạo mới;
    // chỉ tìm GridHelper sẵn có để setGridVisible() điều khiển được.
    // Không có ultra scene (vd dùng engine độc lập) thì tạo scene riêng
    // như trước.
    let adoptedScene = null;
    try {
      if (typeof window !== 'undefined' && window.MeshyUltra && window.MeshyUltra.scene) adoptedScene = window.MeshyUltra.scene;
    } catch (e) { /* không có ultra — tạo scene riêng */ }
    this._adoptedUltraScene = !!adoptedScene;
    const scene = adoptedScene || new THREE.Scene();
    if (!adoptedScene) {
      scene.background = new THREE.Color(this.options.background);
    }
    this._scene = scene;
    // Chống-đen P0-1 (Đội ĐEN 2026-12-07): TRƯỚC ĐÂY env chỉ được tạo trong
    // nhánh `if (!adoptedScene)` — mà live luôn nhận nuôi scene ultra nên
    // nhánh bị skip, scene.environment = null, vật liệu kim loại không có
    // gì để phản xạ -> đen. Giờ ensureEnvironment() chạy cho CẢ 2 nhánh.
    this.ensureEnvironment();
    this.ensureRimLight();

    if (!adoptedScene) {
      const grid = new THREE.GridHelper(4, 20, 0x3a4356, 0x232a38);
      grid.name = 'MeshyEngine:Grid';
      scene.add(grid);
      this._grid = grid;
      const ground = new THREE.Mesh(
        new THREE.CircleGeometry(2, 48),
        new THREE.MeshStandardMaterial({ color: 0x1c222c, roughness: 1, metalness: 0 }),
      );
      ground.name = 'MeshyEngine:Ground';
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.001; // dưới lưới 1mm để không z-fight
      ground.receiveShadow = true;
      scene.add(ground);
      this._ground = ground;

      // --- Đèn: key (đổ bóng) + fill + rim + hemisphere ---
      scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 0.5));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.name = 'MeshyEngine:KeyLight';
      key.position.set(2, 3, 2);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = -2; key.shadow.camera.right = 2;
      key.shadow.camera.top = 2; key.shadow.camera.bottom = -2;
      key.shadow.camera.near = 0.5; key.shadow.camera.far = 10;
      key.shadow.bias = -0.0005;
      scene.add(key);
      const fill = new THREE.DirectionalLight(0xffffff, 0.6);
      fill.name = 'MeshyEngine:FillLight';
      fill.position.set(-2, 1, -1);
      scene.add(fill);
      const rim = new THREE.DirectionalLight(0xffffff, 0.8);
      rim.name = 'MeshyEngine:RimLight';
      rim.position.set(0, 2, -3);
      scene.add(rim);
    } else {
      this._grid = null;
      this._ground = null;
      scene.traverse((o) => {
        if (!this._grid && o && o.type === 'GridHelper') this._grid = o;
      });
    }

    // --- Camera + OrbitControls (chạm điện thoại: 1 ngón xoay, 2 ngón zoom/pan) ---
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    camera.position.set(0.9, 1.1, 1.6);
    this._camera = camera;
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.85, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    controls.minDistance = 0.3;
    controls.maxDistance = 20;
    this._controls = controls;

    this._clock = new THREE.Clock();
    this._modelRoot = new THREE.Group();
    this._modelRoot.name = 'MeshyEngine:ModelRoot';
    scene.add(this._modelRoot);

    // --- Resize: ResizeObserver trên container + fallback window resize ---
    const resize = () => this._resize();
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(resize);
      this._resizeObserver.observe(this._container);
    }
    window.addEventListener('resize', resize);
    this._onWindowResize = resize;
    this._resize();

    // --- Chọn mesh/bone: chạm/click (phân biệt với kéo xoay) ---
    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', (e) => { this._pointerDown = { x: e.clientX, y: e.clientY }; });
    dom.addEventListener('pointerup', (e) => {
      if (!this._pointerDown) return;
      const moved = Math.hypot(e.clientX - this._pointerDown.x, e.clientY - this._pointerDown.y);
      this._pointerDown = null;
      if (moved <= 8) this.pick(e.clientX, e.clientY); // chạm/click, không phải kéo
    });

    // --- Vòng lặp render ---
    const loop = () => {
      if (this._disposed) return;
      this._rafId = requestAnimationFrame(loop);
      const now = performance.now();
      this._frameTimes.push(now);
      if (this._frameTimes.length > 60) this._frameTimes.shift();
      if (this._frameTimes.length >= 2) {
        const span = (this._frameTimes[this._frameTimes.length - 1] - this._frameTimes[0]) / 1000;
        if (span > 0) this._fps = (this._frameTimes.length - 1) / span;
      }
      const dt = Math.min(this._clock.getDelta(), 0.1);
      if (this._mixer && this._playing) this._mixer.update(dt);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    // Frame theo model ultra đã nạp trước khi engine init xong (sửa 2026-12-06,
    // P0): adoptModel gọi frameOn() nhưng lúc đó engine có thể chưa init
    // (frameOn trả not_initialized) — init xong thì frame lại để không kẹt
    // ở camera mặc định. Chưa có model thì _frameCamera() tự bỏ qua.
    this._frameCamera();

    this._initialized = true;
    this._emit('event', { type: 'init' });
    return this;
  }

  _resize() {
    if (!this._renderer || !this._camera || !this._container) return;
    const w = this._container.clientWidth || this._canvas.clientWidth || 640;
    const h = this._container.clientHeight || this._canvas.clientHeight || 480;
    if (w <= 0 || h <= 0) return;
    this._renderer.setSize(w, h);
    this._camera.aspect = w / h;
    this._camera.updateProjectionMatrix();
  }

  get initialized() { return this._initialized; }
  get loading() { return this._loading; }
  get loaded() { return !!this._modelInfo; }
  get playing() { return this._playing; }
  get currentClip() { return this._currentClip; }
  get clipNames() { return this._clips.map((c) => c.name); }
  get modelInfo() { return this._modelInfo; }
  /** THREE.Scene — chỉ đọc, cho các đội khác gắn overlay (không tự tạo viewport riêng). */
  get scene() { return this._scene; }
  get mixer() { return this._mixer; }
  /** Object 3D gốc của model engine đã load (null khi chưa load qua engine).
   * Dùng cho xuất GLB/FBX: chỉ xuất model, không xuất cả scene (scene còn
   * chứa grid/ground/đèn). Model ultra load thì nằm ở MeshyUltra.model. */
  get modelObject() { return this._modelObject; }
  /** Như modelObject, dạng hàm — khớp cách js/meshy-fbx-export.js gọi. */
  getModel() { return this._modelObject; }
  /** Clip THREE thật engine đã load (bản sao mảng — khớp MeshyUltra.getClips). */
  getClips() { return this._clips.slice(); }
  get renderer() { return this._renderer; }
  get camera() { return this._camera; }
  get controls() { return this._controls; }

  /**
   * Canvas WebGL đang render — dùng cho quay video viewport:
   *   const stream = engine.getCanvas().captureStream(30);
   *   new MediaRecorder(stream, { mimeType: 'video/webm' });
   * Chụp PNG 1 frame: engine.getCanvas().toDataURL('image/png').
   * Trả null khi chưa init().
   */
  getCanvas() { return this._canvas; }

  /**
   * THREE.WebGLRenderer — dùng khi đội khác cần truy cập trực tiếp
   * (vd: renderer.info, setPixelRatio). Trả null khi chưa init().
   */
  getRenderer() { return this._renderer; }

  // ---------------------------------------------------------- hủy load
  /** Yêu cầu hủy lần load đang chạy (fetch/FileReader dừng ngay; parse dừng sau bước). */
  cancelLoad() {
    if (!this._loading) return { ok: false, reason: 'not_loading' };
    this._loadAbort?.abort();
    return { ok: true };
  }

  // ---------------------------------------------------------- loadModel
  /**
   * Nạp model GLB/GLTF/FBX/OBJ.
   * @param {File|Blob|string|ArrayBuffer} input — File/Blob (cần .name để biết
   *   định dạng), URL string, hoặc ArrayBuffer (kèm options.name).
   * @param {Object} [options]
   * @param {string} [options.name] — tên file (bắt buộc khi input là ArrayBuffer/URL không có đuôi).
   * @param {number} [options.targetHeight] — chiều cao chuẩn hóa (m), mặc định options.targetHeight.
   * @param {number} [options.faceRotationY] — xoay thêm quanh Y (rad) sau bước
   *   quay mặt +Z tự động; mặc định 0.
   * @param {AbortSignal} [options.signal] — signal ngoài để hủy.
   * @param {function} [options.onProgress] — callback tiến độ riêng lần này.
   * @returns {Promise<{ok:boolean, info?:Object, reason?:string, error?:Error}>}
   */
  async loadModel(input, options = {}) {
    if (!this._initialized) {
      return { ok: false, reason: 'not_initialized', error: new Error('Gọi init(canvas/container) trước khi loadModel().') };
    }
    if (this._loading) {
      return { ok: false, reason: 'already_loading', error: new Error('Đang load model khác — chờ xong hoặc gọi cancelLoad() rồi load lại.') };
    }
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
    const progressFn = onProgress ? (p) => onProgress(p) : null;
    if (progressFn) this.on('progress', progressFn);

    const token = ++this._loadToken;
    const abort = new AbortController();
    this._loadAbort = abort;
    if (options.signal) {
      if (options.signal.aborted) abort.abort();
      else options.signal.addEventListener('abort', () => abort.abort(), { once: true });
    }
    const isCancelled = () => abort.signal.aborted || token !== this._loadToken;
    this._loading = true;

    // name/ext là let: file .meshy sau khi giải mã đổi thành tên GLB đã
    // giải mã + ext '.glb' để đi đúng luồng parse GLB bên dưới.
    let name = options.name
      || (typeof input === 'string' ? input.split('/').pop().split('?')[0] : null)
      || input?.name || 'model';
    let ext = extOf(name);
    const targetHeight = options.targetHeight ?? this.options.targetHeight;
    const label = name;
    let bytes = null;
    let format = ext.replace('.', '').toUpperCase() || '?';
    let source = 'file';

    try {
      // ---- Bước 1: lấy bytes (download / đọc file) + % thật + ETA thật ----
      if (typeof input === 'string') {
        source = 'url';
        if (!SUPPORTED_EXTENSIONS.includes(ext)) {
          throw Object.assign(new Error(`Định dạng không hỗ trợ: ${name} — chỉ nhận ${SUPPORTED_EXTENSIONS.join(', ')}.`), { code: 'bad_format' });
        }
        this._progressStart(`Đang tải ${label}`, 0);
        bytes = await this._fetchBytes(input, abort.signal, token);
        if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      } else if (input instanceof File || input instanceof Blob) {
        if (!SUPPORTED_EXTENSIONS.includes(ext)) {
          throw Object.assign(new Error(`Định dạng không hỗ trợ: ${name} — chỉ nhận ${SUPPORTED_EXTENSIONS.join(', ')}.`), { code: 'bad_format' });
        }
        this._progressStart(`Đang đọc ${label}`, input.size || 0);
        bytes = await this._readBlob(input, abort.signal);
        if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      } else if (input instanceof ArrayBuffer) {
        if (!SUPPORTED_EXTENSIONS.includes(ext)) {
          throw Object.assign(new Error(`Định dạng không hỗ trợ: ${name} — chỉ nhận ${SUPPORTED_EXTENSIONS.join(', ')}.`), { code: 'bad_format' });
        }
        bytes = input;
        this._progressStart(`Đang phân tích ${label}`, bytes.byteLength);
        this._emitProgress('read', `Đã có sẵn ${fmtBytes(bytes.byteLength)} trong bộ nhớ`, bytes.byteLength, bytes.byteLength);
      } else {
        throw Object.assign(new Error('loadModel() cần File, Blob, URL string hoặc ArrayBuffer.'), { code: 'bad_input' });
      }

      // ---- Bước 1b: file .meshy (Đội .MESHY 2026-12-07) — nhận diện bằng
      // magic 'MESHY.AI' (đuôi file không đáng tin), giải mã thành GLB thật
      // rồi đi đúng luồng parse GLB bên dưới (giữ nguyên skeleton/clip).
      // CDN hiện bị CORS chặn (đã đo thật) — decodeMeshyFile báo đúng mã
      // CORS_BLOCKED + hướng xử lý; same-origin chạy khi có file vendor.
      let decodedFrom = null;
      let decodedGlb = null; // giữ local tới sau _clearModel() (bước 3) mới gán vào this
      if (isMeshyFile(new Uint8Array(bytes))) {
        this._emitProgress('decode', `Đang giải mã ${label} (.meshy → GLB)`, 0, 100);
        const glb = await decodeMeshyFile(new Uint8Array(bytes), {
          signal: abort.signal,
          onProgress: (p) => this._emitProgress('decode', `${p.label}${p.source ? ` (nguồn: ${p.source === 'cdn' ? 'CDN meshy.ai' : 'same-origin'})` : ''}`, p.pct, 100),
        });
        if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
        decodedFrom = name;
        name = decodedFileName(name);
        bytes = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
        ext = '.glb';
        format = 'GLB';
        decodedGlb = { bytes, fileName: name, sourceFileName: decodedFrom };
      }

      // ---- Bước 2: parse (đồng bộ — hủy chỉ có hiệu lực trước/sau bước này) ----
      if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      this._emitProgress('parse', `Đang phân tích ${label}`, null, null);
      const parsed = await this._parseBytes(bytes, name, ext);
      if (isCancelled()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });

      // ---- Bước 3: normalize + inspect + đưa vào scene ----
      this._emitProgress('normalize', `Đang chuẩn hóa ${label} (quay mặt +Z, chân y=0, cao ${targetHeight} m)`, null, null);
      this._clearModel();
      if (decodedGlb) this._decodedGlb = decodedGlb; // _clearModel() vừa xóa bản cũ — gán lại bản mới giải mã
      const info = this._adoptModel(parsed.object, parsed.animations || [], {
        fileName: name, format, source, bytes: bytes.byteLength,
        targetHeight, faceRotationY: options.faceRotationY || 0, fbxFix: parsed.fbxFix || null,
        fbxCreator: parsed.fbxCreator || null, fbxFlipYFixed: parsed.fbxFlipYFixed || 0,
        decodedFrom,
      });
      this._progressDone(`Đã tải xong ${label}`);
      this._emit('load', info);
      return { ok: true, info };
    } catch (err) {
      if (progressFn) this.off('progress', progressFn);
      if (err?.code === 'cancelled' || abort.signal.aborted) {
        this._progress = null;
        this._loading = false;
        this._emit('event', { type: 'cancelled', fileName: name });
        return { ok: false, reason: 'cancelled' };
      }
      this._progress = null;
      this._loading = false;
      this._emitError(`Không tải được ${label}: ${err?.message || err}`, err);
      return { ok: false, reason: err?.code || 'load_error', error: err };
    } finally {
      if (progressFn) this.off('progress', progressFn);
      this._loading = false;
    }
  }

  /** Nạp case study Hòa Thượng 3 (mặc định assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb). */
  async loadCaseStudy(url, options = {}) {
    const caseUrl = url || this.options.caseUrl;
    return this.loadModel(caseUrl, { name: CASE_NAME, ...options });
  }

  // ---- lấy bytes qua fetch với % + ETA thật ----
  async _fetchBytes(url, signal, token) {
    const res = await fetch(url, { signal });
    if (!res.ok) {
      throw Object.assign(new Error(`Máy chủ trả HTTP ${res.status} cho ${url}.`), { code: 'fetch_error' });
    }
    const total = Number(res.headers.get('content-length')) || 0;
    this._emitProgress('download', `Đang tải ${url.split('/').pop()}`, 0, total);
    if (!res.body) {
      const buf = await res.arrayBuffer();
      this._emitProgress('download', 'Đã tải xong', buf.byteLength, buf.byteLength);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      if (signal.aborted || token !== this._loadToken) {
        await reader.cancel().catch(() => {});
        throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      }
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      this._emitProgress('download', 'Đang tải', received, total);
    }
    const out = new Uint8Array(received);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out.buffer;
  }

  // ---- đọc File/Blob với % thật (FileReader) ----
  _readBlob(blob, signal) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onprogress = (e) => {
        if (e.lengthComputable) this._emitProgress('read', 'Đang đọc file', e.loaded, e.total);
      };
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Object.assign(new Error('Không đọc được file (FileReader lỗi).'), { code: 'read_error' }));
      reader.onabort = () => reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }));
      reader.readAsArrayBuffer(blob);
      const watch = setInterval(() => {
        if (signal.aborted && reader.readyState === FileReader.LOADING) {
          clearInterval(watch);
          reader.abort();
        } else if (reader.readyState === FileReader.DONE) clearInterval(watch);
      }, 100);
    });
  }

  // ---- parse bytes theo định dạng ----
  async _parseBytes(buf, name, ext) {
    if (ext === '.glb' || ext === '.gltf') {
      const res = await getGLTFLoader().parseAsync(buf, basePathOf(name));
      return { object: res.scene, animations: res.animations || [] };
    }
    if (ext === '.fbx') {
      // Đội MÀU 2026-12-07: như js/meshy-ultra.js — FBX có texture nhúng
      // trùng tên sẽ bị FBXLoader ghi đè blob (map màu thành ảnh normal ->
      // tím/xanh); đổi tên trùng TRƯỚC khi parse.
      const fixed = dedupeFbxEmbeddedFilenames(buf);
      const obj = new FBXLoader().parse(fixed.bytes, basePathOf(name));
      // Đội MÀU: như js/meshy-ultra.js — file exporter "Meshy Ultra Pro"
      // ghi UV không lật V -> flipY=false; file khác giữ mặc định.
      const creator = detectFbxCreator(buf);
      let flipYFixed = 0;
      if (creator && creator.includes('Meshy Ultra Pro')) flipYFixed = applyFbxTextureFlipY(obj, false);
      return { object: obj, animations: obj.animations || [], fbxFix: fixed, fbxCreator: creator, fbxFlipYFixed: flipYFixed };
    }
    if (ext === '.obj') {
      const text = new TextDecoder('utf-8').decode(buf);
      const obj = new OBJLoader().parse(text);
      return { object: obj, animations: [] };
    }
    throw Object.assign(new Error(`Định dạng không hỗ trợ: ${name}.`), { code: 'bad_format' });
  }

  // ---------------------------------------------------------- normalize + adopt
  _adoptModel(object, animations, meta) {
    const targetHeight = meta.targetHeight;
    const notes = [];
    // Đội MÀU 2026-12-07: ghi rõ khi đã đổi tên texture nhúng trùng trong FBX.
    if (meta.decodedFrom) notes.push(`Đã giải mã file .meshy "${meta.decodedFrom}" → GLB ${meta.fileName} bằng bộ giải mã Meshy (giữ nguyên skeleton/clip của file gốc).`);
    if (meta.fbxFix && Array.isArray(meta.fbxFix.renamed)) {
      for (const r of meta.fbxFix.renamed) {
        if (r.to) notes.push(`FBX: texture nhúng trùng tên "${r.from}" -> đổi thành "${r.to}" để không ghi đè nhau (map màu giữ đúng).`);
        else if (r.unresolved) notes.push(`FBX: texture nhúng trùng tên "${r.from}" không đổi được tên — map màu có thể sai (hiện tím/xanh).`);
      }
    }
    if (meta.fbxFlipYFixed) notes.push(`FBX: exporter "${meta.fbxCreator}" — đặt flipY=false cho ${meta.fbxFlipYFixed} texture (UV không lật V).`);

    // 1) Quay mặt +Z: đo thật từ xương Foot -> ToeBase (Mixamo).
    const facing = this._measureFacing(object);
    let faceAngleDeg = 0;
    if (facing) {
      // Góc hiện tại của hướng mặt so với +Z; xoay -góc để mặt hướng +Z.
      // Guard: góc không hữu hạn thì BỎ bước xoay, không bao giờ gán NaN
      // vào rotation (NaN sẽ lan sang toàn bộ matrixWorld + bounding box).
      const angle = Math.atan2(facing.dir[0], facing.dir[2]);
      if (Number.isFinite(angle)) {
        object.rotation.y = -angle + (meta.faceRotationY || 0);
        faceAngleDeg = (-angle * 180) / Math.PI;
      } else {
        notes.push('Đo được xương chân nhưng góc mặt không hữu hạn — giữ nguyên hướng gốc của file.');
      }
    } else if (meta.faceRotationY) {
      object.rotation.y = meta.faceRotationY;
    }
    if (!facing) notes.push('Không đo được hướng mặt (thiếu xương Foot/ToeBase) — giữ nguyên hướng gốc của file.');

    // 2) Scale theo chiều cao + chân chạm sàn y=0 + căn giữa x/z.
    object.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(object);
    const boxFinite = Number.isFinite(box.min.x) && Number.isFinite(box.min.y) && Number.isFinite(box.min.z)
      && Number.isFinite(box.max.x) && Number.isFinite(box.max.y) && Number.isFinite(box.max.z);
    let scaleFactor = 1;
    if (!box.isEmpty() && boxFinite) {
      const height = box.max.y - box.min.y;
      if (height > 1e-6 && targetHeight > 0) {
        scaleFactor = targetHeight / height;
        object.scale.multiplyScalar(scaleFactor);
        object.updateMatrixWorld(true);
        box = new THREE.Box3().setFromObject(object);
      } else {
        notes.push('Không đo được chiều cao (bounding box rỗng) — giữ nguyên scale gốc.');
      }
      object.position.x -= (box.min.x + box.max.x) / 2;
      object.position.z -= (box.min.z + box.max.z) / 2;
      object.position.y -= box.min.y; // chân chạm y=0
      object.updateMatrixWorld(true);
    } else {
      notes.push(box.isEmpty()
        ? 'Bounding box rỗng — model không có geometry đo được.'
        : 'Bounding box chứa giá trị không hữu hạn — giữ nguyên vị trí/scale gốc, không căn chân về y=0.');
    }

    // 3) Đổ bóng cho mesh.
    object.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });

    // 3b) Chống-đen (Đội ĐEN 2026-12-07): đảm bảo env + rim trước, rồi chuẩn
    // hóa metalness + guard vertexColors đen cho chính model vừa nạp.
    // (Model qua ultra đã được ultra sửa 1 lần; engine sửa lại là idempotent
    // — lần 2 không còn gì để đổi, chỉ ghi log khi thật sự đổi.)
    this.ensureEnvironment();
    this.ensureRimLight();
    const matFix = fixModelMaterials(object, { hasEnvironment: !!this._scene.environment });
    this._lastMaterialFix = matFix;
    if (!this._scene.environment) notes.push('Cảnh báo: không tạo được scene.environment — material kim loại đã bị hạ metalness về 0 để tránh đen.');
    for (const c of matFix.normalize.changed) notes.push(`Material chống-đen: ${c.mesh}/${c.material} — ${c.field} ${c.from}→${c.to} (${c.reason}).`);
    for (const f of matFix.vertexColors.fixed) notes.push(`Material chống-đen: ${f.mesh}/${f.material} — attribute color toàn ~0 (max ${f.maxComponent}) nên đã tắt vertexColors.`);
    for (const r of matFix.risks) notes.push(`⚠ Nguy cơ đen: ${r.mesh}/${r.material} — ${r.reason}.`);
    notes.push(formatMaterialFixReport(matFix));

    this._modelObject = object;
    this._modelRoot.add(object);
    this._clips = Array.isArray(animations) ? animations : [];
    this._mixer = new THREE.AnimationMixer(object);
    this._currentClip = null;
    this._currentAction = null;
    this._playing = false;

    // 4) SkeletonHelper (mặc định ẩn — bật bằng setSkeletonVisible(true)).
    this._skeletonHelper = null;
    let boneCount = 0;
    object.traverse((o) => { if (o.isBone) boneCount++; });
    if (boneCount > 0) {
      const helper = new THREE.SkeletonHelper(object);
      helper.name = 'MeshyEngine:SkeletonHelper';
      helper.visible = false;
      this._scene.add(helper);
      this._skeletonHelper = helper;
    }

    // 5) Inspect thật + frame camera.
    const info = this._inspect(object, {
      ...meta, scaleFactor, faceAngleDeg,
      facing: facing ? { method: 'toe-bones', angleDeg: +faceAngleDeg.toFixed(2) } : { method: 'unknown', angleDeg: null },
      notes,
    });
    this._modelInfo = info;
    this._frameCamera();
    // Đội MÀU 2026-12-07: kiểm texture sau nạp (bất đồng bộ) — thiếu thì
    // ghi vào info.notes + emit event để UI báo rõ tên texture/lý do.
    this._auditTexturesAsync(object);
    return info;
  }

  // Kiểm texture sau nạp (Đội MÀU): poll tối đa 12 s vì texture FBX tải
  // bất đồng bộ; đủ thì chỉ lưu kết quả, thiếu thì ghi notes + emit event.
  _auditTexturesAsync(object) {
    if (this._textureAuditTimer) { clearInterval(this._textureAuditTimer); this._textureAuditTimer = null; }
    const startedAt = Date.now();
    this._textureAuditTimer = setInterval(() => {
      let audit;
      try { audit = auditModelTextures(object); } catch (e) { clearInterval(this._textureAuditTimer); this._textureAuditTimer = null; return; }
      const done = audit.total === 0 || audit.okCount === audit.total;
      if (done || Date.now() - startedAt > 12000) {
        clearInterval(this._textureAuditTimer);
        this._textureAuditTimer = null;
        this._textureAudit = audit;
        if (this._modelInfo) {
          this._modelInfo.textureAudit = {
            total: audit.total, ok: audit.okCount,
            missing: audit.missing.map((m) => ({ mesh: m.mesh, material: m.material, slot: m.slot, src: m.src })),
            sharedMapNormal: audit.sharedMapNormal,
          };
          if (audit.missing.length) {
            for (const m of audit.missing) {
              this._modelInfo.notes.push(`Thiếu texture: ${m.mesh}/${m.material}/${m.slotLabel} (${m.slot}) — ${m.src === 'chưa có ảnh' ? 'không tải được ảnh (file ngoài không kèm theo, hoặc định dạng TGA/DDS/PSD không hỗ trợ)' : 'ảnh lỗi (' + m.src + ')'}.`);
            }
            console.warn('[MeshyEngine] Thiếu texture:', formatTextureAudit(audit));
            this._emit('event', { type: 'textures-missing', audit: this._modelInfo.textureAudit });
          }
        }
      }
    }, 500);
  }

  /** Kết quả kiểm texture lần nạp gần nhất (null khi chưa nạp/kiểm xong). */
  getTextureAudit() { return this._textureAudit || null; }

  // ---------------------------------------------------------- chống-đen (Đội ĐEN 2026-12-07)
  /** Bật scene.environment (PMREM RoomEnvironment) nếu scene chưa có — chạy
   * cho cả scene riêng lẫn scene nhận nuôi từ ultra. Idempotent. */
  ensureEnvironment() {
    if (!this._renderer || !this._scene) return { ok: false, reason: 'not_initialized' };
    if (this._scene.environment) return { ok: true, already: true };
    try {
      if (!this._pmrem) this._pmrem = new THREE.PMREMGenerator(this._renderer);
      this._scene.environment = this._pmrem.fromScene(new RoomEnvironment(this._renderer), 0.04).texture;
      this._envCreatedByEngine = true;
      return { ok: true, already: false };
    } catch (e) {
      console.warn('[MeshyEngine] Không tạo được scene.environment:', e);
      return { ok: false, reason: 'pmrem_failed', error: String(e && e.message ? e.message : e) };
    }
  }

  /** Đảm bảo có rim light tách nhân vật khỏi nền tối (như engine tạo riêng:
   * 0.8 từ (0,2,-3)). Nếu ultra đã có rim của nó thì không thêm đèn nữa. */
  ensureRimLight() {
    if (!this._scene) return { ok: false, reason: 'not_initialized' };
    let found = null;
    this._scene.traverse((o) => {
      if (o && o.isDirectionalLight && (o.name === 'MeshyEngine:RimLight' || o.name === 'MeshyUltra:RimLight')) found = o;
    });
    if (found) return { ok: true, already: true, name: found.name };
    const rim = new THREE.DirectionalLight(0xffffff, 0.8);
    rim.name = 'MeshyEngine:RimLight';
    rim.position.set(0, 2, -3);
    this._scene.add(rim);
    return { ok: true, already: false, name: rim.name };
  }

  /** Nguy cơ đen còn lại của model vừa nạp (để tab Material hiện ra UI). */
  getMaterialRisks() { return this._lastMaterialFix ? (this._lastMaterialFix.risks || []).slice() : []; }
  /** Report fixModelMaterials() lần nạp gần nhất. */
  getMaterialFix() { return this._lastMaterialFix; }

  /** Exposure hiện tại của renderer (ACESFilmic). */
  getExposure() { return this._renderer ? +this._renderer.toneMappingExposure.toFixed(2) : null; }
  /** Đặt exposure (kẹp 0.5–3) — dùng cho nút "Tăng sáng" / tự tăng sáng. */
  setExposure(v) {
    if (!this._renderer) return { ok: false, reason: 'not_initialized' };
    const val = Math.max(0.5, Math.min(3, Number(v) || 1));
    this._renderer.toneMappingExposure = val;
    this._brightnessSteps = Math.max(0, Math.round(Math.log(val) / Math.log(1.4)));
    return { ok: true, exposure: +val.toFixed(2), steps: this._brightnessSteps };
  }
  /** Tăng sáng 1 nấc (exposure x1.4, tối đa 2.6) — nút "🔆 Tăng sáng". */
  boostBrightness() {
    if (!this._renderer) return { ok: false, reason: 'not_initialized' };
    this._brightnessSteps = (this._brightnessSteps || 0) + 1;
    const exposure = Math.min(1.0 * Math.pow(1.4, this._brightnessSteps), 2.6);
    this._renderer.toneMappingExposure = +exposure.toFixed(2);
    return { ok: true, steps: this._brightnessSteps, exposure: this.getExposure() };
  }

  /** Đo độ sáng vùng nhân vật từ canvas engine (readPixels thật, hộp giữa
   * x 30–70%, y 5–95% như báo cáo chẩn đoán). Render 1 frame trước khi đo
   * nên số đo là frame hiện tại, không phải buffer cũ. */
  measureBrightness() {
    if (!this._renderer || !this._scene || !this._camera) return { ok: false, reason: 'not_initialized' };
    try {
      this._renderer.render(this._scene, this._camera);
      const gl = this._renderer.getContext();
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const x0 = Math.floor(w * 0.3), y0 = Math.floor(h * 0.05);
      const cw = Math.floor(w * 0.4), ch = Math.floor(h * 0.9);
      const pixels = new Uint8Array(cw * ch * 4);
      gl.readPixels(x0, y0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const stats = summarizePixels(pixels);
      const r = { ok: true, source: 'engine', exposure: this.getExposure(), ...stats };
      this._lastBrightness = r;
      return r;
    } catch (e) {
      return { ok: false, reason: 'read_failed', error: String(e && e.message ? e.message : e) };
    }
  }

  // Đo hướng mặt từ xương bàn chân -> ngón chân (trung bình 2 chân, mặt XZ).
  // Trả { dir: [x, y, z] } với y = 0 (quy ước 3 thành phần như THREE.Vector3),
  // hoặc null khi thiếu xương.
  // Lưu ý: tên xương so sánh sau chuẩn hóa (GLTFLoader bỏ ':' — xem normBoneName).
  _measureFacing(object) {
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

  // Đếm thật từ scene: verts/tris/nodes/bones/textures/clips/bbox.
  _inspect(object, meta) {
    let vertices = 0, triangles = 0, nodes = 0, bones = 0, meshes = 0, skinnedMeshes = 0;
    const boneNames = [];
    const textures = new Set();
    const textureNames = [];
    object.traverse((o) => {
      nodes++;
      if (o.isBone) { bones++; boneNames.push(o.name); }
      if (o.isMesh || o.isSkinnedMesh) {
        meshes++;
        if (o.isSkinnedMesh) skinnedMeshes++;
        const pos = o.geometry?.attributes?.position;
        if (pos) vertices += pos.count;
        const idx = o.geometry?.index;
        if (idx) triangles += idx.count / 3;
        else if (pos) triangles += pos.count / 3;
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) {
          for (const v of Object.values(m || {})) {
            if (v && v.isTexture && !textures.has(v)) {
              textures.add(v);
              textureNames.push(v.name || v.image?.src?.split('/').pop() || '(không tên)');
            }
          }
        }
      }
    });
    const box = new THREE.Box3().setFromObject(object);
    const size = box.isEmpty() ? [0, 0, 0] : box.getSize(new THREE.Vector3()).toArray();
    const info = {
      fileName: meta.fileName,
      format: meta.format,
      source: meta.source,
      bytes: meta.bytes,
      vertices,
      triangles: Math.round(triangles),
      meshes,
      skinnedMeshes,
      nodes,
      bones,
      boneNames,
      textures: textures.size,
      textureNames,
      clips: this._clips.map((c) => ({ name: c.name, duration: +c.duration.toFixed(3) })),
      heightM: +(size[1] || 0).toFixed(4),
      sizeM: size.map((v) => +v.toFixed(4)),
      scaleFactor: +meta.scaleFactor.toFixed(4),
      facing: meta.facing,
      notes: meta.notes,
    };
    if (meta.format === 'OBJ') {
      info.notes.push('OBJ load không kèm MTL — model có thể thiếu texture (OBJLoader chỉ đọc geometry).');
    }
    return info;
  }

  /** Đo lại model đang load (không cần load lại). Trả null khi chưa có model. */
  inspect() {
    if (!this._modelObject) return null;
    const meta = {
      fileName: this._modelInfo?.fileName, format: this._modelInfo?.format,
      source: this._modelInfo?.source, bytes: this._modelInfo?.bytes,
      scaleFactor: this._modelInfo?.scaleFactor ?? 1,
      facing: this._modelInfo?.facing ?? { method: 'unknown', angleDeg: null },
      notes: this._modelInfo?.notes ?? [],
    };
    const info = this._inspect(this._modelObject, meta);
    this._modelInfo = info;
    return info;
  }

  // ---------------------------------------------------------- camera
  // Box3 hợp của mọi model đang hiển thị: _modelRoot (engine load) + charGroup
  // của MeshyUltra (sửa 2026-12-06, P0). Engine nhận nuôi scene ultra nhưng
  // _modelRoot của nó TRỐNG với model ultra load — đo chỉ _modelRoot thì ra
  // bbox rỗng, camera về khung mặc định 1,7 m và không cứu được model 170 m.
  // Trả null khi chưa có model đo được.
  _measureBox() {
    const box = new THREE.Box3();
    let found = false;
    const add = (obj) => {
      if (!obj || !obj.children || !obj.children.length) return;
      const b = new THREE.Box3().setFromObject(obj);
      if (!b.isEmpty()) { box.union(b); found = true; }
    };
    add(this._modelRoot);
    try {
      if (typeof window !== 'undefined' && window.MeshyUltra && window.MeshyUltra.model) {
        add(window.MeshyUltra.model);
      }
    } catch (e) { /* không có ultra — chỉ đo _modelRoot */ }
    return found ? box : null;
  }

  // Frame camera theo 1 object cụ thể (sửa 2026-12-06, P0): ultra gọi sau mỗi
  // lần adoptModel thành công — frameOn(charGroup). Không có object thì đo
  // hợp _measureBox(). Trả { ok, size } hoặc { ok:false, reason }.
  frameOn(object) {
    if (!this._camera || !this._controls) return { ok: false, reason: 'not_initialized' };
    let box = null;
    if (object) {
      const b = new THREE.Box3().setFromObject(object);
      if (!b.isEmpty()) box = b;
    }
    if (!box) box = this._measureBox();
    if (!box) return { ok: false, reason: 'no_model' };
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const s = Math.max(size.x, size.y, size.z, 0.2);
    this._controls.target.set(c.x, c.y, c.z);
    this._camera.position.set(c.x + s * 0.9, c.y + s * 0.7, c.z + s * 1.4);
    // far ≥ 10× kích thước model — model chưa chuẩn hóa vẫn nằm trong tầm nhìn.
    this._camera.far = Math.max(100, s * 10);
    this._camera.updateProjectionMatrix();
    this._controls.minDistance = s * 0.25;
    this._controls.maxDistance = s * 8;
    this._controls.update();
    this._camera.updateMatrixWorld();
    return { ok: true, size: [+size.x.toFixed(4), +size.y.toFixed(4), +size.z.toFixed(4)] };
  }

  _frameCamera() {
    if (!this._modelRoot || !this._camera || !this._controls) return;
    const box = this._measureBox();
    if (!box) return;
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const s = Math.max(size.x, size.y, size.z, 0.2);
    this._controls.target.set(c.x, c.y, c.z);
    this._camera.position.set(c.x + s * 0.9, c.y + s * 0.7, c.z + s * 1.4);
    this._camera.far = Math.max(100, s * 10);
    this._camera.updateProjectionMatrix();
    this._controls.minDistance = s * 0.25;
    this._controls.maxDistance = s * 8;
    this._controls.update();
  }

  /**
   * Đặt góc camera theo tên: front | back | left | right | top | persp | iso.
   * Hoặc truyền { position: [x,y,z], target: [x,y,z] }.
   * Đo hợp _modelRoot + charGroup ultra (sửa 2026-12-06, P0) — trước đây chỉ
   * đo _modelRoot trống nên về khung mặc định 1,7 m với model ultra load.
   */
  setCameraView(view) {
    if (!this._camera || !this._controls) {
      return { ok: false, reason: 'not_initialized' };
    }
    const box = this._measureBox();
    const center = box ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0.85, 0);
    const size = box ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(1, 1.7, 1);
    const s = Math.max(size.x, size.y, size.z, 0.2);
    const d = s * 1.6;
    const dirs = {
      front: [0, 0.35, 1],
      back: [0, 0.35, -1],
      left: [-1, 0.35, 0],
      right: [1, 0.35, 0],
      top: [0, 1, 0.001],
      persp: [0.9, 0.7, 1.4],
      iso: [0.9, 0.7, 1.4], // nút "3D" ở toolbar — trước đây trả bad_view
    };
    if (view && typeof view === 'object' && Array.isArray(view.position)) {
      this._camera.position.set(...view.position);
      if (Array.isArray(view.target)) this._controls.target.set(...view.target);
      else this._controls.target.copy(center);
    } else if (dirs[view]) {
      const dir = dirs[view];
      const len = Math.hypot(...dir);
      this._camera.position.set(
        center.x + (dir[0] / len) * d,
        center.y + (dir[1] / len) * d,
        center.z + (dir[2] / len) * d,
      );
      this._controls.target.copy(center);
    } else {
      return { ok: false, reason: 'bad_view', views: Object.keys(dirs) };
    }
    // far ≥ 10× kích thước model (sửa 2026-12-06, P0) — như _frameCamera/frameOn.
    this._camera.far = Math.max(100, s * 10);
    this._camera.updateProjectionMatrix();
    this._controls.update();
    // Cập nhật ngay matrixWorld để pick()/raycast trong cùng task (khi chưa
    // có frame render mới — vd GPU phần mềm chạy ~1 fps) vẫn dùng đúng pose.
    this._camera.updateMatrixWorld();
    return { ok: true, view: typeof view === 'string' ? view : 'custom' };
  }

  // ---------------------------------------------------------- playback
  /**
   * Phát clip theo tên (crossfade 0,25s). Clip không có → trả lỗi + danh sách clip thật.
   * @param {string} name
   * @param {Object} [options] { loop=true, fade=0.25 }
   */
  playClip(name, options = {}) {
    if (!this._modelInfo) {
      return { ok: false, reason: 'no_model', error: new Error('Chưa có model — loadModel() trước.') };
    }
    const clip = this._clips.find((c) => c.name === name);
    if (!clip) {
      return {
        ok: false, reason: 'clip_not_found',
        available: this.clipNames,
        error: new Error(`Không có clip "${name}" (đang có: ${this.clipNames.join(', ') || 'không có clip nào'}).`),
      };
    }
    if (!this._mixer) this._mixer = new THREE.AnimationMixer(this._modelObject);
    const action = this._mixer.clipAction(clip);
    const fade = options.fade ?? 0.25;
    if (this._currentAction && this._currentAction !== action) this._currentAction.fadeOut(fade);
    this._currentAction = action;
    action.reset().fadeIn(fade);
    action.setLoop(options.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    action.play();
    action.paused = false;
    this._currentClip = clip.name;
    this._playing = true;
    this._emit('clip', { type: 'play', name: clip.name, duration: clip.duration });
    return { ok: true, name: clip.name, duration: clip.duration };
  }

  pause() {
    if (!this._currentAction) return { ok: false, reason: 'no_clip' };
    this._currentAction.paused = true;
    this._playing = false;
    return { ok: true, name: this._currentClip };
  }

  resume() {
    if (!this._currentAction) {
      if (this._clips.length) return this.playClip(this._clips[0].name);
      return { ok: false, reason: 'no_clip' };
    }
    this._currentAction.paused = false;
    this._playing = true;
    return { ok: true, name: this._currentClip };
  }

  /** Dừng phát, trả mixer về frame đầu. */
  stop() {
    if (this._currentAction) { this._currentAction.stop(); this._currentAction = null; }
    if (this._mixer) this._mixer.stopAllAction();
    this._playing = false;
    this._currentClip = null;
    this._emit('clip', { type: 'stop' });
    return { ok: true };
  }

  // ---------------------------------------------------------- hiển thị
  /** Bật/tắt wireframe trên toàn bộ material của model đang load. */
  setWireframe(on) {
    if (!this._modelObject) return { ok: false, reason: 'no_model', applied: 0 };
    let applied = 0;
    this._modelObject.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if ('wireframe' in m) { m.wireframe = !!on; applied++; }
      }
    });
    this._wireframe = !!on;
    return { ok: true, wireframe: this._wireframe, applied };
  }

  /** Bật/tắt SkeletonHelper (xương). Không có skeleton → báo rõ. */
  setSkeletonVisible(on) {
    if (!this._skeletonHelper) {
      return { ok: false, reason: 'no_skeleton', visible: false, bones: this._modelInfo?.bones ?? 0 };
    }
    this._skeletonHelper.visible = !!on;
    return { ok: true, visible: this._skeletonHelper.visible, bones: this._modelInfo?.bones ?? 0 };
  }

  /** Bật/tắt lưới sàn (GridHelper). Scene riêng của engine thì dùng
   * this._grid; scene nhận nuôi từ ultra thì tìm GridHelper trong scene. */
  setGridVisible(on) {
    let grid = this._grid || null;
    if (!grid && this._scene) {
      this._scene.traverse((o) => { if (!grid && o && o.type === 'GridHelper') grid = o; });
      this._grid = grid;
    }
    if (!grid) return { ok: false, reason: 'no_grid', visible: false };
    grid.visible = !!on;
    return { ok: true, visible: grid.visible };
  }

  /** Bật/tắt tô màu weight — engine CHƯA hỗ trợ (chỉ MeshyUltra có
   * setWeightVisible). Trả ok:false để toolbar/recorder rơi xuống ultra
   * thay vì báo đã áp mà không làm gì. */
  setWeightVisible(on) {
    return { ok: false, reason: 'not_supported', visible: false, message: 'Engine chưa hỗ trợ tô màu weight — dùng MeshyUltra.setWeightVisible.' };
  }

  // ---------------------------------------------------------- chọn (raycast)
  /**
   * Chọn mesh/bone tại tọa độ client (px trên màn hình).
   * Trả { ok, hit, objectName, objectType, point, distance, bone } —
   * bone = tên xương gần điểm chạm nhất (chỉ khi mesh có skeleton).
   */
  pick(clientX, clientY) {
    if (!this._renderer || !this._camera || !this._modelObject) {
      return { ok: false, reason: 'no_model', hit: false };
    }
    const rect = this._renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { ok: false, reason: 'no_viewport', hit: false };
    // matrixWorld của camera có thể cũ nếu chưa có frame render mới kể từ
    // lần đổi camera gần nhất — cập nhật ngay trước khi raycast.
    this._camera.updateMatrixWorld();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this._raycaster.setFromCamera(ndc, this._camera);
    const hits = this._raycaster.intersectObject(this._modelObject, true);
    if (!hits.length) {
      const res = { ok: true, hit: false, objectName: null, objectType: null, point: null, distance: null, bone: null };
      this._emit('select', res);
      return res;
    }
    const h = hits[0];
    const obj = h.object;
    // Xương gần điểm chạm nhất (nếu mesh có skeleton).
    let bone = null;
    let boneDistance = null;
    if (obj.isSkinnedMesh && obj.skeleton) {
      const p = h.point;
      let best = Infinity;
      const v = new THREE.Vector3();
      for (const b of obj.skeleton.bones) {
        b.getWorldPosition(v);
        const d = v.distanceTo(p);
        if (d < best) { best = d; bone = b.name; }
      }
      boneDistance = +best.toFixed(4);
    }
    const res = {
      ok: true, hit: true,
      objectName: obj.name || '(không tên)',
      objectType: obj.isSkinnedMesh ? 'SkinnedMesh' : (obj.isMesh ? 'Mesh' : obj.type),
      point: [+h.point.x.toFixed(4), +h.point.y.toFixed(4), +h.point.z.toFixed(4)],
      distance: +h.distance.toFixed(4),
      bone, boneDistance,
    };
    this._emit('select', res);
    return res;
  }

  // ---------------------------------------------------------- thống kê thật
  /**
   * Thống kê thật: FPS đo từ rAF + renderer.info (draw calls/tris/verts
   * của frame vừa render) + info model đã inspect. Chưa load model thì
   * model = null (không bịa số).
   */
  getStats() {
    const info = this._renderer?.info;
    const render = info?.render || {};
    const memory = info?.memory || {};
    return {
      fps: Math.round(this._fps * 10) / 10,
      drawCalls: render.calls ?? null,
      triangles: render.triangles ?? null,
      geometries: memory.geometries ?? null,
      textures: memory.textures ?? null,
      lines: render.lines ?? null,
      points: render.points ?? null,
      playing: this._playing,
      currentClip: this._currentClip,
      clipTime: this._currentAction ? +this._currentAction.time.toFixed(3) : null,
      model: this._modelInfo,
      // Chống-đen (Đội ĐEN 2026-12-07): đo thật từ scene/renderer hiện tại.
      environment: !!this._scene?.environment,
      exposure: this.getExposure(),
      brightnessSteps: this._brightnessSteps,
      brightness: this._lastBrightness,
      materialFix: this._lastMaterialFix ? {
        changed: this._lastMaterialFix.normalize.changed.length,
        vertexColorsFixed: this._lastMaterialFix.vertexColors.fixed.length,
        risks: this._lastMaterialFix.risks.length,
        hasEnvironment: this._lastMaterialFix.hasEnvironment,
      } : null,
      // File .meshy đã giải mã (Đội .MESHY 2026-12-07).
      decodedGlb: this._decodedGlb
        ? { fileName: this._decodedGlb.fileName, sourceFileName: this._decodedGlb.sourceFileName, bytes: this._decodedGlb.bytes?.byteLength ?? null }
        : null,
    };
  }

  // GLB đã giải mã từ lần load .meshy gần nhất (để nút tải GLB/FBX dùng) —
  // null nếu chưa giải mã file nào. Trả bản sao info, không lộ bytes gốc.
  getDecodedGlb() {
    if (!this._decodedGlb) return null;
    return { fileName: this._decodedGlb.fileName, sourceFileName: this._decodedGlb.sourceFileName, bytes: this._decodedGlb.bytes?.byteLength ?? null };
  }

  // ---------------------------------------------------------- dọn model
  _clearModel() {
    this.stop();
    this._decodedGlb = null; // xóa GLB đã giải mã cùng model (Đội .MESHY)
    if (this._textureAuditTimer) { clearInterval(this._textureAuditTimer); this._textureAuditTimer = null; }
    this._textureAudit = null;
    if (this._mixer && this._modelObject) {
      try { this._mixer.uncacheRoot(this._modelObject); } catch (e) { /* mixer cũ */ }
      this._mixer = null;
    }
    if (this._skeletonHelper) {
      this._scene.remove(this._skeletonHelper);
      try { this._skeletonHelper.dispose?.(); } catch (e) { /* helper cũ */ }
      this._skeletonHelper = null;
    }
    if (this._modelRoot) {
      while (this._modelRoot.children.length) {
        const o = this._modelRoot.children.pop();
        o.traverse((n) => {
          if (n.geometry) n.geometry.dispose?.();
          if (n.material) {
            const mats = Array.isArray(n.material) ? n.material : [n.material];
            for (const m of mats) {
              for (const v of Object.values(m)) {
                if (v && v.isTexture) v.dispose?.();
              }
              m.dispose?.();
            }
          }
        });
      }
    }
    this._modelObject = null;
    this._modelInfo = null;
    this._clips = [];
    this._currentClip = null;
    this._currentAction = null;
    this._wireframe = false;
  }

  // ---------------------------------------------------------- dispose
  /** Dọn toàn bộ: dừng loop, hủy observer/listener, dispose renderer + model. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._loadAbort?.abort();
    cancelAnimationFrame(this._rafId);
    this._clearModel();
    if (this._resizeObserver) { this._resizeObserver.disconnect(); this._resizeObserver = null; }
    if (this._onWindowResize) window.removeEventListener('resize', this._onWindowResize);
    if (this._controls) { this._controls.dispose(); this._controls = null; }
    if (this._pmrem) { this._pmrem.dispose(); this._pmrem = null; }
    if (this._scene) {
      if (!this._adoptedUltraScene) {
        // Scene riêng của engine: dọn geometry/material/environment.
        // Scene nhận nuôi từ ultra thì KHÔNG dọn ở đây — scene đó của ultra,
        // dispose engine không được phá model ultra đang giữ.
        this._scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose?.();
          if (o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) m.dispose?.();
          }
        });
        if (this._scene.environment) this._scene.environment.dispose?.();
      } else if (this._modelRoot && this._modelRoot.parent === this._scene) {
        this._scene.remove(this._modelRoot);
        // Env do engine tạo trên scene nhận nuôi thì engine dọn (texture của
        // nó); env của ultra (nếu có) thì không đụng.
        if (this._envCreatedByEngine && this._scene.environment) {
          this._scene.environment.dispose?.();
          this._scene.environment = null;
          this._envCreatedByEngine = false;
        }
      }
      this._scene = null;
    }
    if (this._renderer) {
      this._renderer.dispose();
      if (this._ownCanvas && this._canvas?.parentElement) this._canvas.parentElement.removeChild(this._canvas);
      this._renderer = null;
    }
    this._canvas = null;
    this._container = null;
    this._listeners.clear();
    this._initialized = false;
  }
}

export default MeshyEngine;

// P2a (sửa 2026-12-06): gán singleton lên window để boot trang
// (tools/meshy.html tryInitEngine) dùng được ngay — trước đây file chỉ
// `export class` nên window.MeshyEngine là undefined, boot chờ 12 lần
// (~6 s) rồi fallback về MeshyUltra, mọi nút engine đều chết.
// window.MeshyEngine là 1 INSTANCE (có init/loadModel/playClip/getStats/
// setCameraView/... dạng method) — đúng dạng boot gọi
// (window.MeshyEngine.init({canvas, container})). Class vẫn expose qua
// window.MeshyEngineClass cho chỗ nào cần `new` riêng.
// Singleton tạo ở top-level module: constructor không chạm DOM nên an toàn;
// init() thật chỉ chạy khi boot gọi (lúc đó ultra scene đã sẵn để nhận nuôi).
if (typeof window !== 'undefined') {
  window.MeshyEngine = new MeshyEngine();
  window.MeshyEngineClass = MeshyEngine;
}
