// test-meshy-rig-real.js — Node tests cho vòng Rig + Animation làm thật
// (2026-12-07) + mục "Case học rig" 4 case Meshy (CASES-4-COMPARE.md).
// Kiểm hàm pure + file thật trên đĩa, KHÔNG cần browser/DOM:
//   - HT3 rules đo thật (hips 37,6%, khuỷu giải phẫu, gối gập sẵn, đầu 621);
//   - Định nghĩa khuỷu M1 (giải phẫu) vs kiểu HT3 cũ;
//   - planRigBones (helper con của Shoulder, HeadTop_End, không xương ngón);
//   - RIG_CASES 4 case: joints/verts/clips/keys/khuỷu/rest/đầu cứng/BVH;
//   - applyCaseRules 4 case (TN1 56,5/55,7%; HT4 35,1/31,8%; LHX K1–K5);
//   - classifyBoneForDeletion (C2/C3), checkSwordKept (K1), findPropAttachment;
//   - verifyCaseRules khi chưa có model (pending, không fail giả);
//   - parse BVH thật 4 case (Walk/Idle/Run) qua importBvhText;
//   - solveTwoBoneIK / angleBetweenPoints / maxPoseDelta;
//   - file GLB case + preview + ultra.js (loadRigCase) + HTML (mục Case).
// Run: node test/test-meshy-rig-real.js   (exit 0 khi pass)
// Final summary line: "N PASS / M FAIL" (full-suite runner chỉ đếm dòng này).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  HT3_RIG_RULES, applyHT3Rules,
  RIG_CASES, applyCaseRules, verifyCaseRules,
  measureElbowRatio, measureElbowRatioHT3Style, placeElbowAnatomical,
  detectFingerBones, findPropAttachment, classifyBoneForDeletion, checkSwordKept,
  RIG_BONE_NAMES, RIG_BONE_PARENTS, planRigBones,
  solveTwoBoneIK, angleBetweenPoints, maxPoseDelta,
} from '../js/meshy-ultra-rig.js';
import { importBvhText } from '../js/meshy-engine-features.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = homedir();
let pass = 0, fail = 0, skip = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}
function skipCheck(name, reason) {
  skip++;
  console.log(`SKIP  ${name} — ${reason}`);
}
const read = (p) => fs.readFileSync(p, 'utf8');
function nodeCheck(file) {
  try { execFileSync('node', ['--check', file], { stdio: 'pipe' }); return true; }
  catch { return false; }
}
const approx = (a, b, tol) => Math.abs(a - b) <= tol;

// Joints mẫu (cao 1,70 m, tay A-pose nhẹ, chân thẳng) cho apply rules.
const JOINTS = {
  hips: [0, 0.95, 0], spine: [0, 1.05, 0], chest: [0, 1.2, 0], neck: [0, 1.35, 0], head: [0, 1.45, 0], headTop: [0, 1.62, 0],
  shoulder_L: [0.2, 1.32, 0], elbow_L: [0.32, 1.1, 0], wrist_L: [0.42, 0.88, 0], hand_L: [0.44, 0.84, 0],
  shoulder_R: [-0.2, 1.32, 0], elbow_R: [-0.32, 1.1, 0], wrist_R: [-0.42, 0.88, 0], hand_R: [-0.44, 0.84, 0],
  thigh_L: [0.09, 0.92, 0], knee_L: [0.09, 0.5, 0], ankle_L: [0.09, 0.1, 0], toe_L: [0.09, 0.02, 0.06],
  thigh_R: [-0.09, 0.92, 0], knee_R: [-0.09, 0.5, 0], ankle_R: [-0.09, 0.1, 0], toe_R: [-0.09, 0.02, 0.06],
};

// ---------- 1. node --check ----------
for (const f of ['js/meshy-ultra-rig.js', 'js/meshy-ultra.js', 'js/meshy-engine-features.js']) {
  check(`node --check ${f}`, nodeCheck(path.join(ROOT, f)));
}

