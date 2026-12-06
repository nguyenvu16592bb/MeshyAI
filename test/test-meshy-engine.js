// test-meshy-engine.js — Node tests cho Đội 4 (kiểm chứng engine Meshy).
// Kiểm được trong Node (không DOM/WebGL):
//   1. node --check mọi JS của engine (ultra + rig + export + deps);
//   2. import thật meshy-ultra-rig.js / meshy-ultra-export.js / meshy-text2motion.js
//      (meshy-ultra.js KHÔNG import được trong Node: top-level dùng window +
//      document — kiểm bằng đọc text, xem §6);
//   3. parse nhị phân GLB case Hòa Thượng 3 thật trên đĩa (magic, JSON chunk,
//      9 clip + thời lượng đo từ accessor, 59 joints, 4597 verts, 5492 tris,
//      3 texture, 1 skin) đối chiếu CASE_CLIPS_EXPECTED / CASE_SIZE_BYTES
//      trích từ text js/meshy-ultra.js — không bịa số;
//   4. hàm pure của rig (clip library 81, IK 2 xương, scanBones khi chưa có
//      host, text-to-motion) + export guards (đã có ở test-meshy-ultra.js
//      nên ở đây chỉ kiểm lại điểm nối, không lặp lại toàn bộ);
//   5. wiring tools/meshy.html ↔ id DOM mà meshy-ultra.js dùng.
// CHỈ kiểm được trên trình duyệt thật (SKIP ở đây, xem báo cáo browser):
//   renderer/WebGL init, loadCase() qua GLTFLoader, phát đủ 9 clip,
//   export GLB + đọc lại khớp (GLTFExporter/GLTFLoader trong trang).
// Run: node test/test-meshy-engine.js   (exit 0 khi pass; SKIP không tính fail)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  RIG_TYPES, SKELETON_TEMPLATES, REPAIR_THRESHOLDS, HOATHUONG3_META,
  HOATHUONG3_KNOWN_ISSUES, clipLibraryStats, findClipByKind, listClips,
  solveTwoBoneIK, solveLimbIK, scanBones, applyPoseOffsets, getHostState,
} from '../js/meshy-ultra-rig.js';
import { parseMotionText, synthesizeMotionPlan } from '../js/meshy-text2motion.js';
import { getHoathuongCaseStudy } from '../js/meshy-ultra-export.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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

// ---------- 1. node --check mọi JS engine ----------
const ENGINE_FILES = [
  'js/meshy-ultra.js', 'js/meshy-ultra-rig.js', 'js/meshy-ultra-export.js',
  'js/meshy-smartrig.js', 'js/meshy-text2motion.js', 'js/meshy-clips.js',
  'js/packs.js', 'js/meshy-engine.js', 'js/meshy-engine-fbx.js',
  'js/meshy-engine-record.js', 'js/meshy-engine-features.js',
  'js/meshy-fbx-export.js', 'js/meshy-video-recorder.js',
  'test/test-meshy-engine.js',
];
for (const f of ENGINE_FILES) {
  check(`syntax: node --check ${f}`, nodeCheck(path.join(ROOT, f)));
}

// ---------- 2. meshy-ultra.js: kiểm bằng text (không import được ở Node) ----------
const ultraJs = read(path.join(ROOT, 'js', 'meshy-ultra.js'));
check('ultra: importmap dùng three@0.160.0 (khớp tools/meshy.html)',
  ultraJs.includes("from 'three'") && read(path.join(ROOT, 'tools', 'meshy.html')).includes('three@0.160.0'));
check('ultra: CASE_URL trỏ đúng file case', ultraJs.includes("CASE_URL = '../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb'"));
check('ultra: CASE_SIZE_BYTES = 1332924', ultraJs.includes('CASE_SIZE_BYTES = 1332924'));
check('ultra: CASE_BONES = 59', ultraJs.includes('CASE_BONES = 59'));
check('ultra: window.MeshyUltra expose đủ API (init/loadCase/playClip/pause/play/backup/rollback/getState)',
  ['init,', 'loadCase,', 'playClip,', 'pause: pauseClip,', 'play: resumeClip,', 'backup,', 'rollback,', 'getState,']
    .every((s) => ultraJs.includes(s)));
