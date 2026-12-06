// test-meshy-ultra.js — Node tests cho Đội D (Export / Retarget / Verify).
// Kiểm tĩnh + kiểm hàm pure, KHÔNG cần browser/DOM:
//   - 3 file JS mới tồn tại (meshy-ultra.js Đội B, meshy-ultra-rig.js Đội C,
//     meshy-ultra-export.js Đội D);
//   - node --check pass;
//   - các hàm expose có mặt (đọc file dạng text + typeof từ import thật);
//   - số liệu case study trong JS khớp BAO_CAO.md + rc_hoathuong.json
//     (9 clip, 1.332.924 B, 59 xương, 4.597 verts);
//   - 9 file BVH case Hòa Thượng 3 tồn tại đúng tên;
//   - API Manager khi chưa có key trả lỗi rõ ràng, không giả vờ chạy.
// Run: node test/test-meshy-ultra.js   (exit 0 khi pass; SKIP không tính fail)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  HOATHUONG_CASE, HOATHUONG_BVH_FILES, HOATHUONG_BVH_BASE,
  API_STATUS_DEFAULT, FBX_USDZ_NOTE, BVH_UNSUPPORTED_MESSAGE,
  getHoathuongCaseStudy, getHoathuongBvhFiles, isHoathuongCase,
  countGltf, countOriginal, validateGlbRoundTrip,
  exportGlb, validateExportedGlb, downloadBlob,
  downloadHoathuongBvh, exportBvhForCurrentModel,
  buildBoneMap, computeScaleCompensation, retargetClipTracks, scoreRetarget,
  createApiManager, buildQualityReport, formatBytes,
  initMeshyUltraExport,
} from '../js/meshy-ultra-export.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(homedir(), 'workspace', 'hoathuong3-zip-analysis', 'pkg');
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
function nodeCheck(file) {
  try { execFileSync('node', ['--check', file], { stdio: 'pipe' }); return true; }
  catch { return false; }
}

// ---------- 1. 3 file JS mới tồn tại ----------
const exportJsPath = path.join(ROOT, 'js', 'meshy-ultra-export.js');
check('file: js/meshy-ultra-export.js tồn tại (Đội D)', fs.existsSync(exportJsPath));
for (const f of ['js/meshy-ultra.js', 'js/meshy-ultra-rig.js']) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p)) check(`file: ${f} tồn tại`, true);
  else skipCheck(`file: ${f} tồn tại`, 'Đội B/C chưa giao file — không phải lỗi Đội D');
}
const exportJs = read(exportJsPath);

// ---------- 2. node --check ----------
check('syntax: node --check js/meshy-ultra-export.js', nodeCheck(exportJsPath));
check('syntax: node --check test/test-meshy-ultra.js', nodeCheck(path.join(ROOT, 'test', 'test-meshy-ultra.js')));

// ---------- 3. Hàm expose có mặt (text + typeof từ import thật) ----------
for (const fn of ['exportGlb', 'validateExportedGlb', 'validateGlbRoundTrip', 'countGltf',
  'countOriginal', 'downloadBlob', 'downloadHoathuongBvh', 'exportBvhForCurrentModel',
  'buildBoneMap', 'computeScaleCompensation', 'retargetClipTracks', 'scoreRetarget',
  'createApiManager', 'buildQualityReport', 'getHoathuongCaseStudy', 'getHoathuongBvhFiles',
  'isHoathuongCase', 'formatBytes', 'initMeshyUltraExport']) {
  check(`expose: tên ${fn} có trong file`, exportJs.includes(fn));
}
for (const [name, fn] of [
  ['exportGlb', exportGlb], ['validateExportedGlb', validateExportedGlb],
  ['validateGlbRoundTrip', validateGlbRoundTrip], ['countGltf', countGltf],
  ['countOriginal', countOriginal], ['downloadBlob', downloadBlob],
  ['downloadHoathuongBvh', downloadHoathuongBvh], ['exportBvhForCurrentModel', exportBvhForCurrentModel],
  ['buildBoneMap', buildBoneMap], ['computeScaleCompensation', computeScaleCompensation],
  ['retargetClipTracks', retargetClipTracks], ['scoreRetarget', scoreRetarget],
  ['createApiManager', createApiManager], ['buildQualityReport', buildQualityReport],
  ['getHoathuongCaseStudy', getHoathuongCaseStudy], ['getHoathuongBvhFiles', getHoathuongBvhFiles],
  ['isHoathuongCase', isHoathuongCase], ['formatBytes', formatBytes],
  ['initMeshyUltraExport', initMeshyUltraExport],
]) {
  check(`expose: typeof ${name} === 'function'`, typeof fn === 'function');
}
check('expose: window.MeshyUltraExport được gán (guard typeof window)',
  exportJs.includes('window.MeshyUltraExport = {') && exportJs.includes("typeof window !== 'undefined'"));
