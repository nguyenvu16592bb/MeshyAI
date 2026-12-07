// meshy-meshy-decode.js — Giải mã file .meshy (Meshy) trong trình duyệt.
// ES module, text-only, KHÔNG import three.
//
// NGUỒN: công thức + cách dùng lấy từ ~/workspace/ngua1/decode.mjs và
// ~/workspace/ngua1/meshy-decoder/chrome-extension/sandbox.js (loader WASM
// chính chủ của Meshy: signature FNV-1a 64-bit -> authorize() ->
// processMeshyFile() -> GLB thật mở đầu 'glTF').
//
// TÌNH TRẠNG CDN — ĐÃ ĐO THẬT (đội dò CDN, 2026-12-07):
// www.meshy.ai KHÔNG gửi header CORS cho cả mesh_loader.js lẫn .wasm —
// fetch/dynamic import cross-origin từ GitHub Pages đều FAIL 'Failed to
// fetch', preflight OPTIONS 405; mirror cdn.meshy.ai / assets.meshy.ai đều
// 403. Mọi đường vòng đều chết ở CORS (kể cả fetch JS dạng text rồi
// blob-import — wasm qua locateFile vẫn bị chặn — và instantiate tay:
// wasm cần 68 import Emscripten minified, không khả thi).
// Positive control same-origin thì PASS hoàn toàn: authorize true, decode
// nguaf1 ra GLB 1.775.884 B khớp 100% file Node (SHA-256 khớp), tổng ~1,4 s.
//
// TỰ HOST — ĐÃ LÀM (đội tự-host, 2026-12-07): loader đã có TRONG REPO,
// cùng thư mục js/ với file này, dạng text (giữ quy tắc chỉ đẩy text,
// KHÔNG có file .wasm nhị phân nào):
//   - js/meshy-loader.js (88.792 B): mesh_loader.js gốc của Meshy, giữ
//     nguyên code (chỉ thêm header ghi nguồn); export default Module.
//   - js/meshy-loader-wasm.b64.js (664.128 B): mesh_loader.wasm
//     (490.787 B, md5 176d012b00b9a1d5f962dedafdd6d7e3) encode base64.
//   Cách nạp wasm: decode base64 -> Uint8Array -> Module({ wasmBinary })
//   (đã đọc code loader: Module["wasmBinary"] được đọc vào biến wasmBinary;
//   instantiateAsync bỏ qua instantiateStreaming khi có binary;
//   getBinarySync trả thẳng wasmBinary — KHÔNG fetch mesh_loader.wasm nữa).
// Vì vậy nguồn loader MẶC ĐỊNH là 'same-origin' và chạy được trên GitHub
// Pages. CDN chỉ còn làm fallback chẩn đoán trong 'auto' (CDN đã đo thật
// là luôn fail CORS — giữ lại để khi file tự host thiếu, trang vẫn báo
// đúng mã CORS_BLOCKED + hướng giải mã local, thay vì lỗi chung chung).
// Ghi đè nhanh khi kiểm thử: ?meshy-loader=cdn|same-origin|auto trên URL.
//
// GIẤY PHÉP — ĐỌC KỸ (xem thêm đầu js/meshy-loader.js + README.md):
// loader là code của Meshy, KHÔNG phải code repo này. Chỉ dùng để giải mã
// model do CHÍNH USER tạo trên Meshy; trang chỉ giải mã trong trình duyệt
// của user, không gửi file đi đâu, không lưu gì lên server. Meshy không
// công bố giấy phép cho phép tự host/redistribute loader — việc tự host
// có thể vi phạm điều khoản của Meshy (tồn đọng, user đã biết khi quyết
// làm vòng này). Nếu Meshy yêu cầu gỡ: xóa js/meshy-loader*.js + trả
// MESHY_DECODE_CONFIG.loaderSource về 'cdn' là xong.
//
// Lỗi phân loại bằng mã (xem MESHY_ERROR_MESSAGES + describeMeshyError):
// CORS_BLOCKED, CDN_LOAD_FAILED, LOCAL_LOADER_MISSING, WASM_LOAD_FAILED,
// AUTH_FAILED, NOT_MESHY, DECODE_FAILED, INVALID_GLB_OUTPUT, ABORTED.

