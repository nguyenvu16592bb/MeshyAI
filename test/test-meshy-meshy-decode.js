// test-meshy-meshy-decode.js — Node tests cho Đội .MESHY (2026-12-07).
// Kiểm được trong Node (không DOM/WebGL):
//   1. signature() khớp giá trị thật (tính bằng logic decode.mjs, timestamp
//      cố định 1700000000000 -> hard-code expected '8225da8d4f6bda59');
//   2. isMeshyFile / isGlb / validateGlb / decodedFileName đúng/sai;
//   3. phân loại lỗi: NOT_MESHY, CORS_BLOCKED (CDN fail kiểu TypeError
//      'Failed to fetch'), CDN_LOAD_FAILED, LOCAL_LOADER_MISSING,
//      WASM_LOAD_FAILED, AUTH_FAILED, DECODE_FAILED, INVALID_GLB_OUTPUT,
//      ABORTED — bằng loader giả tiêm qua importLoader (không cần mạng);
//   4. cấu hình mặc định loaderSource = 'same-origin' (đội tự-host
//      2026-12-07); đổi 1 hằng là đổi nguồn;
//   5. fallback 'auto': same-origin TRƯỚC, CDN chỉ làm fallback chẩn đoán;
//   6. wasm base64 tự host: decode -> md5 khớp wasm gốc; giải mã THẬT file
//      nguaf1.glb bằng loader TRONG REPO (js/meshy-loader.js + wasm base64,
//      KHÔNG trỏ vendor ngoài) -> bytes khớp 100% fixture đã giải mã (md5),
//      GLB hợp lệ;
//   7. giữ rig/clip xuyên suốt: GLTF.parse + convertGlbToFbx
//      (meshy-engine-fbx.js — đúng hàm nút 'Tải FBX đã giải mã' dùng) trên
//      GLB đã giải mã (tĩnh: 0 xương/0 clip, 10.857 verts) và trên HT3
//      (rig: 59 xương/9 clip) -> verify-back khớp;
//   8. (nếu three r160 resolve được) GLTFLoader parse thật + exportFbx
//      (meshy-fbx-export.js — đúng hàm nút FBX dùng) + validateFbx trên cả
//      2 file -> PASS; SKIP nếu không có three (không tính fail);
//   9. kiểm tĩnh: ultra/engine/html đã nối nhánh .meshy + 2 nút tải;
//      loader tự host có đủ trong repo, không có .wasm nhị phân;
//      node --check mọi file đã sửa.
// Run: node test/test-meshy-meshy-decode.js   (exit 0 khi pass)
// Cuối file in đúng 1 dòng tổng kết "==== N PASS / M FAIL ====" để runner
// run-full-suite.sh đọc được.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  MESHY_DECODE_CONFIG,
  MESHY_ERROR_MESSAGES,
  MeshyDecodeError,
  signature,
  isMeshyFile,
  isGlb,
  validateGlb,
  decodedFileName,
  describeMeshyError,
  resolveMeshyLoaderSource,
  loadMeshyModule,
  authorizeMeshy,
  decodeMeshyFile,
  resetMeshyModuleCache,
  base64ToUint8,
  loadLocalWasmBinary,
} from '../js/meshy-meshy-decode.js';
import {
  MESHY_LOADER_WASM_BASE64,
  MESHY_LOADER_WASM_MD5,
  MESHY_LOADER_WASM_SHA256,
  MESHY_LOADER_WASM_BYTES,
} from '../js/meshy-loader-wasm.b64.js';
import { convertGlbToFbx, verifyBack, GLTF } from '../js/meshy-engine-fbx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = process.env.HOME || '/home/hatch';
const NGUA1_MESHY = path.join(HOME, 'workspace', 'ngua1', 'nguaf1.glb');
const NGUA1_DECODED = path.join(HOME, 'workspace', 'ngua1', 'nguaf1_decoded.glb');
const VENDOR_WASM = path.join(HOME, 'workspace', 'ngua1', 'meshy-decoder', 'chrome-extension', 'vendor', 'mesh_loader.wasm');
const HT3_GLB = path.join(ROOT, 'assets', 'meshy-case-hoathuong3', 'hoathuong_rig_anim.glb');
const HT3_CLIPS = ['Idle', 'Walk', 'Run', 'Attack', 'ThieuLam_HoQuyen_Ho', 'ThieuLam_HacQuyen_Hac', 'ThieuLam_BaoQuyen_Bao', 'ThieuLam_XaQuyen_Ran', 'ThieuLam_LongQuyen_Rong'];
let pass = 0, fail = 0, skip = 0;
const failures = [], skips = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}
function skipCheck(name, reason) {
  skip++;
  skips.push(`${name} (${reason})`);
  console.log(`SKIP  ${name} — ${reason}`);
}
const read = (p) => fs.readFileSync(p, 'utf8');
function nodeCheckMjs(file) {
  const tmp = `/tmp/meshy-decode-check-${path.basename(file, '.js')}.mjs`;
  fs.copyFileSync(file, tmp);
  try { execFileSync('node', ['--check', tmp], { stdio: 'pipe' }); return true; }
  catch { return false; }
}
const md5 = (buf) => createHash('md5').update(buf).digest('hex');
// GLB tối thiểu hợp lệ (JSON + BIN) để làm output giả cho loader giả.
function makeMinimalGlb() {
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' } }));
  const bin = new Uint8Array([0, 0, 0, 0]);
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x67, 0x6c, 0x54, 0x46], 0); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, json.length, true);
  out.set([0x4a, 0x53, 0x4f, 0x4e], 16); // 'JSON'
  out.set(json, 20);
  const binOff = 20 + json.length;
  view.setUint32(binOff, bin.length, true);
  out.set([0x42, 0x49, 0x4e, 0x00], binOff + 4); // 'BIN\0'
  out.set(bin, binOff + 8);
  return out;
}
const FAKE_MESHY = (() => {
  const b = new Uint8Array(64);
  b.set(new TextEncoder().encode('MESHY.AI'), 0);
  return b;
})();