check('ultra: top-level dùng window/document nên KHÔNG import được ở Node (ghi rõ, không phải lỗi)',
  ultraJs.includes('window.MeshyUltra = MeshyUltra') && ultraJs.includes('document.readyState'));
check('ultra: renderer dùng WebGLRenderer + OrbitControls + GridHelper + ground y=0',
  ultraJs.includes('new THREE.WebGLRenderer') && ultraJs.includes('new OrbitControls')
  && ultraJs.includes('new THREE.GridHelper') && ultraJs.includes('position.y = -0.001'));
check('ultra: loadCase đối chiếu đủ 9 clip + thời lượng, lệch chỉ log cảnh báo',
  ultraJs.includes('CASE_CLIPS_EXPECTED') && ultraJs.includes('thiếu clip so với kỳ vọng')
  && ultraJs.includes('thời lượng lệch kỳ vọng'));
check('ultra: CÓ setCameraView/setWireframe/setSkeletonVisible/setWeightVisible/setGridVisible (toolbar fallback khi chưa có engine)',
  ['function setCameraView', 'function setWireframe', 'function setSkeletonVisible',
   'function setWeightVisible', 'function setGridVisible']
    .every((s) => ultraJs.includes(s))
  && ['setCameraView,', 'setWireframe,', 'setSkeletonVisible,', 'setWeightVisible,', 'setGridVisible,']
    .every((s) => ultraJs.includes(s)));
// Trích CASE_CLIPS_EXPECTED từ text để đối chiếu GLB thật ở §3.
const expectedClips = [];
{
  const m = ultraJs.match(/CASE_CLIPS_EXPECTED = \[([\s\S]*?)\];/);
  check('ultra: trích được CASE_CLIPS_EXPECTED từ text', !!m);
  if (m) {
    for (const [, name, dur] of m[1].matchAll(/\{\s*name:\s*'([^']+)',\s*duration:\s*([0-9.]+)\s*\}/g)) {
      expectedClips.push({ name, duration: Number(dur) });
    }
  }
}
check('ultra: CASE_CLIPS_EXPECTED đủ 9 clip', expectedClips.length === 9,
  expectedClips.map((c) => c.name).join(','));