export const MESHY_CDN_BASE = 'https://www.meshy.ai/pt-BR/resource/decrypt/';
export const MESHY_CDN_LOADER_URL = `${MESHY_CDN_BASE}mesh_loader.js`;
export const MESHY_HOSTNAME = 'www.meshy.ai';
export const MESHY_MAGIC = 'MESHY.AI';
export const MESHY_MAGIC_BYTES = [0x4d, 0x45, 0x53, 0x48, 0x59, 0x2e, 0x41, 0x49]; // 'MESHY.AI'
// Loader tự host trong repo (đội tự-host 2026-12-07): file JS của Meshy +
// wasm nhúng base64 — cùng thư mục js/ với file này, KHÔNG cần thư mục
// vendor riêng, KHÔNG cần file .wasm nhị phân (xem ghi chú đầu file).
export const MESHY_LOCAL_LOADER = 'meshy-loader.js';
export const MESHY_LOCAL_WASM_B64 = 'meshy-loader-wasm.b64.js';

// ---------------------------------------------------------------------------
// CẤU HÌNH — ĐỔI 1 HẰNG NÀY ĐỂ CHỌN NGUỒN LOADER (không sửa logic giải mã).
// ---------------------------------------------------------------------------
export const MESHY_DECODE_CONFIG = {
  // 'same-origin' là mặc định: loader tự host trong repo (js/meshy-loader.js
  // + wasm base64) — chạy được trên GitHub Pages, không chạm CDN.
  // 'auto': thử same-origin TRƯỚC, CDN chỉ làm fallback chẩn đoán (CDN đã
  // đo thật là luôn fail CORS — xem ghi chú đầu file).
  // 'cdn': chỉ thử https://www.meshy.ai/pt-BR/resource/decrypt/ (HIỆN BỊ
  // CORS CHẶN — fail sẽ báo đúng mã CORS_BLOCKED + hướng xử lý).
  loaderSource: 'same-origin', // 'same-origin' | 'auto' | 'cdn'
  cdnBase: MESHY_CDN_BASE,
  localLoader: MESHY_LOCAL_LOADER,
  localWasmB64: MESHY_LOCAL_WASM_B64,
};

export const MESHY_LOADER_SOURCES = ['auto', 'cdn', 'same-origin'];