// ---------- 2. HT3 rules đo thật ----------
check('HT3 rulesFileReady', HT3_RIG_RULES.rulesFileReady === true);
check('HT3 hips 37,6%', approx(HT3_RIG_RULES.hipsYRatio, 0.376, 0.001), `hipsYRatio=${HT3_RIG_RULES.hipsYRatio}`);
check('HT3 đầu mesh 2,52 đầu', approx(HT3_RIG_RULES.chibiHeadsMesh, 2.52, 0.01));
check('HT3 khuỷu giải phẫu L 43,45% / R 41,03%', approx(HT3_RIG_RULES.elbowRatioL, 0.4345, 0.001) && approx(HT3_RIG_RULES.elbowRatioR, 0.4103, 0.001));
check('HT3 gối gập sẵn 29,3°/25,9°', HT3_RIG_RULES.kneePrebentL === 29.3 && HT3_RIG_RULES.kneePrebentR === 25.9);
check('HT3 đầu cứng 621 verts', HT3_RIG_RULES.rigidHeadVerts === 621);
check('HT3 helper weight max ~0,12', approx(HT3_RIG_RULES.helperWeightMax, 0.12, 0.01));
check('HT3 Walk contact 58,1%', approx(HT3_RIG_RULES.walkContactPct, 58.1, 0.1));

// ---------- 3. applyHT3Rules ----------
{
  const r = applyHT3Rules(JOINTS, { height: 1.7, minY: 0, rigType: 'chibi' });
  check('applyHT3Rules ok', r.ok === true);
  check('HT3 hips y = 37,6% × 1,70 = 0,639 m', approx(r.joints.hips[1], 0.6392, 0.002), `hips y=${r.joints.hips[1].toFixed(4)}`);
  const sw = Math.abs(r.joints.shoulder_L[0] - r.joints.shoulder_R[0]);
  check('HT3 vai rộng Arm–Arm 0,5047 m', approx(sw, 0.5047, 0.002), `vai=${sw.toFixed(4)}`);
  const eL = measureElbowRatio(r.joints.shoulder_L, r.joints.elbow_L, r.joints.wrist_L);
  const eR = measureElbowRatio(r.joints.shoulder_R, r.joints.elbow_R, r.joints.wrist_R);
  check('HT3 khuỷu giải phẫu L 43,45%', eL.ok && approx(eL.pct, 43.45, 0.3), `${eL.pct?.toFixed(2)}%`);
  check('HT3 khuỷu giải phẫu R 41,03%', eR.ok && approx(eR.pct, 41.03, 0.3), `${eR.pct?.toFixed(2)}%`);
  check('HT3 ghi chú gối gập sẵn (không ép thẳng)', r.applied.some((s) => s.includes('29.3')));
}