// ---------- 3. Parse GLB case thật trên đĩa (pure Node, không cần three) ----------
const GLB_PATH = path.join(ROOT, 'assets', 'meshy-case-hoathuong3', 'hoathuong_rig_anim.glb');
if (fs.existsSync(GLB_PATH)) {
const glbBuf = fs.readFileSync(GLB_PATH);
check('glb: file case đúng 1.332.924 B', glbBuf.length === 1332924, `${glbBuf.length} B`);
let glb = null;
{
  check('glb: magic "glTF"', glbBuf.toString('ascii', 0, 4) === 'glTF');
  check('glb: version 2', glbBuf.readUInt32LE(4) === 2);
  check('glb: chunk đầu là JSON', glbBuf.readUInt32LE(16) === 0x4E4F534A);
  const jsonLen = glbBuf.readUInt32LE(12);
  glb = JSON.parse(glbBuf.toString('utf8', 20, 20 + jsonLen));
  check('glb: asset.version 2.0', glb.asset && glb.asset.version === '2.0');
  check('glb: không cần extension (extensionsRequired rỗng/vắng)',
    !glb.extensionsRequired || glb.extensionsRequired.length === 0,
    JSON.stringify(glb.extensionsRequired || []));
}
if (glb) {
  check('glb: đúng 62 node', Array.isArray(glb.nodes) && glb.nodes.length === 62, `nodes=${glb.nodes?.length}`);
  check('glb: đúng 1 mesh', Array.isArray(glb.meshes) && glb.meshes.length === 1);
  const prim = glb.meshes[0]?.primitives?.[0];
  const posAcc = glb.accessors?.[prim?.attributes?.POSITION];
  const idxAcc = glb.accessors?.[prim?.indices];
  check('glb: mesh 4.597 verts (POSITION count)', posAcc?.count === 4597, `count=${posAcc?.count}`);
  check('glb: mesh 5.492 tris (indices/3)', idxAcc?.count === 5492 * 3, `indices=${idxAcc?.count}`);
  check('glb: đúng 1 skin', Array.isArray(glb.skins) && glb.skins.length === 1);
  check('glb: skin đúng 59 joints', glb.skins[0]?.joints?.length === 59, `joints=${glb.skins[0]?.joints?.length}`);
  check('glb: đúng 3 texture', Array.isArray(glb.textures) && glb.textures.length === 3, `textures=${glb.textures?.length}`);
  check('glb: đúng 3 image', Array.isArray(glb.images) && glb.images.length === 3);
  check('glb: đúng 9 animation', Array.isArray(glb.animations) && glb.animations.length === 9, `animations=${glb.animations?.length}`);
  // Thời lượng mỗi clip = max của accessor input của sampler đầu.
  const durOf = (anim) => {
    const s = anim.samplers?.[0];
    if (s == null) return null;
    const acc = glb.accessors?.[s.input];
    return acc?.max?.[0] ?? null;
  };
  for (const exp of expectedClips) {
    const anim = (glb.animations || []).find((a) => a.name === exp.name);
    const d = anim ? durOf(anim) : null;
    check(`glb: clip ${exp.name} tồn tại, thời lượng ${exp.duration}s`,
      !!anim && d != null && Math.abs(d - exp.duration) <= 0.05,
      d == null ? 'không đo được' : `đo ${d}s`);
  }
  const chanCounts = (glb.animations || []).map((a) => a.channels?.length || 0);
  check('glb: mỗi clip 45–47 channel (đúng như tools/meshy.html ghi)',
    chanCounts.every((n) => n >= 45 && n <= 47), chanCounts.join(','));
}
const bvhDir = path.join(ROOT, 'assets', 'meshy-case-hoathuong3', 'bvh');
const bvhFiles = ['Idle.bvh', 'Walk.bvh', 'Run.bvh', 'Attack.bvh', 'ThieuLam_HoQuyen_Ho.bvh',
  'ThieuLam_HacQuyen_Hac.bvh', 'ThieuLam_BaoQuyen_Bao.bvh', 'ThieuLam_XaQuyen_Ran.bvh',
  'ThieuLam_LongQuyen_Rong.bvh'];
for (const f of bvhFiles) {
  const p = path.join(bvhDir, f);
  check(`bvh: ${f} tồn tại, >0 B`, fs.existsSync(p) && fs.statSync(p).size > 0,
    fs.existsSync(p) ? `${fs.statSync(p).size} B` : 'thiếu file');
}
} else { skipCheck('glb/bvh: case Hòa Thượng 3 (GLB 1.332.924 B + 9 BVH)', 'file nhị phân không có trong cây text-only — xem README'); }