// ---------------------------------------------------------------------------
// Lỗi phân loại
// ---------------------------------------------------------------------------
export class MeshyDecodeError extends Error {
  constructor(code, message, cause = null) {
    super(message);
    this.name = 'MeshyDecodeError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

// title: câu hiện cho user. remedy: hướng xử lý cụ thể.
export const MESHY_ERROR_MESSAGES = {
  CORS_BLOCKED: {
    title: 'Không tải được bộ giải mã từ meshy.ai — trình duyệt chặn (CORS).',
    remedy: 'Máy chủ meshy.ai không gửi header CORS nên trang GitHub Pages không tải được mesh_loader.js/.wasm (đã đo thật 2026-12-07: fetch/dynamic import đều "Failed to fetch", preflight OPTIONS 405). Trang đã tự host loader trong repo (js/meshy-loader.js + wasm base64) nên bình thường không chạm CDN — lỗi này nghĩa là trang đã rơi về CDN vì file tự host thiếu/hỏng: kiểm tra 2 file loader còn trong repo không, rồi tải lại trang; nếu vẫn lỗi, giải mã local bằng script Node ~/workspace/ngua1/decode.mjs.',
  },
  CDN_LOAD_FAILED: {
    title: 'Không tải được bộ giải mã từ CDN meshy.ai.',
    remedy: 'Kiểm tra mạng rồi bấm tải lại; nếu meshy.ai đang lỗi, giải mã local bằng script Node ~/workspace/ngua1/decode.mjs.',
  },
  LOCAL_LOADER_MISSING: {
    title: 'Chưa có file loader same-origin trên máy chủ này.',
    remedy: 'File js/meshy-loader.js (loader của Meshy) hoặc js/meshy-loader-wasm.b64.js (wasm dạng base64) thiếu trên máy chủ — kiểm tra 2 file còn trong repo/deploy không rồi tải lại trang; hoặc giải mã local bằng script Node ~/workspace/ngua1/decode.mjs.',
  },
  WASM_LOAD_FAILED: {
    title: 'Không tải được wasm của bộ giải mã.',
    remedy: 'Wasm nằm trong js/meshy-loader-wasm.b64.js dạng base64 (không còn file mesh_loader.wasm riêng) — kiểm tra file đó còn đủ trong repo/deploy không rồi tải lại trang. Nếu đang dùng CDN thì đây cũng là lỗi CORS (wasm bị chặn như file JS) — xem mã CORS_BLOCKED.',
  },
  AUTH_FAILED: {
    title: 'Bộ giải mã từ chối xác thực (authorize thất bại).',
    remedy: 'Thử tải lại trang rồi giải mã lại; nếu vẫn lỗi, giải mã local bằng script Node ~/workspace/ngua1/decode.mjs.',
  },
  NOT_MESHY: {
    title: 'File này không phải file mã hóa .meshy (thiếu magic "MESHY.AI").',
    remedy: 'File GLB thường thì trang nạp thẳng không cần giải mã — thử upload lại; nếu file tải từ Meshy mà báo lỗi này, tải lại file từ Meshy hoặc giải mã local bằng script Node ~/workspace/ngua1/decode.mjs.',
  },
  DECODE_FAILED: {
    title: 'Bộ giải mã không giải được file này.',
    remedy: 'File có thể không phải do Meshy mã hóa, hoặc đã hỏng — tải lại file gốc từ Meshy rồi thử lại; nếu vẫn lỗi, giải mã local bằng script Node ~/workspace/ngua1/decode.mjs để xem lỗi chi tiết.',
  },
  INVALID_GLB_OUTPUT: {
    title: 'Bộ giải mã trả về dữ liệu không phải GLB hợp lệ.',
    remedy: 'File gốc có thể hỏng — tải lại file từ Meshy rồi thử lại; nếu vẫn lỗi, báo lại cho đội kiểm kèm tên file.',
  },
  ABORTED: {
    title: 'Đã hủy giải mã.',
    remedy: 'Bấm upload lại để giải mã từ đầu.',
  },
};

export function describeMeshyError(err) {
  const code = err && typeof err.code === 'string' && MESHY_ERROR_MESSAGES[err.code]
    ? err.code
    : 'DECODE_FAILED';
  const info = MESHY_ERROR_MESSAGES[code];
  const detail = err && err.message ? String(err.message) : '';
  return {
    code,
    title: info.title,
    remedy: info.remedy,
    message: detail && detail !== info.title ? `${info.title} (${detail})` : info.title,
  };
}

// ---------------------------------------------------------------------------
// Hàm pure
// ---------------------------------------------------------------------------
// Chữ ký authorize — y hệt ~/workspace/ngua1/decode.mjs: FNV-1a 64-bit,
// hash khởi 14695981039346656037n, prime 1099511628211n, mix
// 'Meshy_Crypto_Key' rồi mix `${hostname}:${timestamp}`, rồi 3 vòng
// xor-shift 33n + multiply 0xff51afd7ed558ccd / 0xc4ceb9fe1a85ec53,
// trả hex 16 ký tự padStart.
export function signature(hostname, timestamp) {
  let hash = BigInt('14695981039346656037');
  const prime = BigInt('1099511628211');
  const mask = BigInt('0xFFFFFFFFFFFFFFFF');
  function mix(text) {
    for (let i = 0; i < text.length; i++) {
      hash ^= BigInt(text.charCodeAt(i));
      hash = (hash * prime) & mask;
    }
  }
  mix('Meshy_Crypto_Key');
  mix(`${hostname}:${timestamp}`);
  hash ^= hash >> 33n;
  hash = (hash * BigInt('0xff51afd7ed558ccd')) & mask;
  hash ^= hash >> 33n;
  hash = (hash * BigInt('0xc4ceb9fe1a85ec53')) & mask;
  hash ^= hash >> 33n;
  return hash.toString(16).padStart(16, '0');
}

function toUint8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (bytes && typeof bytes.byteLength === 'number' && bytes.buffer instanceof ArrayBuffer) {
    return new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength);
  }
  return null;
}

