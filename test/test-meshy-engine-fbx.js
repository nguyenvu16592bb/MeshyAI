// test-meshy-engine-fbx.js — Node tests cho Đội 3 (FBX export giống Meshy).
// Kiểm thật, KHÔNG cần browser/DOM:
//   - node --check pass cho 3 file mới (features / fbx / record);
//   - convert thật file case Hòa Thượng 3 (9 clip) GLB → FBX nhị phân 7400:
//     header 'Kaydara FBX Binary', version 7400, verify-back verts 4597 /
//     polys 5492 / xương 59 / clip 9, texture 3 → 1 (chỉ baseColor),
//     dropped list không rỗng;
//   - fixture 0 clip chuyển được; đơn vị cm (unit=1 sau verify-back);
//   - hủy thật (isCancelled) → lỗi code CANCELLED, không tạo file dở;
//   - input xấu (rỗng / không phải GLB / đuôi sai) → lỗi rõ ràng.
// Run: node test/test-meshy-engine-fbx.js   (exit 0 khi pass)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  convertGlbToFbx, verifyBack, scaleSceneUnits, imageSize,
  detectFbxFormat, isFbxAscii, FBX, GLTF,
  FBX_VERSION, FBX_MAX_BYTES, FBX_LIMITS,
} from '../js/meshy-engine-fbx.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASE_GLB = path.join(ROOT, 'assets', 'meshy-case-hoathuong3', 'hoathuong_rig_anim.glb');
const FIXTURE_0CLIP = path.join(process.env.HOME || '~', 'workspace', 'Bvh', 'glb2fbx', 'fixtures', 'hoathuong3_output.glb');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}
function nodeCheck(file) {
  try { execFileSync('node', ['--check', file], { stdio: 'pipe' }); return true; }
  catch { return false; }
}

// ---------- 1. node --check 3 file mới ----------
for (const f of ['js/meshy-engine-features.js', 'js/meshy-engine-fbx.js', 'js/meshy-engine-record.js']) {
  const tmp = path.join('/tmp', `fbx-test-${path.basename(f, '.js')}.check.mjs`);
  fs.copyFileSync(path.join(ROOT, f), tmp);
  check(`node --check: ${f}`, nodeCheck(tmp));
}
check('FBX_VERSION = 7400', FBX_VERSION === 7400);
check('FBX_MAX_BYTES = 50 MB', FBX_MAX_BYTES === 50 * 1024 * 1024);
check('FBX_LIMITS ghi rõ drops (normal/morph/scale)', Array.isArray(FBX_LIMITS.drops) && FBX_LIMITS.drops.some(d => /normal/i.test(d)) && FBX_LIMITS.drops.some(d => /morph/i.test(d)));