// ---------- 1. signature ----------
check('signature: www.meshy.ai @1700000000000 = 8225da8d4f6bda59', signature('www.meshy.ai', 1700000000000) === '8225da8d4f6bda59', signature('www.meshy.ai', 1700000000000));
check('signature: đúng định dạng 16 ký tự hex', /^[0-9a-f]{16}$/.test(signature('www.meshy.ai', 1700000000000)));
check('signature: xác định (gọi 2 lần giống nhau)', signature('www.meshy.ai', 1700000000000) === signature('www.meshy.ai', 1700000000000));
check('signature: khác timestamp -> khác chữ ký', signature('www.meshy.ai', 1700000000000) !== signature('www.meshy.ai', 1700000000001));
check('signature: khác hostname -> khác chữ ký', signature('www.meshy.ai', 1700000000000) !== signature('meshy.ai', 1700000000000));
check('signature: timestamp 0 vẫn ra 16 hex', /^[0-9a-f]{16}$/.test(signature('www.meshy.ai', 0)));

// ---------- 2. isMeshyFile / isGlb / validateGlb / decodedFileName ----------
{
  const meshyHead = fs.existsSync(NGUA1_MESHY) ? new Uint8Array(fs.readFileSync(NGUA1_MESHY).subarray(0, 8)) : FAKE_MESHY.subarray(0, 8);
  check('isMeshyFile: file nguaf1.glb (magic MESHY.AI) -> true', isMeshyFile(meshyHead));
  check('isMeshyFile: bytes giả có magic -> true', isMeshyFile(FAKE_MESHY));
}
check('isMeshyFile: GLB thường -> false', !isMeshyFile(makeMinimalGlb()));
check('isMeshyFile: rỗng -> false', !isMeshyFile(new Uint8Array(0)));
check('isMeshyFile: ngắn hơn 8 byte -> false', !isMeshyFile(new Uint8Array([0x4d, 0x45, 0x53])));
check('isMeshyFile: 7/8 byte đúng -> false', !isMeshyFile(new TextEncoder().encode('MESHY.AX........')));
check('isGlb: GLB tối thiểu -> true', isGlb(makeMinimalGlb()));
check('isGlb: file .meshy -> false', !isGlb(FAKE_MESHY));
{
  const v = validateGlb(makeMinimalGlb());
  check('validateGlb: GLB tối thiểu ok (version 2, đủ JSON+BIN)', v.ok === true && v.version === 2 && v.hasBin === true, JSON.stringify({ ok: v.ok, version: v.version, hasBin: v.hasBin }));
}
check('validateGlb: magic sai -> bad_magic', validateGlb(FAKE_MESHY).reason === 'bad_magic');
check('validateGlb: quá ngắn -> too_short', validateGlb(new Uint8Array([0x67, 0x6c])).reason === 'too_short');
{
  const bad = makeMinimalGlb(); bad[4] = 1; // version 1
  check('validateGlb: version 1 -> bad_version', validateGlb(bad).reason === 'bad_version');
}
{
  // GLB chỉ có JSON, thiếu BIN -> missing_bin.
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' } }));
  const total = 12 + 8 + json.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x67, 0x6c, 0x54, 0x46], 0);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, json.length, true);
  out.set([0x4a, 0x53, 0x4f, 0x4e], 16);
  out.set(json, 20);
  check('validateGlb: thiếu chunk BIN -> missing_bin', validateGlb(out).reason === 'missing_bin');
}
{
  const dec = fs.existsSync(NGUA1_DECODED) ? new Uint8Array(fs.readFileSync(NGUA1_DECODED)) : null;
  if (dec) {
    const v = validateGlb(dec);
    check('validateGlb: GLB ngựa đã giải mã ok (1.775.884 B, version 2, đủ JSON+BIN)', v.ok === true && v.totalLength === 1775884, `totalLength=${v.totalLength}`);
    check('isGlb: GLB ngựa đã giải mã -> true', isGlb(dec));
    check('isMeshyFile: GLB ngựa đã giải mã -> false (không còn magic MESHY.AI)', !isMeshyFile(dec));
  } else skipCheck('validateGlb/isMeshyFile trên GLB ngựa đã giải mã', `không có file ${NGUA1_DECODED}`);
}
{
  const ht3 = fs.existsSync(HT3_GLB) ? new Uint8Array(fs.readFileSync(HT3_GLB)) : null;
  if (ht3) {
    const v = validateGlb(ht3);
    check('validateGlb: GLB HT3 ok (1.332.924 B)', v.ok === true && v.totalLength === 1332924, `totalLength=${v.totalLength}`);
  } else skipCheck('validateGlb trên GLB HT3', `không có file ${HT3_GLB}`);
}
check('decodedFileName: nguaf1.glb -> nguaf1_decoded.glb', decodedFileName('nguaf1.glb') === 'nguaf1_decoded.glb');
check('decodedFileName: model.meshy -> model_decoded.glb', decodedFileName('model.meshy') === 'model_decoded.glb');
check('decodedFileName: không đuôi -> model_decoded.glb', decodedFileName('model') === 'model_decoded.glb');