// ---------- 4. Định nghĩa khuỷu M1 ----------
{
  // TN1 trái: bắp 0,2433 / cẳng 0,1876 -> giải phẫu 56,46%.
  const m = measureElbowRatio([0, 0, 0], [0.2433, 0, 0], [0.4309, 0, 0]);
  check('M1 anatomical TN1 L 56,46%', m.ok && approx(m.pct, 56.46, 0.05), `${m.pct?.toFixed(2)}%`);
  // Tay gập 90° nhưng cùng độ dài đoạn -> giải phẫu không đổi (đường thẳng thì đổi).
  const bent = measureElbowRatio([0, 0, 0], [0.2433, 0, 0], [0.2433, 0.1876, 0]);
  check('M1 anatomical bất biến khi gập tay', bent.ok && approx(bent.pct, 56.46, 0.05), `${bent.pct?.toFixed(2)}%`);
  // Kiểu HT3 cũ: HT4 Shoulder→Arm 0,2923 / Arm→ForeArm 0,0857 -> 77,33% (SAI).
  const h = measureElbowRatioHT3Style([0, 0, 0], [0.2923, 0, 0], [0.2923, 0.0857, 0]);
  check('Kiểu HT3 cũ cho HT4 ra 77,33% (SAI — M1)', h.ok && approx(h.pct, 77.33, 0.05), `${h.pct?.toFixed(2)}%`);
  // placeElbowAnatomical: tay thẳng -> đúng tỉ lệ.
  const p1 = placeElbowAnatomical([0, 1, 0], [0.2, 1, 0], [0.5, 1, 0], 0.5646);
  const c1 = measureElbowRatio([0, 1, 0], p1.pos, [0.5, 1, 0]);
  check('placeElbow tay thẳng -> 56,46%', p1.ok && !p1.fallback && approx(c1.pct, 56.46, 0.1), `${c1.pct?.toFixed(2)}%`);
  // placeElbowAnatomical: tay gập sẵn 72,7° (TN1) -> giữ góc gập + đúng tỉ lệ.
  const sh = [0, 0, 0], el = [0.2433, 0, 0];
  const ang = (180 - 72.7) * Math.PI / 180;
  const wr = [0.2433 - 0.1876 * Math.cos(ang), 0.1876 * Math.sin(ang), 0];
  const flexBefore = angleBetweenPoints(sh, el, wr);
  const p2 = placeElbowAnatomical(sh, el, wr, 0.5646);
  const c2 = measureElbowRatio(sh, p2.pos, wr);
  const flexAfter = angleBetweenPoints(sh, p2.pos, wr);
  check('placeElbow giữ góc gập sẵn 72,7°', p2.ok && Math.abs(flexAfter - flexBefore) < 0.5, `${flexBefore?.toFixed(1)}° -> ${flexAfter?.toFixed(1)}°`);
  check('placeElbow tay gập -> 56,46%', p2.ok && approx(c2.pct, 56.46, 0.1), `${c2.pct?.toFixed(2)}%`);
  check('placeElbow frac ngoài (0,1) -> fail', placeElbowAnatomical(sh, el, wr, 1.5).ok === false);
}

// ---------- 5. planRigBones ----------
{
  const p = planRigBones(JOINTS);
  check('planRigBones ok, 26 xương (22 + 2 Arm + 2 helper)', p.ok && p.boneCount === 26, `boneCount=${p.boneCount}`);
  check('headTop tên Mixamo HeadTop_End', RIG_BONE_NAMES.headTop === 'mixamorig:HeadTop_End');
  const helpers = p.extras.filter((e) => e.role.startsWith('shoulderHelper'));
  check('ShoulderHelper là con của Shoulder (R4)', helpers.length === 2 && helpers.every((e) => e.parentRole === `shoulder_${e.role.endsWith('_L') ? 'L' : 'R'}`) && helpers.every((e) => e.local[0] === 0 && e.local[1] === 0 && e.local[2] === 0), helpers.map((e) => `${e.role}:${e.parentRole}`).join(', '));
  check('planRigBones không thêm xương ngón', p.fingerBones === 'none');
  const p2 = planRigBones(JOINTS, { addFingerBones: true });
  check('xin thêm xương ngón -> unsupported (không bịa vị trí)', p2.fingerBones === 'unsupported');
  check('RIG_BONE_PARENTS elbow cha là armExtra', RIG_BONE_PARENTS.elbow_L === 'armExtra_L' && RIG_BONE_PARENTS.elbow_R === 'armExtra_R');
}