// ---------- 4. Rig: hàm pure import thật ----------
{
  const stats = clipLibraryStats();
  check('rig: thư viện đúng 81 clip procedural (5 pack human)', stats.total === 81, `total=${stats.total}`);
  check('rig: byKind cộng lại = 81', Object.values(stats.byKind).reduce((a, b) => a + b, 0) === 81);
  check('rig: đủ 5 pack (attack-melee, motifect-daily, basic-states-12, combat-12, wuxia-12)',
    stats.packs.length === 5 && stats.packs.every((p) => p.clips > 0));
  check('rig: note ghi rõ 81 clip PROCEDURAL, không phải 600+ preset Meshy thật',
    /PROCEDURAL/.test(stats.note) && /600\+/.test(stats.note));
  check('rig: findClipByKind(walk) trả basic_walk', findClipByKind('walk')?.id === 'basic_walk');
  check('rig: findClipByKind(lạ) trả null, không bịa', findClipByKind('khong-co') === null);
  check('rig: listClips(idle) = 3', listClips('idle').length === 3);
  check('rig: listClips() đủ 81', listClips().length === 81);
  check('rig: RIG_TYPES đủ humanoid/chibi/quadruped/smart',
    ['humanoid', 'chibi', 'quadruped', 'smart'].every((id) => RIG_TYPES.some((t) => t.id === id)));
  check('rig: SKELETON_TEMPLATES có humanoid Mixamo',
    Array.isArray(SKELETON_TEMPLATES) && SKELETON_TEMPLATES.length > 0);
  check('rig: REPAIR_THRESHOLDS đủ 5 ngưỡng (slide 0.02, groundPen -0.005, handBody 0.12, jitter 5, contactY 0.03)',
    REPAIR_THRESHOLDS.slidePerFrameM === 0.02 && REPAIR_THRESHOLDS.groundPenM === -0.005
    && REPAIR_THRESHOLDS.handBodyM === 0.12 && REPAIR_THRESHOLDS.jitterDegPerFrame === 5
    && REPAIR_THRESHOLDS.contactYM === 0.03);
  check('rig: HOATHUONG3_META khớp case (59 xương, 9 clip, 90/81, 51 FAIL)',
    HOATHUONG3_META.bones === 59 && HOATHUONG3_META.clips === 9
    && HOATHUONG3_META.scoreLegacy === 90 && HOATHUONG3_META.scoreNew === 81
    && HOATHUONG3_META.fails === 51);
  check('rig: HOATHUONG3_KNOWN_ISSUES đủ 8 lỗi đã biết',
    HOATHUONG3_KNOWN_ISSUES.length === 8, HOATHUONG3_KNOWN_ISSUES.map((i) => i.id).join(','));
  const ik = solveTwoBoneIK(0.3, 0.3, 0.3);
  check('rig: IK 2 xương 0.3/0.3/0.3 → elbow 120°, shoulder 60°, reachable',
    ik.ok === true && ik.reachable === true && Math.abs(ik.elbowDeg - 120) < 1e-9
    && Math.abs(ik.shoulderDeg - 60) < 1e-9, `elbow=${ik.elbowDeg}, shoulder=${ik.shoulderDeg}`);
  const ikFar = solveTwoBoneIK(0.3, 0.3, 0.9);
  check('rig: IK ngoài tầm (0.9 > 0.6) → clamped, targetDist = maxReach 0.6',
    ikFar.ok === true && ikFar.reachable === false && ikFar.clamped === true && ikFar.targetDist === 0.6);
  check('rig: IK độ dài 0 → ok:false', solveTwoBoneIK(0, 0.3, 0.3).ok === false);
  check('rig: solveLimbIK chưa quét xương → ok:false + lý do',
    solveLimbIK('Hips', 'LeftUpLeg', 'LeftLeg', [0, 0, 0]).ok === false);
  const scan = scanBones();
  check('rig: scanBones khi chưa có host → ok:false, count 0, lý do rõ ràng',
    scan.ok === false && scan.count === 0 && /Chưa có model\/scene/.test(scan.reason || ''));
  check('rig: getHostState() khi chưa có host → null/false, không throw',
    (() => { try { return !getHostState(); } catch { return false; } })());
  const pose = await applyPoseOffsets();
  check('rig: applyPoseOffsets khi chưa có scene → ok:false',
    pose && pose.ok === false, pose?.reason || '');
}
{
  const parsed = parseMotionText('The character walks forward then bows');
  check('text2motion: parse "walks forward then bows" → 2 action walk + bow',
    parsed.ok === true && parsed.actions?.length === 2
    && parsed.actions[0].kind === 'walk' && parsed.actions[1].kind === 'bow');
  const plan = synthesizeMotionPlan(parsed, (kind) => findClipByKind(kind), 10);
  check('text2motion: synthesizeMotionPlan map được walk/bow sang clip thư viện, không bịa',
    plan && plan.ok === true && Array.isArray(plan.actions) && plan.actions.length === 2
    && plan.actions[0].clipId === 'basic_walk' && plan.actions[1].clipId === 'bow_greeting'
    && plan.actions.every((s) => s.clip));
  const unknown = parseMotionText('xyzzy plugh frobnication');
  check('text2motion: mô tả không hiểu → ok:false hoặc 0 action (không bịa clip)',
    unknown.ok === false || (unknown.actions || []).length === 0);
}