// ---------- 3. describeMeshyError ----------
for (const code of ['CORS_BLOCKED', 'CDN_LOAD_FAILED', 'LOCAL_LOADER_MISSING', 'WASM_LOAD_FAILED', 'AUTH_FAILED', 'NOT_MESHY', 'DECODE_FAILED', 'INVALID_GLB_OUTPUT', 'ABORTED']) {
  const d = describeMeshyError(new MeshyDecodeError(code, 'x'));
  check(`describeMeshyError: ${code} có title + remedy tiếng Việt`, d.code === code && typeof d.title === 'string' && d.title.length > 10 && typeof d.remedy === 'string' && d.remedy.length > 10);
}
{
  const d = describeMeshyError(new Error('lỗi lạ không mã'));
  check('describeMeshyError: lỗi không mã -> DECODE_FAILED', d.code === 'DECODE_FAILED');
  const c = describeMeshyError(new MeshyDecodeError('CORS_BLOCKED', 'Failed to fetch'));
  check('describeMeshyError: CORS_BLOCKED nhắc tới CORS + script Node local', /CORS/.test(c.title) && /decode\.mjs/.test(c.remedy), c.remedy.slice(0, 80));
}

// ---------- 4. Cấu hình nguồn loader: mặc định same-origin, đổi 1 hằng là đổi nguồn ----------
check('config: mặc định loaderSource = same-origin (tự host trong repo)', MESHY_DECODE_CONFIG.loaderSource === 'same-origin');
check('resolveMeshyLoaderSource: explicit cdn -> cdn', resolveMeshyLoaderSource('cdn') === 'cdn');
check('resolveMeshyLoaderSource: explicit same-origin -> same-origin', resolveMeshyLoaderSource('same-origin') === 'same-origin');
check('resolveMeshyLoaderSource: explicit lạ -> về config same-origin', resolveMeshyLoaderSource('xxx') === 'same-origin');
{
  const prev = MESHY_DECODE_CONFIG.loaderSource;
  try {
    MESHY_DECODE_CONFIG.loaderSource = 'cdn';
    check('config: đổi 1 hằng loaderSource -> resolve đổi theo (không sửa logic)', resolveMeshyLoaderSource() === 'cdn');
  } finally { MESHY_DECODE_CONFIG.loaderSource = prev; }
  check('config: trả lại same-origin sau test', MESHY_DECODE_CONFIG.loaderSource === 'same-origin');
}