// 8 byte đầu có phải magic 'MESHY.AI' không. Đuôi file không đáng tin
// (.glb/.meshy đều nhận) — chỉ magic mới quyết định.
export function isMeshyFile(bytes) {
  const b = toUint8(bytes);
  if (!b || b.length < 8) return false;
  for (let i = 0; i < 8; i++) if (b[i] !== MESHY_MAGIC_BYTES[i]) return false;
  return true;
}

export function isGlb(bytes) {
  const b = toUint8(bytes);
  if (!b || b.length < 4) return false;
  return b[0] === 0x67 && b[1] === 0x6c && b[2] === 0x54 && b[3] === 0x46; // 'glTF'
}

// Kiểm GLB thật: magic 'glTF' + version 2 + đủ dài + chunk JSON đầu tiên
// parse được + có chunk BIN. Trả { ok, reason?, version, totalLength,
// jsonLength, hasBin, json? } — reason là mã ngắn để test/log, không phải
// câu hiện cho user.
export function validateGlb(bytes) {
  const b = toUint8(bytes);
  if (!b) return { ok: false, reason: 'not_bytes' };
  if (b.length < 12) return { ok: false, reason: 'too_short' };
  if (!isGlb(b)) return { ok: false, reason: 'bad_magic' };
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const version = view.getUint32(4, true);
  if (version !== 2) return { ok: false, reason: 'bad_version', version };
  const totalLength = view.getUint32(8, true);
  if (totalLength < 12 || totalLength > b.length) {
    return { ok: false, reason: 'truncated', version, totalLength };
  }
  if (totalLength < 20) return { ok: false, reason: 'missing_json', version, totalLength };
  const jsonLength = view.getUint32(12, true);
  const jsonType = String.fromCharCode(b[16], b[17], b[18], b[19]);
  if (jsonType !== 'JSON') return { ok: false, reason: 'missing_json', version, totalLength };
  if (20 + jsonLength > totalLength) return { ok: false, reason: 'truncated', version, totalLength, jsonLength };
  let json = null;
  try {
    json = JSON.parse(new TextDecoder().decode(b.slice(20, 20 + jsonLength)));
  } catch (e) {
    return { ok: false, reason: 'bad_json', version, totalLength, jsonLength };
  }
  // Chunk BIN (chunk thứ 2, type 'BIN\0').
  let hasBin = false;
  const binOff = 20 + jsonLength;
  if (binOff + 8 <= totalLength) {
    const binType = String.fromCharCode(b[binOff + 4], b[binOff + 5], b[binOff + 6], b[binOff + 7]);
    if (binType === 'BIN\0') hasBin = true;
  }
  if (!hasBin) return { ok: false, reason: 'missing_bin', version, totalLength, jsonLength, json };
  return { ok: true, version, totalLength, jsonLength, hasBin, json };
}

// Tên file GLB đã giải mã: tên gốc + '_decoded.glb'
// ('nguaf1.glb' -> 'nguaf1_decoded.glb', 'model.meshy' -> 'model_decoded.glb').
export function decodedFileName(sourceName) {
  const base = String(sourceName || 'model').replace(/\.[^.]+$/, '') || 'model';
  return `${base}_decoded.glb`;
}

// ---------------------------------------------------------------------------
// Nguồn loader
// ---------------------------------------------------------------------------
export function resolveMeshyLoaderSource(explicit) {
  if (explicit && MESHY_LOADER_SOURCES.includes(explicit)) return explicit;
  try {
    if (typeof location !== 'undefined' && location.search) {
      const q = new URLSearchParams(location.search).get('meshy-loader');
      if (q && MESHY_LOADER_SOURCES.includes(q)) return q;
    }
  } catch (e) { /* không có location — dùng cấu hình */ }
  const cfg = MESHY_DECODE_CONFIG.loaderSource;
  return MESHY_LOADER_SOURCES.includes(cfg) ? cfg : 'auto';
}

function localLoaderUrl() {
  return new URL(MESHY_DECODE_CONFIG.localLoader, import.meta.url).href;
}
function localBaseUrl() {
  return new URL('./', import.meta.url).href;
}