// ---------- 6. RIG_CASES — số đo 4 case [4CASE-ĐO] ----------
{
  const C = RIG_CASES;
  check('RIG_CASES đủ 4 case, đều đã đo', Object.keys(C).length === 4 && Object.values(C).every((c) => c.measured === true), Object.keys(C).join(', '));
  const exp = {
    hoathuong3: { bones: 59, verts: 4597, tris: 5492, clips: 9, keys: 20302, elbowAnatL: 43.45, elbowAnatR: 41.03, rigidHead: 621, bvhJoints: 56, deadCount: 12 },
    tangnhan1: { bones: 72, verts: 3881, tris: 4826, clips: 9, keys: 30507, elbowAnatL: 56.46, elbowAnatR: 55.69, rigidHead: 28, bvhJoints: 69, deadCount: 15 },
    lenhhoxung: { bones: 85, verts: 3756, tris: 4506, clips: 19, keys: 82530, elbowAnatL: 49.37, elbowAnatR: 49.38, rigidHead: 3, bvhJoints: 82, deadCount: 13 },
    hoathuong4: { bones: 36, verts: 4345, tris: 5332, clips: 9, keys: 20235, elbowAnatL: 35.05, elbowAnatR: 31.81, rigidHead: 775, bvhJoints: 33, deadCount: 6 },
  };
  for (const [id, e] of Object.entries(exp)) {
    const c = C[id];
    check(`${id}: joints/verts/clips/keys`, c.bones === e.bones && c.verts === e.verts && c.tris === e.tris && c.clips === e.clips && c.keys === e.keys, `${c.bones}j/${c.verts}v/${c.clips}c/${c.keys}k`);
    check(`${id}: khuỷu giải phẫu ${e.elbowAnatL}/${e.elbowAnatR}%`, approx(c.elbowAnat.L, e.elbowAnatL, 0.05) && approx(c.elbowAnat.R, e.elbowAnatR, 0.05));
    check(`${id}: đầu cứng ${e.rigidHead} verts, BVH ${e.bvhJoints} joints, chết ${e.deadCount}`, c.rigidHead === e.rigidHead && c.bvhJoints === e.bvhJoints && c.deadCount === e.deadCount);
  }
  check('TN1 gối gập sẵn 28,9°/28,6°, khuỷu gập 72,7°/73,7°', approx(C.tangnhan1.kneeRest.L, 28.9, 0.1) && approx(C.tangnhan1.elbowRest.L, 72.7, 0.1) && approx(C.tangnhan1.elbowRest.R, 73.7, 0.1));
  check('LHX cao 1,90 m, gối thẳng 2,0°', C.lenhhoxung.height === 1.90 && C.lenhhoxung.kneeRest.L === 2.0 && C.lenhhoxung.kneeRest.R === 2.0);
  check('LHX kiếm: node root, skin w=1,0, 5.498 verts', C.lenhhoxung.sword.node === 'Weapon_Kiem' && C.lenhhoxung.sword.skinW === 1.0 && C.lenhhoxung.sword.parentedUnderHand === false && C.lenhhoxung.sword.verts === 5498);
  check('LHX bản tay không: 9 clip / 46.510 keys', C.lenhhoxung.extraFile.clips === 9 && C.lenhhoxung.extraFile.keys === 46510);
  check('HT4 bụng phệ ±0,796 m, chỉ 1 chuỗi Middle', C.hoathuong4.bellyBbox === '±0,796 m' && C.hoathuong4.fingers.includes('Middle'));
  check('HT3 hips 37,6%, cao 1,70 m', C.hoathuong3.hipsPct === 37.6 && C.hoathuong3.height === 1.70);
  check('TN1 số hồ sơ cũ 47,3% là kiểu HT3 (48,8/48,0)', C.tangnhan1.elbowHT3Old === 47.3 && approx(C.tangnhan1.elbowHT3.L, 48.8, 0.05));
}