check('expose: API Manager có đủ 8 method trong createApiManager',
  ['getCapabilities()', 'validateInput(', 'submitTask(', 'getTaskStatus(', 'getTaskResult(', 'cancelTask(', 'downloadAssets(', 'validateOutput(']
    .every((s) => exportJs.includes(s)));

// ---------- 4. Số liệu case study khớp BAO_CAO.md + rc_hoathuong.json ----------
const rcPath = path.join(PKG, 'rc_hoathuong.json');
const baoPath = path.join(PKG, 'BAO_CAO.md');
const rcExists = fs.existsSync(rcPath);
const baoExists = fs.existsSync(baoPath);
check('case study: rc_hoathuong.json tồn tại', rcExists);
check('case study: BAO_CAO.md tồn tại', baoExists);
let rc = null, bao = '';
if (rcExists) { rc = JSON.parse(read(rcPath)); if (Array.isArray(rc)) rc = rc[0]; }
if (baoExists) bao = read(baoPath);
if (rc) {
  const cs = getHoathuongCaseStudy();
  check('case study: 9 clip (rc meta.animations)', cs.clipCount === 9 && rc.meta.animations === 9, `JS=${cs.clipCount}, rc=${rc.meta.animations}`);
  check('case study: 1.332.924 B (rc meta.size)', cs.sizeBytes === 1332924 && rc.meta.size === 1332924, `JS=${cs.sizeBytes}, rc=${rc.meta.size}`);
  check('case study: 59 xương (rc meta.joints)', cs.bones === 59 && rc.meta.joints === 59, `JS=${cs.bones}, rc=${rc.meta.joints}`);
  check('case study: 4.597 verts (rc meta.verts)', cs.verts === 4597 && rc.meta.verts === 4597, `JS=${cs.verts}, rc=${rc.meta.verts}`);
  check('case study: 5.492 tris (rc meta.tris)', cs.tris === 5492 && rc.meta.tris === 5492, `JS=${cs.tris}, rc=${rc.meta.tris}`);
  check('case study: cao 1,7 m (rc meta.height)', cs.heightM === 1.7 && rc.meta.height === 1.7);
  check('case study: điểm legacy 90 / mới 81', cs.scoreLegacy === 90 && rc.score === 90 && cs.scoreNew === 81 && rc.score_new === 81, `JS=${cs.scoreLegacy}/${cs.scoreNew}, rc=${rc.score}/${rc.score_new}`);
  check('case study: FAIL 6 legacy / 51 toàn bộ', cs.failsLegacy === 6 && rc.fails === 6 && cs.failsAll === 51 && rc.fails_all === 51, `JS=${cs.failsLegacy}/${cs.failsAll}, rc=${rc.fails}/${rc.fails_all}`);
  check('case study: WARN 35 legacy / 91 toàn bộ', cs.warnsLegacy === 35 && rc.warns === 35 && cs.warnsAll === 91 && rc.warns_all === 91, `JS=${cs.warnsLegacy}/${cs.warnsAll}, rc=${rc.warns}/${rc.warns_all}`);
  check('case study: đủ 9 tên clip trong JS', cs.clips.length === 9
    && cs.clips.map((c) => c.name).join(',') === 'Idle,Walk,Run,Attack,ThieuLam_HoQuyen_Ho,ThieuLam_HacQuyen_Hac,ThieuLam_BaoQuyen_Bao,ThieuLam_XaQuyen_Ran,ThieuLam_LongQuyen_Rong');
}
if (bao) {
  check('case study: BAO_CAO.md ghi 1,33 MB', bao.includes('1,33 MB'));
  check('case study: BAO_CAO.md ghi 59 xương (57 + 2 phụ)', bao.includes('59') && bao.includes('57 xương'));
  check('case study: BAO_CAO.md ghi 4.597 đỉnh', bao.includes('4.597'));
  check('case study: BAO_CAO.md ghi 9 clip / 81 điểm / 51 FAIL', bao.includes('9 clip') && bao.includes('81 điểm') && bao.includes('51 FAIL'));
  for (const name of ['ThieuLam_HoQuyen_Ho', 'ThieuLam_HacQuyen_Hac', 'ThieuLam_BaoQuyen_Bao', 'ThieuLam_XaQuyen_Ran', 'ThieuLam_LongQuyen_Rong']) {
    check(`case study: BAO_CAO.md có clip ${name}`, bao.includes(name) && exportJs.includes(name));
  }
}