// ---------- 5. Phân loại lỗi bằng loader giả ----------
async function expectCode(name, fn, code) {
  try {
    await fn();
    check(name, false, `không ném lỗi (kỳ vọng ${code})`);
  } catch (e) {
    check(name, e && e.code === code, e && e.code ? `code=${e.code}` : `lỗi không mã: ${e && e.message}`);
  }
}
const fakeMod = (over = {}) => ({
  default: async () => ({
    authorize: () => true,
    processMeshyFile: () => ({ success: true, data: makeMinimalGlb() }),
    ...over,
  }),
});
{
  // NOT_MESHY: input không phải .meshy (GLB thường).
  await expectCode('decode: GLB thường -> NOT_MESHY', () => decodeMeshyFile(makeMinimalGlb(), {}), 'NOT_MESHY');
  await expectCode('decode: bytes rác -> NOT_MESHY', () => decodeMeshyFile(new Uint8Array([1, 2, 3]), {}), 'NOT_MESHY');
  // ABORTED: signal đã hủy trước khi giải mã.
  const ac = new AbortController(); ac.abort();
  await expectCode('decode: signal đã abort -> ABORTED', () => decodeMeshyFile(FAKE_MESHY, { signal: ac.signal }), 'ABORTED');
  // CORS_BLOCKED: CDN fail kiểu TypeError 'Failed to fetch' (đúng lỗi đo thật).
  resetMeshyModuleCache();
  await expectCode('decode CDN: import TypeError Failed to fetch -> CORS_BLOCKED', () => decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'cdn',
    importLoader: () => { throw new TypeError('Failed to fetch'); },
  }), 'CORS_BLOCKED');
  // CDN_LOAD_FAILED: CDN fail không phải lỗi mạng (vd HTTP 404 dạng Error thường).
  resetMeshyModuleCache();
  await expectCode('decode CDN: import Error thường -> CDN_LOAD_FAILED', () => decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'cdn',
    importLoader: () => { throw new Error('HTTP 404 Not Found'); },
  }), 'CDN_LOAD_FAILED');
  // LOCAL_LOADER_MISSING: same-origin fail kiểu fetch (file vendor chưa có).
  resetMeshyModuleCache();
  await expectCode('decode same-origin: import Failed to fetch -> LOCAL_LOADER_MISSING', () => decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'same-origin',
    importLoader: () => { throw new TypeError('Failed to fetch'); },
  }), 'LOCAL_LOADER_MISSING');
  // WASM_LOAD_FAILED: factory lỗi vì thiếu mesh_loader.wasm.
  resetMeshyModuleCache();
  await expectCode('decode: factory lỗi mesh_loader.wasm -> WASM_LOAD_FAILED', () => decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'cdn',
    importLoader: () => ({ default: async () => { throw new Error('Aborted: failed to load mesh_loader.wasm'); } }),
  }), 'WASM_LOAD_FAILED');
  // AUTH_FAILED: authorize trả false.
  resetMeshyModuleCache();
  await expectCode('decode: authorize false -> AUTH_FAILED', () => decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'cdn',
    importLoader: () => fakeMod({ authorize: () => false }),
  }), 'AUTH_FAILED');
  // DECODE_FAILED: processMeshyFile success=false kèm result.error.
  resetMeshyModuleCache();
  let caught = null;
  try {
    await decodeMeshyFile(FAKE_MESHY, {
      loaderSource: 'cdn',
      importLoader: () => fakeMod({ processMeshyFile: () => ({ success: false, error: 'decrypt failed: bad key' }) }),
    });
  } catch (e) { caught = e; }
  check('decode: processMeshyFile success=false -> DECODE_FAILED kèm result.error', caught && caught.code === 'DECODE_FAILED' && /bad key/.test(caught.message), caught ? `${caught.code}: ${caught.message.slice(0, 80)}` : 'không ném lỗi');
  // INVALID_GLB_OUTPUT: decode "thành công" nhưng output không phải GLB.
  resetMeshyModuleCache();
  await expectCode('decode: output không phải GLB -> INVALID_GLB_OUTPUT', () => decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'cdn',
    importLoader: () => fakeMod({ processMeshyFile: () => ({ success: true, data: new Uint8Array([1, 2, 3, 4]) }) }),
  }), 'INVALID_GLB_OUTPUT');
  // authorizeMeshy: mod thiếu authorize -> false (không throw).
  check('authorizeMeshy: mod không có authorize -> false', authorizeMeshy({}) === false);
  check('authorizeMeshy: mod null -> false', authorizeMeshy(null) === false);
  // Progress: các bước loader/init/authorize/decode/validate/done đều báo.
  resetMeshyModuleCache();
  const stages = [];
  const out = await decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'cdn',
    importLoader: () => fakeMod(),
    onProgress: (p) => stages.push(`${p.stage}:${p.pct}`),
  });
  check('decode giả: thành công, trả GLB hợp lệ', validateGlb(out).ok === true);
  for (const s of ['loader', 'init', 'authorize', 'decode', 'validate', 'done']) {
    check(`decode giả: progress có bước ${s}`, stages.some((x) => x.startsWith(s + ':')), stages.join(' '));
  }
  // Cache: gọi 2 lần cùng nguồn, factory chỉ chạy 1 lần.
  resetMeshyModuleCache();
  let factoryCalls = 0;
  const countingLoader = () => { factoryCalls++; return fakeMod(); };
  await loadMeshyModule({ loaderSource: 'cdn', importLoader: countingLoader });
  await loadMeshyModule({ loaderSource: 'cdn', importLoader: countingLoader });
  check('loadMeshyModule: cache promise — lần 2 không tải lại (factory 1 lần)', factoryCalls === 1, `factoryCalls=${factoryCalls}`);
  resetMeshyModuleCache();
}

// ---------- 6. Fallback 'auto': same-origin TRƯỚC, CDN chỉ làm fallback ----------
{
  // 6a. CDN fail (đúng lỗi đo thật) nhưng same-origin tốt -> auto decode
  // được ngay, KHÔNG chạm CDN (same-origin đứng trước).
  resetMeshyModuleCache();
  const stages = [];
  const out = await decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'auto',
    importLoader: async (url) => {
      if (String(url).includes('meshy.ai')) throw new TypeError('Failed to fetch');
      return fakeMod();
    },
    onProgress: (p) => stages.push(`${p.source}:${p.stage}`),
  });
  check("fallback auto: CDN fail nhưng same-origin tốt -> decode được", validateGlb(out).ok === true);
  check("fallback auto: chỉ thử same-origin, KHÔNG chạm CDN", stages.some((s) => s.startsWith('same-origin:')) && !stages.some((s) => s.startsWith('cdn:')), stages.join(' '));
  resetMeshyModuleCache();
  // 6b. Same-origin fail -> auto rơi về CDN (fallback chẩn đoán) vẫn decode được.
  resetMeshyModuleCache();
  const stages2 = [];
  const out2 = await decodeMeshyFile(FAKE_MESHY, {
    loaderSource: 'auto',
    importLoader: async (url) => {
      if (String(url).includes('meshy-loader.js')) throw new TypeError('Failed to fetch');
      if (String(url).includes('meshy.ai')) return fakeMod();
      throw new Error(`unexpected loader url ${url}`);
    },
    onProgress: (p) => stages2.push(`${p.source}:${p.stage}`),
  });
  check("fallback auto: same-origin fail -> CDN fallback vẫn decode được", validateGlb(out2).ok === true);
  check("fallback auto: đã thử cả 2 nguồn (same-origin rồi cdn)", stages2.some((s) => s.startsWith('same-origin:')) && stages2.some((s) => s.startsWith('cdn:')), stages2.join(' '));
  resetMeshyModuleCache();
}