// ---------- 7. applyCaseRules ----------
{
  const tn1 = applyCaseRules('tangnhan1', JOINTS);
  check('applyCaseRules TN1 ok', tn1.ok === true);
  const tL = measureElbowRatio(tn1.joints.shoulder_L, tn1.joints.elbow_L, tn1.joints.wrist_L);
  const tR = measureElbowRatio(tn1.joints.shoulder_R, tn1.joints.elbow_R, tn1.joints.wrist_R);
  check('TN1 khuỷu giải phẫu L 56,46%', tL.ok && approx(tL.pct, 56.46, 0.2), `${tL.pct?.toFixed(2)}%`);
  check('TN1 khuỷu giải phẫu R 55,69%', tR.ok && approx(tR.pct, 55.69, 0.2), `${tR.pct?.toFixed(2)}%`);
  check('TN1 applied có T1/T2/T3', tn1.applied.some((s) => s.startsWith('T1')) && tn1.applied.some((s) => s.startsWith('T2')) && tn1.applied.some((s) => s.startsWith('T3')));
  check('TN1 không thêm xương ngón', tn1.fingerBones === 'none');
  const ht4 = applyCaseRules('hoathuong4', JOINTS);
  const hL = measureElbowRatio(ht4.joints.shoulder_L, ht4.joints.elbow_L, ht4.joints.wrist_L);
  const hR = measureElbowRatio(ht4.joints.shoulder_R, ht4.joints.elbow_R, ht4.joints.wrist_R);
  check('HT4 khuỷu giải phẫu L 35,05%', hL.ok && approx(hL.pct, 35.05, 0.2), `${hL.pct?.toFixed(2)}%`);
  check('HT4 khuỷu giải phẫu R 31,81%', hR.ok && approx(hR.pct, 31.81, 0.2), `${hR.pct?.toFixed(2)}%`);
  check('HT4 applied có H1/H2/H3/H4', ['H1', 'H2', 'H3', 'H4'].every((id) => ht4.applied.some((s) => s.startsWith(id))));
  const lhx = applyCaseRules('lenhhoxung', JOINTS);
  check('LHX applied có K1–K5', ['K1', 'K2', 'K3', 'K4', 'K5'].every((id) => lhx.applied.some((s) => s.startsWith(id))));
  check('LHX K1 cấm parent kiếm dưới tay', lhx.applied.some((s) => s.includes('KHÔNG parent')));
  check('LHX không dời khớp (joints giữ nguyên)', JSON.stringify(lhx.joints) === JSON.stringify(JOINTS));
  const ht3 = applyCaseRules('hoathuong3', JOINTS, { height: 1.7, minY: 0, rigType: 'chibi' });
  check('HT3 applyCaseRules delegate HT3 rules', ht3.ok === true && ht3.applied.length > 0);
  check('applyCaseRules id lạ -> fail', applyCaseRules('khong-co', JOINTS).ok === false);
  check('applyCaseRules thiếu joints -> fail', applyCaseRules('tangnhan1', null).ok === false);
}

// ---------- 8. Helpers thuần: fingers / prop / dead bone / sword ----------
{
  const names = ['mixamorig:LeftHandThumb1', 'mixamorig:LeftHandIndex3', 'mixamorig:LeftHandMiddle4', 'mixamorig:Head', 'LeftHandTip', 'mixamorig:LeftFoot'];
  const fb = detectFingerBones(names);
  check('detectFingerBones tìm 3 xương ngón, bỏ Head/HandTip/Foot', fb.count === 3, fb.names.join(', '));
  const nodesRoot = [
    { name: 'Weapon_Kiem', parent: null },
    { name: 'mixamorig:RightHand', parent: 'mixamorig:RightArm' },
    { name: 'mixamorig:RightArm', parent: 'mixamorig:RightShoulder' },
  ];
  const att = findPropAttachment(nodesRoot, 'Weapon_Kiem');
  check('findPropAttachment: kiếm node gốc, không dưới tay', att.ok && att.found && att.attachedToHand === false);
  const s1 = checkSwordKept(nodesRoot);
  check('checkSwordKept node gốc -> kept pass (K1)', s1.kept === true && s1.status === 'pass');
  const nodesBad = [
    { name: 'Weapon_Kiem', parent: 'mixamorig:RightHand' },
    { name: 'mixamorig:RightHand', parent: 'mixamorig:RightArm' },
  ];
  const s2 = checkSwordKept(nodesBad);
  check('checkSwordKept parent dưới tay -> fail (nhân đôi transform)', s2.kept === false && s2.status === 'fail');
  const s3 = checkSwordKept([{ name: 'mixamorig:RightHand', parent: 'mixamorig:RightArm' }]);
  check('checkSwordKept không thấy kiếm -> fail', s3.kept === false && s3.status === 'fail');
  check('classifyBoneForDeletion Bone_027 w=384 -> cấm xóa', classifyBoneForDeletion('Bone_027', 384).deletable === false);
  check('classifyBoneForDeletion Bone_041 w=36 -> cấm xóa', classifyBoneForDeletion('Bone_041', 36).deletable === false);
  check('classifyBoneForDeletion headfront w=0 -> chết', classifyBoneForDeletion('headfront', 0).dead === true);
  check('classifyBoneForDeletion Thumb4 w=0 -> chết', classifyBoneForDeletion('mixamorig:LeftHandThumb4', 0).dead === true);
  check('classifyBoneForDeletion Toe_End w=0 -> chết', classifyBoneForDeletion('mixamorig:LeftToe_End', 0).dead === true);
  check('classifyBoneForDeletion Bone_035 w=32 -> cấm xóa', classifyBoneForDeletion('Bone_035', 32).deletable === false);
}