// ---------- 5. 9 file BVH case Hòa Thượng 3 ----------
const bvhDir = path.join(ROOT, 'assets', 'meshy-case-hoathuong3', 'bvh');
check('bvh: đủ 9 file trong danh sách JS', HOATHUONG_BVH_FILES.length === 9);
check('bvh: base path ../assets/meshy-case-hoathuong3/bvh/ (tính từ tools/)',
  HOATHUONG_BVH_BASE === '../assets/meshy-case-hoathuong3/bvh/');
if (fs.existsSync(bvhDir)) {
  for (const f of HOATHUONG_BVH_FILES) {
    check(`bvh: ${f} tồn tại`, fs.existsSync(path.join(bvhDir, f)));
  }
} else {
  skipCheck('bvh: 9 file BVH case Hòa Thượng 3', 'file nhị phân không có trong cây text-only — xem README');
}
{
  const listed = getHoathuongBvhFiles();
  check('bvh: getHoathuongBvhFiles() trả 9 url đúng base',
    listed.length === 9 && listed.every((x) => x.url === HOATHUONG_BVH_BASE + x.name));
  check('bvh: model khác → thông báo "chưa hỗ trợ", không bịa file',
    BVH_UNSUPPORTED_MESSAGE.includes('Chưa hỗ trợ xuất BVH từ clip procedural trong trình duyệt'));
  const other = await exportBvhForCurrentModel({ id: 'model-khac', name: 'robot.glb' });
  check('bvh: exportBvhForCurrentModel(model khác) trả ok:false + reason unsupported_model',
    other.ok === false && other.reason === 'unsupported_model');
  check('bvh: isHoathuongCase nhận đúng case, từ chối model khác',
    isHoathuongCase({ name: 'hoathuong_rig_anim.glb' }) === true
    && isHoathuongCase({ id: 'hoathuong3' }) === true
    && isHoathuongCase({ name: 'robot.glb' }) === false
    && isHoathuongCase(null) === false);
}

// ---------- 6. API Manager: chưa có key → lỗi rõ ràng, không giả vờ ----------
{
  const api = createApiManager('meshy');
  check('api: trạng thái mặc định đúng câu spec', API_STATUS_DEFAULT.startsWith('Chưa kết nối')
    && API_STATUS_DEFAULT.includes('KHÔNG nhập API key vào trang này'));
  check('api: getCapabilities() báo needsApiKey + needsCredits, connected=false',
    (() => { const c = api.getCapabilities(); return c.needsApiKey === true && c.needsCredits === true && c.connected === false && c.baseUrl === 'https://api.meshy.ai'; })());
  check('api: getCapabilities() liệt kê endpoint rigging/animation/text-to-motion',
    (() => { const c = api.getCapabilities(); return c.endpoints.rigging === '/v2/rigging/tasks' && c.endpoints.animation === '/v2/animations/tasks' && c.endpoints.textToMotion === '/v2/text-to-motion/tasks'; })());
  const sub = await api.submitTask({ kind: 'text-to-3d', prompt: 'a monk' });
  check('api: submitTask khi chưa có key trả NO_API_KEY', sub.ok === false && sub.error === 'NO_API_KEY', sub.message || '');
  const st = await api.getTaskStatus('task_x');
  check('api: getTaskStatus khi chưa có key trả NO_API_KEY', st.ok === false && st.error === 'NO_API_KEY');
  const res = await api.getTaskResult('task_x');
  check('api: getTaskResult khi chưa có key trả NO_API_KEY', res.ok === false && res.error === 'NO_API_KEY');
  const can = await api.cancelTask('task_x');
  check('api: cancelTask khi chưa có key trả NO_API_KEY', can.ok === false && can.error === 'NO_API_KEY');
  const dl = await api.downloadAssets('task_x');
  check('api: downloadAssets khi chưa có key trả NO_API_KEY', dl.ok === false && dl.error === 'NO_API_KEY');
  check('api: validateInput bắt thiếu prompt / thiếu modelUrl',
    api.validateInput({ kind: 'text-to-3d' }).ok === false
    && api.validateInput({ kind: 'rigging' }).ok === false
    && api.validateInput({ kind: 'text-to-3d', prompt: 'x' }).ok === true);
  check('api: validateOutput kiểm tra thật (glbBytes>0, taskStatus hợp lệ)',
    api.validateOutput({ glbBytes: 0 }).ok === false
    && api.validateOutput({ modelUrl: 'https://example.com/a.glb', glbBytes: 123, taskStatus: 'SUCCEEDED' }).ok === true);
  check('api: không lưu key vào localStorage / không render key (không có chuỗi localStorage.setItem với key)',
    !/localStorage\s*\.\s*setItem\s*\([^)]*[Kk]ey/.test(exportJs));
  check('api: provider lạ throw lỗi rõ ràng',
    (() => { try { createApiManager('khong-co'); return false; } catch (e) { return /không hỗ trợ/.test(e.message); } })());
}