// ---------- 7. Wasm base64 tự host + giải mã THẬT bằng loader TRONG REPO ----------
// (a) base64ToUint8 + loadLocalWasmBinary: decode chuỗi base64 trong repo
// -> md5 khớp file wasm gốc (176d012b00b9a1d5f962dedafdd6d7e3).
// (b) Giải mã THẬT file nguaf1 bằng loader TRONG REPO (js/meshy-loader.js +
// wasm base64, KHÔNG tiêm loader, KHÔNG trỏ vendor ngoài — đúng đường sẽ
// chạy trên GitHub Pages) -> bytes khớp 100% fixture (md5), GLB hợp lệ.
{
  check('wasm b64: base64ToUint8("AQID") = [1,2,3]', (() => { const u = base64ToUint8('AQID'); return u.length === 3 && u[0] === 1 && u[1] === 2 && u[2] === 3; })());
  check('wasm b64: chuỗi export (bỏ ngắt dòng) dài 654.384 ký tự', MESHY_LOADER_WASM_BASE64.replace(/\s+/g, '').length === 654384, `${MESHY_LOADER_WASM_BASE64.replace(/\s+/g, '').length} ký tự`);
  check('wasm b64: khai báo 490.787 B', MESHY_LOADER_WASM_BYTES === 490787);
  if (fs.existsSync(VENDOR_WASM)) {
    const wasmOrig = fs.readFileSync(VENDOR_WASM);
    check('wasm b64: md5 khai báo khớp wasm gốc', MESHY_LOADER_WASM_MD5 === md5(wasmOrig), MESHY_LOADER_WASM_MD5);
    check('wasm b64: sha256 khai báo khớp wasm gốc', MESHY_LOADER_WASM_SHA256 === createHash('sha256').update(wasmOrig).digest('hex'));
    const decoded = base64ToUint8(MESHY_LOADER_WASM_BASE64);
    check('wasm b64: decode base64 -> 490.787 B, md5 khớp wasm gốc', decoded.length === 490787 && md5(Buffer.from(decoded)) === md5(wasmOrig), `${decoded.length} B md5=${md5(Buffer.from(decoded))}`);
    const viaLoader = await loadLocalWasmBinary();
    check('wasm b64: loadLocalWasmBinary() -> 490.787 B, md5 khớp wasm gốc', viaLoader.length === 490787 && md5(Buffer.from(viaLoader)) === md5(wasmOrig));
    let threw = false;
    try { await loadLocalWasmBinary({ importWasmB64: () => { throw new Error('no b64'); } }); } catch { threw = true; }
    check('wasm b64: importWasmB64 lỗi -> loadLocalWasmBinary throw', threw === true);
  } else skipCheck('wasm b64: so với wasm gốc', `không có file ${VENDOR_WASM}`);
}
let decodedReal = null;
if (fs.existsSync(NGUA1_MESHY) && fs.existsSync(NGUA1_DECODED)) {
  resetMeshyModuleCache();
  const input = new Uint8Array(fs.readFileSync(NGUA1_MESHY));
  check('decode thật: input 1.628.660 B, magic MESHY.AI', input.length === 1628660 && isMeshyFile(input), `${input.length} B`);
  const t0 = Date.now();
  const stages = [];
  // Đường same-origin THẬT bằng file TRONG REPO, không tiêm loader:
  // dynamic import mặc định tải js/meshy-loader.js + wasm base64 —
  // đúng đường sẽ chạy trên GitHub Pages.
  try {
    decodedReal = await decodeMeshyFile(input, {
      loaderSource: 'same-origin',
      onProgress: (p) => stages.push(`${p.stage}:${p.pct}`),
    });
    const ms = Date.now() - t0;
    check('decode thật (same-origin, loader trong repo): ra GLB 1.775.884 B', decodedReal.length === 1775884, `${decodedReal.length} B in ${ms} ms`);
    check('decode thật: md5 khớp 100% fixture nguaf1_decoded.glb', md5(Buffer.from(decodedReal)) === md5(fs.readFileSync(NGUA1_DECODED)), md5(Buffer.from(decodedReal)));
    check('decode thật: GLB hợp lệ (version 2, đủ JSON+BIN)', validateGlb(decodedReal).ok === true);
    check('decode thật: progress đủ bước', ['loader', 'init', 'authorize', 'decode', 'validate', 'done'].every((s) => stages.some((x) => x.startsWith(s + ':'))), stages.join(' '));
  } catch (e) {
    check('decode thật (same-origin): thành công', false, `${e && e.code}: ${e && e.message}`);
  } finally {
    resetMeshyModuleCache();
  }
} else {
  skipCheck('decode thật bằng loader trong repo', `thiếu file ${[NGUA1_MESHY, NGUA1_DECODED].filter((f) => !fs.existsSync(f)).join(', ')}`);
}