// ---------- 2. Convert thật case Hòa Thượng 3 (9 clip) ----------
const caseBuf = fs.existsSync(CASE_GLB) ? fs.readFileSync(CASE_GLB) : null;
if (caseBuf) {
check('case GLB tồn tại, 1.332.924 B', caseBuf.byteLength === 1332924, `${caseBuf.byteLength} B`);
const progressSteps = [];
let res = null;
try {
  res = await convertGlbToFbx(caseBuf.buffer.slice(caseBuf.byteOffset, caseBuf.byteOffset + caseBuf.byteLength), {
    filename: 'hoathuong_rig_anim.glb',
    onProgress: (pct, label) => progressSteps.push(`${pct}% ${label}`),
  });
  check('convert GLB→FBX thành công', !!res && res.bytes instanceof Uint8Array, res ? `${res.bytes.byteLength} B` : '');
} catch (e) {
  check('convert GLB→FBX thành công', false, e?.message || String(e));
}
if (res) {
  const head = new TextDecoder().decode(res.bytes.subarray(0, 20));
  check('FBX header "Kaydara FBX Binary"', head.startsWith('Kaydara FBX Binary'), JSON.stringify(head));
  check('FBX filename .fbx', res.filename === 'hoathuong_rig_anim.fbx', res.filename);
  check('FBX to hơn GLB (keyframe dày đặc hóa)', res.bytes.byteLength > caseBuf.byteLength, `${res.bytes.byteLength} B vs GLB ${caseBuf.byteLength} B`);
  check('progress có nhiều bước (≥4)', progressSteps.length >= 4, progressSteps.join(' | '));
  const r = res.report;
  check('report.source verts = 4597', r.source.verts === 4597, String(r.source.verts));
  check('report.source polys = 5492', r.source.polys === 5492, String(r.source.polys));
  check('report.source bones = 59', r.source.bones === 59, String(r.source.bones));
  check('report.source clips = 9', r.source.clips.length === 9, r.source.clips.map(c => c.name).join(', '));
  check('report.source textures = 3 (gốc)', r.source.textures.length === 3, r.source.textures.map(t => `${t.kind} ${t.w}×${t.h}`).join(', '));
  check('report.result verts = 4597 (verify-back)', r.result.verts === 4597, String(r.result.verts));
  check('report.result polys = 5492 (verify-back)', r.result.polys === 5492, String(r.result.polys));
  check('report.result bones = 59 (verify-back)', r.result.bones === 59, String(r.result.bones));
  check('report.result clips = 9 (verify-back)', r.result.clips.length === 9, r.result.clips.map(c => `${c.name} ${c.frames}f@${c.fps}`).join(', '));
  check('report.result textures = 1 (chỉ baseColor)', r.result.textures.length === 1, r.result.textures.map(t => t.name).join(', '));
  check('report.dropped không rỗng (normal/MR/morph/scale...)', r.dropped.length > 0, `${r.dropped.length} mục: ${r.dropped.slice(0, 3).join(' | ')}`);
  check('report.honesty ghi rõ giới hạn FBX', typeof r.honesty === 'string' && /không phải xuất từ Blender/i.test(r.honesty));
  // verifyBack độc lập trên bytes vừa xuất.
  const back = await verifyBack(res.bytes);
  check('verifyBack độc lập ok', back.ok === true, back.error || '');
  check('verifyBack verts 4597 / bones 59 / clips 9', back.verts === 4597 && back.bones === 59 && back.clips.length === 9, `verts ${back.verts}, bones ${back.bones}, clips ${back.clips.length}`);
  check('detectFbxFormat(bytes FBX) = binary', detectFbxFormat(res.bytes) === 'binary');
  check('isFbxAscii(bytes FBX) = false', isFbxAscii(res.bytes) === false);
  // scaleSceneUnits ×100 trên scene đã parse.
  const sc = GLTF.parse(caseBuf.buffer.slice(caseBuf.byteOffset, caseBuf.byteOffset + caseBuf.byteLength));
  const sc100 = scaleSceneUnits(sc, 100);
  const t0 = sc.nodes.find(n => n.t && (Math.abs(n.t[0]) > 1e-9 || Math.abs(n.t[1]) > 1e-9 || Math.abs(n.t[2]) > 1e-9));
  if (t0) {
    const i = sc.nodes.indexOf(t0);
    check('scaleSceneUnits ×100 nhân node translation', Math.abs(sc100.nodes[i].t[0] - t0.t[0] * 100) < 1e-6 && Math.abs(sc100.nodes[i].t[1] - t0.t[1] * 100) < 1e-6, `${t0.t} → ${sc100.nodes[i].t}`);
  } else check('scaleSceneUnits ×100 nhân node translation', false, 'không tìm thấy node có translation ≠ 0');
  check('scaleSceneUnits không sửa scene gốc', sc.nodes === sc100.nodes ? false : true, 'trả scene mới');
}
} else { console.log('SKIP  §2 convert case GLB→FBX — không có file GLB case (cây text-only, file nhị phân không đi kèm)'); }

// ---------- 3. Đơn vị cm ----------
if (fs.existsSync(CASE_GLB)) {
  try {
    const resCm = await convertGlbToFbx(caseBuf.buffer.slice(caseBuf.byteOffset, caseBuf.byteOffset + caseBuf.byteLength), { filename: 'hoathuong_rig_anim.glb', unit: 'cm' });
    const backCm = await verifyBack(resCm.bytes);
    check('unit cm: verify-back unit = 1', backCm.unit === 1, `unit=${backCm.unit}`);
    check('unit cm: verts vẫn 4597', backCm.verts === 4597, String(backCm.verts));
  } catch (e) {
    check('unit cm: convert + verify-back', false, e?.message || String(e));
  }
}