// ---------- 7. Hàm pure: retarget + round-trip + quality ----------
// Retarget bone map
{
  const m = buildBoneMap('mixamo', 'ue5');
  check('retarget: mixamo→ue5 map đủ 21 role, Hips→pelvis',
    m.ok === true && m.mappedCount === 21 && m.map['mixamorig:Hips'] === 'pelvis' && m.unmapped.length === 0);
  const u = buildBoneMap('mixamo', 'unity');
  check('retarget: mixamo→unity LeftArm→LeftUpperArm', u.map['mixamorig:LeftArm'] === 'LeftUpperArm');
  const r = buildBoneMap('mixamo', 'rigify');
  check('retarget: mixamo→rigify LeftUpLeg→thigh.L', r.map['mixamorig:LeftUpLeg'] === 'thigh.L');
  check('retarget: hệ lạ trả ok:false + message', buildBoneMap('mixamo', 'khong-co').ok === false);
  const sc = computeScaleCompensation({ sourceHeight: 1.7, targetHeight: 1.8 });
  check('retarget: bù scale 1,7→1,8 m = ×1,0588…, ghi rõ chưa có số đo chi',
    sc.ok === true && Math.abs(sc.scale - 18 / 17) < 1e-9 && sc.note.includes('chưa có số đo chiều dài chi'));
  const sc2 = computeScaleCompensation({ sourceHeight: 1.7, targetHeight: 1.7, sourceLimbs: { upperLeg: 0.4 }, targetLimbs: { upperLeg: 0.44 } });
  check('retarget: bù từng đoạn chi khi có số đo (upperLeg ×1,1)', sc2.ok === true && Math.abs(sc2.limbs.upperLeg - 1.1) < 1e-9);
  check('retarget: thiếu chiều cao → ok:false', computeScaleCompensation({}).ok === false);
  const rt = retargetClipTracks({ tracks: [{ node: 'mixamorig:Hips' }, { node: 'XaLa' }] }, buildBoneMap('mixamo', 'ue5'));
  check('retarget: track map được đổi tên, track lạ vào dropped (không đoán)',
    rt.mappedCount === 1 && rt.tracks[0].node === 'pelvis' && rt.dropped.includes('XaLa'));
  const s0 = scoreRetarget(null);
  check('retarget: chưa có số đo → score null + ghi rõ lý do (không bịa điểm)',
    s0.score === null && /Chưa có số đo thật/.test(s0.reason || ''));
  const s1 = scoreRetarget({ jointAlignmentMm: 0, footContactMm: 0 });
  check('retarget: số đo hoàn hảo (0 mm) → score 100', s1.score === 100);
  const s2 = scoreRetarget({ jointAlignmentMm: 25, footContactMm: 0 });
  check('retarget: lệch khớp 25 mm → score 50 (tuyến tính, ngưỡng 50 mm)', s2.score === 50);
}
// Round-trip validation
{
  const orig = { nodes: 10, animations: 9, textures: 3, meshes: 2, skins: 1 };
  const same = validateGlbRoundTrip(orig, { ...orig });
  check('round-trip: số đếm khớp hết → PASS', same.pass === true && same.checks.length === 5);
  const diff = validateGlbRoundTrip(orig, { nodes: 10, animations: 8, textures: 3, meshes: 2, skins: 1 });
  check('round-trip: lệch 1 animation (9→8) → FAIL + chỉ rõ mục lệch',
    diff.pass === false && diff.checks.find((c) => c.label === 'animations').pass === false);
  const c = countGltf({ scene: { traverse: (fn) => { for (let i = 0; i < 4; i++) fn({}); } }, animations: [{}, {}], parser: { json: { textures: [{}, {}], meshes: [{}], skins: [{}] } } });
  check('round-trip: countGltf đếm thật (4 node / 2 anim / 2 texture)',
    c.nodes === 4 && c.animations === 2 && c.textures === 2);
  const co = countOriginal({ scene: null, clips: [{}, {}, {}] });
  check('countOriginal: không scene → nodes 0, animations = số clip', co.nodes === 0 && co.animations === 3);
}
// Export GLB guards (không có exporter/scene thật trong Node)
{
  const noScene = await exportGlb({ scene: null, clips: [], exporter: null });
  check('exportGlb: chưa có model → ok:false + reason no_scene', noScene.ok === false && noScene.reason === 'no_scene');
  const noExp = await exportGlb({ scene: {}, clips: [], exporter: null });
  check('exportGlb: chưa có GLTFExporter → ok:false + reason no_exporter', noExp.ok === false && noExp.reason === 'no_exporter');
  const noBlob = await validateExportedGlb({ blob: null, originalCounts: {}, loader: null });
  check('validateExportedGlb: chưa có blob → ok:false', noBlob.ok === false && noBlob.reason === 'no_blob');
  const noLoader = await validateExportedGlb({ blob: new Blob(['x']), originalCounts: {}, loader: null });
  check('validateExportedGlb: chưa có GLTFLoader → ok:false, không bịa kết quả', noLoader.ok === false && noLoader.reason === 'no_loader');
  const noDom = downloadBlob(new Blob(['x']), 'a.glb');
  check('downloadBlob: ở Node (không DOM) → ok:false + reason no_dom', noDom.ok === false && noDom.reason === 'no_dom');
}
// FBX/USDZ note + quality report
// SỬA 2026-12-06 (Đội 6): assertion cũ LỖI THỜI — từ khi Đội 2 giao xuất FBX
// binary 7.4 trong trình duyệt (js/meshy-fbx-export.js, round-trip PASS),
// FBX ĐÃ xuất được trực tiếp; chỉ còn USDZ là chưa xuất được (cần Blender).
// Ghi chú hiện tại trong js/meshy-ultra-export.js phản ánh đúng điều này.
check('fbx/usdz: ghi rõ FBX xuất được trong trình duyệt (panel binary 7.4) + USDZ vẫn cần Blender',
  FBX_USDZ_NOTE.includes('FBX xuất được trong trình duyệt')
  && FBX_USDZ_NOTE.includes('USDZ') && FBX_USDZ_NOTE.includes('Blender') && exportJs.includes('FBX_USDZ_NOTE'));
{
  const rep = buildQualityReport({});
  check('quality: điểm case study đúng 90/81, FAIL 6/51, WARN 35/91',
    rep.caseStudy.scoreLegacy === 90 && rep.caseStudy.scoreNew === 81
    && rep.caseStudy.failsLegacy === 6 && rep.caseStudy.failsAll === 51
    && rep.caseStudy.warnsLegacy === 35 && rep.caseStudy.warnsAll === 91);
  check('quality: chưa có check Đội C → total 0 + ghi rõ, không bịa tỉ lệ',
    rep.teamC.total === 0 && /Chưa có check của Đội C/.test(rep.teamC.note || ''));
  const rep2 = buildQualityReport({ teamCChecks: [{ id: 'a', status: 'PASS' }, { id: 'b', status: 'FAIL' }, { id: 'c', status: 'WARN' }] });
  check('quality: check Đội C đếm thật (1 PASS / 1 FAIL / 1 WARN)',
    rep2.teamC.total === 3 && rep2.teamC.pass === 1 && rep2.teamC.fail === 1 && rep2.teamC.warn === 1);
  check('formatBytes: 1332924 B = 1.27 MB', formatBytes(1332924) === '1.27 MB');
}

// ---------- 8. tools/meshy.html (Đội A): load file này cuối cùng ----------
{
  const htmlPath = path.join(ROOT, 'tools', 'meshy.html');
  if (!fs.existsSync(htmlPath)) {
    skipCheck('html: tools/meshy.html load meshy-ultra-export.js cuối cùng', 'Đội A chưa giao tools/meshy.html — Đội D không sửa file của đội khác');
  } else {
    const html = read(htmlPath);
    const i = html.indexOf('meshy-ultra-export.js');
    check('html: tools/meshy.html có load meshy-ultra-export.js', i > -1);
    if (i > -1) {
      check('html: meshy-ultra-export.js load sau meshy-ultra.js và meshy-ultra-rig.js',
        html.indexOf('meshy-ultra.js') < i && html.indexOf('meshy-ultra-rig.js') < i);
      check('html: có #mu-export-bvh-btn và #mu-api-status', html.includes('mu-export-bvh-btn') && html.includes('mu-api-status'));
    }
  }
}

console.log(`\n==== ${pass} PASS / ${fail} FAIL / ${skip} SKIP ====`);
if (skips.length) console.log('Skipped:\n' + skips.map((s) => '  - ' + s).join('\n'));
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