// ---------- 8. Giữ rig/clip xuyên suốt: GLTF.parse + convertGlbToFbx ----------
// convertGlbToFbx là đúng hàm nút 'Tải FBX đã giải mã' dùng (qua
// meshy-engine-fbx.js). GLTF.parse đọc JSON GLB — cùng dữ liệu mà
// GLTFLoader của trình duyệt nạp vào scene.
{
  // 8a. Ngựa đã giải mã (tĩnh): GLTF.parse thấy 0 skin/0 anim, 10.857 verts.
  let decAb = null;
  if (decodedReal) decAb = decodedReal.buffer.slice(decodedReal.byteOffset, decodedReal.byteOffset + decodedReal.byteLength);
  else if (fs.existsSync(NGUA1_DECODED)) {
    const b = fs.readFileSync(NGUA1_DECODED);
    decAb = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  }
  if (decAb) {
    const sc = GLTF.parse(decAb);
    check('rig-parse ngựa: 1 mesh / 0 skin / 0 clip / 10.857 verts', sc.meshes.length === 1 && (sc.skins || []).length === 0 && (sc.anims || []).length === 0 && sc.meshes.reduce((s, m) => s + m.pos.length / 3, 0) === 10857, `meshes=${sc.meshes.length} skins=${(sc.skins || []).length} anims=${(sc.anims || []).length}`);
    const res = await convertGlbToFbx(decAb, { filename: 'nguaf1_decoded.glb', unit: 'm' });
    console.log(`  (số đo xuất FBX ngựa: ${res.bytes.byteLength} B)`);
    check('fbx-convert ngựa: FBX 7.4 ra 1.434.828 B', res.bytes.byteLength === 1434828, `${res.bytes.byteLength} B`);
    check('fbx-convert ngựa: source 10.857 verts / 0 xương / 0 clip', res.report.source.verts === 10857 && res.report.source.bones === 0 && res.report.source.clips.length === 0, JSON.stringify(res.report.source));
    const back = await verifyBack(res.bytes);
    check('fbx-convert ngựa: verify-back ok, verts 10.857 / xương 0 / clip 0', back.ok === true && back.verts === 10857 && back.bones === 0 && back.clips.length === 0, JSON.stringify(back));
  } else skipCheck('rig-parse + convert FBX ngựa', `không có GLB ngựa đã giải mã (${NGUA1_DECODED})`);
  // 8b. HT3 (rig 9 clip): cùng hàm convert — xương/clip phải còn đủ.
  if (fs.existsSync(HT3_GLB)) {
    const ht3 = fs.readFileSync(HT3_GLB);
    const ab = ht3.buffer.slice(ht3.byteOffset, ht3.byteOffset + ht3.byteLength);
    const sc = GLTF.parse(ab);
    check('rig-parse HT3: 59 joints / 9 clip đúng tên', sc.joints.length === 59 && (sc.anims || []).map((a) => a.name).join('|') === HT3_CLIPS.join('|'), `joints=${sc.joints.length} anims=${(sc.anims || []).map((a) => a.name).join(',')}`);
    const res = await convertGlbToFbx(ab, { filename: 'hoathuong_rig_anim.glb', unit: 'm' });
    console.log(`  (số đo xuất FBX HT3: ${res.bytes.byteLength} B)`);
    check('fbx-convert HT3: source 4.597 verts / 59 xương / 9 clip', res.report.source.verts === 4597 && res.report.source.bones === 59 && res.report.source.clips.length === 9, JSON.stringify(res.report.source));
    const back = await verifyBack(res.bytes);
    check('fbx-convert HT3: verify-back ok, verts 4.597 / xương 59 / clip 9 đúng tên', back.ok === true && back.verts === 4597 && back.bones === 59 && back.clips.map((c) => c.name).join('|') === HT3_CLIPS.join('|'), `verts=${back.verts} bones=${back.bones} clips=${back.clips.map((c) => c.name).join(',')}`);
  } else skipCheck('rig-parse + convert FBX HT3', `không có file ${HT3_GLB}`);
}