// ---------- 5. Export: điểm nối với ultra (cùng file case, cùng số liệu) ----------
{
  const cs = getHoathuongCaseStudy();
  check('export: getHoathuongCaseStudy().file = hoathuong_rig_anim.glb (khớp ultra CASE_URL)',
    cs.file === 'hoathuong_rig_anim.glb');
  check('export: case study 9 clip / 1.332.924 B / 59 xương (khớp ultra + GLB thật §3)',
    cs.clipCount === 9 && cs.sizeBytes === 1332924 && cs.bones === 59);
}

// ---------- 6. Wiring HTML ↔ id DOM ----------
{
  const html = read(path.join(ROOT, 'tools', 'meshy.html'));
  const needIds = ['mu-viewport', 'mu-status', 'mu-log', 'mu-progress-bar', 'mu-progress-label',
    'mu-progress-cancel', 'mu-clip-list', 'mu-play-btn', 'mu-pause-btn', 'mu-backup-btn',
    'mu-rollback-btn', 'mu-upload', 'mu-upload-btn', 'mu-sample-btn', 'mu-case-btn',
    'mu-case-load-btn', 'mu-fps', 'mu-timeline', 'mu-api-status', 'mu-export-bvh-btn'];
  for (const id of needIds) {
    check(`html: có #${id} mà engine dùng`, html.includes(`id="${id}"`));
  }
  check('html: importmap three@0.160.0 + addons', html.includes('three@0.160.0/build/three.module.js')
    && html.includes('three@0.160.0/examples/jsm/'));
  // SỬA 2026-12-06 (Đội 6): so sánh đúng thẻ <script src="..."> — indexOf
  // trần dính cả chữ trong bảng AT của trang (dòng AT-13 nhắc
  // "test-meshy-ultra.js" ở trước cả script tag) nên báo sai thứ tự.
  check('html: load đúng thứ tự ultra → rig → export',
    html.indexOf('src="../js/meshy-ultra.js"') < html.indexOf('src="../js/meshy-ultra-rig.js"')
    && html.indexOf('src="../js/meshy-ultra-rig.js"') < html.indexOf('src="../js/meshy-ultra-export.js"'));
  check('html: CÓ toolbar camera (6 preset data-cam) + toggle wireframe/skeleton/weight/grid + quay video + chụp PNG + toàn màn hình',
    ['data-cam="front"', 'data-cam="back"', 'data-cam="left"', 'data-cam="right"', 'data-cam="top"', 'data-cam="iso"']
      .every((s) => html.includes(s))
    && ['mu-toggle-wireframe', 'mu-toggle-skeleton', 'mu-toggle-weight', 'mu-toggle-grid',
        'mu-record-goto-btn', 'mu-snapshot-btn-top', 'mu-fullscreen-btn', 'mu-export-fbx-btn',
        'mu-record-panel', 'meshy-engine-canvas', 'mu-engine-status']
      .every((id) => html.includes(`id="${id}"`)));
  const optionalMissing = ['mu-progress', 'mu-progress-pct', 'mu-progress-fill', 'mu-progress-time',
    'mu-fullscreen-btn', 'mu-file-input', 'mu-load-sample-btn', 'mu-load-case-btn']
    .filter((id) => !html.includes(`id="${id}"`));
  // Kiểm thật: không có chỗ nào dereference trần `$('id').` — mọi lần dùng
  // đều là `$('id')?.` hoặc gán vào biến rồi `if (biến)`.
  const bareDeref = optionalMissing.filter((id) => new RegExp(`\\$\\('${id}'\\)\\.`).test(ultraJs));
  const guardedVars = ['bar', 'pctEl', 'fillEl', 'timeEl']
    .every((v) => ultraJs.includes(`if (${v})`));
  check('html: id phụ mà ultra.js tham chiếu nhưng HTML không có đều được guard null (không crash)',
    bareDeref.length === 0 && guardedVars,
    `thiếu (đã guard): ${optionalMissing.join(', ')}${bareDeref.length ? `; DEREF TRẦN: ${bareDeref.join(',')}` : ''}`);
}