// base64 -> Uint8Array (dùng atob: có sẵn ở browser + Node 16+).
// Chuỗi base64 trong file .b64.js có ngắt dòng — strip whitespace trước.
export function base64ToUint8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Tải wasm của loader từ file base64 tự host trong repo (KHÔNG fetch file
// .wasm riêng). Trả Uint8Array — truyền vào Module({ wasmBinary }) thì
// Emscripten dùng thẳng bytes này, KHÔNG fetch mesh_loader.wasm nữa
// (đã đọc code loader: getBinarySync trả wasmBinary khi file khớp
// wasmBinaryFile; instantiateAsync bỏ qua instantiateStreaming khi có
// binary). importWasmB64: tiêm để test (mặc định dynamic import theo URL).
export async function loadLocalWasmBinary({ importWasmB64 } = {}) {
  const doImport = typeof importWasmB64 === 'function'
    ? importWasmB64
    : (url) => import(url);
  const url = new URL(MESHY_DECODE_CONFIG.localWasmB64, import.meta.url).href;
  const loaded = await doImport(url);
  const b64 = loaded && loaded.MESHY_LOADER_WASM_BASE64;
  if (typeof b64 !== 'string' || b64.length === 0) {
    throw new Error('js/meshy-loader-wasm.b64.js không export chuỗi MESHY_LOADER_WASM_BASE64.');
  }
  return base64ToUint8(b64);
}

function isSameOriginUrl(url) {
  try {
    // Trình duyệt: so với location. Node (test): không có location — so
    // với chính URL của module này (file://...) để file vendor local vẫn
    // được tính là same-origin, còn https://www.meshy.ai là cross-origin.
    const ref = (typeof location !== 'undefined' && location.href) || import.meta.url;
    return new URL(url, ref).origin === new URL(ref).origin;
  } catch (e) {
    return false;
  }
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw new MeshyDecodeError('ABORTED', MESHY_ERROR_MESSAGES.ABORTED.title);
  }
}

// Phân loại lỗi tải file loader JS: cross-origin + lỗi fetch kiểu
// TypeError 'Failed to fetch' = CORS (đã đo thật: meshy.ai không gửi ACAO);
// same-origin + lỗi fetch = file loader tự host chưa có trên máy chủ.
function classifyLoaderError(err, url) {
  const msg = String((err && err.message) || err || '');
  const sameOrigin = isSameOriginUrl(url);
  const fetchLike = err instanceof TypeError
    || /failed to fetch|networkerror|network error|load failed|failed to load/i.test(msg);
  if (!sameOrigin && fetchLike) return 'CORS_BLOCKED';
  if (/mesh_loader\.wasm/i.test(msg)) return 'WASM_LOAD_FAILED';
  if (sameOrigin) return 'LOCAL_LOADER_MISSING';
  return 'CDN_LOAD_FAILED';
}

// Phân loại lỗi khởi tạo Module (chủ yếu là tải wasm: CDN qua locateFile,
// same-origin qua wasmBinary base64).
function classifyModuleError(err, base) {
  const msg = String((err && err.message) || err || '');
  if (/mesh_loader\.wasm/i.test(msg)) return 'WASM_LOAD_FAILED';
  const fetchLike = err instanceof TypeError
    || /failed to fetch|networkerror|network error/i.test(msg);
  if (fetchLike && !isSameOriginUrl(base)) return 'CORS_BLOCKED';
  if (fetchLike) return 'WASM_LOAD_FAILED';
  return 'WASM_LOAD_FAILED';
}

function errorMessage(code, detail = '') {
  const info = MESHY_ERROR_MESSAGES[code] || MESHY_ERROR_MESSAGES.DECODE_FAILED;
  return detail ? `${info.title} (${detail})` : info.title;
}

let _moduleCache = null; // { key, promise } — lần 2 không tải lại loader
export function resetMeshyModuleCache() { _moduleCache = null; }