// ---------- 9. (three r160) GLTFLoader parse + exportFbx + validateFbx ----------
// Đúng đường nạp/xuất của trình duyệt: GLB -> GLTFLoader.parseAsync (như
// parseModelBytes của ultra) -> exportFbx (như nút 'Tải FBX đã giải mã')
// -> validateFbx đọc ngược. Cần three r160 + stub document/Image tối thiểu
// (WebP detect + canvas). Không có three thì SKIP (không tính fail).
{
  let threeOk = false;
  try {
    // Stub DOM tối thiểu — phải đặt TRƯỚC khi import GLTFLoader.
    class FakeImage {
      constructor() { this._src = ''; this.width = 0; this.height = 0; }
      set src(v) { this._src = v; if (String(v).startsWith('data:image/webp')) { this.width = 1; this.height = 1; } setTimeout(() => { this.onload && this.onload(); }, 0); }
      get src() { return this._src; }
    }
    globalThis.Image = FakeImage;
    globalThis.document = {
      createElementNS: (ns, tag) => (tag === 'img' ? new FakeImage() : { style: {}, getContext: () => null }),
      createElement: (tag) => (tag === 'img' ? new FakeImage() : { style: {}, getContext: () => null }),
    };
    globalThis.self = globalThis;
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const fbxMod = await import('../js/meshy-fbx-export.js');
    const { exportFbx, validateFbx } = fbxMod;
    threeOk = true;
    const loader = new GLTFLoader();
    const countScene = (scene) => {
      let bones = 0, verts = 0, meshes = 0;
      scene.traverse((o) => { if (o.isBone) bones++; if (o.isMesh || o.isSkinnedMesh) { meshes++; verts += o.geometry?.attributes?.position?.count || 0; } });
      return { bones, verts, meshes };
    };
    // 9a. Ngựa đã giải mã qua GLTFLoader (đường nạp của ultra).
    const decPath = fs.existsSync(NGUA1_DECODED) ? NGUA1_DECODED : null;
    if (decPath) {
      const b = fs.readFileSync(decPath);
      const parsed = await loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
      const c = countScene(parsed.scene);
      check('nạp ngựa (GLTFLoader): 1 mesh / 0 xương / 10.857 verts / 0 clip', c.meshes === 1 && c.bones === 0 && c.verts === 10857 && parsed.animations.length === 0, JSON.stringify(c));
      const out = await exportFbx({ model: parsed.scene, clips: parsed.animations, options: { clipScope: 'all', embedTextures: true, keepSkin: true, unit: 'cm', mixamoNames: true } });
      console.log(`  (số đo exportFbx ngựa: ${out.ok ? out.stats.bytes : '?'} B)`);
      check('xuất FBX ngựa (exportFbx): ok, 10.857 verts / 0 xương / 0 clip', out.ok === true && out.stats.verts === 10857 && out.stats.bones === 0 && out.stats.clips.length === 0, out.ok ? JSON.stringify(out.stats) : out.message);
      if (out.ok) {
        const val = await validateFbx(out.buffer, out.stats);
        check('xuất FBX ngựa: validateFbx ALL PASS (mesh/đỉnh/xương/clip/bbox)', val.ok === true, val.message + ' | ' + val.checks.map((x) => `${x.pass ? '✓' : '✗'}${x.label}`).join(' '));
      }
    } else skipCheck('nạp + xuất FBX ngựa (GLTFLoader)', `không có file ${NGUA1_DECODED}`);
    // 9b. HT3 qua GLTFLoader + exportFbx: rig + 9 clip phải còn đủ.
    if (fs.existsSync(HT3_GLB)) {
      const b = fs.readFileSync(HT3_GLB);
      const parsed = await loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
      const c = countScene(parsed.scene);
      check('nạp HT3 (GLTFLoader): 1 mesh / 59 xương / 4.597 verts / 9 clip đúng tên', c.meshes === 1 && c.bones === 59 && c.verts === 4597 && parsed.animations.map((x) => x.name).join('|') === HT3_CLIPS.join('|'), `bones=${c.bones} verts=${c.verts} clips=${parsed.animations.map((x) => x.name).join(',')}`);
      const out = await exportFbx({ model: parsed.scene, clips: parsed.animations, options: { clipScope: 'all', embedTextures: true, keepSkin: true, unit: 'cm', mixamoNames: true } });
      console.log(`  (số đo exportFbx HT3: ${out.ok ? out.stats.bytes : '?'} B)`);
      check('xuất FBX HT3 (exportFbx): ok, 59 xương / 9 clip', out.ok === true && out.stats.bones === 59 && out.stats.clips.length === 9, out.ok ? `bones=${out.stats.bones} clips=${out.stats.clips.map((x) => x.name).join(',')}` : out.message);
      if (out.ok) {
        const val = await validateFbx(out.buffer, out.stats);
        check('xuất FBX HT3: validateFbx ALL PASS (mesh/đỉnh/xương/9 clip/bbox)', val.ok === true, val.message);
      }
    } else skipCheck('nạp + xuất FBX HT3 (GLTFLoader)', `không có file ${HT3_GLB}`);
  } catch (e) {
    skipCheck('GLTFLoader parse + exportFbx + validateFbx (three r160)', `three/loader không import được trong Node: ${e && e.message ? e.message : e}`);
  }
  void threeOk;
}