// ---------- 9. verifyCaseRules khi chưa có model ----------
{
  for (const id of ['hoathuong3', 'tangnhan1', 'lenhhoxung', 'hoathuong4']) {
    const v = verifyCaseRules(id);
    check(`verifyCaseRules ${id} (chưa có model) -> pending, không fail giả`, v.ok === true && v.checks.some((k) => k.label.includes('Chưa có model')) && !v.checks.some((k) => k.status === 'fail'), v.checks.map((k) => k.status).join(','));
    check(`verifyCaseRules ${id} có mục chưa đo §6`, v.checks.some((k) => k.label.includes('§6')));
  }
  check('verifyCaseRules id lạ -> fail', verifyCaseRules('khong-co').ok === false);
}

// ---------- 10. BVH thật 4 case ----------
{
  const cases = [
    { id: 'hoathuong3', dir: path.join(HOME, 'workspace', 'hoathuong3-zip-analysis', 'pkg', 'bvh'), joints: 56, tracks: 57 },
    { id: 'tangnhan1', dir: path.join(ROOT, 'assets', 'meshy-case-tangnhan1', 'bvh'), joints: 69, tracks: 70 },
    { id: 'lenhhoxung', dir: path.join(ROOT, 'assets', 'meshy-case-lenhhoxung', 'bvh'), joints: 82, tracks: 83 },
    { id: 'hoathuong4', dir: path.join(ROOT, 'assets', 'meshy-case-hoathuong4', 'bvh'), joints: 33, tracks: 34 },
  ];
  for (const c of cases) {
    if (!fs.existsSync(path.join(c.dir, 'Walk.bvh'))) { skipCheck(`BVH ${c.id} Walk: ${c.joints} joints, ${c.tracks} tracks, 1,0 s`, 'file BVH case nhị phân không có trong cây text-only — xem README'); skipCheck(`BVH ${c.id} track tên mixamorig:`, 'file BVH case nhị phân không có trong cây text-only — xem README'); continue; }
    const walk = importBvhText(read(path.join(c.dir, 'Walk.bvh')), 'Walk.bvh');
    const nBones = Array.isArray(walk.sourceBones) ? walk.sourceBones.length : walk.sourceBones;
    check(`BVH ${c.id} Walk: ${c.joints} joints, ${c.tracks} tracks, 1,0 s`, walk.ok && nBones === c.joints && walk.tracks === c.tracks && approx(walk.duration, 1.0, 0.01), `${nBones} bones/${walk.tracks} tracks/${walk.duration}s`);
    const t0 = walk.parsed.animations[0].tracks[0].name;
    check(`BVH ${c.id} track tên mixamorig:`, t0.startsWith('mixamorig:Hips.'), t0);
  }
  if (!fs.existsSync(path.join(HOME, 'workspace', 'hoathuong3-zip-analysis', 'pkg', 'bvh', 'Idle.bvh'))) { skipCheck('BVH HT3 Idle 3,2 s', 'file BVH case không có — xem README'); skipCheck('BVH HT3 Run 0,667 s', 'file BVH case không có — xem README'); }
  else {
  const idle = importBvhText(read(path.join(HOME, 'workspace', 'hoathuong3-zip-analysis', 'pkg', 'bvh', 'Idle.bvh')), 'Idle.bvh');
  check('BVH HT3 Idle 3,2 s', idle.ok && approx(idle.duration, 3.2, 0.01), `${idle.duration}s`);
  const run = importBvhText(read(path.join(HOME, 'workspace', 'hoathuong3-zip-analysis', 'pkg', 'bvh', 'Run.bvh')), 'Run.bvh');
  check('BVH HT3 Run 0,667 s', run.ok && approx(run.duration, 0.667, 0.01), `${run.duration}s`);
  }
  if (!fs.existsSync(path.join(ROOT, 'assets', 'meshy-case-tangnhan1', 'bvh', 'Attack.bvh'))) skipCheck('BVH TN1 Attack 1,9 s, 69 joints', 'file BVH case nhị phân không có trong cây text-only — xem README');
  else {
  const tn1Attack = importBvhText(read(path.join(ROOT, 'assets', 'meshy-case-tangnhan1', 'bvh', 'Attack.bvh')), 'Attack.bvh');
  check('BVH TN1 Attack 1,9 s, 69 joints', tn1Attack.ok && approx(tn1Attack.duration, 1.9, 0.01) && (Array.isArray(tn1Attack.sourceBones) ? tn1Attack.sourceBones.length : tn1Attack.sourceBones) === 69, `${tn1Attack.duration}s`);
  }
  if (!fs.existsSync(path.join(ROOT, 'assets', 'meshy-case-lenhhoxung', 'bvh', 'Kiem_Skill.bvh'))) skipCheck('BVH LHX Kiem_Skill 2,6 s, 82 joints', 'file BVH case nhị phân không có trong cây text-only — xem README');
  else {
  const lhxSkill = importBvhText(read(path.join(ROOT, 'assets', 'meshy-case-lenhhoxung', 'bvh', 'Kiem_Skill.bvh')), 'Kiem_Skill.bvh');
  check('BVH LHX Kiem_Skill 2,6 s, 82 joints', lhxSkill.ok && approx(lhxSkill.duration, 2.6, 0.05) && (Array.isArray(lhxSkill.sourceBones) ? lhxSkill.sourceBones.length : lhxSkill.sourceBones) === 82, `${lhxSkill.duration}s`);
  }
}