// Tải + khởi tạo + authorize module giải mã. Trả { mod, source } với
// source = 'cdn' | 'same-origin' (nguồn thật đã dùng — hiện UI/log).
// importLoader: tiêm để test (mặc định dynamic import theo URL).
// importWasmB64: tiêm để test đường wasm base64 same-origin.
// Cache theo nguồn đã resolve; reject thì xóa cache để lần sau thử lại.
export async function loadMeshyModule({ loaderSource, onProgress, signal, importLoader, importWasmB64 } = {}) {
  const source = resolveMeshyLoaderSource(loaderSource);
  const cacheKey = source;
  if (_moduleCache && _moduleCache.key === cacheKey) return _moduleCache.promise;
  const doImport = typeof importLoader === 'function'
    ? importLoader
    : (url) => import(url);
  // QUYẾT ĐỊNH (đội tự-host 2026-12-07): 'auto' thử same-origin TRƯỚC
  // (loader đã có trong repo, chạy được trên Pages), CDN chỉ làm fallback
  // chẩn đoán — CDN đã đo thật là luôn fail CORS nên không bao giờ để
  // CDN đứng trước (vừa chậm vừa báo sai nguyên nhân khi same-origin tốt).
  const attempts = source === 'cdn' ? ['cdn']
    : source === 'same-origin' ? ['same-origin']
    : ['same-origin', 'cdn'];
  const promise = (async () => {
    const errors = [];
    for (const attempt of attempts) {
      throwIfAborted(signal);
      const isCdn = attempt === 'cdn';
      const base = isCdn ? MESHY_DECODE_CONFIG.cdnBase : localBaseUrl();
      const loaderUrl = isCdn ? MESHY_DECODE_CONFIG.cdnBase + 'mesh_loader.js' : localLoaderUrl();
      const label = isCdn ? 'CDN meshy.ai' : 'same-origin';
      try { onProgress?.({ stage: 'loader', pct: isCdn ? 5 : 15, label: `Đang tải bộ giải mã… (${label})`, source: attempt }); } catch (e) { /* UI lỗi: không giết load */ }
      let loaded;
      try {
        loaded = await doImport(loaderUrl);
      } catch (err) {
        errors.push({ attempt, code: classifyLoaderError(err, loaderUrl), error: err });
        continue;
      }
      throwIfAborted(signal);
      const Module = loaded && loaded.default;
      if (typeof Module !== 'function') {
        errors.push({
          attempt,
          code: isCdn ? 'CDN_LOAD_FAILED' : 'LOCAL_LOADER_MISSING',
          error: new Error('mesh_loader.js không export factory Module mặc định.'),
        });
        continue;
      }
      try { onProgress?.({ stage: 'init', pct: 35, label: 'Đang khởi tạo bộ giải mã…', source: attempt }); } catch (e) { /* bỏ qua */ }
      let mod;
      try {
        // Emscripten MODULARIZE: factory nhận locateFile trỏ về đúng base
        // (CDN hoặc same-origin).
        // Same-origin: wasm nhúng base64 trong repo — truyền thẳng
        // wasmBinary, loader KHÔNG fetch file .wasm riêng nữa (đã xác minh
        // bằng đọc code loader + đo thật, xem ghi chú đầu file).
        // CDN: loader gốc của Meshy, wasm tải qua locateFile (đã biết
        // fail CORS — chỉ giữ làm fallback chẩn đoán).
        const opts = { locateFile: (p) => base + p, printErr: () => {} };
        if (!isCdn) {
          try {
            opts.wasmBinary = await loadLocalWasmBinary({ importWasmB64 });
          } catch (err) {
            errors.push({ attempt, code: 'WASM_LOAD_FAILED', error: err });
            continue;
          }
        }
        mod = await Module(opts);
      } catch (err) {
        errors.push({ attempt, code: classifyModuleError(err, base), error: err });
        continue;
      }
      throwIfAborted(signal);
      try { onProgress?.({ stage: 'authorize', pct: 50, label: 'Đang xác thực…', source: attempt }); } catch (e) { /* bỏ qua */ }
      if (!authorizeMeshy(mod)) {
        errors.push({ attempt, code: 'AUTH_FAILED', error: new Error('authorize() trả false.') });
        continue;
      }
      return { mod, source: attempt };
    }
    // Tất cả nguồn đều fail: ưu tiên báo CORS (nguyên nhân gốc đã đo thật)
    // nếu CDN fail vì CORS; còn không thì báo lỗi đầu tiên gặp.
    const cors = errors.find((e) => e.code === 'CORS_BLOCKED');
    const picked = cors || errors[0] || { code: 'CDN_LOAD_FAILED', error: new Error('Không tải được bộ giải mã.') };
    const detail = picked.error && picked.error.message ? String(picked.error.message) : '';
    const extra = errors.length > 1 && !cors
      ? ` (đã thử ${errors.map((e) => `${e.attempt}: ${e.code}`).join(', ')})`
      : '';
    throw new MeshyDecodeError(picked.code, errorMessage(picked.code, detail) + extra, picked.error);
  })();
  _moduleCache = { key: cacheKey, promise };
  promise.catch(() => {
    if (_moduleCache && _moduleCache.promise === promise) _moduleCache = null;
  });
  return promise;
}