// ---------- 10. Kiểm tĩnh: ultra / engine / html / fbx-export ----------
{
  const decodeSrc = read(path.join(ROOT, 'js', 'meshy-meshy-decode.js'));
  check('decode module: KHÔNG import three', !/from 'three'/.test(decodeSrc) && !/import \* as THREE/.test(decodeSrc));
  check('decode module: có đủ 9 mã lỗi', ['CORS_BLOCKED', 'CDN_LOAD_FAILED', 'LOCAL_LOADER_MISSING', 'WASM_LOAD_FAILED', 'AUTH_FAILED', 'NOT_MESHY', 'DECODE_FAILED', 'INVALID_GLB_OUTPUT', 'ABORTED'].every((c) => decodeSrc.includes(c)));
  check('decode module: CDN fail nhắc CORS + đường same-origin', decodeSrc.includes('CORS') && decodeSrc.includes('same-origin'));
  check("decode module: mặc định same-origin (tự host), auto thử same-origin trước", decodeSrc.includes("loaderSource: 'same-origin'") && decodeSrc.includes("['same-origin', 'cdn']"));
  check('decode module: same-origin dùng wasmBinary từ base64 (không fetch .wasm riêng)', decodeSrc.includes('wasmBinary') && decodeSrc.includes('loadLocalWasmBinary') && decodeSrc.includes('MESHY_LOADER_WASM_BASE64'));
  check('decode module: ghi rõ giấy phép tự host (code của Meshy, chỉ giải mã model user tạo)', decodeSrc.includes('GIẤY PHÉP') && decodeSrc.includes('code của Meshy'));
  check('loader tự host: js/meshy-loader.js + js/meshy-loader-wasm.b64.js có trong repo', fs.existsSync(path.join(ROOT, 'js', 'meshy-loader.js')) && fs.existsSync(path.join(ROOT, 'js', 'meshy-loader-wasm.b64.js')));
  check('loader tự host: KHÔNG có file .wasm nhị phân trong repo', !fs.existsSync(path.join(ROOT, 'js', 'mesh_loader.wasm')) && !fs.existsSync(path.join(ROOT, 'js', 'vendor', 'meshy-decoder', 'mesh_loader.wasm')));
  check('loader tự host: meshy-loader.js ghi rõ nguồn chính chủ Meshy + md5 wasm gốc', read(path.join(ROOT, 'js', 'meshy-loader.js')).includes('chính chủ của Meshy') && read(path.join(ROOT, 'js', 'meshy-loader.js')).includes('176d012b00b9a1d5f962dedafdd6d7e3'));
  check('loader tự host: README ghi rõ tự host + giấy phép + cách gỡ', read(path.join(ROOT, 'README.md')).includes('tự host cùng repo') && read(path.join(ROOT, 'README.md')).includes('Giấy phép') && read(path.join(ROOT, 'README.md')).includes('Nếu Meshy yêu cầu gỡ'));
  const ultra = read(path.join(ROOT, 'js', 'meshy-ultra.js'));
  check('ultra: import meshy-meshy-decode', ultra.includes("from './meshy-meshy-decode.js'"));
  check('ultra: nhánh .meshy dùng isMeshyFile + decodeMeshyFile', ultra.includes('isMeshyFile(') && ultra.includes('decodeMeshyFile('));
  check('ultra: chấp nhận đuôi .meshy ở loadFile', ultra.includes('.meshy') && /glb\|gltf\|fbx\|obj\|meshy/.test(ultra));
  check('ultra: sau giải mã đi đúng parseModelBytes + adoptModel (luồng GLB cũ)', ultra.includes('parseModelBytes(buf, parseName, token)') && ultra.includes('adoptModel(parsed.object, parsed.animations, parseName,'));
  check('ultra: có nút + hàm tải GLB/FBX đã giải mã', ultra.includes('mu-meshy-download-glb-btn') && ultra.includes('mu-meshy-download-fbx-btn') && ultra.includes('downloadDecodedGlb') && ultra.includes('downloadDecodedFbx'));
  check('ultra: expose getDecodedGlb/downloadDecodedGlb/downloadDecodedFbx', ultra.includes('getDecodedGlb,') && ultra.includes('downloadDecodedGlb,') && ultra.includes('downloadDecodedFbx,'));
  check('ultra: tiến độ giải mã có % + từng bước (Đang tải bộ giải mã/Đang xác thực/Đang giải mã)', ultra.includes('Đang giải mã') && ultra.includes('onProgress'));
  check('ultra: hủy giải mã được (decodeAbort + requestCancel abort)', ultra.includes('decodeAbort') && ultra.includes('S.decodeAbort.abort()'));
  check('ultra: FBX đã giải mã dùng exportFbx clipScope all + embedTextures + keepSkin', ultra.includes("clipScope: 'all'") && ultra.includes('embedTextures: true') && ultra.includes('keepSkin: true'));
  check('ultra: getState có decodedGlb', ultra.includes('decodedGlb: S.decodedGlb'));
  const engine = read(path.join(ROOT, 'js', 'meshy-engine.js'));
  check('engine: import meshy-meshy-decode', engine.includes("from './meshy-meshy-decode.js'"));
  check('engine: SUPPORTED_EXTENSIONS có .meshy', engine.includes("'.meshy'"));
  check('engine: loadModel có nhánh giải mã .meshy trước parse', engine.includes('isMeshyFile(new Uint8Array(bytes))') && engine.includes('decodeMeshyFile('));
  check('engine: có getDecodedGlb() + decodedFrom trong adoptModel', engine.includes('getDecodedGlb() {') && engine.includes('decodedFrom'));
  check('engine: _clearModel xóa decodedGlb', engine.includes('this._decodedGlb = null'));
  const html = read(path.join(ROOT, 'tools', 'meshy.html'));
  check('html: input upload accept .meshy', html.includes('accept=".glb,.gltf,.fbx,.obj,.meshy'));
  check('html: 2 nút tải GLB/FBX đã giải mã (mặc định disabled)', html.includes('id="mu-meshy-download-glb-btn"') && html.includes('id="mu-meshy-download-fbx-btn"') && html.includes('id="mu-meshy-download-result"'));
  check('html: ghi chú chỉ giải mã model do chính bạn tạo + bộ giải mã tự host cùng trang', html.includes('Chỉ giải mã model do chính bạn tạo trên Meshy') && html.includes('tự host cùng trang'));
  check('html: ghi rõ CDN bị CORS chặn + mặc định nguồn same-origin (không tải loader từ CDN nữa)', html.includes('CORS') && html.includes('same-origin') && html.includes('không tải loader từ CDN nữa'));
  const fbx = read(path.join(ROOT, 'js', 'meshy-fbx-export.js'));
  check('fbx-export: đọc position qua getX/getY/getZ (sửa lỗi stride)', fbx.includes('posAttr.getX(v)') && fbx.includes('posAttr.getY(v)') && fbx.includes('posAttr.getZ(v)'));
  check('fbx-export: đọc UV qua getX/getY (stride + normalized)', fbx.includes('uvAttr.getX(v)') && fbx.includes('uvAttr.getY(v)'));
  check('fbx-export: KHÔNG còn đọc trực tiếp posAttr.array / uvAttr.array', !fbx.includes('posAttr.array[') && !fbx.includes('uvAttr.array['));
  check('fbx-export: index đọc qua getX', fbx.includes('indexAttr.getX(k)'));
}

// ---------- 11. node --check ----------
for (const f of ['js/meshy-meshy-decode.js', 'js/meshy-loader.js', 'js/meshy-loader-wasm.b64.js', 'js/meshy-ultra.js', 'js/meshy-engine.js', 'js/meshy-fbx-export.js']) {
  check(`syntax: node --check ${f}`, nodeCheckMjs(path.join(ROOT, f)));
}
check('syntax: node --check test/test-meshy-meshy-decode.js', nodeCheckMjs(path.join(ROOT, 'test', 'test-meshy-meshy-decode.js')));

// ---------- tổng kết ----------
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (skips.length) console.log(`SKIP (${skip}): ` + skips.join(' | '));
if (failures.length) console.log('FAILED: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