// ---------- 11. IK / pose helpers ----------
{
  const ik = solveTwoBoneIK(0.3, 0.3, 0.4);
  check('solveTwoBoneIK 3-4-5-ish: elbow ~96,4°, shoulder ~48,2°', ik.ok && approx(ik.elbowDeg, 96.38, 0.1) && approx(ik.shoulderDeg, 48.19, 0.1), `elbow=${ik.elbowDeg.toFixed(2)}° shoulder=${ik.shoulderDeg.toFixed(2)}°`);
  check('solveTwoBoneIK độ dài 0 -> fail', solveTwoBoneIK(0, 0.3, 0.4).ok === false);
  check('angleBetweenPoints tay thẳng -> gập 0°', approx(angleBetweenPoints([0, 0, 0], [1, 0, 0], [2, 0, 0]), 0, 0.01));
  check('angleBetweenPoints vuông góc -> gập 90°', approx(angleBetweenPoints([0, 0, 0], [1, 0, 0], [1, 1, 0]), 90, 0.01));
  check('angleBetweenPoints khuỷu TN1 rest ~72,7°', (() => {
    const ang = (180 - 72.7) * Math.PI / 180;
    return approx(angleBetweenPoints([0, 0, 0], [0.2433, 0, 0], [0.2433 - 0.1876 * Math.cos(ang), 0.1876 * Math.sin(ang), 0]), 72.7, 0.1);
  })());
  const md = maxPoseDelta({ a: [0, 0, 0], b: [0, 0, 0] }, { a: [0, 0, 0], b: [0.03, 0, 0] });
  check('maxPoseDelta 30 mm, worst=b', approx(md.maxPosDeltaM, 0.03, 0.001) && md.worstBone === 'b');
}