// Xác thực module: timestamp hiện tại + chữ ký FNV-1a. Trả true/false,
// không throw (loadMeshyModule đổi false -> AUTH_FAILED).
export function authorizeMeshy(mod) {
  try {
    if (!mod || typeof mod.authorize !== 'function') return false;
    const hostname = MESHY_HOSTNAME;
    const timestamp = Date.now();
    return mod.authorize(hostname, timestamp, signature(hostname, timestamp)) === true;
  } catch (e) {
    return false;
  }
}

// Giải mã bytes .meshy -> Uint8Array GLB thật. Hỗ trợ AbortSignal (hủy có
// hiệu lực giữa các bước; bản thân processMeshyFile là 1 gọi WASM đồng bộ
// nên không cắt được giữa chừng — hủy ngay trước/sau bước đó).
export async function decodeMeshyFile(bytes, { onProgress, signal, loaderSource, importLoader, importWasmB64 } = {}) {
  const input = toUint8(bytes);
  if (!input) {
    throw new MeshyDecodeError('NOT_MESHY', errorMessage('NOT_MESHY', 'dữ liệu đầu vào không phải bytes.'));
  }
  if (!isMeshyFile(input)) {
    throw new MeshyDecodeError('NOT_MESHY', errorMessage('NOT_MESHY'));
  }
  throwIfAborted(signal);
  const { mod, source } = await loadMeshyModule({ loaderSource, onProgress, signal, importLoader, importWasmB64 });
  throwIfAborted(signal);
  try { onProgress?.({ stage: 'decode', pct: 65, label: 'Đang giải mã…', source }); } catch (e) { /* bỏ qua */ }
  let result;
  try {
    result = mod.processMeshyFile(input);
  } catch (err) {
    throw new MeshyDecodeError('DECODE_FAILED', errorMessage('DECODE_FAILED', err && err.message ? String(err.message) : ''), err);
  }
  if (!result || result.success !== true) {
    const detail = result && result.error ? String(result.error) : '';
    throw new MeshyDecodeError('DECODE_FAILED', errorMessage('DECODE_FAILED', detail), null);
  }
  const data = result.data;
  let out = null;
  if (data instanceof Uint8Array) out = data.slice();
  else if (data instanceof ArrayBuffer) out = new Uint8Array(data.slice(0));
  else if (data && data.buffer instanceof ArrayBuffer && typeof data.byteLength === 'number') {
    out = new Uint8Array(data.buffer.slice(data.byteOffset || 0, (data.byteOffset || 0) + data.byteLength));
  }
  if (!out) {
    throw new MeshyDecodeError('INVALID_GLB_OUTPUT', errorMessage('INVALID_GLB_OUTPUT', 'processMeshyFile không trả về bytes.'));
  }
  try { onProgress?.({ stage: 'validate', pct: 90, label: 'Đang kiểm GLB đã giải mã…', source }); } catch (e) { /* bỏ qua */ }
  const v = validateGlb(out);
  if (!v.ok) {
    throw new MeshyDecodeError('INVALID_GLB_OUTPUT', errorMessage('INVALID_GLB_OUTPUT', `GLB lỗi: ${v.reason}.`));
  }
  try { onProgress?.({ stage: 'done', pct: 100, label: 'Giải mã xong.', source }); } catch (e) { /* bỏ qua */ }
  return out;
}