// ---------- 4. Fixture 0 clip ----------
if (fs.existsSync(FIXTURE_0CLIP)) {
  try {
    const f0 = fs.readFileSync(FIXTURE_0CLIP);
    const r0 = await convertGlbToFbx(f0.buffer.slice(f0.byteOffset, f0.byteOffset + f0.byteLength), { filename: 'hoathuong3_output.glb' });
    check('fixture 0 clip chuyển được', r0.report.source.clips.length === 0 && r0.report.result.clips.length === 0, `source clips ${r0.report.source.clips.length}, result clips ${r0.report.result.clips.length}`);
    check('fixture 0 clip có cảnh báo "không có clip"', r0.report.warnings.some(w => /không có clip/i.test(w)), r0.report.warnings.join(' | '));
  } catch (e) {
    check('fixture 0 clip chuyển được', false, e?.message || String(e));
  }
} else {
  console.log(`SKIP  fixture 0 clip — không có file ${FIXTURE_0CLIP}`);
}

// ---------- 5. Hủy thật ----------
if (caseBuf) {
try {
  await convertGlbToFbx(caseBuf.buffer.slice(caseBuf.byteOffset, caseBuf.byteOffset + caseBuf.byteLength), { filename: 'hoathuong_rig_anim.glb', isCancelled: () => true });
  check('hủy: ném lỗi CANCELLED', false, 'không ném lỗi');
} catch (e) {
  check('hủy: ném lỗi CANCELLED', e?.code === 'CANCELLED', e?.message || String(e));
}
}

// ---------- 6. Input xấu ----------
try {
  await convertGlbToFbx(new ArrayBuffer(0), { filename: 'empty.glb' });
  check('input rỗng: lỗi rõ ràng', false, 'không ném lỗi');
} catch (e) { check('input rỗng: lỗi rõ ràng', /rỗng|0 byte/i.test(e?.message || ''), e?.message || String(e)); }
try {
  await convertGlbToFbx(new TextEncoder().encode('hello, not a glb'), { filename: 'hello.glb' });
  check('input không phải GLB: lỗi rõ ràng', false, 'không ném lỗi');
} catch (e) { check('input không phải GLB: lỗi rõ ràng', /không parse|GLB|magic/i.test(e?.message || ''), e?.message || String(e)); }
if (caseBuf) {
try {
  await convertGlbToFbx(caseBuf.buffer.slice(caseBuf.byteOffset, caseBuf.byteOffset + caseBuf.byteLength), { filename: 'model.fbx' });
  check('đuôi file không phải .glb: lỗi rõ ràng', false, 'không ném lỗi');
} catch (e) { check('đuôi file không phải .glb: lỗi rõ ràng', /\.glb/i.test(e?.message || ''), e?.message || String(e)); }
} else { console.log('SKIP  đuôi file không phải .glb — cần GLB case thật (cây text-only)'); }

// ---------- 7. Hàm pure ----------
check('detectFbxFormat(text ASCII) = ascii', detectFbxFormat(new TextEncoder().encode('; FBX 7.4.0 project file\nFBXHeaderExtension:  {')) === 'ascii');
check('isFbxAscii(text ASCII) = true', isFbxAscii(new TextEncoder().encode('; FBX 7.4.0 project file\nFBXHeaderExtension:  {')) === true);
const pngHead = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0x00, 0, 0, 0x02, 0x00]);
const pngSize = imageSize(pngHead);
check('imageSize đọc PNG 1024×512', pngSize && pngSize.w === 1024 && pngSize.h === 512, JSON.stringify(pngSize));
check('imageSize(bytes rác) = null', imageSize(new Uint8Array([1, 2, 3])) === null);

// ---------- Tổng kết ----------
console.log(`\n${pass} PASS / ${fail} FAIL`);
if (failures.length) console.log('FAILURES: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