// ---------- 12. File case + wiring trang ----------
{
  const files = [
    ['assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb', 1332924],
    ['assets/meshy-case-tangnhan1/TangNhan1_rig_9clip.glb', 1236356],
    ['assets/meshy-case-lenhhoxung/LenhHoXung_CamKiem_19clip.glb', 2714132],
    ['assets/meshy-case-lenhhoxung/LenhHoXung_TayKhong_9clip.glb', 1410876],
    ['assets/meshy-case-hoathuong4/HoaThuong4_rig_9clip.glb', 1145228],
  ];
  for (const [rel, size] of files) {
    if (!fs.existsSync(path.join(ROOT, rel))) { skipCheck(`file case ${path.basename(rel)} = ${size.toLocaleString('vi-VN')} B`, 'file GLB case nhị phân không có trong cây text-only — xem README'); continue; }
    const st = fs.statSync(path.join(ROOT, rel));
    check(`file case ${path.basename(rel)} = ${size.toLocaleString('vi-VN')} B`, st.size === size, `${st.size} B`);
  }
  for (const rel of ['assets/meshy-case-hoathuong3/xem_truoc_9_clip.png', 'assets/meshy-case-tangnhan1/xem_truoc.png', 'assets/meshy-case-lenhhoxung/xem_truoc.png', 'assets/meshy-case-hoathuong4/xem_truoc.png']) {
    if (!fs.existsSync(path.join(ROOT, rel))) { skipCheck(`preview ${rel} tồn tại`, 'file ảnh case nhị phân không có trong cây text-only — xem README'); continue; }
    check(`preview ${rel} tồn tại`, fs.existsSync(path.join(ROOT, rel)));
  }
  const ultra = read(path.join(ROOT, 'js', 'meshy-ultra.js'));
  check('ultra.js export loadRigCase', ultra.includes('export async function loadRigCase'));
  check('ultra.js loadCase nhận caseId + tra RIG_CASES', ultra.includes('async function loadCase(caseId') && ultra.includes("import('./meshy-ultra-rig.js')"));
  check('ultra.js ghi rõ case chỉ chạy local', ultra.includes('chỉ chạy local'));
  check('ultra.js S.caseId để chọn ghi chú clip', ultra.includes('S.caseId = caseId'));
  const rigSrc = read(path.join(ROOT, 'js', 'meshy-ultra-rig.js'));
  check('rig.js có section mu-rig-sec-cases', rigSrc.includes('mu-rig-sec-cases'));
  check('rig.js K1: không parent kiếm dưới tay', rigSrc.includes('KHÔNG parent prop dưới tay') || rigSrc.includes('không parent dưới tay'));
  check('rig.js bảng 4 case có cột khuỷu giải phẫu', rigSrc.includes('Khuỷu giải phẫu'));
  check('rig.js có kiểm tra cổng weight C4', rigSrc.includes('Cổng weight C4'));
  check('rig.js có kiểm tra xương chết C2/C3', rigSrc.includes('Xương chết đo runtime'));
  const html = read(path.join(ROOT, 'tools', 'meshy.html'));
  check('meshy.html trỏ tới mục Case học rig (tab Rig)', html.includes('Case học rig'));
  check('meshy.html ghi rõ file case chỉ chạy local', html.includes('chỉ chạy local'));
}

console.log(`=== ${pass} PASS / ${fail} FAIL / ${skip} SKIP ===`);
if (failures.length) console.log('FAILURES: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