// ---------- 7. Module mới Đội 1: engine + FBX + record + features ----------
// Trang đang được các đội khác sửa song song; các check dưới đây đối chiếu
// tên file / tên window / tên hàm init GIỮA tools/meshy.html và js/*.js.
{
  const html = read(path.join(ROOT, 'tools', 'meshy.html'));
  const engineJs = read(path.join(ROOT, 'js', 'meshy-engine.js'));
  const fbxJs = read(path.join(ROOT, 'js', 'meshy-engine-fbx.js'));
  const recJs = read(path.join(ROOT, 'js', 'meshy-engine-record.js'));
  const featJs = read(path.join(ROOT, 'js', 'meshy-engine-features.js'));
  check('engine: js/meshy-engine.js tồn tại, export class MeshyEngine + CASE_URL đúng file case',
    engineJs.includes('export class MeshyEngine')
    && engineJs.includes("CASE_URL = '../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb'"));
  check('engine: renderer preserveDrawingBuffer:true (để captureStream quay video + toDataURL chụp PNG)',
    engineJs.includes('preserveDrawingBuffer: true') || engineJs.includes('preserveDrawingBuffer:true'));
  check('engine: CÓ getCanvas()/getRenderer()/loadModel/playClip/setWireframe/setSkeletonVisible/getStats',
    ['getCanvas()', 'getRenderer()', 'async loadModel(', 'playClip(', 'setWireframe(', 'setSkeletonVisible(', 'getStats()']
      .every((s) => engineJs.includes(s)));
  check('fbx: js/meshy-engine-fbx.js tồn tại, FBX_VERSION 7400, có exportSceneToFbx/convertGlbToFbx/verifyBack',
    fbxJs.includes('FBX_VERSION = 7400')
    && fbxJs.includes('export async function exportSceneToFbx')
    && fbxJs.includes('export async function convertGlbToFbx')
    && fbxJs.includes('export async function verifyBack'));
  check('fbx: expose window.MeshyEngineFbx với initFbx/initFbxPanel',
    fbxJs.includes('window.MeshyEngineFbx = MeshyEngineFbx')
    && fbxJs.includes('initFbx, initFbxPanel, convertGlbToFbx, exportSceneToFbx, verifyBack'));
  check('record: js/meshy-engine-record.js tồn tại, có startRecording/captureFramePng/initRecordPanel, mime vp9/vp8',
    recJs.includes('export function startRecording')
    && recJs.includes('export function captureFramePng')
    && recJs.includes('export function initRecordPanel')
    && recJs.includes('vp9') && recJs.includes('vp8'));
  check('record: expose window.MeshyEngineRecord với initRecord/initRecordPanel',
    recJs.includes('window.MeshyEngineRecord = MeshyEngineRecord')
    && recJs.includes('initRecord, initRecordPanel, startRecording, captureFramePng'));
  check('features: js/meshy-engine-features.js tồn tại, expose window.MeshyEngineFeatures',
    featJs.includes('window.MeshyEngineFeatures = MeshyEngineFeatures'));
  // --- Wiring trang ↔ module. LƯU Ý LỊCH SỬ: lúc 10:12 trang load 2 file
  // chưa tồn tại (meshy-fbx-export.js / meshy-video-recorder.js); Đội 2 đã
  // tạo 2 file này lúc 10:15–10:16 với đúng tên window/hàm init mà boot gọi
  // nên wiring hiện tại ĐÃ KHỚP. Các check dưới đây kiểm trạng thái hiện tại.
  const fbx2Js = read(path.join(ROOT, 'js', 'meshy-fbx-export.js'));
  const rec2Js = read(path.join(ROOT, 'js', 'meshy-video-recorder.js'));
  check('wiring: tools/meshy.html load ../js/meshy-fbx-export.js VÀ file tồn tại',
    html.includes('js/meshy-fbx-export.js') && fs.existsSync(path.join(ROOT, 'js', 'meshy-fbx-export.js')));
  check('wiring: tools/meshy.html load ../js/meshy-video-recorder.js VÀ file tồn tại',
    html.includes('js/meshy-video-recorder.js') && fs.existsSync(path.join(ROOT, 'js', 'meshy-video-recorder.js')));
  check('wiring: meshy-fbx-export.js có initMeshyFbxExport + window.MeshyFbxExport (đúng tên boot gọi)',
    fbx2Js.includes('export function initMeshyFbxExport')
    && fbx2Js.includes('window.MeshyFbxExport = {'));
  check('wiring: meshy-fbx-export.js có exportFbx + validateFbx (FBXLoader đọc ngược), FBX_VERSION 7400',
    fbx2Js.includes('export async function exportFbx')
    && fbx2Js.includes('export async function validateFbx')
    && fbx2Js.includes('FBX_VERSION = 7400'));
  check('wiring: meshy-video-recorder.js có init() + window.MeshyVideoRecorder (đúng tên boot gọi)',
    rec2Js.includes('export function init(')
    && rec2Js.includes('window.MeshyVideoRecorder = {'));
  check('wiring: meshy-video-recorder.js có snapshot + MIME vp9/vp8',
    rec2Js.includes('snapshot') && rec2Js.includes('vp9') && rec2Js.includes('vp8'));
  check('wiring: js/meshy-engine.js gán window.MeshyEngine (boot wiring chờ window.MeshyEngine.init)',
    engineJs.includes('window.MeshyEngine ='),
    'meshy-engine.js chỉ export class, KHÔNG gán window.MeshyEngine — boot tryInitEngine chờ 12 lần rồi fallback về MeshyUltra');
  check('wiring: tools/meshy.html có load js/meshy-engine-features.js (file 88KB đang không được load)',
    html.includes('js/meshy-engine-features.js'),
    'js/meshy-engine-features.js tồn tại nhưng trang không load — chưa rõ cố ý hay thiếu script tag');
}

// ---------- 8. Chỉ kiểm được trên trình duyệt thật ----------
skipCheck('browser: renderer/WebGL init (WebGLRenderer + OrbitControls)', 'cần trình duyệt thật — xem báo cáo headless');
skipCheck('browser: loadCase() GLB Hòa Thượng 3 qua GLTFLoader → 9 clip, 59 xương', 'cần trình duyệt thật — xem báo cáo headless');
skipCheck('browser: phát đủ 9 clip, timeline/FPS chạy', 'cần trình duyệt thật — xem báo cáo headless');
skipCheck('browser: export GLB (GLTFExporter) + đọc lại khớp counts', 'cần trình duyệt thật — xem báo cáo headless');
skipCheck('browser: rig scanBones/scan weights trên model thật', 'cần trình duyệt thật — xem báo cáo headless');

console.log(`\n==== ${pass} PASS / ${fail} FAIL / ${skip} SKIP ====`);
if (skips.length) console.log('Skipped:\n' + skips.map((s) => '  - ' + s).join('\n'));
if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
