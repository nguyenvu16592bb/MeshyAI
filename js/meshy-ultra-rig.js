// meshy-ultra-rig.js — Đội C: Rig + Animator cho trang Meshy mới (tools/meshy.html).
// ES module. CHỈ file này được sửa/tạo trong vòng này — không sửa file khác,
// không đẩy GitHub. Trang HTML (Đội A) load file này SAU js/meshy-ultra.js;
// window.MeshyUltra (Đội B) cung cấp getState(), backup(), scene/mixer.
// Module này KHÔNG tự tạo viewport hay loader riêng.
//
// TRUNG THỰC — đọc trước khi dùng:
// - Thư viện clip là 81 CLIP PROCEDURAL (sinh tại chỗ từ js/packs.js +
//   data/packs.json), KHÔNG phải 600+ preset Meshy thật, KHÔNG phải file
//   FBX gốc của Meshy. Mọi chỗ hiển thị clip đều ghi rõ "procedural".
// - Text-to-Animation ở đây là TỔNG HỢP THEO LUẬT (parse từ khóa rồi map
//   sang clip procedural có sẵn), KHÔNG phải API Text-to-Motion của Meshy
//   (API thật cần tài khoản + credit, chỉ biped, task giữ 3 ngày).
// - IK/FK ở đây là ĐIỀU KHIỂN PROCEDURAL trong trình duyệt (two-bone IK
//   giải tích đơn giản + offset xoay), KHÔNG phải IK solver đầy đủ của
//   Blender. Không có pole-vector solver, không có stretch, không có
//   constraint stack.
// - Smart Rig (Beta): chỉ xuất GLB, KHÔNG dùng animation library.
// - Mọi sửa (đổi tên xương thật, kéo keyframe, nút "Sửa" của repair)
//   đều backup trước qua MeshyUltra.backup() khi có host; không có host
//   thì giữ snapshot trong bộ nhớ và ghi rõ "chưa có backup ngoài".
// - Mọi con số repair/weight đều ĐO THẬT từ model/clip đã load; khi chưa
//   có model/clip để đo, UI báo "chưa đo được" thay vì bịa số.
//
// Host contract (Đội B — window.MeshyUltra, nếu đã có):
//   getState() -> { scene, mixer, model, clip, ... } (hoặc trực tiếp
//   .scene/.mixer/.model trên window.MeshyUltra)
//   backup(label?) -> truthy khi đã snapshot
//   scene: THREE.Scene chứa model đã load; mixer: THREE.AnimationMixer.
// Nếu window.MeshyUltra chưa có (Đội B chưa giao), module vẫn chạy ở chế
// độ standalone: UI đầy đủ, đo đạc báo "chưa có model", clip procedural
// vẫn xem/sửa được ở dạng dữ liệu (không phát lên viewport).
//
// Cách kiểm cú pháp (repo không có package.json nên .js mặc định là CJS):
//   cp js/meshy-ultra-rig.js /tmp/meshy-ultra-rig.check.mjs && node --check /tmp/meshy-ultra-rig.check.mjs
// (chỉ kiểm parse; import tương đối không được resolve ở bước này.)

import { generateSmartRig, classifyCreature, bboxOf } from './meshy-smartrig.js';
import { parseMotionText, synthesizeMotionPlan, TEXT2MOTION_SAMPLES } from './meshy-text2motion.js';
import { presetBoneMap } from './meshy-clips.js';
import { PACKS, TOTAL_CLIPS, getClip, generateProceduralClip } from './packs.js';
import { MARKER_GROUPS, MARKER_TOTAL, autoPlaceMarkers, validateMarkers, mirrorMarkers, recordMarkerAttempt } from './meshy-markers.js';
import { autoRigMesh, computeSkinWeights, bendTest90 } from './meshy-engine-autogen.js';

// ---------------------------------------------------------------------------
// Hằng số — loại rig, template skeleton, trạng thái
// ---------------------------------------------------------------------------

export const RIG_TYPES = [
  { id: 'humanoid', label: 'Humanoid', note: 'Dạng người, 2 tay 2 chân. Dùng được animation library (81 clip procedural).' },
  { id: 'chibi', label: 'Chibi', note: 'Dạng người đầu to / tỉ lệ chibi. Dùng được animation library nhưng cần kiểm tra đầu–ngực (xem lỗi đã biết Hòa Thượng 3).' },
  { id: 'quadruped', label: 'Quadruped', note: 'Dạng 4 chân. Chỉ dùng pack quadruped (4 clip procedural riêng), không dùng 81 clip humanoid.' },
  { id: 'smart', label: 'Smart Rig (Beta)', note: 'BETA — sinh vật nhiều chi / hình lạ. CHỈ XUẤT GLB, KHÔNG dùng animation library. Độ ổn định thấp, kiểm tra kỹ từng khớp.' },
];

export const SKELETON_TEMPLATES = [
  { id: 'mixamo', label: 'Mixamo (mặc định)', note: 'Tên xương chuẩn Mixamo (mixamorig:Hips …). Unity Humanoid map gần như tự động.' },
  { id: 'ue5', label: 'UE5 Mannequin', note: 'Đổi tên xương theo bảng map Mannequin (spine_01, thigh_l …). Cần retarget trong Unreal; clip procedural phát tại chỗ, kiểm tra root motion riêng.' },
  { id: 'unity', label: 'Unity Humanoid', note: 'Giữ tên Mixamo; Unity Configure Avatar kiểm tra 23 vai trò. Scale 1 unit = 1 m.' },
  { id: 'rigify', label: 'Blender Rigify', note: 'Tên xương kiểu Rigify (spine, upper_arm.L …). Xuất GLB rồi mở trong Blender để dùng Rigify thật — trình duyệt không chạy Rigify Generate.' },
];

// Tên xương Mixamo chuẩn (vai trò -> tên). Dùng để map template, KHÔNG phải
// số xương đo được — số xương thật luôn lấy từ model đã load (scanBones).
export const MIXAMO_ROLE_NAMES = {
  hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck', head: 'mixamorig:Head',
  shoulder_L: 'mixamorig:LeftShoulder', upperarm_L: 'mixamorig:LeftArm',
  lowerarm_L: 'mixamorig:LeftForeArm', hand_L: 'mixamorig:LeftHand',
  shoulder_R: 'mixamorig:RightShoulder', upperarm_R: 'mixamorig:RightArm',
  lowerarm_R: 'mixamorig:RightForeArm', hand_R: 'mixamorig:RightHand',
  thigh_L: 'mixamorig:LeftUpLeg', calf_L: 'mixamorig:LeftLeg',
  foot_L: 'mixamorig:LeftFoot', toe_L: 'mixamorig:LeftToeBase',
  thigh_R: 'mixamorig:RightUpLeg', calf_R: 'mixamorig:RightLeg',
  foot_R: 'mixamorig:RightFoot', toe_R: 'mixamorig:RightToeBase',
};

// Tên xương kiểu Blender Rigify (vai trò -> tên) — chỉ dùng để map hiển thị.
export const RIGIFY_ROLE_NAMES = {
  hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head',
  shoulder_L: 'shoulder.L', upperarm_L: 'upper_arm.L', lowerarm_L: 'forearm.L', hand_L: 'hand.L',
  shoulder_R: 'shoulder.R', upperarm_R: 'upper_arm.R', lowerarm_R: 'forearm.R', hand_R: 'hand.R',
  thigh_L: 'thigh.L', calf_L: 'shin.L', foot_L: 'foot.L', toe_L: 'toe.L',
  thigh_R: 'thigh.R', calf_R: 'shin.R', foot_R: 'foot.R', toe_R: 'toe.R',
};

// 14 trạng thái của state machine. clipKind = kind trong thư viện 81 clip
// procedural; null = thư viện CHƯA CÓ clip cho trạng thái này — chuyển trạng
// thái vẫn ghi log nhưng không phát animation (không bịa clip).
export const RIG_STATES = [
  { id: 'Idle', kind: 'idle' }, { id: 'Walk', kind: 'walk' },
  { id: 'Run', kind: 'run' }, { id: 'Jump', kind: 'jump' },
  { id: 'Fall', kind: 'fall' }, { id: 'Land', kind: null },
  { id: 'Attack', kind: 'attack' }, { id: 'Combo', kind: 'combo' },
  { id: 'Block', kind: 'block' }, { id: 'Dodge', kind: 'dodge' },
  { id: 'Hit', kind: null }, { id: 'Stun', kind: null },
  { id: 'Death', kind: 'fall' }, { id: 'GetUp', kind: 'getup' },
];

// Ngưỡng đo repair — ghi rõ trong UI, không giấu.
export const REPAIR_THRESHOLDS = {
  slidePerFrameM: 0.02,   // chân đang tiếp đất mà trượt ngang > 2 cm/frame
  groundPenM: -0.005,     // bàn chân dưới y = -5 mm
  handBodyM: 0.12,        // tay cách trục thân < 12 cm coi là chạm/xuyên thân
  jitterDegPerFrame: 5,   // xoay lệch > 5° giữa 2 frame liên tiếp
  contactYM: 0.03,        // chân coi là "tiếp đất" khi y < 3 cm
  loopSeamM: 0.02,        // tư thế cuối lệch đầu > 2 cm thì loop bị khựng
};

// Lỗi ĐÃ BIẾT của case Hòa Thượng 3 — lấy từ
// ~/workspace/hoathuong3-zip-analysis/pkg/BAO_CAO.md (không bịa thêm).
// rc_hoathuong.json kèm theo: 59 xương, 9 clip, 51 FAIL / 81 điểm kiểm,
// điểm legacy 90 / điểm mới 81. Panel này là DỮ LIỆU LỊCH SỬ, không phải
// kết quả đo lại từ file đang mở.
export const HOATHUONG3_KNOWN_ISSUES = [
  { id: 'HT3-head-chest', part: 'Đầu / ngực', issue: 'Đầu chibi ăn vào ngực lúc nghỉ (do lưới Meshy, phải sửa trong Blender).', source: 'BAO_CAO.md — "Do lưới Meshy, phải sửa trong Blender"' },
  { id: 'HT3-knee-rest', part: 'Gối (rest pose)', issue: 'Rest pose gối gập sẵn trái 29,3°/phải 25,9° (đo thật [HT3-ĐO] — đừng ép thẳng).', source: 'RIG-HOATHUONG3-RULES.md §R13' },
  { id: 'HT3-hand-body', part: 'Tay / thân', issue: 'Tay chạm thân 11–17% thời gian ở các bài quyền.', source: 'BAO_CAO.md — "Do động tác"' },
  { id: 'HT3-legs-cross', part: 'Chân', issue: 'Chân bắt chéo trong bài quyền.', source: 'BAO_CAO.md — "Do động tác"' },
  { id: 'HT3-run-attack', part: 'Chuyển trạng thái', issue: 'Run → Attack lệch tư thế — trong game cần crossfade.', source: 'BAO_CAO.md — "Do động tác"' },
  { id: 'HT3-trousers', part: 'Quần', issue: '2 ống quần chồng nhau (do lưới Meshy).', source: 'BAO_CAO.md — "Do lưới Meshy, phải sửa trong Blender"' },
  { id: 'HT3-holes', part: 'Lưới', issue: 'Lưới có lỗ (euler χ = −14).', source: 'BAO_CAO.md — "Do lưới Meshy, phải sửa trong Blender"' },
  { id: 'HT3-hand-axis', part: 'Tay (trục local)', issue: 'Trục X local của Hand lệch quy ước (143°).', source: 'BAO_CAO.md — "Do lưới Meshy, phải sửa trong Blender"' },
];
export const HOATHUONG3_META = {
  file: 'hoathuong_rig_anim.glb (1,33 MB, giao)', bones: 59, clips: 9,
  testPoints: 81, fails: 51, scoreLegacy: 90, scoreNew: 81,
  source: '~/workspace/hoathuong3-zip-analysis/pkg/BAO_CAO.md + rc_hoathuong.json',
};

// ---------------------------------------------------------------------------
// QUY TẮC RIG HỌC TỪ HÒA THƯỢNG 3 — ÁP ĐÚNG SỐ ĐO THẬT (2026-12-07).
// Nguồn: ~/workspace/hoathuong3-rig-learn/RIG-HOATHUONG3-RULES.md +
// RIG-HOATHUONG3-COMPARE.json (đội đo xong 2026-12-07, đo thật bằng Python
// trên 2 file GLB, KHÔNG dùng Blender, không đoán).
// Mỗi quy tắc gắn nhãn nguồn: [HT3-ĐO] = đo thật 2 file HT3;
// [MESHY.AI] = docs/help/trình duyệt học meshy.ai thật;
// [BAO_CAO] = BAO_CAO.md + rc_hoathuong.json (chỉ đối chiếu).
// Số CŨ (ước lượng trước khi có file rules — 2,41 đầu, Hips 0,663 m, vai
// 0,476 m, khuỷu 43,4% chung) ĐÃ BỎ, thay bằng số đo thật dưới đây.
// ---------------------------------------------------------------------------
export const HT3_RIG_RULES = Object.freeze({
  source: 'RIG-HOATHUONG3-RULES.md + RIG-HOATHUONG3-COMPARE.json (đo thật 2026-12-07)',
  rulesFile: '~/workspace/hoathuong3-rig-learn/RIG-HOATHUONG3-RULES.md',
  rulesFileReady: true,
  refHeightM: 1.70,
  // [HT3-ĐO] R13 — tỉ lệ chibi đo thật (cao 1,70 m).
  chibiHeadsMesh: 2.52,          // đầu mesh 0,6755 m -> 2,52 đầu (không phải 2,41)
  chibiHeadsJoint: 3.0,          // theo xương Head->HeadTop_End 0,567 m
  hipsYRatio: 0.376,             // Hips y = 0,6393 m = 37,6% (không phải 0,663 m)
  shoulderWidthArmRatio: 0.5047 / 1.70, // khớp Arm-Arm 0,5047 m (không phải 0,476 m)
  shoulderWidthClavicleM: 0.0956,       // gốc xương đòn Shoulder-Shoulder
  elbowRatioL: 0.4345,           // khuỷu trái 43,5% GIẢI PHẪU (Arm→ForeArm 0,1476 / ForeArm→Hand 0,1921 m) — M1: số vòng HT3 vốn đã là giải phẫu, không phải kiểu HT3
  elbowRatioR: 0.4103,           // khuỷu phải 41,0% GIẢI PHẪU (0,1380 / 0,1984 m) — xem CASES-4-COMPARE.md §M1
  kneeRatioL: 0.5044, kneeRatioR: 0.4734,
  kneePrebentL: 29.3, kneePrebentR: 25.9, // [HT3-ĐO] R13 — gối gập sẵn ở rest, ĐỪNG ÉP THẲNG
  elbowPrebentL: 9.4, elbowPrebentR: 8.3,
  ankleYM: [0.1275, 0.1312], toeYM: [0.0154, 0.0166],
  rigidHead: true,               // [HT3-ĐO] R7 — Head w=1,0 trên 621 verts (không phải 598)
  rigidHeadVerts: 621,
  fingerTipMeanMin: 0.8,         // [HT3-ĐO] R8 — weight ngón tăng dần về đốt ngọn, mean đốt ngọn >= 0,8
  helperWeightMax: 0.12,         // [HT3-ĐO] R4 — ShoulderHelper con của Shoulder, weight max ~0,12
  feetY: 0,                      // chân chạm y = 0
  shoulderHelper: true,
  idleBlendSec: 0.5,             // crossfade về Idle ở đầu/cuối clip
  // [HT3-ĐO] R1/R3/R6 — xương: 57 xương Mixamo chuẩn, thứ tự không đổi;
  // bỏ headfront (0 verts có weight — xương chết); giữ xương lá *4/*_End
  // để tương thích Mixamo nhưng không paint weight; không thêm xương Index.
  mixamoBoneCount: 57,
  deadBone: 'headfront',
  // [HT3-ĐO] R16 — seam đo thật (mm): chỉ Hạc gần liền mạch; đừng tin câu
  // "đã trộn về Idle" khi chưa đo seam.
  clipSeamsMm: Object.freeze({ Idle: 0.0, Walk: 0.0, Run: 0.0, Attack: 0.0, HoQuyen: 32.5, LongQuyen: 29.6, BaoQuyen: 11.2, HacQuyen: 0.03, XaQuyen: 2.4 }),
  walkContactPct: 58.1,          // [HT3-ĐO] R16 — Walk chạm đất 58,1% ở ngưỡng toe<0,03 m (không phải 66%)
  texturePct: 96.7,              // [HT3-ĐO] R18 — texture chiếm 96,7% file gốc (không phải 98%)
  // [HT3-ĐO] R15 — BVH là nguồn 9 clip: 56 joints = GLB 59 trừ 3 *_End.
  bvhJoints: 56, glbJoints: 59,
  // [HT3-ĐO] R12 — mesh triangle soup (240 component): weld trước khi đo.
  weldBeforeMeasure: true,
});

// Áp quy tắc HT3 lên joints của autoRigMesh (pure, không cần THREE).
// joints: {role: [x,y,z]}; opts: {height, minY, rigType}.
// Chỉ áp cho chibi/mixamo (tỉ lệ đo từ case chibi); humanoid/quadruped giữ
// nguyên joints, chỉ chỉnh chân về y=0 + ghi chú.
// Trả về {ok, joints (bản sao đã chỉnh), applied: [...], skipped: [...]}.
export function applyHT3Rules(joints, opts = {}) {
  const R = HT3_RIG_RULES;
  const H = Number(opts.height) || 0;
  const minY = Number(opts.minY) || 0;
  const rigType = opts.rigType || 'humanoid';
  if (!joints || typeof joints !== 'object' || !joints.hips) {
    return { ok: false, reason: 'Cần joints từ autoRigMesh() trước.', joints: null, applied: [], skipped: [] };
  }
  if (!(H > 0.01)) {
    return { ok: false, reason: 'Cần chiều cao mesh (height > 1 cm) để đổi tỉ lệ HT3.', joints: null, applied: [], skipped: [] };
  }
  const out = {};
  for (const [k, v] of Object.entries(joints)) out[k] = [...v];
  const applied = [], skipped = [];
  const cx = out.hips[0];
  // 1. Chân về y = 0 (ngón chân chạm đất, không chìm/không lơ lửng).
  // [HT3-ĐO] R13: ngón chân y = 0,0154–0,0166 m lúc nghỉ — đặt 0,015 m.
  for (const s of ['L', 'R']) {
    if (out[`toe_${s}`]) { out[`toe_${s}`][1] = minY + 0.015; applied.push(`toe_${s} y → ${(minY + 0.015).toFixed(3)} m (chân y≈0, ngón 0,015 m [HT3-ĐO])`); }
    else skipped.push(`toe_${s} (không có khớp ngón chân)`);
  }
  // 2. Đầu rigid: cờ để computeSkinWeights({hardHead:true}).
  // [HT3-ĐO] R7: Head w=1,0 trên 621 verts (không phải 598).
  if (R.rigidHead) applied.push('đầu rigid (đỉnh trên cổ chỉ weight xương head — 621 verts w=1,0 [HT3-ĐO])');
  // Gối gập sẵn ở rest — GHI NHẬN, KHÔNG ÉP THẲNG ([HT3-ĐO] R13: trái 29,3°/
  // phải 25,9°; test suite yêu cầu 0–25° là mâu thuẫn nguồn–thước, gắn cờ).
  applied.push(`gối gập sẵn trái ${R.kneePrebentL}°/phải ${R.kneePrebentR}° ở rest — giữ nguyên, không ép thẳng [HT3-ĐO]`);
  if (rigType !== 'chibi' && rigType !== 'mixamo') {
    skipped.push(`hips y / vai rộng / khuỷu bất đối xứng chỉ áp cho chibi/mixamo (rigType=${rigType})`);
    return { ok: true, joints: out, applied, skipped, rulesSource: R.source };
  }
  // 3. Hips y = 37,6% chiều cao ([HT3-ĐO] R13: 0,6393 m @ 1,70 m).
  const hipsY = minY + R.hipsYRatio * H;
  const dy = hipsY - out.hips[1];
  for (const r of ['hips', 'spine', 'chest', 'neck', 'head', 'headTop']) {
    if (out[r]) out[r][1] += dy;
  }
  applied.push(`hips y → ${hipsY.toFixed(3)} m (37,6% chiều cao [HT3-ĐO])`);
  // 4. Vai rộng = khớp Arm–Arm 0,5047 m @ 1,70 m ([HT3-ĐO] R13).
  const half = (R.shoulderWidthArmRatio * H) / 2;
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const sh = out[`shoulder_${s}`];
    if (!sh) { skipped.push(`shoulder_${s}`); continue; }
    const dx = (cx + sx * half) - sh[0];
    for (const r of [`shoulder_${s}`, `elbow_${s}`, `wrist_${s}`, `hand_${s}`]) {
      if (out[r]) out[r][0] += dx;
    }
  }
  applied.push(`vai rộng (Arm–Arm) → ${(R.shoulderWidthArmRatio * H).toFixed(3)} m (0,5047 m @ 1,70 m [HT3-ĐO])`);
  // 5. Khuỷu BẤT ĐỐI XỨNG, định nghĩa GIẢI PHẪU (M1): trái 43,5%, phải
  // 41,0% (Arm→ForeArm / (Arm→ForeArm + ForeArm→Hand) [HT3-ĐO] — tính lại
  // từ vị trí khớp rest khớp đúng 43,45%/41,03%). Giữ hướng vai->khuỷu
  // (giữ góc gập sẵn ở rest), chỉ dời dọc tia.
  const elbowRatio = { L: R.elbowRatioL, R: R.elbowRatioR };
  for (const s of ['L', 'R']) {
    const sh = out[`shoulder_${s}`], wr = out[`wrist_${s}`], el = out[`elbow_${s}`];
    if (!sh || !wr || !el) { skipped.push(`elbow_${s}`); continue; }
    const placed = placeElbowAnatomical(sh, el, wr, elbowRatio[s]);
    if (!placed.ok) { skipped.push(`elbow_${s} (${placed.reason})`); continue; }
    out[`elbow_${s}`] = placed.pos;
    if (placed.fallback) skipped.push(`elbow_${s} (fallback đặt thẳng — ${placed.reason})`);
  }
  applied.push(`khuỷu giải phẫu trái → ${(R.elbowRatioL * 100).toFixed(1)}%, phải → ${(R.elbowRatioR * 100).toFixed(1)}% (bất đối xứng [HT3-ĐO], định nghĩa M1)`);
  // 6. Shoulder helper chống sập nách: con của Shoulder, weight max ~0,12
  // ([HT3-ĐO] R4 — planRigBones thêm Left/RightShoulderHelper, không skin).
  if (R.shoulderHelper) applied.push('shoulder helper (con của Shoulder, weight max ~0,12 [HT3-ĐO])');
  return { ok: true, joints: out, applied, skipped, rulesSource: R.source, rulesFileReady: R.rulesFileReady };
}

// ---------------------------------------------------------------------------
// CASE HỌC RIG — 4 FILE MESHY THẬT, ĐO ĐẦY ĐỦ 2026-12-07.
// Nguồn số liệu: ~/workspace/meshy-4case-learn/CASES-4-COMPARE.md +
// CASES-4-COMPARE.json (đo thật 4 GLB + BVH bằng Python, không dùng Blender).
// Nhãn [4CASE-ĐO] = đo thật vòng 4 case; [HT3-ĐO] = vòng Hòa Thượng 3.
// File .glb chỉ chạy LOCAL (assets/meshy-case-*/), không đẩy GitHub, không
// đi kèm bản text-only trên Pages. Chưa đo (§6 của MD: seam, toe contact,
// trượt chân, H.palm_rest, điểm rigclaude) thì ghi rõ, không bịa số.
// Định nghĩa khuỷu % (M1): GIẢI PHẪU = Arm→ForeArm / (Arm→ForeArm +
// ForeArm→Hand). Số kiểu HT3 cũ (Shoulder→Arm-based) chỉ còn giá trị đối
// chiếu — HT4 cho 77,3%/79,2% là SAI.
// ---------------------------------------------------------------------------
export const FINGER_BONES_NOTE = 'Engine không đặt xương ngón (chỉ 22 khớp chính). Tay mitten thì CẤM thêm xương ngón: muốn chưởng mở/kiếm phải remodel bàn tay (xem quy tắc đứng: tay Ở NGOÀI THÂN).';

export const RIG_CASES = Object.freeze({
  hoathuong3: Object.freeze({
    id: 'hoathuong3', name: 'Hòa Thượng 3',
    file: 'hoathuong_rig_anim.glb',
    url: '../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb',
    bytes: 1332924, clips: 9, bones: 59, nodes: 62,
    verts: 4597, tris: 5492, keys: 20302, channels: 417,
    // [HT3-ĐO] + tính lại từ vị trí khớp rest trong COMPARE.json: khuỷu
    // giải phẫu 43,45%/41,03% (Arm→ForeArm 0,1476/0,1380 m; ForeArm→Hand
    // 0,1921/0,1984 m) — khớp đúng số 43,5%/41,0% của vòng HT3.
    elbowAnat: Object.freeze({ L: 43.45, R: 41.03 }),
    elbowHT3: Object.freeze({ L: 43.5, R: 41.0 }), // số vòng HT3 (thực chất đã là giải phẫu — xem M1)
    kneePct: Object.freeze({ L: 50.44, R: 47.34 }),
    elbowRest: Object.freeze({ L: 9.4, R: 8.3 }),   // gập sẵn ở rest
    kneeRest: Object.freeze({ L: 29.3, R: 25.9 }),
    hipsY: 0.639, hipsPct: 37.6, height: 1.70,
    rigidHead: 621, headDominant: 975, bvhJoints: 56,
    fingers: '4 ngón (Thumb/Middle/Ring/Pinky — không Index)',
    extraBones: '2 ShoulderHelper + headfront (chết)',
    deadBones: 'headfront, 8× *4, HeadTop_End, 2× Toe_End',
    deadCount: 12,
    measured: true,
    rulesSource: 'RIG-HOATHUONG3-RULES.md [HT3-ĐO] + CASES-4-COMPARE.md [4CASE-ĐO]',
    pendingNote: 'Chưa đo (§6): seam vòng lặp, toe contact, trượt chân, H.palm_rest — cần vòng sampling animation.',
    preview: '../assets/meshy-case-hoathuong3/xem_truoc_9_clip.png',
    notes: ['Hips 37,6%, khuỷu giải phẫu 43,5%/41,0%, đầu cứng 621 verts', 'Seam Idle/Walk/Run/Attack 0,0 mm; Walk chạm đất 58,1%'],
  }),
  tangnhan1: Object.freeze({
    id: 'tangnhan1', name: 'Tăng Nhân 1',
    file: 'TangNhan1_rig_9clip.glb',
    url: '../assets/meshy-case-tangnhan1/TangNhan1_rig_9clip.glb',
    bytes: 1236356, clips: 9, bones: 72, nodes: 75,
    verts: 3881, tris: 4826, keys: 30507, channels: null,
    // [4CASE-ĐO]: khuỷu GIẢI PHẪU 56,46%/55,69% (bắp 0,2433/0,2395 m;
    // cẳng 0,1876/0,1906 m). Số hồ sơ cũ "47,3%" là định nghĩa kiểu HT3
    // (đo lại 48,8%/48,0%) — cùng 1 thực tế, phải hỏi rõ định nghĩa (T2).
    elbowAnat: Object.freeze({ L: 56.46, R: 55.69 }),
    elbowHT3: Object.freeze({ L: 48.8, R: 48.0 }),
    elbowHT3Old: 47.3,
    kneePct: Object.freeze({ L: 53.7, R: 51.01 }),
    elbowRest: Object.freeze({ L: 72.7, R: 73.7 }), // gập sâu ở rest — ĐỪNG NẮN THẲNG (T3)
    kneeRest: Object.freeze({ L: 28.9, R: 28.6 }),
    hipsY: 0.554, hipsPct: 32.6, height: 1.70,
    rigidHead: 28, headDominant: 912, bvhJoints: 69,
    fingers: 'Đủ 5 ngón × 4 đốt × 2 tay, weight thật *1–3 (đốt ngọn có w=1,0)',
    extraBones: '6 Bone_027–032 (dưới Head) + headfront — 6 Bone đều có weight thật (71–384 verts)',
    deadBones: '15 xương: HeadTop_End, headfront, 10× *4, 2× Toe_End',
    deadCount: 15,
    measured: true,
    rulesSource: 'CASES-4-COMPARE.md §2.2 + §5.2 [4CASE-ĐO]',
    pendingNote: 'Chưa đo (§6): seam, toe contact, trượt chân, H.palm_rest 135°, điểm 81/40 — cần vòng sampling.',
    preview: '../assets/meshy-case-tangnhan1/xem_truoc.png',
    known: Object.freeze({ elbowAnatL: 0.5646, elbowAnatR: 0.5569, mitten: true }),
    notes: ['Tay mitten đủ 5 ngón — KHÔNG thêm xương ngón (T1: mesh nắm đấm khép kín mới là vấn đề)', 'Khuỷu GIỮ 47,3% kiểu HT3 (48,8/48,0% đo lại) — cấm dời 33,9%/50% (T2)', 'Khuỷu gập sẵn 72,7°/73,7° ở rest — đừng nắn thẳng (T3)', 'Vai lệch trái/phải ~3× (tổng weight 137,7 vs 45,6)'],
  }),
  lenhhoxung: Object.freeze({
    id: 'lenhhoxung', name: 'Lệnh Hồ Xung — Cầm Kiếm',
    file: 'LenhHoXung_CamKiem_19clip.glb',
    url: '../assets/meshy-case-lenhhoxung/LenhHoXung_CamKiem_19clip.glb',
    bytes: 2714132, clips: 19, bones: 85, nodes: 89,
    verts: 3756, tris: 4506, keys: 82530, channels: null,
    // [4CASE-ĐO]: khuỷu giải phẫu 49,37%/49,38% (bắp 0,2208 m; cẳng
    // 0,2264/0,2263 m — đối xứng tới 0,1 mm). Gối gần thẳng ở rest.
    elbowAnat: Object.freeze({ L: 49.37, R: 49.38 }),
    elbowHT3: Object.freeze({ L: 32.4, R: 32.4 }),
    kneePct: Object.freeze({ L: 49.09, R: 49.09 }),
    elbowRest: Object.freeze({ L: 20.1, R: 19.8 }),
    kneeRest: Object.freeze({ L: 2.0, R: 2.0 }), // gần thẳng ở rest
    hipsY: 0.623, hipsPct: 32.8, height: 1.90,
    rigidHead: 3, headDominant: 318, bvhJoints: 82,
    fingers: 'Đủ 5 ngón × 4 đốt × 2 tay, đốt ngọn *3 rất cứng (mean 0,76–1,00)',
    extraBones: '20 Bone_022–041 (dưới Neck, 8 chuỗi tóc/áo) — tất cả có weight thật (36–356 verts); chỉ 5 có channel (026/027/030/033/041)',
    deadBones: '13 xương: HeadTop_End, 10× *4, 2× Toe_End (không có headfront)',
    deadCount: 13,
    measured: true,
    rulesSource: 'CASES-4-COMPARE.md §2.3 + §3 + §5.2 [4CASE-ĐO]',
    pendingNote: 'Chưa đo (§6): seam, toe contact, khuỷu gập tối đa 140°?, cổ tay xoắn ±15°?, điểm v3 82/40 + 79/51 — cần vòng sampling.',
    preview: '../assets/meshy-case-lenhhoxung/xem_truoc.png',
    known: Object.freeze({ prop: 'Weapon_Kiem', propHand: 'R', rigBones: 85 }),
    sword: Object.freeze({ node: 'Weapon_Kiem', nodeIndex: 88, verts: 5498, tris: 6602, skinTo: 'mixamorig:RightHand', skinW: 1.0, parentedUnderHand: false, channels: 0 }),
    notes: ['KIẾM (K1): node Weapon_Kiem là scene root — KHÔNG parent dưới tay; kiếm theo tay bằng skinning w=1,0 vào RightHand', 'Đừng "dọn" kiếm về làm con của tay — sẽ nhân đôi transform (K1)', 'Kiếm không có channel riêng — chuyển động theo tay phải 100% (K2)', 'Cao 1,90 m, đối xứng ~0,1 mm, gối thẳng ở rest 2,0° — đừng áp thước chibi (K4)', '20 xương tóc/áo đều có weight — đừng xóa xương tĩnh theo tên (K5)'],
    extraFile: Object.freeze({ name: 'LenhHoXung_TayKhong_9clip.glb', url: '../assets/meshy-case-lenhhoxung/LenhHoXung_TayKhong_9clip.glb', bytes: 1410876, clips: 9, keys: 46510, note: 'Bản tay không — cùng Body mesh, 9 clip chung giống hệt dữ liệu (K3)' }),
  }),
  hoathuong4: Object.freeze({
    id: 'hoathuong4', name: 'Hòa Thượng 4',
    file: 'HoaThuong4_rig_9clip.glb',
    url: '../assets/meshy-case-hoathuong4/HoaThuong4_rig_9clip.glb',
    bytes: 1145228, clips: 9, bones: 36, nodes: 39,
    verts: 4345, tris: 5332, keys: 20235, channels: null,
    // [4CASE-ĐO]: khuỷu giải phẫu 35,05%/31,81% (bắp 0,0857/0,0777 m;
    // cẳng 0,1588/0,1666 m). Kiểu HT3 cho 77,3%/79,2% là SAI (M1).
    elbowAnat: Object.freeze({ L: 35.05, R: 31.81 }),
    elbowHT3: Object.freeze({ L: 77.3, R: 79.2 }), // SAI — chỉ để đối chiếu (M1)
    kneePct: Object.freeze({ L: 50.97, R: 48.38 }),
    elbowRest: Object.freeze({ L: 2.2, R: 3.5 }),  // gần thẳng ở rest
    kneeRest: Object.freeze({ L: 29.9, R: 29.0 }),
    hipsY: 0.548, hipsPct: 32.3, height: 1.70,
    rigidHead: 775, headDominant: 1155, bvhJoints: 33,
    fingers: 'Chỉ 1 chuỗi: Middle × 4 đốt × 2 tay (weight thấp, mean 0,06–0,25)',
    extraBones: 'Bone_035/036 (con của Hand, có weight thật 32/49 verts, không channel) + headfront',
    deadBones: '6 xương: HeadTop_End, headfront, 2× Middle4, 2× Toe_End',
    deadCount: 6,
    bellyBbox: '±0,796 m',
    measured: true,
    rulesSource: 'CASES-4-COMPARE.md §2.4 + §5.2 [4CASE-ĐO]',
    pendingNote: 'Chưa đo (§6): seam, toe contact, H.palm_rest 113°, điểm 75/79, độ loe vạt áo — cần vòng sampling.',
    preview: '../assets/meshy-case-hoathuong4/xem_truoc.png',
    known: Object.freeze({ elbowAnatL: 0.3505, elbowAnatR: 0.3181, fingers: 'middle-only' }),
    notes: ['Chỉ 1 chuỗi ngón Middle — không thêm ngón, không vẽ lại weight ngón (H1)', 'Khuỷu lệch vị trí là lỗi gốc của rig — giữ nguyên xương thì không sửa được vị trí khuỷu; cần phép dời khớp mới sửa (H2)', 'Bụng phệ bbox ±0,796 m — rộng nhất 3 chibi 1,7 m (H3)', 'Spine2 là xương thân chính sau sửa (tổng 291,8) — đừng vẽ lại weight thân theo mẫu cũ (H4)', 'Đầu cứng nhất 4 case: 775 verts w=1,0; chân lệch đúng 15,0 mm (190,2 vs 175,2 mm)'],
  }),
});

// Áp quy tắc theo loại nhân vật (thuần — chỉ đổi joints, không đụng scene).
// Trả về {ok, caseId, joints, applied, skipped, pending, fingerBones}.
// Quy tắc CHƯA ĐO thì không áp — ghi vào pending, không bịa số.
export function applyCaseRules(caseId, joints, opts = {}) {
  const c = RIG_CASES[caseId];
  if (!c) return { ok: false, reason: `Không có case "${caseId}" (đang có: ${Object.keys(RIG_CASES).join(', ')}).`, joints: null, applied: [], skipped: [], pending: [] };
  if (!joints || !joints.hips) return { ok: false, reason: 'Cần joints từ autoRigMesh() trước.', joints: null, applied: [], skipped: [], pending: [] };
  if (caseId === 'hoathuong3') {
    const r = applyHT3Rules(joints, opts);
    return { ...r, caseId, pending: [c.pendingNote] };
  }
  const out = {};
  for (const [k, v] of Object.entries(joints)) out[k] = [...v];
  const applied = [], skipped = [];
  const pending = [c.pendingNote];
  // Đặt khuỷu theo tỉ lệ giải phẫu (M1), giữ hướng vai->khuỷu đo được
  // (giữ góc gập sẵn ở rest — T3/C8).
  const placeElbows = (fracL, fracR) => {
    for (const [s, frac] of [['L', fracL], ['R', fracR]]) {
      const sh = out[`shoulder_${s}`], wr = out[`wrist_${s}`], el = out[`elbow_${s}`];
      if (!sh || !wr || !el) { skipped.push(`elbow_${s}`); continue; }
      const placed = placeElbowAnatomical(sh, el, wr, frac);
      if (!placed.ok) { skipped.push(`elbow_${s} (${placed.reason})`); continue; }
      out[`elbow_${s}`] = placed.pos;
      if (placed.fallback) skipped.push(`elbow_${s} (fallback đặt thẳng — ${placed.reason})`);
    }
  };
  if (caseId === 'tangnhan1') {
    // T2: khuỷu GIỮ nguyên vị trí đo được — giải phẫu 56,46%/55,69%
    // (số hồ sơ cũ "47,3%" là định nghĩa kiểu HT3, đo lại 48,8%/48,0% —
    // cùng 1 thực tế). Cấm dời về 33,9% hay 50%.
    placeElbows(0.5646, 0.5569);
    applied.push('T2 — khuỷu giữ nguyên: giải phẫu trái 56,5%/phải 55,7% (hồ sơ cũ "47,3%" là định nghĩa kiểu HT3, đo lại 48,8%/48,0% — cấm dời về 33,9% hay 50%)');
    // T1: tay mitten đủ 5 ngón × 4 đốt với weight thật — mesh nắm đấm khép
    // kín mới là vấn đề; thêm xương ngón chỉ tạo xương chết.
    applied.push('T1 — tay mitten: KHÔNG thêm xương ngón (xương đã đủ 5 ngón, weight thật *1–3; muốn tay mở phải remodel mesh)');
    // T3: khuỷu gập sẵn 72,7°/73,7° ở rest là rest pose thật — không nắn thẳng.
    applied.push('T3 — khuỷu gập sẵn 72,7°/73,7° ở rest: giữ nguyên, không nắn thẳng; vai lệch trái/phải ~3× — kiểm weight vai trước mọi vòng sửa thân');
  }
  if (caseId === 'lenhhoxung') {
    // K1–K5: không dời khớp nào — chỉ ghi quy tắc giữ prop + giới hạn.
    applied.push('K1 — giữ đủ 3 thứ: node Weapon_Kiem (scene root) + skin kiếm (w=1,0 → RightHand) + xương RightHand; KHÔNG parent kiếm dưới tay (sẽ nhân đôi transform)');
    applied.push('K2 — kiếm không có channel riêng: chuyển động theo tay phải 100%; retarget clip kiếm = retarget tay phải');
    applied.push('K3 — bản tay không = bản cầm kiếm trừ kiếm: sửa rig trên bản tay không rồi cộng kiếm sau');
    applied.push('K4 — cao 1,90 m, đối xứng ~0,1 mm, gối thẳng ở rest 2,0°: đừng áp thước chibi');
    applied.push('K5 — 20 xương tóc/áo đều có weight thật: đừng xóa xương tĩnh theo tên (chỉ 5 xương có channel)');
  }
  if (caseId === 'hoathuong4') {
    // H1: chỉ 1 chuỗi ngón Middle — không thêm ngón.
    placeElbows(0.3505, 0.3181);
    applied.push('H1 — chỉ 1 chuỗi ngón Middle: KHÔNG thêm ngón (thêm Thumb/Index/Ring/Pinky mà không có lưới đi kèm là xương chết); giữ weight ngón gốc');
    // H2: khuỷu lệch vị trí là lỗi gốc của rig — ghi rõ giới hạn, không nhận
    // "sửa khuỷu HT4" khi chưa được phép dời khớp. Vị trí đặt ở đây là vị
    // trí đo được (giải phẫu 35,1%/31,8%), không phải vị trí "sửa".
    applied.push('H2 — khuỷu giải phẫu 35,1%/31,8% (bắp chỉ 8,57/7,77 cm vs cẳng 15,88/16,66 cm): GIỚI HẠN — khuỷu lệch vị trí là lỗi gốc của rig, giữ nguyên xương thì không sửa được; muốn gập đúng chỗ phải dời khớp (chưa được phép)');
    applied.push('H3 — bụng phệ bbox ±0,796 m: tay dang rộng + thế tay thấp đẩy ra ngoài/trước cho mọi clip/bài mới');
    applied.push('H4 — Spine2 là xương thân chính (tổng 291,8): đừng vẽ lại weight thân theo mẫu cũ (vai 460/355 vs Spine2 2,5 trước sửa)');
  }
  return { ok: true, caseId, joints: out, applied, skipped, pending, fingerBones: 'none', rulesSource: c.rulesSource };
}

// Đo tỉ lệ khuỷu GIẢI PHẪU (thuần) — M1 (CASES-4-COMPARE.md):
//   Arm→ForeArm / (Arm→ForeArm + ForeArm→Hand)
// Dùng độ dài từng đoạn xương (không phụ thuộc góc gập): tay gập 73° ở rest
// (TN1) vẫn đo đúng, khác với tỉ lệ đường thẳng |vai-khuỷu|/|vai-cổ tay|.
// Trong mô hình 22 khớp của engine, Arm trùng vị trí Shoulder nên
// shoulder = vị trí khớp Arm.
export function measureElbowRatio(shoulder, elbow, wrist) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const upper = d(shoulder, elbow), fore = d(elbow, wrist);
  const total = upper + fore;
  if (!total || !Number.isFinite(total)) return { ok: false, reason: 'Các khớp tay trùng nhau.' };
  const ratio = upper / total;
  return { ok: true, ratio, pct: ratio * 100, upperM: +upper.toFixed(4), foreM: +fore.toFixed(4) };
}

// Đo tỉ lệ khuỷu KIỂU HT3 (lịch sử — M1, chỉ còn giá trị đối chiếu):
//   Shoulder→Arm / (Shoulder→Arm + Arm→ForeArm)
// Cho HT4 ra 77,3%/79,2% là SAI (Shoulder→Arm ở HT4 = 0,29 m gồm cả đoạn
// xương đòn ngang vai). Đừng dùng định nghĩa này để đặt khuỷu.
export function measureElbowRatioHT3Style(shoulder, arm, foreArm) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const sa = d(shoulder, arm), af = d(arm, foreArm);
  const total = sa + af;
  if (!total || !Number.isFinite(total)) return { ok: false, reason: 'Các khớp vai/tay trùng nhau.' };
  const ratio = sa / total;
  return { ok: true, ratio, pct: ratio * 100, shoulderToArmM: +sa.toFixed(4), armToForeArmM: +af.toFixed(4) };
}

// Đặt khuỷu theo tỉ lệ giải phẫu (thuần): GIỮ HƯỚNG vai->khuỷu đo được
// (giữ góc gập sẵn ở rest — T3/C8: đừng nắn thẳng tay TN1 73° về thẳng),
// chỉ dời khuỷu dọc tia đó sao cho |S-E|/(|S-E|+|E-W|) = frac (M1).
// Giải phương trình bậc 2 theo s = |S-E|; không có nghiệm hợp lệ thì
// fallback về đặt thẳng dọc vai->cổ tay (ghi rõ trong kết quả).
export function placeElbowAnatomical(shoulder, elbow, wrist, frac) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const f = Number(frac);
  if (!(f > 0 && f < 1)) return { ok: false, reason: `Tỉ lệ khuỷu phải trong (0, 1), nhận ${frac}.`, pos: [...elbow], fallback: false };
  const SE = sub(elbow, shoulder), D = sub(wrist, shoulder);
  const s0 = len(SE);
  if (s0 <= 0 || len(D) <= 0) return { ok: false, reason: 'Vai/khuỷu/cổ tay trùng nhau.', pos: [...elbow], fallback: false };
  const u = [SE[0] / s0, SE[1] / s0, SE[2] / s0];
  const a = dot(u, D), D2 = dot(D, D);
  const c = 1 - ((1 - f) * (1 - f)) / (f * f);
  let s = null;
  if (Math.abs(c) < 1e-9) {
    if (Math.abs(a) > 1e-9) s = D2 / (2 * a);
  } else {
    const disc = a * a - c * D2;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const roots = [(a + sq) / c, (a - sq) / c].filter((r) => Number.isFinite(r) && r > 0);
      if (roots.length) s = roots.reduce((best, r) => (Math.abs(r - s0) < Math.abs(best - s0) ? r : best), roots[0]);
    }
  }
  if (s === null || !Number.isFinite(s) || s <= 0) {
    // Fallback: đặt thẳng dọc vai->cổ tay (mất góc gập sẵn — ghi rõ).
    return { ok: true, pos: [shoulder[0] + D[0] * f, shoulder[1] + D[1] * f, shoulder[2] + D[2] * f], fallback: true, reason: 'Không giải được vị trí giữ góc gập — đã đặt thẳng dọc vai->cổ tay (fallback).' };
  }
  return { ok: true, pos: [shoulder[0] + u[0] * s, shoulder[1] + u[1] * s, shoulder[2] + u[2] * s], fallback: false };
}

// Tìm xương ngón trong danh sách tên xương (thuần) — dùng kiểm tra mitten.
export function detectFingerBones(boneNames) {
  const names = (boneNames || []).filter((n) => typeof n === 'string');
  const found = names.filter((n) => /(thumb|index|middle|ring|pinky|finger)/i.test(n.replace(/^mixamorig:/i, '')));
  return { count: found.length, names: found };
}

// Kiểm tra prop có gắn dưới xương tay không (thuần): nodes = [{name, parent}].
export function findPropAttachment(nodes, propName, handNames = ['mixamorig:RightHand', 'RightHand']) {
  const list = nodes || [];
  const prop = list.find((n) => n && n.name === propName);
  if (!prop) return { ok: false, found: false, attachedToHand: false, reason: `Không thấy node "${propName}" trong model đang nạp.` };
  const byName = new Map(list.map((n) => [n.name, n]));
  const chain = [prop.name];
  let cur = prop, guard = 0;
  while (cur && cur.parent && guard++ < 64) {
    chain.push(cur.parent);
    if (handNames.includes(cur.parent)) return { ok: true, found: true, attachedToHand: true, hand: cur.parent, chain };
    cur = byName.get(cur.parent);
  }
  return { ok: true, found: true, attachedToHand: false, chain };
}

// Phân loại 1 xương trước khi xóa (thuần) — C2/C3 (CASES-4-COMPARE.md):
// chỉ số verts có weight > 0 mới quyết định xương chết hay sống — KHÔNG
// xóa theo tên. Bone_0xx có weight thật ở cả 3 file mới (TN1 71–384,
// LHX 36–356, HT4 32–49 verts/xương); chỉ headfront + *4 + *_End là
// chết thật (0 verts) ở cả 4 file.
export function classifyBoneForDeletion(name, weightedVerts) {
  const n = typeof name === 'string' ? name : '';
  const w = Number(weightedVerts) || 0;
  if (w > 0) return { dead: false, deletable: false, reason: `"${n}" có weight thật (${w} verts w>0) — CẤM xóa theo tên (C2).` };
  const bare = n.replace(/^mixamorig:/i, '');
  const knownDead = /^(headfront)$/i.test(bare) || /4$/.test(bare) || /_End$/.test(bare);
  return {
    dead: true, deletable: true,
    reason: `"${n}" có 0 verts weight — xương chết${knownDead ? ' (nhóm headfront/*4/*_End chết thật ở cả 4 case — C3)' : ''}; chỉ xóa sau khi đã đếm weight (C2).`,
  };
}

// Verdict giữ kiếm (thuần) — K1: kiếm PHẢI là node gốc, KHÔNG parent dưới
// tay. Parent kiếm dưới RightHand sẽ nhân đôi transform (vừa skin vừa
// inherit) — đó là trạng thái SAI, không phải "đã dọn gọn".
export function checkSwordKept(nodes, propName = 'Weapon_Kiem', handNames = ['mixamorig:RightHand', 'RightHand']) {
  const att = findPropAttachment(nodes, propName, handNames);
  if (!att.found) return { ok: false, kept: false, status: 'fail', detail: `${att.reason} (bản Cầm Kiếm mới có kiếm — bản Tay Không không có.)` };
  const boneNames = (nodes || []).map((n) => n.name);
  const handExists = handNames.some((h) => boneNames.includes(h));
  if (att.attachedToHand) {
    return { ok: true, kept: false, status: 'fail', detail: `Kiếm đang parent dưới ${att.hand} — SAI K1: parent lại sẽ nhân đôi transform (vừa skin vừa inherit). Phải để kiếm làm node gốc. Chuỗi cha: ${att.chain.join(' ← ')}.` };
  }
  return {
    ok: true, kept: true, status: handExists ? 'pass' : 'info',
    detail: `Kiếm là node gốc (không parent dưới tay) — đúng K1. Chuỗi cha: ${att.chain.join(' ← ')}.${handExists ? ' Xương RightHand có trong scene — skin w=1,0 vẫn chạy.' : ' Chưa thấy xương RightHand trong scene — kiểm tra lại rig.'}`,
  };
}

// Heat weight theo tên xương (runtime): checkWeights() đếm theo joint index;
// map index -> tên qua skeleton của SkinnedMesh đầu tiên trong scene.
function boneWeightHeat() {
  const scene = hostScene();
  const w = checkWeights();
  if (!w.ok || !Array.isArray(w.heat)) return { ok: false, reason: w.reason || 'Không đọc được weight.', heatByName: new Map() };
  const indexToName = new Map();
  if (scene && typeof scene.traverse === 'function') {
    scene.traverse((o) => {
      if (indexToName.size) return;
      const bones = o && o.skeleton && o.skeleton.bones;
      if (Array.isArray(bones)) bones.forEach((b, i) => { if (b && b.name) indexToName.set(i, b.name); });
    });
  }
  const heatByName = new Map();
  for (const h of w.heat) {
    const name = indexToName.get(h.joint) || h.name || `joint_${h.joint}`;
    heatByName.set(name, h);
  }
  return { ok: true, heatByName, totalVerts: w.totalVerts, zeroWeight: w.zeroWeight, maxInfluence: w.maxInfluence };
}

// Kiểm tra quy tắc case trên model ĐANG NẠP (đo runtime, không bịa số):
// quét xương thật + duyệt scene. Trả về {ok, caseId, checks:[{label,status,detail}]}.
export function verifyCaseRules(caseId) {
  const c = RIG_CASES[caseId];
  if (!c) return { ok: false, reason: `Không có case "${caseId}".`, checks: [] };
  const checks = [];
  const scanned = scanBones();
  const boneNames = (scanned.bones || []).map((b) => b.name);
  checks.push({
    label: `Số xương quét được ([4CASE-ĐO] ${c.bones} xương)`,
    status: scanned.count === c.bones ? 'pass' : 'info',
    detail: `quét được ${scanned.count} xương; đo thật ${c.bones} xương${scanned.count === c.bones ? ' — khớp.' : ' — lệch, có thể do cách đếm node phụ/khác tên, không kết luận sai.'}`,
  });
  if (scanned.count === 0) {
    checks.push({ label: 'Chưa có model trong scene', status: 'pending', detail: 'Nạp 1 case (nút "Nạp thử") hoặc upload model rồi bấm "Áp quy tắc" lại — các kiểm tra dưới đây cần model đã nạp.' });
    checks.push({ label: 'Chưa đo (§6 — cần vòng sampling animation)', status: 'pending', detail: c.pendingNote });
    return { ok: true, caseId, checks };
  }
  const byName = new Map((scanned.bones || []).map((b) => [normalizeBoneName(b.name), b]));
  const hasPos = (b) => b && Array.isArray(b.pos) && !b.pos.includes(null);
  // Khuỷu giải phẫu (M1) + góc gập sẵn ở rest (C8) — đo runtime ở tư thế
  // hiện tại (nạp xong chưa phát clip = rest pose; đang phát clip thì số
  // đo là tư thế hiện tại, không phải rest).
  for (const [side, arm, fore, hand] of [['trái', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand'], ['phải', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand']]) {
    const key = side === 'trái' ? 'L' : 'R';
    const sh = byName.get(normalizeBoneName(arm)), el = byName.get(normalizeBoneName(fore)), wr = byName.get(normalizeBoneName(hand));
    if (!hasPos(sh) || !hasPos(el) || !hasPos(wr)) {
      checks.push({ label: `Khuỷu ${side} giải phẫu (M1: ${c.elbowAnat[key]}%)`, status: 'pending', detail: 'Thiếu xương Arm/ForeArm/Hand hoặc chưa đọc được vị trí — nạp case rồi kiểm tra lại.' });
      continue;
    }
    const m = measureElbowRatio(sh.pos, el.pos, wr.pos);
    checks.push({
      label: `Khuỷu ${side} giải phẫu (M1: ${c.elbowAnat[key]}%)`,
      status: m.ok && Math.abs(m.pct - c.elbowAnat[key]) <= 2 ? 'pass' : 'fail',
      detail: m.ok ? `đo runtime ${m.pct.toFixed(1)}% (bắp ${m.upperM} m / cẳng ${m.foreM} m; lệch ${Math.abs(m.pct - c.elbowAnat[key]).toFixed(1)} điểm %; dung sai ±2).` : m.reason,
    });
    const flex = angleBetweenPoints(sh.pos, el.pos, wr.pos);
    checks.push({
      label: `Khuỷu ${side} gập sẵn ở rest (C8: ${c.elbowRest[key]}°)`,
      status: flex !== null && Math.abs(flex - c.elbowRest[key]) <= 3 ? 'pass' : 'fail',
      detail: flex !== null ? `đo runtime ${flex.toFixed(1)}° (lệch ${Math.abs(flex - c.elbowRest[key]).toFixed(1)}°; dung sai ±3°). Đo ở tư thế hiện tại — đang phát clip thì không phải rest.` : 'Không đo được góc.',
    });
  }
  // Gối gập sẵn ở rest (C8).
  for (const [side, up, leg, foot] of [['trái', 'mixamorig:LeftUpLeg', 'mixamorig:LeftLeg', 'mixamorig:LeftFoot'], ['phải', 'mixamorig:RightUpLeg', 'mixamorig:RightLeg', 'mixamorig:RightFoot']]) {
    const key = side === 'trái' ? 'L' : 'R';
    const u = byName.get(normalizeBoneName(up)), l = byName.get(normalizeBoneName(leg)), f = byName.get(normalizeBoneName(foot));
    if (!hasPos(u) || !hasPos(l) || !hasPos(f)) {
      checks.push({ label: `Gối ${side} gập sẵn ở rest (C8: ${c.kneeRest[key]}°)`, status: 'pending', detail: 'Thiếu xương UpLeg/Leg/Foot hoặc chưa đọc được vị trí.' });
      continue;
    }
    const flex = angleBetweenPoints(u.pos, l.pos, f.pos);
    checks.push({
      label: `Gối ${side} gập sẵn ở rest (C8: ${c.kneeRest[key]}°)`,
      status: flex !== null && Math.abs(flex - c.kneeRest[key]) <= 3 ? 'pass' : 'fail',
      detail: flex !== null ? `đo runtime ${flex.toFixed(1)}° (lệch ${Math.abs(flex - c.kneeRest[key]).toFixed(1)}°; dung sai ±3°).` : 'Không đo được góc.',
    });
  }
  if (caseId === 'tangnhan1') {
    const fingers = detectFingerBones(boneNames);
    checks.push({
      label: 'Tay mitten — không có xương ngón',
      status: fingers.count === 0 ? 'pass' : 'fail',
      detail: fingers.count === 0
        ? 'Không thấy xương ngón nào (Thumb/Index/Middle/Ring/Pinky/Finger) — đúng yêu cầu mitten.'
        : `Thấy ${fingers.count} xương ngón: ${fingers.names.join(', ')} — SAI quy tắc mitten, phải bỏ xương ngón.`,
    });
    const byName = new Map((scanned.bones || []).map((b) => [normalizeBoneName(b.name), b]));
    for (const [side, arm, fore, hand] of [['trái', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand'], ['phải', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand']]) {
      const sh = byName.get(normalizeBoneName(arm)), el = byName.get(normalizeBoneName(fore)), wr = byName.get(normalizeBoneName(hand));
      if (!sh || !el || !wr || sh.pos.includes(null) || el.pos.includes(null) || wr.pos.includes(null)) {
        checks.push({ label: `Khuỷu ${side} (đúng 47,3%)`, status: 'pending', detail: 'Thiếu xương Arm/ForeArm/Hand hoặc chưa đọc được vị trí — nạp case TangNhan1 rồi kiểm tra lại.' });
        continue;
      }
      const m = measureElbowRatio(sh.pos, el.pos, wr.pos);
      checks.push({
        label: `Khuỷu ${side} (đúng 47,3%)`,
        status: m.ok && Math.abs(m.pct - 47.3) <= 2 ? 'pass' : 'fail',
        detail: m.ok ? `đo runtime ${m.pct.toFixed(1)}% (lệch ${Math.abs(m.pct - 47.3).toFixed(1)} điểm % so với 47,3%; dung sai ±2).` : m.reason,
      });
    }
  }
  if (caseId === 'lenhhoxung') {
    const scene = hostScene();
    const nodes = [];
    if (scene && typeof scene.traverse === 'function') scene.traverse((o) => { if (o && o.name) nodes.push({ name: o.name, parent: o.parent ? o.parent.name || null : null }); });
    const sword = checkSwordKept(nodes, 'Weapon_Kiem');
    checks.push({ label: 'Kiếm Weapon_Kiem giữ đúng K1 (node gốc, không parent dưới tay)', status: sword.status, detail: sword.detail });
    checks.push({ label: 'Kiếm không có channel riêng (K2)', status: 'info', detail: '0 channel Weapon_Kiem trong cả 19 clip — kiếm chuyển động theo tay phải 100%; retarget clip kiếm = retarget tay phải.' });
  }
  // Cổng weight (C4) + xương chết (C2/C3) — đo runtime từ skin thật.
  const heat = boneWeightHeat();
  if (heat.ok && heat.heatByName.size > 0) {
    checks.push({
      label: 'Cổng weight C4 (tổng=1,0; 0 verts 0-weight; max 4 xương/vert)',
      status: heat.zeroWeight === 0 && heat.maxInfluence <= 4 ? 'pass' : 'fail',
      detail: `${heat.totalVerts} verts đo được; 0-weight: ${heat.zeroWeight}; max influence: ${heat.maxInfluence}/vert. (GLB chỉ lưu tối đa 4 influence/đỉnh nên ">4 xương/vert" không đo được từ file này.)`,
    });
    const deadRuntime = boneNames.filter((n) => !heat.heatByName.has(n));
    const extraAlive = boneNames.filter((n) => /Bone_0\d+/i.test(n) && heat.heatByName.has(n));
    checks.push({
      label: `Xương chết đo runtime (0 verts weight) — kỳ vọng ${c.deadCount} xương`,
      status: deadRuntime.length === c.deadCount ? 'pass' : 'info',
      detail: `đo được ${deadRuntime.length} xương chết${deadRuntime.length ? `: ${deadRuntime.slice(0, 10).join(', ')}${deadRuntime.length > 10 ? '…' : ''}` : ''}. Kỳ vọng [4CASE-ĐO]: ${c.deadBones}. Lệch có thể do map joint index — kiểm lại bằng tay trước khi xóa.`,
    });
    checks.push({
      label: 'Xương phụ Bone_0xx có weight thật (C2 — cấm xóa theo tên)',
      status: extraAlive.length > 0 ? 'pass' : 'info',
      detail: extraAlive.length > 0
        ? `${extraAlive.length} xương Bone_0xx có weight thật: ${extraAlive.slice(0, 8).join(', ')}${extraAlive.length > 8 ? '…' : ''} — cấm xóa theo tên.`
        : 'Không thấy xương Bone_0xx nào có weight trong model này (hoặc model không có xương phụ).',
    });
  } else {
    checks.push({ label: 'Cổng weight C4 + xương chết', status: 'pending', detail: heat.reason || 'Chưa đọc được weight — nạp case (model đã skin) rồi kiểm tra lại.' });
  }
  checks.push({ label: 'Chưa đo (§6 — cần vòng sampling animation)', status: 'pending', detail: c.pendingNote });
  return { ok: true, caseId, checks };
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const S = {
  host: null,           // window.MeshyUltra (Đội B) hoặc host truyền vào init()
  hostState: null,      // kết quả host.getState() (cache mới nhất)
  mounted: false,
  root: null,           // element mount
  rigType: 'humanoid',
  template: 'mixamo',
  bones: [],            // [{name, parent, pos:[x,y,z], depth}] đo thật từ scene
  displayNames: {},     // tên hiển thị do user đặt (không đổi bone.name thật)
  selectedBone: null,
  weights: null,        // kết quả checkWeights() hoặc null
  ikfk: 'FK',           // 'IK' | 'FK'
  poleElbowDeg: 0, poleKneeDeg: 0,
  footRollDeg: 0, toeRollDeg: 0,
  ikAngles: null,       // kết quả solveTwoBoneIK gần nhất
  clipLib: null,        // { total, byKind } — đếm thật từ PACKS
  currentProcClip: null,// clip procedural đang chọn (dữ liệu từ generateProceduralClip)
  addedClips: [],       // id clip procedural đã Add vào tab Added (Library)
  libTab: 'library',    // tab Library đang mở: 'library' | 'added'
  libCategory: '',      // category đang lọc: '' = tất cả, hoặc 1 trong 5 nhóm Meshy
  libSearch: '',        // từ khóa Search motion
  clipEdits: [],        // log các lần sửa keyframe (đã backup)
  backupLog: [],
  t2m: null,            // plan text-to-motion gần nhất
  sm: { current: 'Idle', blendSec: 0.25, last: null, history: [] },
  repair: null,         // kết quả runRepairChecks() gần nhất
  graphBone: 'hips', graphAxis: 'y',
  smartRig: null,       // kết quả generateSmartRig gần nhất
  markers: null,        // {markers, valid, errors, height, attempts} — đặt marker thật
  markerAttempts: 0,    // đếm lần đặt marker (dừng sau 2 lần thất bại)
  markerObjects: [],    // sphere 3D trong scene (nếu đã vẽ)
  currentAction: null,  // action THREE đang phát (để crossfade fadeOut)
  lastRig: null,        // kết quả autoRigMesh gần nhất (applyAutoRigToScene)
  lastWeights: null,    // kết quả computeSkinWeights gần nhất
  lastRigApplied: null, // mesh gốc đã thay bằng SkinnedMesh (để rollback)
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}
function fmt(n, d = 3) {
  return Number.isFinite(n) ? n.toFixed(d) : '—';
}
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------------------------------------------------------------------------
// Host — window.MeshyUltra (Đội B). Không tự tạo viewport/loader.
// ---------------------------------------------------------------------------

export function resolveHost(hostArg) {
  if (hostArg && typeof hostArg === 'object') return hostArg;
  if (typeof window !== 'undefined' && window.MeshyUltra) return window.MeshyUltra;
  return null;
}

export function getHostState() {
  const h = S.host;
  if (!h) return null;
  try {
    if (typeof h.getState === 'function') { S.hostState = h.getState() || null; return S.hostState; }
  } catch (e) { /* host lỗi — coi như không có state */ }
  // Host dạng object trần: {scene, mixer, model, ...}
  S.hostState = h;
  return h;
}

export function hostScene() {
  const st = getHostState();
  return st?.scene || S.host?.scene || null;
}
export function hostMixer() {
  const st = getHostState();
  return st?.mixer || S.host?.mixer || null;
}
export function hostModel() {
  return S.host?.model || null;
}

// Backup trước mọi sửa. Trả về {ok, via} — via 'host' | 'memory' | 'none'.
// Không có host: snapshot JSON trong bộ nhớ + ghi rõ (không giả vờ đã backup ngoài).
export function backupBefore(label) {
  const entry = { label, at: new Date().toISOString(), via: 'none', ok: false };
  const h = S.host;
  try {
    if (h && typeof h.backup === 'function') {
      const r = h.backup(label);
      entry.ok = r !== false && r !== null;
      entry.via = 'host';
    }
  } catch (e) { entry.error = String(e?.message || e); }
  if (!entry.ok) {
    // Snapshot trong bộ nhớ cho dữ liệu procedural (clip đang sửa).
    try {
      entry.snapshot = JSON.stringify(S.currentProcClip || null);
      entry.ok = true; entry.via = 'memory';
    } catch (e) { entry.ok = false; }
  }
  S.backupLog.push(entry);
  return entry;
}

// ---------------------------------------------------------------------------
// Rig — loại rig + template skeleton + danh sách xương đo thật
// ---------------------------------------------------------------------------

export function setRigType(id) {
  if (!RIG_TYPES.some((t) => t.id === id)) return { ok: false, reason: `Loại rig không có: ${id}` };
  S.rigType = id;
  if (id === 'smart') {
    // Smart Rig chỉ xuất GLB, không dùng animation library — chạy phân tích
    // trên mesh đã load (nếu có) để sinh skeleton Beta.
    S.smartRig = analyzeSmartRig();
  }
  renderRigSection();
  return { ok: true, rigType: id, smartRig: S.smartRig || null };
}

export function setTemplate(id) {
  if (!SKELETON_TEMPLATES.some((t) => t.id === id)) return { ok: false, reason: `Template không có: ${id}` };
  S.template = id;
  renderRigSection();
  return { ok: true, template: id, mapping: templateBoneMap() };
}

// Map tên xương thật -> tên theo template đang chọn. Trả về số map được /
// chưa map được (đo thật trên model đã load, không đoán số xương template).
export function templateBoneMap() {
  const names = S.bones.map((b) => b.name);
  if (S.template === 'ue5') return presetBoneMap('unreal', names);
  if (S.template === 'rigify') {
    const map = {}; const unmapped = [];
    const rev = Object.fromEntries(Object.entries(MIXAMO_ROLE_NAMES).map(([role, name]) => [name, role]));
    for (const n of names) {
      const role = rev[n];
      if (role && RIGIFY_ROLE_NAMES[role]) map[n] = RIGIFY_ROLE_NAMES[role];
      else { map[n] = n; unmapped.push(n); }
    }
    return { map, unmapped };
  }
  // mixamo + unity: giữ tên Mixamo (identity).
  const map = {};
  for (const n of names) map[n] = n;
  return { map, unmapped: [] };
}

// Quét xương thật từ scene của host. Không có scene -> báo rõ, không bịa.
export function scanBones() {
  const scene = hostScene();
  S.bones = [];
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, count: 0, bones: [], reason: 'Chưa có model/scene từ MeshyUltra — load model ở trang chính trước rồi quét lại.' };
  }
  const out = [];
  scene.traverse((o) => {
    if (!o || !o.isBone) return;
    let pos = [null, null, null];
    try {
      // Đọc từ matrixWorld (không cần THREE): cột dịch chuyển.
      if (o.matrixWorld && o.matrixWorld.elements) {
        const e = o.matrixWorld.elements;
        pos = [e[12], e[13], e[14]];
      } else if (typeof o.getWorldPosition === 'function') {
        const v = o.getWorldPosition({ x: 0, y: 0, z: 0, set() { return this; } });
        pos = [v.x, v.y, v.z];
      }
    } catch (e) { /* giữ null */ }
    let depth = 0; let p = o.parent;
    while (p && !p.isScene) { depth++; p = p.parent; if (depth > 64) break; }
    out.push({ name: o.name || '(không tên)', parent: o.parent?.name || null, pos, depth });
  });
  S.bones = out;
  return { ok: true, count: out.length, bones: out, reason: null };
}

// Phân tích Smart Rig (Beta) trên mesh đã load — tái dùng meshy-smartrig.js.
export function analyzeSmartRig() {
  const scene = hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'Chưa có model để phân tích — load model trước.', warnings: ['Smart Rig (Beta): chưa có mesh, chưa sinh skeleton.'] };
  }
  const positions = [];
  scene.traverse((o) => {
    if (!o || !o.isMesh || !o.geometry?.attributes?.position) return;
    const arr = o.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) positions.push([arr[i], arr[i + 1], arr[i + 2]]);
  });
  if (!positions.length) return { ok: false, reason: 'Model không có POSITION để phân tích.', warnings: [] };
  const bbox = bboxOf(positions);
  const height = bbox.max[1] - bbox.min[1];
  const rig = generateSmartRig(positions, bbox, height);
  const classification = classifyCreature(positions, bbox, height);
  return { ok: true, ...rig, classification, positions: positions.length };
}

// Đổi TÊN HIỂN THỊ của xương (chỉ label trong panel này). Đổi tên xương THẬT
// (bone.name) cần backup trước và chỉ làm khi user bấm nút riêng.
export function setBoneDisplayName(boneName, label) {
  S.displayNames[boneName] = String(label || '').trim() || boneName;
  renderBoneList();
  return { ok: true, bone: boneName, displayName: S.displayNames[boneName] };
}

export function renameBoneReal(boneName, newName) {
  const scene = hostScene();
  if (!scene) return { ok: false, reason: 'Chưa có scene — không đổi tên xương thật.' };
  const bk = backupBefore(`rename-bone ${boneName} -> ${newName}`);
  if (!bk.ok) return { ok: false, reason: 'Backup thất bại — không đổi tên để tránh mất xương gốc.' };
  let target = null;
  scene.traverse((o) => { if (o && o.isBone && o.name === boneName) target = o; });
  if (!target) return { ok: false, reason: `Không tìm thấy xương "${boneName}" trong scene.` };
  const old = target.name;
  target.name = newName;
  scanBones();
  return { ok: true, old, new: newName, backupVia: bk.via };
}

// ---------------------------------------------------------------------------
// Weight — kiểm tra thật từ skinIndex/skinWeight của SkinnedMesh
// ---------------------------------------------------------------------------

export function checkWeights() {
  const scene = hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    S.weights = { ok: false, reason: 'Chưa có model/scene — chưa kiểm weight được.' };
    return S.weights;
  }
  let totalVerts = 0, zeroWeight = 0, maxInfluence = 0, meshes = 0;
  // Heatmap: jointIndex -> {verts (weight>0), dominant (weight>0.5), maxW}
  const perJoint = new Map();
  let readable = false;
  scene.traverse((o) => {
    if (!o || !o.isSkinnedMesh) return;
    const geo = o.geometry;
    const si = geo?.attributes?.skinIndex?.array;
    const sw = geo?.attributes?.skinWeight?.array;
    if (!si || !sw) return;
    readable = true;
    meshes++;
    const n = Math.min(si.length / 4, sw.length / 4);
    totalVerts += n;
    for (let v = 0; v < n; v++) {
      let sum = 0, inf = 0, dom = -1, domW = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw[v * 4 + k];
        const j = si[v * 4 + k];
        sum += w;
        if (w > 0) {
          inf++;
          if (w > domW) { domW = w; dom = j; }
          const rec = perJoint.get(j) || { verts: 0, dominant: 0, maxW: 0 };
          rec.verts++;
          if (w > rec.maxW) rec.maxW = w;
          perJoint.set(j, rec);
        }
      }
      if (sum <= 0) zeroWeight++;
      if (inf > maxInfluence) maxInfluence = inf;
      if (dom >= 0 && domW > 0.5) {
        const rec = perJoint.get(dom);
        if (rec) rec.dominant++;
      }
    }
  });
  if (!readable) {
    S.weights = { ok: false, reason: 'Model không có SkinnedMesh / không đọc được skinIndex+skinWeight (model chưa skin hoặc loader chưa gắn skin).' };
    return S.weights;
  }
  // >4 influence: GLB/glTF chỉ lưu tối đa 4 influence/đỉnh (skinIndex vec4)
  // nên KHÔNG đo được từ file GLB — báo rõ, không bịa số 0.
  const jointNames = (scene.skeleton?.joints || []).map((j) => j.name);
  const heat = [...perJoint.entries()]
    .map(([j, r]) => ({ joint: j, name: jointNames[j] || `joint_${j}`, ...r }))
    .sort((a, b) => b.verts - a.verts);
  S.weights = {
    ok: true, meshes, totalVerts, zeroWeight,
    zeroWeightPct: totalVerts ? (100 * zeroWeight / totalVerts) : 0,
    maxInfluence,
    over4Influence: null, // không đo được từ GLB (giới hạn 4 influence/kênh)
    over4Note: 'GLB/glTF chỉ lưu tối đa 4 influence/đỉnh nên không đo được "đỉnh >4 influence" từ file này — cần file gốc (FBX/Blender) mới đếm được.',
    heat,
  };
  return S.weights;
}

// ---------------------------------------------------------------------------
// IK/FK — điều khiển PROCEDURAL trong trình duyệt.
// GHI RÕ: đây KHÔNG phải IK solver đầy đủ của Blender (không pole-vector
// solver thật, không stretch, không constraint stack). Two-bone IK dưới đây
// là giải tích đơn giản cho 1 chuỗi 2 khớp (vai–khuỷu–tay / hông–gối–chân):
// tính góc gập bằng định luật cos, hướng pole chỉ xoay mặt phẳng gập.
// Foot roll / toe roll là offset xoay đặt lên xương Foot/Toe.
// ---------------------------------------------------------------------------

export function setIKFK(mode) {
  if (mode !== 'IK' && mode !== 'FK') return { ok: false, reason: 'Chế độ chỉ có IK hoặc FK.' };
  S.ikfk = mode;
  renderIKSection();
  return { ok: true, mode, note: 'IK/FK ở đây là điều khiển procedural trong trình duyệt, không phải IK solver đầy đủ của Blender.' };
}

export function setPoleTarget(kind, deg) {
  const v = Number(deg) || 0;
  if (kind === 'elbow') S.poleElbowDeg = v;
  else if (kind === 'knee') S.poleKneeDeg = v;
  else return { ok: false, reason: 'Pole target chỉ có elbow (khuỷu) hoặc knee (gối).' };
  renderIKSection();
  return { ok: true, kind, deg: v };
}

export function setFootRoll(heelToToeDeg, toeDeg) {
  S.footRollDeg = Number(heelToToeDeg) || 0;
  S.toeRollDeg = Number(toeDeg) || 0;
  renderIKSection();
  return { ok: true, footRollDeg: S.footRollDeg, toeRollDeg: S.toeRollDeg };
}

// Two-bone IK giải tích (pure, không cần THREE).
// a, b: độ dài 2 đoạn; targetDist: khoảng cách root -> target; poleDeg: góc
// xoay mặt phẳng gập quanh trục root->target (pole target đơn giản).
// Trả về {reachable, elbowDeg (góc gập ở khớp giữa), shoulderDeg, clamped}.
export function solveTwoBoneIK(lenA, lenB, targetDist, poleDeg = 0) {
  const a = Math.abs(Number(lenA) || 0), b = Math.abs(Number(lenB) || 0);
  let d = Math.abs(Number(targetDist) || 0);
  if (a <= 0 || b <= 0) return { ok: false, reason: 'Độ dài đoạn xương phải > 0.' };
  const maxReach = a + b, minReach = Math.abs(a - b);
  let clamped = false;
  if (d > maxReach) { d = maxReach; clamped = true; }
  if (d < minReach) { d = minReach; clamped = true; }
  // Góc ở khớp giữa (nội bộ): cos = (a² + b² − d²) / (2ab); góc gập = 180° − góc nội bộ.
  const cosElbow = Math.min(1, Math.max(-1, (a * a + b * b - d * d) / (2 * a * b)));
  const elbowDeg = 180 - (Math.acos(cosElbow) * 180) / Math.PI;
  // Góc ở root so với đường root->target.
  const cosShoulder = Math.min(1, Math.max(-1, (a * a + d * d - b * b) / (2 * a * d)));
  const shoulderDeg = (Math.acos(cosShoulder) * 180) / Math.PI;
  return { ok: true, reachable: !clamped, clamped, elbowDeg, shoulderDeg, poleDeg: Number(poleDeg) || 0, targetDist: d, maxReach };
}

// Đo độ dài 2 đoạn của 1 chi từ xương thật (world pos), rồi giải IK tới target.
export function solveLimbIK(rootName, midName, endName, targetPos, poleDeg = 0) {
  // Tên xương trong scene đã bị GLTFLoader lược dấu ':' (vd 'mixamorig:LeftArm'
  // -> 'mixamorigLeftArm') nên so sánh sau chuẩn hóa, không so tên thô.
  const byName = Object.fromEntries(S.bones.map((b) => [normalizeBoneName(b.name), b]));
  const r = byName[normalizeBoneName(rootName)], m = byName[normalizeBoneName(midName)], e = byName[normalizeBoneName(endName)];
  if (!r || !m || !e) return { ok: false, reason: `Chưa đủ xương ${rootName}/${midName}/${endName} trong model đã quét (quét xương trước).` };
  if (r.pos.some((v) => v === null) || m.pos.some((v) => v === null) || e.pos.some((v) => v === null)) {
    return { ok: false, reason: 'Chưa đọc được vị trí world của xương (matrixWorld chưa cập nhật — phát 1 frame rồi đo lại).' };
  }
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const lenA = dist(r.pos, m.pos), lenB = dist(m.pos, e.pos);
  const d = dist(r.pos, targetPos);
  const res = solveTwoBoneIK(lenA, lenB, d, poleDeg);
  S.ikAngles = { limb: `${rootName} → ${midName} → ${endName}`, lenA, lenB, ...res };
  renderIKSection();
  return S.ikAngles;
}

// ---------------------------------------------------------------------------
// Toán thuần (không cần THREE) — đo góc, quaternion, crossfade, loop seam.
// Dùng chung cho IK áp lên model thật và cho test Node.
// ---------------------------------------------------------------------------

const _vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const _vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const _vnorm = (a) => { const l = _vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const _dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const _cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Góc tại b giữa 2 đoạn a->b và b->c (độ). 0° = duỗi thẳng, 180° = gập hẳn.
// Dùng để ĐO THẬT góc khuỷu/gối từ vị trí world của xương (không đoán).
export function angleBetweenPoints(a, b, c) {
  if (!a || !b || !c) return null;
  const u = _vnorm(_vsub(a, b)), v = _vnorm(_vsub(c, b));
  const cos = Math.min(1, Math.max(-1, _dot(u, v)));
  return 180 - (Math.acos(cos) * 180) / Math.PI;
}

// Quaternion [x,y,z,w] từ trục + góc (độ). Dùng để xoay xương thật.
export function quatFromAxisAngleArr(ax, ay, az, deg) {
  const n = _vnorm([ax, ay, az]);
  const half = ((Number(deg) || 0) * Math.PI / 180) / 2;
  const s = Math.sin(half);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(half)];
}
export function quatMulArr(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatRotateVecArr(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
}

// Crossfade thuần giữa 2 action (mock/THREE đều được — chỉ gọi fadeOut/
// fadeIn/reset/play). Tách riêng để test Node được mà không cần THREE.
export function crossfadeActions(prevAction, nextAction, blendSec = 0.25) {
  const b = Math.max(0, Math.min(2, Number(blendSec) || 0.25));
  try {
    if (prevAction && prevAction !== nextAction && typeof prevAction.fadeOut === 'function') prevAction.fadeOut(b);
    if (nextAction && typeof nextAction.reset === 'function') nextAction.reset();
    if (nextAction && typeof nextAction.fadeIn === 'function') nextAction.fadeIn(b);
    if (nextAction && typeof nextAction.play === 'function') nextAction.play();
    return { ok: true, blendSec: b, fadedFrom: !!prevAction && prevAction !== nextAction };
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) };
  }
}

// Độ lệch loop seam: so 2 pose (map bone -> [x,y,z] world).
// Trả về {maxPosDeltaM, worstBone, maxQuatDeltaDeg} — đo thật, không bịa.
export function maxPoseDelta(poseA, poseB) {
  let maxPos = 0, worstBone = null;
  for (const [bone, pa] of Object.entries(poseA || {})) {
    const pb = poseB?.[bone];
    if (!pa || !pb) continue;
    const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
    if (d > maxPos) { maxPos = d; worstBone = bone; }
  }
  return { maxPosDeltaM: +maxPos.toFixed(4), worstBone, maxQuatDeltaDeg: null };
}

// Tính delta IK thuần (không cần THREE): từ vị trí world root/mid/end +
// target, trả về góc gập + trục xoay vai + quaternion delta cho root/mid.
// applyLimbIK dùng kết quả này để xoay xương thật rồi ĐO LẠI góc sau khi áp.
export function computeLimbIKDeltas(rootPos, midPos, endPos, targetPos, poleDeg = 0) {
  if (!rootPos || !midPos || !endPos || !targetPos) {
    return { ok: false, reason: 'Cần đủ 4 vị trí: root/mid/end/target.' };
  }
  const lenA = _vlen(_vsub(midPos, rootPos));
  const lenB = _vlen(_vsub(endPos, midPos));
  const solved = solveTwoBoneIK(lenA, lenB, _vlen(_vsub(targetPos, rootPos)), poleDeg);
  if (!solved.ok) return solved;
  // Trục xoay vai: vuông góc mặt phẳng (root->mid) x (root->target).
  const d0 = _vnorm(_vsub(midPos, rootPos));
  const d1 = _vnorm(_vsub(targetPos, rootPos));
  let axis = _cross(d0, d1);
  if (_vlen(axis) < 1e-6) axis = [0, 0, 1]; // target thẳng hàng — xoay quanh Z
  axis = _vnorm(axis);
  const shoulderAngleDeg = (Math.acos(Math.min(1, Math.max(-1, _dot(d0, d1)))) * 180) / Math.PI;
  // Góc gập hiện tại (đo thật) -> góc gập mục tiêu = elbowDeg của solver.
  const currentBend = angleBetweenPoints(rootPos, midPos, endPos) ?? 0;
  const bendDeltaDeg = solved.elbowDeg - currentBend;
  return {
    ok: true, lenA, lenB, ...solved,
    shoulderAxis: axis, shoulderAngleDeg: +shoulderAngleDeg.toFixed(2),
    currentBendDeg: +currentBend.toFixed(2),
    bendDeltaDeg: +bendDeltaDeg.toFixed(2),
    // Quaternion delta (world) để xoay root về phía target + gập mid.
    rootDeltaQuat: quatFromAxisAngleArr(axis[0], axis[1], axis[2], shoulderAngleDeg),
    midDeltaQuat: quatFromAxisAngleArr(axis[0], axis[1], axis[2], bendDeltaDeg),
    poleDeg: Number(poleDeg) || 0,
  };
}

// Áp offset xoay procedural lên xương (cần THREE + scene). Chỉ chạy khi có
// host scene; mọi lần áp đều backup trước. Trả về số xương đã áp / lý do.
export async function applyPoseOffsets() {
  const scene = hostScene();
  if (!scene) return { ok: false, reason: 'Chưa có scene — không áp offset lên model được (chỉ xem số).' };
  const bk = backupBefore('apply-pose-offsets IK/FK');
  if (!bk.ok) return { ok: false, reason: 'Backup thất bại — không áp offset.' };
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: false, reason: 'Không import được three (importmap của trang chưa có "three") — chưa áp offset.' };
  }
  const rad = (d) => (d * Math.PI) / 180;
  const byName = {};
  scene.traverse((o) => { if (o && o.isBone) byName[normalizeBoneName(o.name)] = o; });
  const applied = [];
  const rotX = (bone, deg, label) => {
    if (!bone) return;
    bone.rotateX(rad(deg));
    applied.push(`${label || bone.name}: ${deg}°`);
  };
  // Foot roll: gót -> mũi = xoay Foot quanh X; toe roll = xoay Toe/Ball.
  const footL = byName[normalizeBoneName('mixamorig:LeftFoot')] || byName.LeftFoot;
  const footR = byName[normalizeBoneName('mixamorig:RightFoot')] || byName.RightFoot;
  const toeL = byName[normalizeBoneName('mixamorig:LeftToeBase')] || byName.LeftToeBase;
  const toeR = byName[normalizeBoneName('mixamorig:RightToeBase')] || byName.RightToeBase;
  if (S.footRollDeg) { rotX(footL, S.footRollDeg, 'Foot_L roll'); rotX(footR, S.footRollDeg, 'Foot_R roll'); }
  if (S.toeRollDeg) { rotX(toeL, S.toeRollDeg, 'Toe_L roll'); rotX(toeR, S.toeRollDeg, 'Toe_R roll'); }
  // Pole target: xoay nhẹ khớp giữa (khuỷu/gối) theo góc pole đã đặt.
  const elbL = byName[normalizeBoneName('mixamorig:LeftForeArm')], elbR = byName[normalizeBoneName('mixamorig:RightForeArm')];
  const kneeL = byName[normalizeBoneName('mixamorig:LeftLeg')], kneeR = byName[normalizeBoneName('mixamorig:RightLeg')];
  if (S.poleElbowDeg) { rotX(elbL, S.poleElbowDeg, 'Elbow pole'); rotX(elbR, S.poleElbowDeg, 'Elbow pole'); }
  if (S.poleKneeDeg) { rotX(kneeL, S.poleKneeDeg, 'Knee pole'); rotX(kneeR, S.poleKneeDeg, 'Knee pole'); }
  scene.updateMatrixWorld(true);
  scanBones();
  return { ok: true, applied, backupVia: bk.via, note: 'Offset procedural trong trình duyệt — không phải IK solver đầy đủ của Blender; muốn IK thật thì xuất GLB sang Blender.' };
}

// ---------------------------------------------------------------------------
// AUTO-RIG THẬT — đặt xương + paint weight lên mesh chưa có xương.
// Trước đây: autoRigMesh/computeSkinWeights (autogen) chỉ trả DỮ LIỆU, Phase 3
// chỉ scanBones (đo xương CÓ SẴN) — mesh chưa rig không bao giờ rig được.
// Giờ: planRigBones (thuần) -> applyAutoRigToScene tạo THREE.Bone + SkinnedMesh
// thật trong scene, bind skeleton, thay mesh gốc (giữ lại để rollback).
// Chỉ rig khi model CHƯA có xương (scanBones = 0); model đã rig thì báo rõ.
// ---------------------------------------------------------------------------

// Thứ tự khớp — KHỚP CHÍNH XÁC thứ tự JOINTS của computeSkinWeights
// (autogen SEGMENTS) để skinIndex map đúng xương.
export const RIG_BONE_ROLES = Object.freeze([
  'hips', 'spine', 'chest', 'neck', 'head', 'headTop',
  'shoulder_L', 'elbow_L', 'wrist_L', 'hand_L',
  'shoulder_R', 'elbow_R', 'wrist_R', 'hand_R',
  'thigh_L', 'knee_L', 'ankle_L', 'toe_L',
  'thigh_R', 'knee_R', 'ankle_R', 'toe_R',
]);
export const RIG_BONE_NAMES = Object.freeze({
  hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck', head: 'mixamorig:Head', headTop: 'mixamorig:HeadTop_End',
  shoulder_L: 'mixamorig:LeftShoulder', elbow_L: 'mixamorig:LeftForeArm',
  wrist_L: 'mixamorig:LeftHand', hand_L: 'LeftHandTip',
  shoulder_R: 'mixamorig:RightShoulder', elbow_R: 'mixamorig:RightForeArm',
  wrist_R: 'mixamorig:RightHand', hand_R: 'RightHandTip',
  thigh_L: 'mixamorig:LeftUpLeg', knee_L: 'mixamorig:LeftLeg',
  ankle_L: 'mixamorig:LeftFoot', toe_L: 'mixamorig:LeftToeBase',
  thigh_R: 'mixamorig:RightUpLeg', knee_R: 'mixamorig:RightLeg',
  ankle_R: 'mixamorig:RightFoot', toe_R: 'mixamorig:RightToeBase',
});
// Cha của từng khớp (role). elbow nhận cha là xương Arm phụ (local 0) để
// tên Mixamo đủ LeftArm/RightArm; helper vai chống sập nách là xương phụ
// (không skin) con của Shoulder ([HT3-ĐO] R4).
export const RIG_BONE_PARENTS = Object.freeze({
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', headTop: 'head',
  shoulder_L: 'chest', elbow_L: 'armExtra_L', wrist_L: 'elbow_L', hand_L: 'wrist_L',
  shoulder_R: 'chest', elbow_R: 'armExtra_R', wrist_R: 'elbow_R', hand_R: 'wrist_R',
  thigh_L: 'hips', knee_L: 'thigh_L', ankle_L: 'knee_L', toe_L: 'ankle_L',
  thigh_R: 'hips', knee_R: 'thigh_R', ankle_R: 'knee_R', toe_R: 'ankle_R',
});

// Lập kế hoạch xương từ joints (thuần): vị trí local = world - world của cha.
// Trả về {bones (22 khớp theo đúng thứ tự skinIndex), extras (Arm + helper)}.
export function planRigBones(joints, opts = {}) {
  if (!joints || !joints.hips) return { ok: false, reason: 'Cần joints từ autoRigMesh() trước.', bones: [], extras: [] };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const bones = [];
  const missing = [];
  // Vị trí world của xương phụ Arm = vị trí vai (local 0 so với vai).
  const worldOf = (role) => {
    if (role === 'armExtra_L') return joints.shoulder_L;
    if (role === 'armExtra_R') return joints.shoulder_R;
    return joints[role];
  };
  for (const role of RIG_BONE_ROLES) {
    const w = joints[role];
    if (!w) { missing.push(role); continue; }
    const parentRole = RIG_BONE_PARENTS[role];
    const pw = parentRole ? worldOf(parentRole) : null;
    bones.push({
      role, name: RIG_BONE_NAMES[role], parentRole,
      world: [...w],
      local: pw ? sub(w, pw) : [...w],
    });
  }
  const extras = [];
  for (const [s, armName, helperName] of [['L', 'mixamorig:LeftArm', 'LeftShoulderHelper'], ['R', 'mixamorig:RightArm', 'RightShoulderHelper']]) {
    const sh = joints[`shoulder_${s}`];
    if (sh) {
      extras.push({ role: `armExtra_${s}`, name: armName, parentRole: `shoulder_${s}`, world: [...sh], local: [0, 0, 0], skinned: false, note: 'Xương Arm phụ (local 0) để đủ tên Mixamo.' });
    }
    if (opts.shoulderHelper !== false && HT3_RIG_RULES.shoulderHelper && sh) {
      // [HT3-ĐO] R4: helper là con TRỰC TIẾP của Shoulder (không phải chest,
      // không phải Arm); rest pos = vị trí Arm = vị trí Shoulder -> local 0.
      extras.push({ role: `shoulderHelper_${s}`, name: helperName, parentRole: `shoulder_${s}`, world: [...sh], local: [0, 0, 0], skinned: false, note: 'Helper vai chống sập nách (HT3) — con của Shoulder, không skin, chỉ giữ form vai.' });
    }
  }
  if (missing.length) return { ok: false, reason: `Thiếu khớp: ${missing.join(', ')}.`, bones, extras, missing, fingerBones: 'none', fingerNote: FINGER_BONES_NOTE };
  // Xương ngón: engine KHÔNG đặt xương ngón (chỉ 22 khớp chính). Tay mitten
  // (TangNhan1) thì CẤM thêm xương ngón — xem applyCaseRules('tangnhan1').
  // Nếu caller cố yêu cầu (opts.addFingerBones === true) thì ghi rõ là
  // chưa hỗ trợ (không có vị trí xương ngón đo thật — không tự bịa vị trí),
  // rig 22 xương chính vẫn chạy bình thường.
  const fingerBones = opts.addFingerBones === true ? 'unsupported' : 'none';
  return { ok: true, bones, extras, boneCount: bones.length + extras.length, skinnedBones: bones.length, fingerBones, fingerNote: FINGER_BONES_NOTE };
}

// Rig mesh chưa có xương trong scene: đặt xương + paint weight + bind thật.
// opts: {rigType} — mặc định S.rigType. Chỉ chạy khi scanBones = 0.
export async function applyAutoRigToScene(opts = {}) {
  const scene = hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'Chưa có scene/model — tải model ở trang chính trước.' };
  }
  const rigType = opts.rigType || S.rigType || 'humanoid';
  // Case học rig (nếu có): quy tắc theo loại nhân vật + prop cần giữ.
  const caseId = opts.caseId || null;
  const keepPropName = opts.keepProp || (caseId && RIG_CASES[caseId] && RIG_CASES[caseId].known && RIG_CASES[caseId].known.prop) || null;
  // Thu thập mesh + vị trí local (như autogen collectScenePositions).
  const meshes = [];
  scene.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh) || !o.geometry?.attributes?.position) return;
    meshes.push(o);
  });
  if (!meshes.length) return { ok: false, reason: 'Scene không có mesh nào có POSITION để rig.' };
  if (meshes.some((m) => m.isSkinnedMesh)) {
    const scanned = scanBones();
    if (scanned.count > 0) {
      return { ok: false, reason: `Model đã có ${scanned.count} xương (đã rig) — không rig lại. Muốn rig lại thì xóa model rồi tải lại file chưa rig.` };
    }
  }
  // Prop (vd kiếm Weapon_Kiem, K1): KHÔNG động vào node/parent — chỉ tách
  // các mesh của prop ra khỏi vòng skin chung (mesh prop mà skin theo
  // weight cơ thể sẽ biến dạng theo người). Không thấy prop thì chỉ ghi
  // chú, không fail.
  const propParts = []; // [{root, meshes: [Mesh|SkinnedMesh...]}]
  if (keepPropName) {
    const roots = [];
    scene.traverse((o) => { if (o && o.name === keepPropName) roots.push(o); });
    for (const root of roots) {
      const meshes = [];
      if (typeof root.traverse === 'function') root.traverse((o) => { if (o && (o.isMesh || o.isSkinnedMesh)) meshes.push(o); });
      else if (root.isMesh || root.isSkinnedMesh) meshes.push(root);
      propParts.push({ root, meshes });
    }
  }
  const propMeshes = new Set(propParts.flatMap((p) => p.meshes));
  // Mesh lớn nhất làm mốc đo tỉ lệ; các mesh khác chỉ skin khi cùng matrix.
  const byVerts = [...meshes].sort((a, b) => (b.geometry.attributes.position.count || 0) - (a.geometry.attributes.position.count || 0));
  const ref = byVerts[0];
  const refPos = ref.geometry.attributes.position.array;
  const positions = [];
  for (let i = 0; i + 2 < refPos.length; i += 3) positions.push([refPos[i], refPos[i + 1], refPos[i + 2]]);
  const refIndex = ref.geometry.index ? Array.from(ref.geometry.index.array) : null;
  const rig = autoRigMesh(positions, { rigType });
  if (!rig.ok) return { ok: false, reason: rig.message || rig.reason || 'Đo mesh thất bại.' };
  // Áp quy tắc theo case (mặc định HT3) lên joints trước khi đặt xương.
  const minY = rig.measured.bbox.min[1];
  const ht3 = caseId
    ? applyCaseRules(caseId, rig.joints, { height: rig.measured.height, minY, rigType })
    : applyHT3Rules(rig.joints, { height: rig.measured.height, minY, rigType });
  const joints = ht3.ok ? ht3.joints : rig.joints;
  const weights = computeSkinWeights(positions, joints, {
    hardHead: rigType === 'chibi' || HT3_RIG_RULES.rigidHead,
    indices: refIndex,
  });
  if (!weights.ok) return { ok: false, reason: weights.message || weights.reason || 'Paint weight thất bại.' };
  const bend = bendTest90(positions, weights, joints, { indices: refIndex });
  const plan = planRigBones(joints, { shoulderHelper: true, addFingerBones: opts.addFingerBones === true });
  if (!plan.ok) return { ok: false, reason: plan.reason };
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: false, reason: 'Không import được three (importmap của trang chưa có "three") — joints + weight đã tính xong ở dạng dữ liệu, chưa gắn vào scene.' };
  }
  const bk = backupBefore(`apply-auto-rig ${rigType} (${plan.boneCount} xương)`);
  if (!bk.ok) return { ok: false, reason: 'Backup thất bại — không rig để tránh mất mesh gốc.' };
  // Vị trí khớp: joints tính theo LOCAL của mesh mốc -> đổi sang không gian
  // của parent (mesh.matrix) để đặt xương đúng chỗ khi mesh có transform.
  const mtx = ref.matrix || null;
  const toParent = (p) => {
    if (!mtx || !mtx.elements) return [...p];
    const e = mtx.elements;
    return [
      e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12],
      e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13],
      e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14],
    ];
  };
  const parent = ref.parent || scene;
  const boneObjs = {};
  const mkBone = (spec) => {
    const b = new THREE.Bone();
    b.name = spec.name;
    const w = toParent(spec.world);
    const pw = spec.parentRole ? toParent(worldOfSpec(spec.parentRole, plan)) : null;
    b.position.set(w[0] - (pw ? pw[0] : 0), w[1] - (pw ? pw[1] : 0), w[2] - (pw ? pw[2] : 0));
    boneObjs[spec.role] = b;
    return b;
  };
  const worldOfSpec = (role, pl) => {
    const found = [...pl.bones, ...pl.extras].find((x) => x.role === role);
    return found ? found.world : null;
  };
  // Tạo xương theo thứ tự cha trước con (roles đã có thứ tự cha trước).
  for (const spec of [...plan.bones, ...plan.extras]) mkBone(spec);
  for (const spec of [...plan.bones, ...plan.extras]) {
    const b = boneObjs[spec.role];
    if (spec.parentRole && boneObjs[spec.parentRole]) boneObjs[spec.parentRole].add(b);
    else if (!spec.parentRole) parent.add(b);
  }
  const skinnedBones = plan.bones.map((s) => boneObjs[s.role]);
  const skeleton = new THREE.Skeleton(skinnedBones);
  // Skin từng mesh có cùng matrix với mesh mốc (thường là tất cả).
  const sameMatrix = (a, b) => {
    if (!a || !b || !a.elements || !b.elements) return true;
    for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i] - b.elements[i]) > 1e-6) return false;
    return true;
  };
  const replaced = [];
  const skippedMeshes = [];
  for (const m of meshes) {
    if (propMeshes.has(m)) { skippedMeshes.push({ mesh: m.name || '(không tên)', reason: `prop "${keepPropName}" — giữ nguyên node + skin gốc, xử lý riêng theo K1` }); continue; }
    if (m.isSkinnedMesh) { skippedMeshes.push({ mesh: m.name || '(không tên)', reason: 'đã là SkinnedMesh' }); continue; }
    if (!sameMatrix(m.matrix, ref.matrix)) { skippedMeshes.push({ mesh: m.name || '(không tên)', reason: 'matrix khác mesh mốc — chưa skin (tránh lệch xương)' }); continue; }
    const pos = m.geometry.attributes.position.array;
    const verts = [];
    for (let i = 0; i + 2 < pos.length; i += 3) verts.push([pos[i], pos[i + 1], pos[i + 2]]);
    const idx = m.geometry.index ? Array.from(m.geometry.index.array) : null;
    const w = (m === ref) ? weights : computeSkinWeights(verts, joints, { hardHead: rigType === 'chibi' || HT3_RIG_RULES.rigidHead, indices: idx });
    if (!w.ok) { skippedMeshes.push({ mesh: m.name || '(không tên)', reason: w.message || w.reason }); continue; }
    const si = new Float32Array(w.verts * 4), sw = new Float32Array(w.verts * 4);
    for (let v = 0; v < w.verts; v++) {
      for (let k = 0; k < 4; k++) { si[v * 4 + k] = w.skinIndex[v][k]; sw[v * 4 + k] = w.skinWeight[v][k]; }
    }
    m.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(si), 4));
    m.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    const sk = new THREE.SkinnedMesh(m.geometry, m.material);
    sk.name = m.name || 'SkinnedMesh';
    sk.position.copy(m.position); sk.quaternion.copy(m.quaternion); sk.scale.copy(m.scale);
    const mp = m.parent || parent;
    const at = mp.children.indexOf(m);
    mp.add(sk);
    mp.remove(m);
    if (at >= 0) { mp.children.splice(mp.children.indexOf(sk), 1); mp.children.splice(at, 0, sk); }
    replaced.push({ parent: mp, original: m, skinned: sk, verts: w.verts, zeroWeight: w.zeroWeight });
  }
  if (!replaced.length) {
    return { ok: false, reason: 'Không skin được mesh nào.' + (skippedMeshes.length ? ` Bỏ qua: ${skippedMeshes.map((s) => s.mesh).join(', ')}.` : '') };
  }
  scene.updateMatrixWorld(true);
  for (const r of replaced) {
    r.skinned.bind(skeleton);
    r.skinned.normalizeSkinWeights?.();
  }
  // K1 — GIỮ prop đúng nghĩa: KHÔNG parent prop dưới tay (sẽ nhân đôi
  // transform: vừa skin vừa inherit). Prop đã skinned sẵn thì để nguyên;
  // prop là mesh thường thì skin w=1,0 vào RightHand TẠI CHỖ (giữ nguyên
  // parent/transform), rồi bind vào skeleton mới.
  let propKept = null;
  if (keepPropName) {
    const handBone = boneObjs.wrist_R; // mixamorig:RightHand
    const handIndex = plan.bones.findIndex((b) => b.role === 'wrist_R');
    if (!propParts.length) {
      propKept = { name: keepPropName, kept: false, reason: `Không thấy prop "${keepPropName}" trong model đang nạp — kiểm tra lại file (bản Cầm Kiếm mới có kiếm).` };
    } else if (!handBone || handIndex < 0) {
      propKept = { name: keepPropName, kept: false, reason: 'Không tạo được xương RightHand.' };
    } else {
      const modes = [];
      for (const { root, meshes } of propParts) {
        const skinned = meshes.filter((m) => m.isSkinnedMesh);
        const plain = meshes.filter((m) => !m.isSkinnedMesh);
        if (skinned.length && !plain.length) { modes.push('đã skinned sẵn — giữ nguyên node + skin'); continue; }
        if (!plain.length) { modes.push('node giữ nguyên (không có mesh)'); continue; }
        for (const m of plain) {
          const n = m.geometry.attributes.position.count;
          const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
          for (let v = 0; v < n; v++) { si[v * 4] = handIndex; sw[v * 4] = 1.0; }
          m.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
          m.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
          const sk = new THREE.SkinnedMesh(m.geometry, m.material);
          sk.name = m.name || keepPropName;
          sk.position.copy(m.position); sk.quaternion.copy(m.quaternion); sk.scale.copy(m.scale);
          const mp = m.parent || parent;
          const at = mp.children.indexOf(m);
          mp.add(sk);
          mp.remove(m);
          if (at >= 0) { mp.children.splice(mp.children.indexOf(sk), 1); mp.children.splice(at, 0, sk); }
          sk.bind(skeleton);
        }
        modes.push(`đã skin w=1,0 → RightHand, giữ nguyên node/parent (K1) — ${plain.length} mesh`);
      }
      propKept = { name: keepPropName, kept: true, mode: 'giữ nguyên node (không parent dưới tay — K1)', attachedTo: 'mixamorig:RightHand (qua skin w=1,0)', count: propParts.length, detail: modes.join('; ') };
    }
  }
  scene.updateMatrixWorld(true);
  S.lastRig = rig;
  S.lastWeights = weights;
  S.lastRigApplied = { rigType, replaced, boneRoot: boneObjs.hips, at: new Date().toISOString() };
  const scanned = scanBones();
  const checked = checkWeights();
  return {
    ok: true, rigType, bones: plan.boneCount, skinnedBones: plan.skinnedBones,
    meshesSkinned: replaced.length, meshesSkipped: skippedMeshes,
    scannedBones: scanned.count,
    weights: checked.ok ? { verts: checked.totalVerts, zeroWeight: checked.zeroWeight, zeroWeightPct: +checked.zeroWeightPct.toFixed(2), maxInfluence: checked.maxInfluence } : { reason: checked.reason },
    bend: bend.ok ? bend.tests.map((t) => ({ joint: t.label, status: t.status, stuckPct: t.stuckPct, p95Stretch: t.p95EdgeStretch })) : null,
    ht3: ht3.ok ? ht3.applied : [],
    ht3Skipped: ht3.skipped || [],
    caseId: caseId || null,
    casePending: ht3.pending || [],
    propKept,
    fingerBones: plan.fingerBones,
    fingerNote: plan.fingerNote,
    backupVia: bk.via,
    note: 'Đã rig thật trong scene: xương Mixamo + weight (tối đa 4 xương/đỉnh, tách trái/phải, đầu rigid) + bind skeleton. Chọn clip ở timeline để phát lên model vừa rig.',
  };
}

// Hoàn tác applyAutoRigToScene: trả mesh gốc về scene, gỡ xương đã tạo.
export function rollbackAutoRig() {
  const applied = S.lastRigApplied;
  if (!applied) return { ok: false, reason: 'Chưa rig mesh nào trong phiên này — không có gì để hoàn tác.' };
  const scene = hostScene();
  let restored = 0;
  for (const r of applied.replaced) {
    try {
      const p = r.parent;
      const at = p.children.indexOf(r.skinned);
      p.remove(r.skinned);
      if (at >= 0) p.children.splice(at, 0, r.original);
      else p.add(r.original);
      restored++;
    } catch (e) { /* bỏ qua mesh lỗi */ }
  }
  if (applied.boneRoot?.parent) applied.boneRoot.parent.remove(applied.boneRoot);
  S.lastRigApplied = null;
  if (scene) scene.updateMatrixWorld(true);
  scanBones();
  return { ok: true, restoredMeshes: restored, note: 'Đã trả mesh gốc về scene và gỡ xương auto-rig.' };
}

// ---------------------------------------------------------------------------
// MARKERS — đặt thật 12 marker (7 nhóm: chin/shoulder/elbow/wrist/groin/
// knee/ankle) lên mesh đã load: tự đặt theo tỉ lệ + snap về đỉnh gần nhất,
// validate (marker ngoài mô hình / lệch trục giữa), vẽ sphere trong scene,
// cho kéo/sửa từng marker bằng số rồi validate lại. Dừng sau 2 lần thất bại.
// ---------------------------------------------------------------------------

function collectScenePositions(scene) {
  // Chỉ lấy đỉnh của NHÂN VẬT (host model = charGroup), ở tọa độ WORLD —
  // trước đây traverse cả scene nên mặt đất tròn r=2 m (CircleGeometry)
  // làm bbox rộng 4 m: marker vai bị đặt lệch ±0,64 m, validate luôn FAIL
  // (đo 2026-12-07: vai cách bề mặt 1,351 m). Không có model thì fallback
  // về scene như cũ. World = matrixWorld (không cần import THREE).
  const model = hostModel();
  const target = model || scene || hostScene();
  if (!target || typeof target.traverse !== 'function') return [];
  try { target.updateMatrixWorld?.(true); } catch (e) { /* noop */ }
  const out = [];
  target.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh) || !o.geometry?.attributes?.position) return;
    const a = o.geometry.attributes.position.array;
    const e = o.matrixWorld?.elements;
    for (let i = 0; i + 2 < a.length; i += 3) {
      if (e) {
        const x = a[i], y = a[i + 1], z = a[i + 2];
        out.push([
          e[0] * x + e[4] * y + e[8] * z + e[12],
          e[1] * x + e[5] * y + e[9] * z + e[13],
          e[2] * x + e[6] * y + e[10] * z + e[14],
        ]);
      } else out.push([a[i], a[i + 1], a[i + 2]]);
    }
  });
  return out;
}

// Map marker -> xương khớp thật (tên Mixamo chuẩn; findBoneInSceneByName
// chuẩn hóa tên nên khớp cả GLB đã lược dấu ':').
const MARKER_BONE_MAP = {
  shoulders: { L: 'mixamorig:LeftShoulder', R: 'mixamorig:RightShoulder' },
  elbows: { L: 'mixamorig:LeftForeArm', R: 'mixamorig:RightForeArm' },
  wrists: { L: 'mixamorig:LeftHand', R: 'mixamorig:RightHand' },
  groin: { C: 'mixamorig:Hips' },
  chin: { C: 'mixamorig:Head' },
  knees: { L: 'mixamorig:LeftLeg', R: 'mixamorig:RightLeg' },
  ankles: { L: 'mixamorig:LeftFoot', R: 'mixamorig:RightFoot' },
};
// Ghi đè marker bằng vị trí khớp thật từ xương (world). Trả số marker đã ghi đè.
export function applyBoneJointMarkers(markers, scene) {
  if (!markers || !scene || typeof scene.traverse !== 'function') return { applied: 0 };
  try { scene.updateMatrixWorld?.(true); } catch (e) { /* noop */ }
  let applied = 0;
  for (const g of MARKER_GROUPS) {
    const map = MARKER_BONE_MAP[g.id];
    if (!map || !markers[g.id]) continue;
    for (const side of Object.keys(map)) {
      if (!(side in markers[g.id])) continue;
      const bone = findBoneInSceneByName(scene, map[side]);
      const e = bone?.matrixWorld?.elements;
      if (!e) continue;
      markers[g.id][side] = [e[12], e[13], e[14]];
      applied++;
    }
  }
  return { applied };
}
// Snap marker về đỉnh gần nhất (≤ maxDist) để marker nằm TRÊN bề mặt.
// Bán kính 0,25 m (rộng hơn 0,15 m của autoPlaceMarkers) vì khớp nằm sâu
// trong thân (háng/cằm cách bề mặt 0,16–0,20 m trên nhân vật chibi).
// Marker giữa (háng/cằm, paired=false): chọn đỉnh gần nhất theo khoảng
// cách 3D rồi GIỮ NGUYÊN x (trục giữa), chỉ lấy y/z của đỉnh đó — chọn
// theo y/z mà bỏ x sẽ vớ đỉnh lệch x tới 0,134 m (đo 2026-12-07); còn lấy
// đỉnh gần nhất 3D rồi ép x về 0 thì đỉnh gần nhất mới chỉ cách 0,008–
// 0,017 m, đạt cả 2 điều kiện validate (≤ 0,05 m).
export function snapMarkersToSurface(markers, positions, maxDist = 0.25) {
  if (!markers || !positions?.length) return { snapped: 0 };
  let snapped = 0;
  for (const g of MARKER_GROUPS) {
    const m = markers[g.id];
    if (!m) continue;
    const centerOnly = g.paired === false;
    for (const side of Object.keys(m)) {
      const p = m[side];
      let best = null, bestD = maxDist;
      for (const v of positions) {
        const d = Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2]);
        if (d < bestD) { bestD = d; best = v; }
      }
      if (best) {
        m[side] = centerOnly ? [p[0], best[1], best[2]] : [...best];
        snapped++;
      }
    }
  }
  return { snapped };
}

export function placeMarkers() {
  const scene = hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'Chưa có scene/model — tải model ở trang chính trước.' };
  }
  const positions = collectScenePositions(scene);
  if (positions.length < 10) return { ok: false, reason: 'Model không đủ đỉnh để đặt marker.' };
  const bbox = bboxOf(positions);
  const height = bbox.max[1] - bbox.min[1];
  const markers = autoPlaceMarkers(bbox, height, positions);
  // Ghi đè bằng vị trí khớp thật từ xương (khi model có xương): marker theo
  // tỉ lệ chiều cao sai nhiều trên nhân vật chibi (vai tỉ lệ 82% nhưng thực
  // tế 59%, háng 50% nhưng thực tế 37,6% — đo HT3), rồi snap ra bề mặt.
  // Không có xương thì giữ marker theo tỉ lệ như cũ.
  const boneOverride = applyBoneJointMarkers(markers, scene);
  const snapped = snapMarkersToSurface(markers, positions, 0.25);
  const check = validateMarkers(markers, positions);
  const attempt = recordMarkerAttempt(S.markerAttempts, check.ok);
  S.markerAttempts = attempt.attempts;
  S.markers = { markers, valid: check.ok, errors: check.errors, count: check.count, height: +height.toFixed(3), attempts: attempt.attempts, canRetry: attempt.canRetry, boneJoints: boneOverride.applied, snapped: snapped.snapped };
  renderMarkers();
  return { ok: true, total: MARKER_TOTAL, groups: MARKER_GROUPS.map((g) => ({ id: g.id, label: g.label, color: g.color, guide: g.guide })), placed: markers, valid: check.ok, errors: check.errors, attempt, boneJoints: boneOverride.applied, snapped: snapped.snapped, note: check.ok ? `Đã đặt 12 marker (khớp từ xương: ${boneOverride.applied}/12, snap bề mặt: ${snapped.snapped}/12).` : 'Marker chưa đạt — xem lỗi, sửa vị trí rồi đặt lại (tối đa 2 lần).' };
}

// Sửa 1 marker bằng tay (số): đặt lại rồi validate + cập nhật sphere.
export function setMarker(groupId, side, pos) {
  if (!S.markers?.markers) return { ok: false, reason: 'Chưa đặt marker — bấm "Đặt markers tự động" trước.' };
  const g = MARKER_GROUPS.find((x) => x.id === groupId);
  if (!g) return { ok: false, reason: `Không có nhóm marker "${groupId}" (chin/shoulder/elbow/wrist/groin/knee/ankle).` };
  const m = S.markers.markers[groupId];
  if (!m || !(side in m)) return { ok: false, reason: `Nhóm ${groupId} không có phía "${side}".` };
  const p = [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0];
  m[side] = p;
  if (S.markerSymmetry !== false) applyMarkerSymmetry(groupId, side);
  const scene = hostScene();
  const positions = scene ? collectScenePositions(scene) : [];
  const check = validateMarkers(S.markers.markers, positions);
  S.markers.valid = check.ok;
  S.markers.errors = check.errors;
  renderMarkers();
  drawMarkerSpheres();
  return { ok: true, group: groupId, side, pos: p, valid: check.ok, errors: check.errors };
}

// Đối xứng marker cặp L/R khi Symmetry bật: phía đối diện lấy x đối xứng
// qua trục giữa model (x -> 2*cx - x), giữ nguyên y/z của nó.
export function applyMarkerSymmetry(groupId, side) {
  if (!S.markers?.markers) return { ok: false, reason: 'Chưa đặt marker.' };
  if (side !== 'L' && side !== 'R') return { ok: true, mirrored: false };
  const other = side === 'L' ? 'R' : 'L';
  const m = S.markers.markers[groupId];
  if (!m || !(side in m) || !(other in m)) return { ok: true, mirrored: false };
  const cx = markerCenterX();
  m[other] = [2 * cx - m[side][0], m[other][1], m[other][2]];
  return { ok: true, mirrored: true, centerX: cx };
}
export function markerCenterX() {
  const scene = hostScene();
  if (!scene) return 0;
  const positions = collectScenePositions(scene);
  if (!positions.length) return 0;
  const bb = bboxOf(positions);
  return (bb.min[0] + bb.max[0]) / 2;
}

// Áp marker hiện tại vào Auto-Rig (mục tồn 2): validate marker rồi gọi
// MeshyEngineFeatures.autoRig với đúng marker user đã kéo/chỉnh —
// autoRig dùng opts.markers thay vì tự đặt lại (xem features.js).
export async function applyMarkersToRig() {
  if (!S.markers?.markers) return { ok: false, reason: 'Chưa đặt marker — bấm "Đặt markers tự động" trước.' };
  const F = (typeof window !== 'undefined') ? window.MeshyEngineFeatures : null;
  if (!F || typeof F.autoRig !== 'function') return { ok: false, reason: 'MeshyEngineFeatures.autoRig chưa load — mở lại trang.' };
  const r = F.autoRig({ markers: S.markers.markers, rigType: S.rigType, template: S.template });
  if (!r || !r.ok) return { ok: false, reason: r?.message || r?.reason || 'autoRig thất bại.' };
  S.lastAutoRig = r;
  return { ok: true, report: r, markersValid: r.markers?.valid, markerErrors: r.markers?.errors || [], bones: r.measured?.bones, note: r.markers?.valid ? 'Đã áp marker user vào Auto-Rig (marker nguồn: user).' : 'Đã áp marker vào Auto-Rig nhưng marker validate FAIL — xem lỗi, kéo lại marker rồi áp lại.' };
}

// --- Overlay kéo-thả marker trên viewport (mục tồn 2) ---
// Dots HTML phủ lên #mu-viewport, project vị trí marker (scene space) ra
// màn hình mỗi frame bằng camera ĐANG RENDER (engine camera trước, ultra
// camera sau — engine nhận nuôi scene nên canvas engine là canvas thấy
// được). Kéo dot = raycast lên mặt phẳng qua marker, cập nhật vị trí
// marker + sphere 3D; thả chuột mới validate + render lại bảng.
let _markerThree = null;
async function markerThree() {
  if (!_markerThree) { try { _markerThree = await import('three'); } catch (e) { _markerThree = null; } }
  return _markerThree;
}
function hostCamera() {
  const eng = (typeof window !== 'undefined') ? window.MeshyEngine : null;
  if (eng && eng.camera) return eng.camera;
  return S.host?.camera || null;
}
function ensureMarkerOverlay() {
  const vp = document.getElementById('mu-viewport');
  if (!vp) return null;
  if (typeof window !== 'undefined' && window.getComputedStyle(vp).position === 'static') vp.style.position = 'relative';
  let ov = document.getElementById('mu-marker-overlay');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'mu-marker-overlay';
    ov.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:6;overflow:hidden;';
    vp.appendChild(ov);
  }
  return ov;
}
function markerDotEls() {
  const ov = ensureMarkerOverlay();
  if (!ov) return null;
  if (!S.markerDots) S.markerDots = new Map();
  return ov;
}
async function syncMarkerOverlay() {
  const ov = markerDotEls();
  if (!ov) return;
  const markers = S.markers?.markers;
  if (!markers) { ov.innerHTML = ''; if (S.markerDots) S.markerDots.clear(); return; }
  const THREE = await markerThree();
  const cam = hostCamera();
  const vp = document.getElementById('mu-viewport');
  if (!THREE || !cam || !vp) return;
  const rect = vp.getBoundingClientRect();
  const v = new THREE.Vector3();
  const seen = new Set();
  for (const g of MARKER_GROUPS) {
    const m = markers[g.id];
    if (!m) continue;
    for (const side of Object.keys(m)) {
      const key = `${g.id}/${side}`;
      seen.add(key);
      v.set(m[side][0], m[side][1], m[side][2]).project(cam);
      let dot = S.markerDots.get(key);
      if (!dot) {
        dot = document.createElement('div');
        dot.className = 'mu-marker-dot';
        dot.dataset.key = key;
        dot.title = `${g.label} ${side} — kéo để di chuyển`;
        dot.style.cssText = `position:absolute;width:22px;height:22px;border-radius:50%;border:2px solid #fff;cursor:grab;pointer-events:auto;touch-action:none;box-shadow:0 0 4px rgba(0,0,0,.6);background:${g.color};`;
        dot.addEventListener('pointerdown', (e) => markerDragStart(e, key, g.id, side));
        ov.appendChild(dot);
        S.markerDots.set(key, dot);
      }
      const behind = v.z > 1;
      dot.style.display = behind ? 'none' : 'block';
      if (!behind) {
        dot.style.left = `${((v.x * 0.5 + 0.5) * rect.width).toFixed(1)}px`;
        dot.style.top = `${((-v.y * 0.5 + 0.5) * rect.height).toFixed(1)}px`;
        dot.style.transform = 'translate(-50%,-50%)';
      }
    }
  }
  for (const [key, dot] of Array.from(S.markerDots.entries())) {
    if (!seen.has(key)) { dot.remove(); S.markerDots.delete(key); }
  }
}
function startMarkerOverlayLoop() {
  if (S.markerRaf) return;
  const tick = () => { S.markerRaf = requestAnimationFrame(tick); syncMarkerOverlay(); };
  S.markerRaf = requestAnimationFrame(tick);
}
function stopMarkerOverlayLoop() {
  if (S.markerRaf) { cancelAnimationFrame(S.markerRaf); S.markerRaf = null; }
}
let _markerDrag = null;
async function markerDragStart(e, key, groupId, side) {
  e.preventDefault();
  e.stopPropagation();
  const THREE = await markerThree();
  const cam = hostCamera();
  const scene = hostScene();
  if (!THREE || !cam || !scene || !S.markers?.markers?.[groupId]?.[side]) return;
  const vp = document.getElementById('mu-viewport');
  const rect = vp.getBoundingClientRect();
  const pos = S.markers.markers[groupId][side];
  const normal = new THREE.Vector3();
  cam.getWorldDirection(normal);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(pos[0], pos[1], pos[2]));
  _markerDrag = { key, groupId, side, plane, rect, cam, THREE };
  const dot = S.markerDots?.get(key);
  if (dot) dot.style.cursor = 'grabbing';
  window.addEventListener('pointermove', markerDragMove);
  window.addEventListener('pointerup', markerDragEnd, { once: true });
}
function markerDragMove(e) {
  if (!_markerDrag) return;
  const { groupId, side, plane, rect, cam, THREE } = _markerDrag;
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, cam);
  const hit = new THREE.Vector3();
  if (!ray.ray.intersectPlane(plane, hit)) return;
  const p = [hit.x, hit.y, hit.z];
  S.markers.markers[groupId][side] = p;
  if (S.markerSymmetry !== false) applyMarkerSymmetry(groupId, side);
  // Di chuyển sphere 3D theo tay (không render lại bảng giữa chừng).
  const sphere = (S.markerObjects || []).find((o) => o.name === `mu-marker-${groupId}-${side}`);
  if (sphere) sphere.position.set(p[0], p[1], p[2]);
  if (S.markerSymmetry !== false) {
    const other = side === 'L' ? 'R' : 'L';
    const so = (S.markerObjects || []).find((o) => o.name === `mu-marker-${groupId}-${other}`);
    const mp = S.markers.markers[groupId]?.[other];
    if (so && mp) so.position.set(mp[0], mp[1], mp[2]);
  }
}
function markerDragEnd() {
  window.removeEventListener('pointermove', markerDragMove);
  if (!_markerDrag) return;
  const { key, groupId, side } = _markerDrag;
  _markerDrag = null;
  const dot = S.markerDots?.get(key);
  if (dot) dot.style.cursor = 'grab';
  const p = S.markers.markers[groupId][side];
  // Thả chuột: validate + render lại bảng + vẽ lại sphere.
  setMarker(groupId, side, p);
}

export function mirrorMarkersNow() {
  if (!S.markers?.markers) return { ok: false, reason: 'Chưa đặt marker.' };
  S.markers.markers = mirrorMarkers(S.markers.markers);
  const scene = hostScene();
  const positions = scene ? collectScenePositions(scene) : [];
  const check = validateMarkers(S.markers.markers, positions);
  S.markers.valid = check.ok;
  S.markers.errors = check.errors;
  renderMarkers();
  drawMarkerSpheres();
  return { ok: true, valid: check.ok, errors: check.errors, note: 'Đã đối xứng trái/phải qua trục X (x -> -x).' };
}

// Vẽ marker thành sphere nhỏ trong scene (cần THREE). Không có THREE/scene
// thì chỉ lưu dữ liệu, báo rõ.
export async function drawMarkerSpheres() {
  const scene = hostScene();
  if (!S.markers?.markers) return { ok: false, reason: 'Chưa đặt marker.' };
  if (!scene) return { ok: false, reason: 'Chưa có scene — marker chỉ lưu ở dạng dữ liệu.' };
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: false, reason: 'Không import được three — marker chỉ lưu ở dạng dữ liệu.' };
  }
  for (const o of S.markerObjects) { try { o.parent?.remove(o); } catch (e) { /* noop */ } }
  S.markerObjects = [];
  const colorOf = (id) => (MARKER_GROUPS.find((g) => g.id === id)?.color || '#ffffff');
  for (const g of MARKER_GROUPS) {
    const m = S.markers.markers[g.id];
    if (!m) continue;
    for (const side of Object.keys(m)) {
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colorOf(g.id)) });
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), mat);
      s.name = `mu-marker-${g.id}-${side}`;
      s.position.set(m[side][0], m[side][1], m[side][2]);
      scene.add(s);
      S.markerObjects.push(s);
    }
  }
  startMarkerOverlayLoop();
  return { ok: true, drawn: S.markerObjects.length };
}

// ---------------------------------------------------------------------------
// IK ÁP THẬT + TEST GẬP 90° — trước đây solveLimbIK chỉ TÍNH góc, setIKFK chỉ
// đổi nhãn. Giờ: applyLimbIK xoay xương thật tới target rồi ĐO LẠI góc sau
// khi áp; testBend90 xoay cẳng tay/cẳng chân 90° trên model thật rồi đo góc
// khuỷu/gối trước/sau bằng vị trí world (không đoán).
// ---------------------------------------------------------------------------

function findBoneInScene(scene, names) {
  let found = null;
  const want = new Set((names || []).map((n) => normalizeBoneName(n)));
  scene.traverse((o) => { if (!found && o && o.isBone && want.has(normalizeBoneName(o.name))) found = o; });
  return found;
}

// Áp IK 2 xương lên model thật: xoay root về phía target, gập mid theo góc
// solver, rồi đo lại góc khuỷu/gối thật từ vị trí world sau khi áp.
export async function applyLimbIK(rootName, midName, endName, targetPos, poleDeg = 0) {
  const scene = hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'Chưa có scene/model — tải model ở trang chính trước.' };
  }
  if (S.bones.length === 0) scanBones();
  const solved = solveLimbIK(rootName, midName, endName, targetPos, poleDeg);
  if (!solved.ok) return solved;
  const byName = {};
  scene.traverse((o) => { if (o && o.isBone) byName[normalizeBoneName(o.name)] = o; });
  const root = byName[normalizeBoneName(rootName)], mid = byName[normalizeBoneName(midName)], end = byName[normalizeBoneName(endName)];
  if (!root || !mid || !end) {
    return { ok: true, ...solved, applied: false, note: `Đã tính IK (khuỷu ${solved.elbowDeg.toFixed(1)}°) nhưng không tìm thấy xương ${rootName}/${midName}/${endName} trong scene để áp — chỉ có số tính, chưa xoay xương thật.` };
  }
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: true, ...solved, applied: false, note: 'Không import được three — chỉ có số IK tính, chưa xoay xương thật.' };
  }
  const bk = backupBefore(`apply-limb-ik ${rootName}->${midName}->${endName}`);
  if (!bk.ok) return { ok: false, reason: 'Backup thất bại — không áp IK.' };
  scene.updateMatrixWorld(true);
  const wpos = (b) => { const e = b.matrixWorld.elements; return [e[12], e[13], e[14]]; };
  const before = {
    bendDeg: angleBetweenPoints(wpos(root), wpos(mid), wpos(end)),
    rootPos: wpos(root), midPos: wpos(mid), endPos: wpos(end),
  };
  const deltas = computeLimbIKDeltas(before.rootPos, before.midPos, before.endPos, targetPos, poleDeg);
  if (!deltas.ok) return { ok: false, reason: deltas.reason };
  // Áp delta quaternion (world) lên xương: qWorld mới = delta * qWorld cũ,
  // rồi đổi về local qua nghịch đảo world quat của cha.
  const applyWorldDelta = (bone, qArr) => {
    const qWorld = new THREE.Quaternion();
    bone.getWorldQuaternion(qWorld);
    const dq = new THREE.Quaternion(qArr[0], qArr[1], qArr[2], qArr[3]);
    const qNew = dq.clone().multiply(qWorld);
    if (bone.parent) {
      const qParent = new THREE.Quaternion();
      bone.parent.getWorldQuaternion(qParent);
      bone.quaternion.copy(qParent.clone().invert().multiply(qNew));
    } else bone.quaternion.copy(qNew);
  };
  applyWorldDelta(root, deltas.rootDeltaQuat);
  scene.updateMatrixWorld(true);
  // Gập mid: xoay quanh trục bản lề (trục xoay vai, gần đúng mặt phẳng gập).
  applyWorldDelta(mid, deltas.midDeltaQuat);
  scene.updateMatrixWorld(true);
  const after = {
    bendDeg: angleBetweenPoints(wpos(root), wpos(mid), wpos(end)),
    endPos: wpos(end),
    distToTargetM: +Math.hypot(wpos(end)[0] - targetPos[0], wpos(end)[1] - targetPos[1], wpos(end)[2] - targetPos[2]).toFixed(4),
  };
  scanBones();
  return {
    ok: true, applied: true, limb: solved.limb,
    lenA: solved.lenA, lenB: solved.lenB,
    elbowDegTarget: +solved.elbowDeg.toFixed(2),
    bendBeforeDeg: before.bendDeg != null ? +before.bendDeg.toFixed(2) : null,
    bendAfterDeg: after.bendDeg != null ? +after.bendDeg.toFixed(2) : null,
    distToTargetM: after.distToTargetM,
    reachable: solved.reachable, poleDeg: solved.poleDeg, backupVia: bk.via,
    note: 'Đã xoay xương thật theo IK rồi đo lại góc từ vị trí world — số "sau khi áp" là đo thật, không phải số solver.',
  };
}

// Test gập 90° trên model thật: xoay cẳng tay/cẳng chân quanh trục X local
// rồi đo góc khuỷu/gối trước/sau, sau đó xoay về và đo lại (khôi phục).
export async function testBend90() {
  const scene = hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'Chưa có scene/model — tải model ở trang chính trước.' };
  }
  const cases = [
    { id: 'elbow_L', root: ['mixamorig:LeftShoulder', 'LeftShoulder'], mid: ['mixamorig:LeftForeArm', 'LeftForeArm'], end: ['mixamorig:LeftHand', 'LeftHand'], deg: -90, label: 'Khuỷu trái 90°' },
    { id: 'elbow_R', root: ['mixamorig:RightShoulder', 'RightShoulder'], mid: ['mixamorig:RightForeArm', 'RightForeArm'], end: ['mixamorig:RightHand', 'RightHand'], deg: -90, label: 'Khuỷu phải 90°' },
    { id: 'knee_L', root: ['mixamorig:LeftUpLeg', 'LeftUpLeg'], mid: ['mixamorig:LeftLeg', 'LeftLeg'], end: ['mixamorig:LeftFoot', 'LeftFoot'], deg: 90, label: 'Gối trái 90°' },
    { id: 'knee_R', root: ['mixamorig:RightUpLeg', 'RightUpLeg'], mid: ['mixamorig:RightLeg', 'RightLeg'], end: ['mixamorig:RightFoot', 'RightFoot'], deg: 90, label: 'Gối phải 90°' },
  ];
  const tests = [];
  scene.updateMatrixWorld(true);
  const wpos = (b) => { const e = b.matrixWorld?.elements; return e ? [e[12], e[13], e[14]] : null; };
  for (const c of cases) {
    const root = findBoneInScene(scene, c.root);
    const mid = findBoneInScene(scene, c.mid);
    const end = findBoneInScene(scene, c.end);
    if (!root || !mid || !end) { tests.push({ ...c, ok: false, reason: `Thiếu xương ${c.root[0]}/${c.mid[0]}/${c.end[0]} trong model.` }); continue; }
    const before = angleBetweenPoints(wpos(root), wpos(mid), wpos(end));
    mid.rotateX((c.deg * Math.PI) / 180);
    scene.updateMatrixWorld(true);
    const after = angleBetweenPoints(wpos(root), wpos(mid), wpos(end));
    mid.rotateX((-c.deg * Math.PI) / 180);
    scene.updateMatrixWorld(true);
    const restored = angleBetweenPoints(wpos(root), wpos(mid), wpos(end));
    const delta = (before != null && after != null) ? Math.abs(after - before) : null;
    tests.push({
      ...c, ok: true,
      beforeDeg: before != null ? +before.toFixed(1) : null,
      afterDeg: after != null ? +after.toFixed(1) : null,
      measuredDeltaDeg: delta != null ? +delta.toFixed(1) : null,
      restoredDeg: restored != null ? +restored.toFixed(1) : null,
      status: delta != null && Math.abs(delta - 90) <= 10 ? 'PASS' : 'WARN',
      note: 'Xoay xương thật rồi đo lại từ vị trí world; xoay về sau khi đo.',
    });
  }
  return { ok: true, tests, pass: tests.filter((t) => t.status === 'PASS').length, total: tests.length, note: 'Test gập 90° trên model thật (không phải LBS trên dữ liệu như bendTest90 của autogen).' };
}

// ---------------------------------------------------------------------------
// Thư viện clip + Text-to-Animation (tổng hợp theo luật)
// ---------------------------------------------------------------------------

export function clipLibraryStats() {
  if (S.clipLib) return S.clipLib;
  const byKind = {};
  for (const p of PACKS) for (const c of p.clips || []) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
  S.clipLib = {
    total: TOTAL_CLIPS, // 81 — đếm thật từ data/packs.json (5 pack human)
    byKind,
    packs: PACKS.map((p) => ({ id: p.id, name: p.name, clips: (p.clips || []).length })),
    note: '81 clip PROCEDURAL (sinh tại chỗ), KHÔNG phải 600+ preset Meshy thật, KHÔNG phải file FBX gốc.',
  };
  return S.clipLib;
}

export function findClipByKind(kind) {
  for (const p of PACKS) {
    const c = (p.clips || []).find((x) => x.kind === kind);
    if (c) return { ...c, packId: p.id };
  }
  return null;
}

export function listClips(kindFilter = '') {
  const out = [];
  for (const p of PACKS) {
    for (const c of p.clips || []) {
      if (kindFilter && c.kind !== kindFilter) continue;
      out.push({ ...c, packId: p.id });
    }
  }
  return out;
}

// Chọn 1 clip trong thư viện -> sinh dữ liệu procedural, đưa lên timeline.
export function selectClip(clipId) {
  let found = null;
  for (const p of PACKS) {
    const c = (p.clips || []).find((x) => x.id === clipId);
    if (c) { found = c; break; }
  }
  if (!found) return { ok: false, reason: `Không có clip "${clipId}" trong thư viện 81 clip procedural.` };
  S.currentProcClip = generateProceduralClip(found);
  S.clipEdits = [];
  renderTimeline();
  renderGraph();
  return { ok: true, clip: S.currentProcClip };
}

// Text-to-Animation: parse từ khóa VI/EN (tái dùng meshy-text2motion.js),
// map sang clip procedural có sẵn. KHÔNG khớp -> báo không hiểu, KHÔNG bịa clip.
export function textToAnimation(text, opts = {}) {
  S.t2mPrompt = text || '';
  const speed = Number(opts.speed) || 1;
  const duration = opts.duration != null ? Number(opts.duration) : null;
  const loop = opts.loop !== false;
  const rootMotion = !!opts.rootMotion;
  const parsed = parseMotionText(text);
  if (!parsed.ok) {
    S.t2m = { ok: false, raw: text, reason: parsed.reason || 'Không hiểu — chọn clip trong thư viện.' };
    renderT2M();
    return S.t2m;
  }
  const findClip = (kind) => {
    const c = findClipByKind(kind);
    return c ? { id: c.id, name: c.name, duration: c.duration, kind: c.kind } : null;
  };
  const plan = synthesizeMotionPlan(parsed, findClip, duration || undefined);
  // Ghi rõ: clip procedural phát TẠI CHỖ (không root motion thật) trừ khi
  // clip có track hips unit 'm' — root-motion ở đây chỉ là tham số hiển thị.
  const withParams = {
    ...plan,
    params: { speed, duration, loop, rootMotion },
    rootMotionNote: rootMotion
      ? 'Root motion BẬT (tham số): clip procedural của clone phát tại chỗ — muốn nhân vật di chuyển thật thì cần clip có track hips dịch chuyển; kiểm tra trong timeline.'
      : 'Root motion TẮT: clip phát tại chỗ.',
    honesty: 'Tổng hợp theo luật từ thư viện 81 clip PROCEDURAL — không phải API Text-to-Motion của Meshy.',
  };
  S.t2m = withParams;
  renderT2M();
  return withParams;
}

// ---------------------------------------------------------------------------
// Resolve tên xương theo scene thật + dựng THREE.AnimationClip từ clip
// procedural (dùng chung cho playProceduralClip, nhân vật mẫu, T2M gộp).
// VẤN ĐỀ THẬT (đo 2026-12-07): xương trong GLB case bị lược dấu ':' khi
// export (scene: 'mixamorigHips') trong khi clip procedural/BVH/autogen
// dùng tên chuẩn 'mixamorig:Hips' — track không bind được nên clip "phát"
// mà nhân vật đứng yên. Resolve bằng chuẩn hóa tên (bỏ mọi ký tự không
// phải [A-Za-z0-9_]) rồi tìm đúng tên node trong scene; không tìm thấy thì
// giữ tên gốc (three.js sẽ bỏ qua track đó, không bịa tên).
// Track dịch chuyển hips (unit 'm') là OFFSET bob (±cm), không phải vị trí
// tuyệt đối: cộng vị trí nghỉ (local position) của xương Hips trong scene —
// trước đây ghi thẳng (0, bob, 0) nên Hips bị kéo về y≈0, nhân vật chìm
// xuống sàn khi phát clip procedural trên case thật. Vị trí nghỉ được cache
// lần đầu vào bone.userData.__procRestPos (lúc model đang ở tư thế nghỉ)
// để các clip sau dùng chung 1 gốc, không nhảy khi đổi clip giữa chừng.
// ---------------------------------------------------------------------------
export function normalizeBoneName(name) {
  return String(name || '').replace(/\s/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
}
export function resolveBoneNameInScene(scene, name) {
  if (!scene || typeof scene.traverse !== 'function') return name;
  const norm = normalizeBoneName(name);
  let found = null;
  scene.traverse((o) => {
    if (!found && o && o.name && normalizeBoneName(o.name) === norm) found = o.name;
  });
  return found || name;
}
export function findBoneInSceneByName(scene, name) {
  if (!scene || typeof scene.traverse !== 'function') return null;
  const resolved = resolveBoneNameInScene(scene, name);
  let found = null;
  scene.traverse((o) => { if (!found && o && o.name === resolved) found = o; });
  return found;
}
// Map tên bone procedural (hips/spine/armL...) -> tên xương thật (Mixamo).
export const PROC_BONE_MAP = {
  hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2',
  head: 'mixamorig:Head', neck: 'mixamorig:Neck',
  armL: 'mixamorig:LeftArm', armR: 'mixamorig:RightArm',
  forearmL: 'mixamorig:LeftForeArm', forearmR: 'mixamorig:RightForeArm',
  legL: 'mixamorig:LeftUpLeg', legR: 'mixamorig:RightUpLeg',
  calfL: 'mixamorig:LeftLeg', calfR: 'mixamorig:RightLeg',
  footL: 'mixamorig:LeftFoot', footR: 'mixamorig:RightFoot',
};
export function buildThreeClipFromProcedural(THREE, procClip, scene) {
  if (!THREE || !THREE.AnimationClip) return { ok: false, reason: 'no_three', message: 'Cần THREE để dựng THREE.AnimationClip từ clip procedural.' };
  if (!procClip || !Array.isArray(procClip.tracks)) return { ok: false, reason: 'bad_clip', message: 'Clip procedural không có tracks.' };
  const tracks = [];
  const unresolved = [];
  const colonNames = [];
  for (const t of procClip.tracks || []) {
    const want = PROC_BONE_MAP[t.bone] || t.bone;
    const boneObj = scene ? findBoneInSceneByName(scene, want) : null;
    const boneName = boneObj ? boneObj.name : want;
    if (scene && !boneObj) unresolved.push(want);
    // Tên xương có ':' KHÔNG BAO GIỜ bind được trong three.js r160
    // (PropertyBinding.parseTrackName coi ':' là dấu phân tách thư mục —
    // nodeName bị cắt thành phần sau ':', findNode trả null). Ghi rõ để
    // caller biết track này sẽ im lặng, không giả vờ đã bind.
    if (boneObj && boneName.includes(':')) colonNames.push(boneName);
    const times = Float32Array.from(t.times);
    let values;
    if (t.unit === 'm') {
      // Track dịch chuyển là OFFSET so với vị trí nghỉ của xương.
      let base = { x: 0, y: 0, z: 0 };
      if (boneObj) {
        if (!boneObj.userData) boneObj.userData = {};
        if (!boneObj.userData.__procRestPos) {
          boneObj.userData.__procRestPos = { x: boneObj.position.x, y: boneObj.position.y, z: boneObj.position.z };
        }
        base = boneObj.userData.__procRestPos;
      }
      const comp = t.axis === 'x' ? 0 : t.axis === 'z' ? 2 : 1;
      values = new Float32Array(t.times.length * 3);
      for (let i = 0; i < t.times.length; i++) {
        values[i * 3] = base.x; values[i * 3 + 1] = base.y; values[i * 3 + 2] = base.z;
        values[i * 3 + comp] += t.values[i];
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${boneName}.position`, times, values));
    } else {
      // Track xoay theo 1 trục (độ -> quaternion quanh trục đó).
      const axis = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[t.axis] || [0, 1, 0];
      values = new Float32Array(t.times.length * 4);
      for (let i = 0; i < t.times.length; i++) {
        const q = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(...axis), (t.values[i] * Math.PI) / 180);
        values[i * 4] = q.x; values[i * 4 + 1] = q.y; values[i * 4 + 2] = q.z; values[i * 4 + 3] = q.w;
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values));
    }
  }
  if (!tracks.length) return { ok: false, reason: 'no_tracks', message: 'Clip không có track nào.' };
  const clip = new THREE.AnimationClip(procClip.name || procClip.id, procClip.duration, tracks);
  return { ok: true, clip, tracks: tracks.length, unresolved, colonNames };
}

// Phát 1 clip procedural lên mixer của host (nếu có). Cần THREE để dựng
// THREE.AnimationClip từ track dữ liệu {bone, axis, unit, times, values}.
// CROSSFADE THẬT: action đang phát được fadeOut(blendSec), action mới
// fadeIn(blendSec) — trước đây chỉ play() nên chuyển clip bị giật.
// Weight: áp qua action.setEffectiveWeight (layer dùng).
export async function playProceduralClip(procClip, { speed = 1, loop = true, blendSec = 0.25, weight = 1 } = {}) {
  const clip = procClip || S.currentProcClip;
  if (!clip) return { ok: false, reason: 'Chưa chọn clip.' };
  const mixer = hostMixer();
  const scene = hostScene();
  if (!mixer || !scene) {
    return { ok: false, reason: 'Chưa có mixer/scene từ MeshyUltra — chỉ xem được dữ liệu clip ở timeline, chưa phát lên viewport được.' };
  }
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: false, reason: 'Không import được three (importmap của trang chưa có "three").' };
  }
  const built = buildThreeClipFromProcedural(THREE, clip, scene);
  if (!built.ok) return built;
  const threeClip = built.clip;
  const action = mixer.clipAction(threeClip);
  action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.timeScale = speed;
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  if (typeof action.setEffectiveWeight === 'function') action.setEffectiveWeight(w);
  const faded = crossfadeActions(S.currentAction, action, blendSec);
  S.currentAction = action;
  return { ok: true, clip: clip.id, name: clip.name, duration: clip.duration, tracks: built.tracks, speed, loop, blendSec: faded.blendSec ?? blendSec, weight: w, fadedFrom: faded.fadedFrom, unresolvedBones: built.unresolved, colonNames: built.colonNames };
}

// Text-to-Animation: sinh CLIP GỘP bằng keyframe thật từ plan (tái dùng
// autogen synthesizeTextToMotion: nối preset bằng crossfade 0,25s, đầu/cuối
// blend về Idle), rồi phát lên mixer. Khác textToAnimation (chỉ trả plan
// tham chiếu clip có sẵn): hàm này SINH clip mới có track keyframe thật.
// Ghi rõ procedural, không phải AI.
export async function synthesizeAndPlayText(text, opts = {}) {
  const parsed = parseMotionText(text);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason || 'Không hiểu — chọn clip trong thư viện.' };
  }
  const mixer = hostMixer();
  const scene = hostScene();
  if (!mixer || !scene) {
    return { ok: false, reason: 'Chưa có mixer/scene từ MeshyUltra — chưa phát clip gộp lên viewport được (plan vẫn xem được ở mục Text-to-Animation).' };
  }
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: false, reason: 'Không import được three.' };
  }
  let autogen;
  try { autogen = await import('./meshy-engine-autogen.js'); } catch (e) {
    return { ok: false, reason: `Không import được meshy-engine-autogen.js: ${e?.message || e}` };
  }
  const res = autogen.synthesizeTextToMotion(text, { amplitude: opts.amplitude ?? 1, repeat: opts.repeat ?? 1, fadeSec: opts.fadeSec ?? 0.25 });
  if (!res.ok || !res.clip) {
    return { ok: false, reason: res.reason || 'Không tổng hợp được clip gộp từ mô tả.' };
  }
  const built = autogen.toThreeClip(THREE, res.clip, { scene });
  if (!built.ok) return { ok: false, reason: built.message || built.reason };
  const action = mixer.clipAction(built.clip);
  action.reset().setLoop(opts.loop !== false ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.timeScale = Number(opts.speed) || 1;
  const faded = crossfadeActions(S.currentAction, action, opts.blendSec ?? S.sm.blendSec ?? 0.25);
  S.currentAction = action;
  S.currentProcClip = res.clip;
  renderTimeline();
  renderGraph();
  return {
    ok: true, clip: res.clip.id, name: res.clip.name, duration: res.clip.duration,
    tracks: built.tracks, actions: res.actions?.length ?? 0,
    blendSec: faded.blendSec, fadedFrom: faded.fadedFrom,
    honesty: 'Clip gộp SINH THEO LUẬT (nối preset procedural bằng crossfade 0,25s, đầu/cuối về Idle) — không phải AI tạo motion của Meshy, không phải mocap.',
  };
}

// ---------------------------------------------------------------------------
// Timeline + Graph Editor
// #mu-rig-timeline: bảng keyframe (thời gian, xương, trục, giá trị) của clip
// procedural đang chọn. Graph editor: canvas vẽ curve rotation của 1 xương
// chọn; kéo keyframe ngang = đổi thời gian. MỌI SỬA backup trước.
// ---------------------------------------------------------------------------

export function timelineKeyframes() {
  const clip = S.currentProcClip;
  if (!clip) return { ok: false, reason: 'Chưa chọn clip — chọn 1 clip trong thư viện (81 clip procedural) để xem timeline.', keyframes: [] };
  const kfs = [];
  for (const t of clip.tracks || []) {
    for (let i = 0; i < t.times.length; i++) {
      kfs.push({ bone: t.bone, axis: t.axis, unit: t.unit || 'deg', time: t.times[i], value: t.values[i], track: t });
    }
  }
  kfs.sort((a, b) => a.time - b.time || (a.bone < b.bone ? -1 : 1));
  return { ok: true, clip: clip.id, name: clip.name, duration: clip.duration, count: kfs.length, keyframes: kfs };
}

// Kéo keyframe: đổi thời gian của 1 key trong 1 track. Backup trước, sắp
// xếp lại times/values theo thời gian, kẹp trong [0, duration].
export function moveKeyframe(bone, axis, index, newTime) {
  const clip = S.currentProcClip;
  if (!clip) return { ok: false, reason: 'Chưa chọn clip.' };
  const track = (clip.tracks || []).find((t) => t.bone === bone && t.axis === axis);
  if (!track || index < 0 || index >= track.times.length) {
    return { ok: false, reason: `Không tìm thấy keyframe ${bone}/${axis}#${index}.` };
  }
  const bk = backupBefore(`move-keyframe ${bone}/${axis}#${index} -> ${fmt(newTime, 2)}s`);
  if (!bk.ok) return { ok: false, reason: 'Backup thất bại — không sửa keyframe.' };
  const t = Math.min(Math.max(Number(newTime) || 0, 0), clip.duration);
  const oldTime = track.times[index];
  track.times[index] = t;
  // Sắp xếp lại cặp (time, value) theo thời gian.
  const pairs = track.times.map((tt, i) => ({ tt, vv: track.values[i] }));
  pairs.sort((a, b) => a.tt - b.tt);
  track.times = pairs.map((p) => p.tt);
  track.values = pairs.map((p) => p.vv);
  S.clipEdits.push({ type: 'move-keyframe', bone, axis, index, oldTime, newTime: t, backupVia: bk.via, at: new Date().toISOString() });
  renderTimeline();
  renderGraph();
  return { ok: true, bone, axis, oldTime, newTime: t, backupVia: bk.via };
}

// Vẽ graph editor: curve rotation của (graphBone, graphAxis) lên canvas.
// Trả về dữ liệu điểm để UI/tests dùng lại; canvas chỉ vẽ khi đã mount.
export function graphCurveData(bone = S.graphBone, axis = S.graphAxis) {
  const clip = S.currentProcClip;
  if (!clip) return { ok: false, reason: 'Chưa chọn clip.', points: [] };
  const track = (clip.tracks || []).find((t) => t.bone === bone && t.axis === axis);
  if (!track) {
    return { ok: false, reason: `Clip "${clip.name}" không có track ${bone}/${axis} (track có sẵn: ${(clip.tracks || []).map((t) => t.bone + '/' + t.axis).join(', ') || 'không có'}).`, points: [] };
  }
  return { ok: true, bone, axis, unit: track.unit || 'deg', duration: clip.duration, points: track.times.map((t, i) => ({ time: t, value: track.values[i], index: i })) };
}

function drawGraph() {
  const cv = document.getElementById('mu-graph-canvas');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, W, H);
  const data = graphCurveData();
  const sel = document.getElementById('mu-graph-bone');
  if (sel && !data.ok) {
    ctx.fillStyle = '#f87171'; ctx.font = '12px sans-serif';
    ctx.fillText(data.reason || 'Chưa có dữ liệu graph.', 10, 20);
    return;
  }
  const pts = data.points;
  const dur = data.duration || 1;
  const vals = pts.map((p) => p.value);
  const vMin = Math.min(...vals, 0), vMax = Math.max(...vals, 0);
  const span = (vMax - vMin) || 1;
  const X = (t) => 30 + (t / dur) * (W - 40);
  const Y = (v) => H - 20 - ((v - vMin) / span) * (H - 40);
  // Lưới + trục 0.
  ctx.strokeStyle = '#374151'; ctx.beginPath();
  ctx.moveTo(30, Y(0)); ctx.lineTo(W - 10, Y(0)); ctx.stroke();
  ctx.fillStyle = '#9ca3af'; ctx.font = '11px sans-serif';
  ctx.fillText(`${fmt(vMax, 0)}°`, 4, Y(vMax) + 4);
  ctx.fillText(`${fmt(vMin, 0)}°`, 4, Y(vMin) + 4);
  ctx.fillText(`0s`, 30, H - 5);
  ctx.fillText(`${fmt(dur, 1)}s`, W - 34, H - 5);
  // Curve.
  ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2; ctx.beginPath();
  pts.forEach((p, i) => { if (i === 0) ctx.moveTo(X(p.time), Y(p.value)); else ctx.lineTo(X(p.time), Y(p.value)); });
  ctx.stroke();
  // Keyframe: chấm tròn, kéo được (pointer events gắn ở renderGraph).
  ctx.fillStyle = '#fbbf24';
  for (const p of pts) {
    ctx.beginPath(); ctx.arc(X(p.time), Y(p.value), 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#111827'; ctx.stroke();
  }
  ctx.fillStyle = '#e5e7eb'; ctx.font = '12px sans-serif';
  ctx.fillText(`${data.bone} / ${data.axis} — ${data.unit} — ${pts.length} key`, 30, 16);
}

// ---------------------------------------------------------------------------
// Layers + State Machine (14 trạng thái, crossfade có ghi thời gian blend)
// ---------------------------------------------------------------------------

export function transitionTo(stateId, opts = {}) {
  const st = RIG_STATES.find((s) => s.id === stateId);
  if (!st) return { ok: false, reason: `Không có trạng thái "${stateId}" (14 trạng thái: ${RIG_STATES.map((s) => s.id).join(', ')}).` };
  const blendSec = opts.blendSec != null ? Number(opts.blendSec) : S.sm.blendSec;
  const from = S.sm.current;
  const rec = { from, to: stateId, blendSec, at: new Date().toISOString(), clip: null, clipNote: null };
  S.sm.current = stateId;
  S.sm.last = rec;
  S.sm.history.push(rec);
  if (S.sm.history.length > 50) S.sm.history.shift();
  if (st.kind) {
    const clip = findClipByKind(st.kind);
    if (clip) {
      rec.clip = clip.id;
      rec.clipNote = `Phát clip procedural "${clip.name}" (${clip.duration}s).`;
      // Phát không đồng bộ (cần mixer); lỗi phát không chặn chuyển trạng thái.
      // Crossfade thật: blendSec của state machine đưa vào playProceduralClip
      // (action cũ fadeOut, action mới fadeIn).
      selectClip(clip.id);
      playProceduralClip(S.currentProcClip, { speed: 1, loop: true, blendSec }).catch(() => {});
    } else {
      rec.clipNote = `Kind "${st.kind}" không có clip nào trong thư viện — chuyển trạng thái chỉ đổi tên, không phát animation.`;
    }
  } else {
    rec.clipNote = 'Thư viện 81 clip procedural CHƯA CÓ clip cho trạng thái này — chuyển trạng thái chỉ đổi tên, không phát animation (không bịa clip).';
  }
  renderStateMachine();
  return { ok: true, ...rec, note: `Crossfade ${fmt(blendSec, 2)}s: ${from} → ${stateId}.` };
}

export function setBlendSec(sec) {
  const v = Math.min(Math.max(Number(sec) || 0.25, 0), 2);
  S.sm.blendSec = v;
  renderStateMachine();
  return { ok: true, blendSec: v };
}

export function stateMachineStatus() {
  return {
    current: S.sm.current, blendSec: S.sm.blendSec,
    last: S.sm.last,
    history: [...S.sm.history].slice(-10),
    states: RIG_STATES.map((s) => ({ ...s, hasClip: !!s.kind && !!findClipByKind(s.kind) })),
  };
}

// ---------------------------------------------------------------------------
// Repair checks — ĐO THẬT từ clip đang phát trên model đã load.
// Không có model/clip -> báo "chưa đo được" + hiện lỗi đã biết Hòa Thượng 3.
// Nút "Sửa" chỉ áp dụng sau khi user bấm và đã backup.
// ---------------------------------------------------------------------------

// Lấy world position của 1 bone theo tên (từ scene, qua matrixWorld).
function boneWorldPos(scene, name) {
  let found = null;
  scene.traverse((o) => { if (!found && o && o.isBone && o.name === name) found = o; });
  if (!found || !found.matrixWorld?.elements) return null;
  const e = found.matrixWorld.elements;
  return [e[12], e[13], e[14]];
}

// Lấy góc xoay (quaternion -> góc lệch so với identity) của 1 bone.
function boneQuatAngle(scene, name) {
  let found = null;
  scene.traverse((o) => { if (!found && o && o.isBone && o.name === name) found = o; });
  if (!found || !found.matrixWorld?.elements) return null;
  const e = found.matrixWorld.elements;
  // Rotation matrix 3x3 -> trace -> angle.
  const tr = e[0] + e[5] + e[10];
  const cos = Math.min(1, Math.max(-1, (tr - 1) / 2));
  return (Math.acos(cos) * 180) / Math.PI;
}

function pickBoneNames(scene, candidates) {
  const names = new Set();
  scene.traverse((o) => { if (o && o.isBone) names.add(o.name); });
  for (const c of candidates) if (names.has(c)) return c;
  return null;
}

// Chạy 4 kiểm tra trên clip THREE đang gắn ở mixer (mặc định: clip hiện tại
// của host). Sample từng frame: mixer.setTime(t) rồi đọc world pos.
// Trả về bảng số đo + frame lỗi + đề xuất sửa. Không bịa tỉ lệ pass.
export async function runRepairChecks(opts = {}) {
  const scene = hostScene();
  const mixer = hostMixer();
  const fps = Number(opts.fps) || 30;
  if (!scene || !mixer) {
    S.repair = { ok: false, measured: false, reason: 'Chưa có scene/mixer từ MeshyUltra — chưa đo được. Xem panel "Lỗi đã biết — Hòa Thượng 3" bên dưới (dữ liệu từ BAO_CAO.md).' };
    renderRepair();
    return S.repair;
  }
  // Clip đang chạy trên mixer: lấy từ host state, hoặc clip procedural đã chọn.
  const st = getHostState();
  let threeClip = st?.clip || st?.currentClip || null;
  if (!threeClip && S.currentProcClip) {
    // Dựng THREE clip từ dữ liệu procedural rồi gắn tạm vào mixer để đo.
    const played = await playProceduralClip(S.currentProcClip, { speed: 1, loop: false });
    if (!played.ok) {
      S.repair = { ok: false, measured: false, reason: `Không dựng được clip để đo: ${played.reason}` };
      renderRepair();
      return S.repair;
    }
    threeClip = mixer._actions?.[0]?._clip || null;
  }
  if (!threeClip || !threeClip.duration) {
    S.repair = { ok: false, measured: false, reason: 'Mixer chưa có clip nào (host chưa phát clip, và chưa chọn clip procedural).' };
    renderRepair();
    return S.repair;
  }
  const duration = threeClip.duration;
  const frames = Math.max(2, Math.round(duration * fps));
  const footL = pickBoneNames(scene, ['mixamorig:LeftFoot', 'LeftFoot']);
  const footR = pickBoneNames(scene, ['mixamorig:RightFoot', 'RightFoot']);
  const handL = pickBoneNames(scene, ['mixamorig:LeftHand', 'LeftHand']);
  const handR = pickBoneNames(scene, ['mixamorig:RightHand', 'RightHand']);
  const spine = pickBoneNames(scene, ['mixamorig:Spine', 'mixamorig:Spine2', 'Spine']);
  const chest = pickBoneNames(scene, ['mixamorig:Spine2', 'mixamorig:Spine', 'Chest']);
  const head = pickBoneNames(scene, ['mixamorig:Head', 'Head']);
  if (!footL || !footR) {
    S.repair = { ok: false, measured: false, reason: 'Không tìm thấy xương bàn chân (LeftFoot/RightFoot) trong model — chưa đo được foot sliding / ground penetration.' };
    renderRepair();
    return S.repair;
  }
  const T = REPAIR_THRESHOLDS;
  const rows = { slide: [], ground: [], handBody: [], jitter: [] };
  let minFootY = Infinity, maxSlide = 0, minHandBody = Infinity, maxJitter = 0;
  let prev = null; // {footL:[x,y,z], footR, handL, handR, quatAngles:{}}
  let firstPose = null, lastPose = null; // pose world đầu/cuối clip (loop seam)
  const bonesForJitter = [footL, footR, handL, handR, spine, head].filter(Boolean);
  for (let f = 0; f <= frames; f++) {
    const t = (f / frames) * duration;
    try { mixer.setTime(t); } catch (e) { break; }
    scene.updateMatrixWorld(true);
    const cur = {};
    for (const [key, name] of [['footL', footL], ['footR', footR], ['handL', handL], ['handR', handR], ['spine', spine], ['chest', chest]]) {
      if (name) cur[key] = boneWorldPos(scene, name);
    }
    // --- Ground penetration + foot sliding ---
    for (const key of ['footL', 'footR']) {
      const p = cur[key];
      if (!p) continue;
      if (p[1] < minFootY) minFootY = p[1];
      if (p[1] < T.groundPenM) rows.ground.push({ frame: f, time: +t.toFixed(3), foot: key, y: +p[1].toFixed(4) });
      if (prev?.[key] && p[1] < T.contactYM && prev[key][1] < T.contactYM) {
        const slide = Math.hypot(p[0] - prev[key][0], p[2] - prev[key][2]);
        if (slide > maxSlide) maxSlide = slide;
        if (slide > T.slidePerFrameM) rows.slide.push({ frame: f, time: +t.toFixed(3), foot: key, slideM: +slide.toFixed(4) });
      }
    }
    // --- Hand-body penetration: khoảng cách tay -> đoạn thân spine->chest ---
    if (spine && chest && cur.spine && cur.chest) {
      const a = cur.spine, b = cur.chest;
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ab2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
      for (const key of ['handL', 'handR']) {
        const p = cur[key];
        if (!p) continue;
        const u = Math.min(1, Math.max(0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / ab2));
        const q = [a[0] + ab[0] * u, a[1] + ab[1] * u, a[2] + ab[2] * u];
        const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (d < minHandBody) minHandBody = d;
        if (d < T.handBodyM) rows.handBody.push({ frame: f, time: +t.toFixed(3), hand: key, distM: +d.toFixed(4) });
      }
    }
    // --- Jitter: góc xoay world thay đổi giữa 2 frame ---
    if (prev) {
      for (const name of bonesForJitter) {
        const ang = boneQuatAngle(scene, name);
        const pa = prev.quat?.[name];
        if (ang === null || pa === undefined) continue;
        const dj = Math.abs(ang - pa);
        if (dj > maxJitter) maxJitter = dj;
        if (dj > T.jitterDegPerFrame) rows.jitter.push({ frame: f, time: +t.toFixed(3), bone: name, deltaDeg: +dj.toFixed(2) });
      }
    }
    const quat = {};
    for (const name of bonesForJitter) { const a = boneQuatAngle(scene, name); if (a !== null) quat[name] = a; }
    prev = { ...cur, quat };
    // Giữ pose đầu/cuối để đo loop seam (vòng lặp khựng).
    if (f === 0) firstPose = { ...cur };
    if (f === frames) lastPose = { ...cur };
  }
  // --- Loop seam: tư thế cuối clip khác đầu clip bao nhiêu (clip loop mà
  // lệch thì phát lặp bị khựng). Đo thật từ pose world đầu/cuối.
  let loopSeam = null;
  if (firstPose && lastPose) {
    loopSeam = maxPoseDelta(firstPose, lastPose);
  }
  const total = frames + 1;
  const pct = (n) => +(100 * n / total).toFixed(1);
  S.repair = {
    ok: true, measured: true,
    clip: threeClip.name || '(không tên)', duration: +duration.toFixed(3), fps, frames: total,
    thresholds: { ...T },
    summary: [
      { check: 'Foot sliding (trượt chân khi tiếp đất)', frames: rows.slide.length, pct: pct(rows.slide.length), worst: maxSlide ? +maxSlide.toFixed(4) + ' m/frame' : '0 m/frame', unit: 'm/frame', status: rows.slide.length ? 'FAIL' : 'PASS' },
      { check: 'Ground penetration (chân dưới y=0)', frames: rows.ground.length, pct: pct(rows.ground.length), worst: minFootY !== Infinity ? +minFootY.toFixed(4) + ' m (thấp nhất)' : '—', unit: 'm', status: rows.ground.length ? 'FAIL' : 'PASS' },
      { check: 'Hand-body penetration (tay chạm/xuyên thân)', frames: rows.handBody.length, pct: pct(rows.handBody.length), worst: minHandBody !== Infinity ? +minHandBody.toFixed(4) + ' m (gần nhất)' : '—', unit: 'm', status: rows.handBody.length ? 'FAIL' : 'PASS' },
      { check: 'Jitter (nhảy rotation giữa frame)', frames: rows.jitter.length, pct: pct(rows.jitter.length), worst: +maxJitter.toFixed(2) + '°/frame', unit: '°/frame', status: rows.jitter.length ? 'FAIL' : 'PASS' },
      { check: 'Loop seam (tư thế cuối khác đầu — phát lặp khựng)', frames: loopSeam && loopSeam.maxPosDeltaM > REPAIR_THRESHOLDS.loopSeamM ? 1 : 0, pct: 0, worst: loopSeam ? `${loopSeam.maxPosDeltaM} m @ ${loopSeam.worstBone || '—'}` : '—', unit: 'm', status: loopSeam && loopSeam.maxPosDeltaM > REPAIR_THRESHOLDS.loopSeamM ? 'FAIL' : 'PASS' },
    ],
    loopSeam,
    badFrames: rows,
    suggestions: [
      rows.slide.length ? `Foot sliding ${rows.slide.length} frame (tệ nhất ${fmt(maxSlide, 4)} m/frame): khóa chân tiếp đất (foot lock) hoặc giảm tốc độ root — nút "Sửa" bên dưới chỉ sửa trên clip procedural đang chọn.` : null,
      rows.ground.length ? `Chân chìm dưới đất ${rows.ground.length} frame (thấp nhất ${fmt(minFootY, 4)} m): nâng hips/root ở các frame lỗi.` : null,
      rows.handBody.length ? `Tay chạm thân ${rows.handBody.length} frame (gần nhất ${fmt(minHandBody, 4)} m): đẩy tay ra ngoài thân ở các frame lỗi — xem thêm lỗi đã biết Hòa Thượng 3 (tay chạm thân 11–17%).` : null,
      rows.jitter.length ? `Jitter ${rows.jitter.length} frame (tệ nhất ${fmt(maxJitter, 2)}°/frame): làm mịn (smooth) track rotation.` : null,
      loopSeam && loopSeam.maxPosDeltaM > REPAIR_THRESHOLDS.loopSeamM ? `Loop seam: tư thế cuối lệch đầu ${loopSeam.maxPosDeltaM} m @ ${loopSeam.worstBone || '—'} (> ${REPAIR_THRESHOLDS.loopSeamM} m) — clip loop sẽ khựng ở mối nối; blend đầu/cuối về Idle (xem Text-to-Animation gộp) hoặc sửa key cuối khớp key đầu.` : null,
    ].filter(Boolean),
  };
  renderRepair();
  return S.repair;
}

// Nút "Sửa": chỉ áp dụng sau khi user bấm + đã backup. Chỉ sửa được trên
// CLIP PROCEDURAL đang chọn (dữ liệu track {times, values}) — clip import
// từ host không sửa trực tiếp được, báo rõ.
export function applyRepairFix(kind) {
  const clip = S.currentProcClip;
  if (!clip) return { ok: false, reason: 'Chưa chọn clip procedural — nút "Sửa" chỉ sửa clip procedural đang chọn, không sửa clip import từ host.' };
  const bk = backupBefore(`repair-fix ${kind} on ${clip.id}`);
  if (!bk.ok) return { ok: false, reason: 'Backup thất bại — không sửa.' };
  let changed = 0;
  if (kind === 'smooth-jitter') {
    // Làm mịn moving-average (cửa sổ 3) trên mọi track xoay.
    for (const t of clip.tracks || []) {
      if (t.unit === 'm') continue;
      const v = t.values;
      const sm = v.map((_, i) => (v[Math.max(0, i - 1)] + v[i] + v[Math.min(v.length - 1, i + 1)]) / 3);
      trackValuesChanged(t, sm);
      changed += v.length;
    }
  } else if (kind === 'clamp-ground') {
    // Nâng hips bob: mọi giá trị y âm của track hips -> 0 (chân không chìm).
    for (const t of clip.tracks || []) {
      if (t.bone !== 'hips' || t.unit !== 'm') continue;
      const v = t.values.map((x) => Math.max(0, x));
      changed += v.filter((x, i) => x !== t.values[i]).length;
      t.values = v;
    }
  } else {
    return { ok: false, reason: `Chưa có cách sửa "${kind}" — chỉ có smooth-jitter (làm mịn rotation) và clamp-ground (nâng hips bob).` };
  }
  S.clipEdits.push({ type: `repair-fix:${kind}`, clip: clip.id, changed, backupVia: bk.via, at: new Date().toISOString() });
  renderTimeline();
  renderGraph();
  return { ok: true, kind, changed, backupVia: bk.via, note: 'Đã sửa trên clip procedural đang chọn — chạy lại "Kiểm tra repair" để đo lại số thật.' };
}

function trackValuesChanged(t, sm) { t.values = sm; }

// ---------------------------------------------------------------------------
// UI — render vào mount point. Đội A (tools/meshy.html) gọi
//   MeshyUltraRig.init('#mu-rig-panel')   (hoặc để mặc định: tự tạo section
//   cuối <main>, hoặc append vào body nếu không tìm thấy mount).
// Mọi id đều prefix "mu-rig-" (kể cả #mu-rig-timeline — trước đây là
// #mu-timeline, TRÙNG id với input slider timeline của trang chính
// (tools/meshy.html) nên getElementById('mu-timeline') trả về div này
// (đứng trước input trong DOM), slider kẹt value=0 khi phát clip.
// Sửa 2026-12-06: đổi thành #mu-rig-timeline; #mu-graph-canvas giữ nguyên
// (không trùng id nào của trang). Không tự tạo viewport/loader.
// ---------------------------------------------------------------------------

const CSS = `
.mu-rig{font:14px/1.5 system-ui,sans-serif;color:#e5e7eb;background:#111827;border:1px solid #374151;border-radius:10px;padding:14px;margin:12px 0;max-width:1100px}
.mu-rig h2{font-size:18px;margin:0 0 4px}.mu-rig h3{font-size:15px;margin:16px 0 6px;color:#fbbf24}
.mu-rig .mu-note{font-size:12px;color:#9ca3af}.mu-rig .mu-warn{font-size:12px;color:#fbbf24}
.mu-rig .mu-bad{color:#f87171}.mu-rig .mu-ok{color:#4ade80}
.mu-rig label{display:block;margin:6px 0 2px;font-size:13px;color:#d1d5db}
.mu-rig select,.mu-rig input[type=text],.mu-rig input[type=number]{background:#1f2937;color:#e5e7eb;border:1px solid #4b5563;border-radius:6px;padding:6px 8px;max-width:100%}
.mu-rig input[type=range]{width:220px;vertical-align:middle}
.mu-rig button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 12px;margin:4px 4px 4px 0;cursor:pointer}
.mu-rig button:disabled{opacity:.45;cursor:default}
.mu-rig button.mu-ghost{background:#374151}
.mu-rig table{border-collapse:collapse;width:100%;font-size:12.5px;margin:6px 0}
.mu-rig th,.mu-rig td{border:1px solid #374151;padding:4px 6px;text-align:left;vertical-align:top}
.mu-rig th{background:#1f2937;color:#fbbf24}
.mu-rig .mu-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 18px}
@media(max-width:700px){.mu-rig .mu-grid{grid-template-columns:1fr}}
.mu-rig .mu-scroll{max-height:260px;overflow:auto}
.mu-rig .mu-state-on{background:#065f46;color:#a7f3d0;border-radius:4px;padding:1px 6px}
.mu-rig canvas{width:100%;background:#111827;border:1px solid #374151;border-radius:6px}
`;

function mountRoot(mount) {
  if (typeof mount === 'string') {
    const found = document.querySelector(mount);
    if (found) return found;
  }
  if (mount instanceof Element) return mount;
  const main = document.querySelector('main') || document.body;
  const sec = el('section', 'mu-rig');
  sec.id = 'mu-rig-panel';
  main.appendChild(sec);
  return sec;
}

function sectionShell(root, id, title, note) {
  const sec = el('section');
  sec.id = id;
  const h = el('h3', null, title);
  sec.appendChild(h);
  if (note) sec.appendChild(el('p', 'mu-note', note));
  root.appendChild(sec);
  return sec;
}

function renderRigSection() {
  const sec = document.getElementById('mu-rig-sec-rig');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '1. Rig — loại rig & skeleton template'));
  sec.appendChild(el('p', 'mu-note', 'Smart Rig (Beta): CHỈ XUẤT GLB, KHÔNG dùng animation library. Template chỉ đổi cách map tên xương — số xương thật luôn đo từ model đã load.'));
  const grid = el('div', 'mu-grid');
  const left = el('div');
  left.appendChild(el('label', null, 'Loại rig'));
  const rigSel = el('select'); rigSel.id = 'mu-rig-type-panel'; // đổi id 2026-12-06: trùng với select tĩnh #mu-rig-type ở Phase 3 trong tools/meshy.html — panel Rig dùng id riêng, handler Phase 3 giữ nguyên id tĩnh.
  for (const t of RIG_TYPES) {
    const o = el('option', null, `${t.label} — ${t.note}`);
    o.value = t.id; if (t.id === S.rigType) o.selected = true;
    rigSel.appendChild(o);
  }
  rigSel.onchange = () => setRigType(rigSel.value);
  left.appendChild(rigSel);
  left.appendChild(el('label', null, 'Skeleton template'));
  const tplSel = el('select'); tplSel.id = 'mu-rig-template';
  for (const t of SKELETON_TEMPLATES) {
    const o = el('option', null, `${t.label} — ${t.note}`);
    o.value = t.id; if (t.id === S.template) o.selected = true;
    tplSel.appendChild(o);
  }
  tplSel.onchange = () => setTemplate(tplSel.value);
  left.appendChild(tplSel);
  const scanBtn = el('button', null, 'Quét xương thật từ model đã load');
  scanBtn.onclick = () => { const r = scanBones(); renderBoneList(); alert(r.ok ? `Đã quét: ${r.count} xương.` : r.reason); };
  left.appendChild(el('br')); left.appendChild(scanBtn);
  const rigOut = el('p', 'mu-note'); rigOut.id = 'mu-rig-apply-out';
  rigOut.textContent = 'Model chưa có xương? Bấm "Rig mesh chưa có xương" — đặt xương theo tỉ lệ đo được + paint weight (tối đa 4 xương/đỉnh, tách trái/phải, đầu rigid) + bind skeleton thật trong scene. Chỉ rig khi model chưa có xương.';
  left.appendChild(rigOut);
  const applyBtn = el('button', null, '🦴 Rig mesh chưa có xương (đặt xương + paint weight + bind thật)');
  applyBtn.onclick = async () => {
    applyBtn.disabled = true; applyBtn.textContent = 'Đang rig…';
    const r = await applyAutoRigToScene({ rigType: S.rigType });
    applyBtn.disabled = false; applyBtn.textContent = '🦴 Rig mesh chưa có xương (đặt xương + paint weight + bind thật)';
    if (!r.ok) { rigOut.textContent = '❌ ' + (r.reason || 'Rig thất bại.'); alert(r.reason || 'Rig thất bại.'); return; }
    rigOut.textContent = `✓ Đã rig thật (${r.rigType}): ${r.bones} xương (skinned ${r.skinnedBones}) · ${r.meshesSkinned} mesh · quét lại ${r.scannedBones} xương · weight: ${r.weights.verts} đỉnh, 0-weight ${r.weights.zeroWeight} (${r.weights.zeroWeightPct}%), tối đa ${r.weights.maxInfluence} xương/đỉnh · HT3: ${(r.ht3 || []).join(' | ') || '—'} · backup: ${r.backupVia}.`;
    renderBoneList(); renderWeightSection();
  };
  left.appendChild(applyBtn);
  const rollbackBtn = el('button', 'mu-ghost', 'Hoàn tác rig vừa áp (trả mesh gốc)');
  rollbackBtn.onclick = () => { const r = rollbackAutoRig(); alert(r.ok ? r.note : r.reason); renderBoneList(); };
  left.appendChild(rollbackBtn);
  left.appendChild(el('p', 'mu-note', `Quy tắc rig HT3: ${HT3_RIG_RULES.rulesFileReady ? 'đã áp file RIG-HOATHUONG3-RULES.md.' : 'file RIG-HOATHUONG3-RULES.md CHƯA có — đang dùng số đo đã biết: chibi 2,41 đầu, Hips y=0,663 m, vai 0,476 m, khuỷu 43,4%, đầu rigid, chân y=0.'}`));
  const map = templateBoneMap();
  left.appendChild(el('p', 'mu-note', `Template "${S.template}": map được ${Object.keys(map.map).length - map.unmapped.length}/${Object.keys(map.map).length} xương đã quét${map.unmapped.length ? ` — chưa map: ${map.unmapped.slice(0, 5).join(', ')}${map.unmapped.length > 5 ? '…' : ''}` : ''}.`));
  grid.appendChild(left);
  const right = el('div');
  right.id = 'mu-rig-smart';
  if (S.rigType === 'smart') {
    const sr = S.smartRig;
    right.appendChild(el('p', 'mu-warn', 'Smart Rig (Beta) — chỉ xuất GLB, không dùng animation library.'));
    if (sr?.ok) {
      right.appendChild(el('p', null, `Phân loại: ${sr.classification?.type || '?'} — ${sr.classification?.reason || ''}`));
      right.appendChild(el('p', null, `Skeleton Beta: ${sr.jointCount} khớp (${sr.joints.map((j) => j.name).join(', ')}).`));
      for (const w of sr.warnings || []) right.appendChild(el('p', 'mu-warn', '⚠ ' + w));
    } else {
      right.appendChild(el('p', 'mu-bad', sr?.reason || 'Chưa phân tích được — load model rồi chọn lại Smart Rig.'));
    }
  } else {
    right.appendChild(el('p', 'mu-note', 'Chọn "Smart Rig (Beta)" để phân tích sinh vật nhiều chi / hình lạ từ mesh đã load (tái dùng js/meshy-smartrig.js).'));
  }
  grid.appendChild(right);
  sec.appendChild(grid);
  const boneWrap = el('div'); boneWrap.id = 'mu-rig-bones';
  sec.appendChild(boneWrap);
  renderBoneList();
}

// Mục "Case học rig" — bảng so sánh 4 file Meshy thật + nạp thử + áp quy tắc.
function renderCaseSection() {
  const sec = document.getElementById('mu-rig-sec-cases');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, 'Case học rig — 4 file Meshy thật'));
  sec.appendChild(el('p', 'mu-note', 'File mẫu (.glb) chỉ chạy LOCAL — KHÔNG đẩy GitHub, không đi kèm bản text-only trên Pages. Nút "Nạp thử" tải file từ assets/ local; trên Pages sẽ báo lỗi kèm hướng dẫn. Nguồn số đo: CASES-4-COMPARE.md + CASES-4-COMPARE.json (đo thật 2026-12-07, [4CASE-ĐO]).'));
  sec.appendChild(el('p', 'mu-note', 'Định nghĩa khuỷu % (M1): GIẢI PHẪU = Arm→ForeArm / (Arm→ForeArm + ForeArm→Hand). Số kiểu HT3 cũ chỉ còn giá trị đối chiếu (HT4: 77,3%/79,2% là SAI). Góc rest = góc gập (180° − góc trong). Retarget bắt buộc delta-from-rest theo từng file (C8) — rest pose khác nhau rất xa.'));
  sec.appendChild(el('p', 'mu-note', 'Quy tắc chung (C1–C10): giữ nguyên tên + thứ tự joints (kể cả Bone_0xx); xóa xương lạ phải đếm weight trước (chỉ headfront/*4/*_End chết thật); giữ xương lá, không paint weight; cổng weight tổng=1,0, 0 verts 0-weight, max 4 xương/vert; BVH = GLB − 3 lá, cùng thứ tự; mesh triangle soup — weld trước khi đo topology; đầu cứng khác nhau rất xa giữa các case (LHX chỉ 3 verts, HT4 775) — đo rồi mới sửa.'));
  sec.appendChild(el('p', 'mu-warn', 'Chưa đo (§6): seam vòng lặp, toe contact, trượt chân, góc khớp max, H.palm_rest, điểm test rigclaude — cần vòng sampling animation, không bịa số.'));
  const tbl = el('table');
  tbl.innerHTML = '<tr><th>Case</th><th>File</th><th>Joints</th><th>Mesh</th><th>Clips / Keys</th><th>Khuỷu giải phẫu T/P</th><th>Gập sẵn ở rest</th><th>Đầu cứng</th><th>Quy tắc chính</th><th></th></tr>';
  for (const c of Object.values(RIG_CASES)) {
    const tr = document.createElement('tr');
    const extra = c.extraFile ? `<br><small>Bản tay không: ${esc(c.extraFile.name)} (${c.extraFile.bytes.toLocaleString('vi-VN')} B, ${c.extraFile.clips} clip, ${c.extraFile.keys.toLocaleString('vi-VN')} keys)</small>` : '';
    const sword = c.sword ? `<br><small>Kiếm: ${c.sword.verts.toLocaleString('vi-VN')} verts, skin w=1,0 → RightHand</small>` : '';
    tr.innerHTML = `<td><strong>${esc(c.name)}</strong></td><td>${esc(c.file)}${extra}${sword}</td><td>${c.bones} (${c.nodes} nodes)</td><td>${c.verts.toLocaleString('vi-VN')} v / ${c.tris.toLocaleString('vi-VN')} tri</td><td>${c.clips} clip / ${c.keys.toLocaleString('vi-VN')} keys</td><td>${c.elbowAnat.L}% / ${c.elbowAnat.R}%</td><td>${c.elbowRest.L}° / ${c.elbowRest.R}° khuỷu · ${c.kneeRest.L}° / ${c.kneeRest.R}° gối</td><td>${c.rigidHead} verts w=1,0</td><td>${c.notes.map(esc).join('<br>')}</td>`;
    const td = document.createElement('td');
    const loadBtn = el('button', 'mu-ghost', 'Nạp thử');
    loadBtn.title = 'Tải GLB case vào viewport (chỉ chạy local)';
    loadBtn.onclick = async () => {
      loadBtn.disabled = true; loadBtn.textContent = 'Đang tải…';
      try {
        const ultra = await import('./meshy-ultra.js');
        const r = await ultra.loadRigCase(c.id);
        caseOut.innerHTML = r.ok
          ? esc(`✓ Đã nạp case ${c.name} (${r.state ? `${r.state.clipNames.length} clip · ${r.state.boneCount} xương` : 'xem viewport'}).`)
          : esc(`❌ Không nạp được case ${c.name}: ${r.reason || 'fetch_error'} — file case chỉ chạy local (assets/meshy-case-*/), không đi kèm bản text-only trên Pages.`);
        if (r.ok) renderBoneList();
      } catch (e) {
        caseOut.innerHTML = esc(`❌ Không nạp được case ${c.name}: ${e.message} — file case chỉ chạy local.`);
      }
      loadBtn.disabled = false; loadBtn.textContent = 'Nạp thử';
    };
    const applyBtn = el('button', null, 'Áp quy tắc');
    applyBtn.title = 'Chưa có xương: rig thật với quy tắc case. Đã có xương: kiểm tra quy tắc case trên model đang nạp.';
    applyBtn.onclick = async () => {
      const scanned = scanBones();
      if (scanned.count === 0) {
        applyBtn.disabled = true; applyBtn.textContent = 'Đang rig…';
        const r = await applyAutoRigToScene({ rigType: S.rigType, caseId: c.id });
        applyBtn.disabled = false; applyBtn.textContent = 'Áp quy tắc';
        if (!r.ok) { caseOut.innerHTML = esc('❌ ' + (r.reason || 'Rig thất bại.')); return; }
        const propLine = r.propKept ? (r.propKept.kept ? ` · prop ${r.propKept.name}: ${r.propKept.mode}${r.propKept.detail ? ` (${r.propKept.detail})` : ''}` : ` · prop: ${r.propKept.reason}`) : '';
        const pendLine = (r.casePending || []).length ? ` · Chờ đo: ${(r.casePending || []).join(' ')}` : '';
        caseOut.innerHTML = esc(`✓ Đã rig theo quy tắc ${c.name}: ${r.bones} xương · ${(r.ht3 || []).join(' | ') || '—'}${propLine}${pendLine} · xương ngón: ${r.fingerBones}.`);
        renderBoneList(); renderWeightSection();
        return;
      }
      const v = verifyCaseRules(c.id);
      const lines = (v.checks || []).map((k) => `${k.status === 'pass' ? '✓' : k.status === 'fail' ? '❌' : '…'} ${k.label}: ${k.detail}`);
      caseOut.innerHTML = esc(`Kiểm tra quy tắc ${c.name} trên model đang nạp (${scanned.count} xương):`) + '<br>' + lines.map(esc).join('<br>');
    };
    td.appendChild(loadBtn);
    td.appendChild(applyBtn);
    tr.appendChild(td);
    tbl.appendChild(tr);
  }
  const sc = el('div', 'mu-scroll'); sc.appendChild(tbl);
  sec.appendChild(sc);
  const thumbs = el('div', 'mu-row');
  for (const c of Object.values(RIG_CASES)) {
    const fig = document.createElement('figure');
    fig.style.margin = '0';
    fig.style.maxWidth = '160px';
    const img = document.createElement('img');
    img.src = c.preview;
    img.alt = `Xem trước ${c.name}`;
    img.style.maxWidth = '100%';
    img.style.borderRadius = '8px';
    fig.appendChild(img);
    fig.appendChild(el('figcaption', null, c.name));
    thumbs.appendChild(fig);
  }
  sec.appendChild(thumbs);
  const caseOut = el('div', 'mu-note');
  caseOut.id = 'mu-rig-case-out';
  caseOut.textContent = 'Nạp thử 1 case rồi bấm "Áp quy tắc": nếu model chưa có xương thì rig thật theo quy tắc case; nếu đã có xương thì kiểm tra quy tắc trên model đang nạp (đo runtime).';
  sec.appendChild(caseOut);
}

function renderBoneList() {
  const wrap = document.getElementById('mu-rig-bones');
  if (!wrap) return;
  wrap.innerHTML = '';
  wrap.appendChild(el('h3', null, `Danh sách xương — đo thật từ model (${S.bones.length} xương)`));
  if (!S.bones.length) {
    wrap.appendChild(el('p', 'mu-note', 'Chưa quét được xương nào — load model ở trang chính rồi bấm "Quét xương thật". Tên + số lượng dưới đây chỉ xuất hiện sau khi quét thật, không bịa.'));
    return;
  }
  const tbl = el('table');
  tbl.innerHTML = '<tr><th>Xương (tên thật)</th><th>Tên hiển thị</th><th>Cha</th><th>Vị trí world (m)</th><th></th></tr>';
  for (const b of S.bones) {
    const tr = document.createElement('tr');
    const disp = S.displayNames[b.name] || b.name;
    const pos = b.pos.every((v) => v !== null) ? b.pos.map((v) => fmt(v, 3)).join(', ') : 'chưa đọc được';
    tr.innerHTML = `<td>${esc(b.name)}</td><td>${esc(disp)}</td><td>${esc(b.parent || '—')}</td><td>${esc(pos)}</td>`;
    const td = document.createElement('td');
    const selBtn = el('button', 'mu-ghost', 'Chọn');
    selBtn.onclick = () => {
      S.selectedBone = b.name;
      document.getElementById('mu-rig-bone-detail').textContent =
        `Xương: ${b.name} — tên hiển thị: ${S.displayNames[b.name] || b.name} — cha: ${b.parent || '—'} — vị trí world: ${pos} — độ sâu: ${b.depth}. Đổi tên hiển thị không đụng xương gốc; đổi tên thật cần backup (nút bên dưới).`;
      const inp = document.getElementById('mu-rig-rename-input');
      if (inp) inp.value = S.displayNames[b.name] || b.name;
    };
    td.appendChild(selBtn);
    tr.appendChild(td);
    tbl.appendChild(tr);
  }
  const sc = el('div', 'mu-scroll'); sc.appendChild(tbl);
  wrap.appendChild(sc);
  const detail = el('p', 'mu-note'); detail.id = 'mu-rig-bone-detail';
  detail.textContent = 'Bấm "Chọn" ở 1 xương để xem vị trí và đổi tên hiển thị.';
  wrap.appendChild(detail);
  const inp = el('input'); inp.type = 'text'; inp.id = 'mu-rig-rename-input'; inp.placeholder = 'Tên hiển thị mới';
  wrap.appendChild(inp);
  const renameDispBtn = el('button', 'mu-ghost', 'Đổi tên hiển thị (không đụng xương gốc)');
  renameDispBtn.onclick = () => {
    if (!S.selectedBone) { alert('Chọn 1 xương trước.'); return; }
    setBoneDisplayName(S.selectedBone, inp.value);
  };
  wrap.appendChild(renameDispBtn);
  const renameRealBtn = el('button', null, 'Đổi tên xương THẬT (backup trước)');
  renameRealBtn.onclick = () => {
    if (!S.selectedBone) { alert('Chọn 1 xương trước.'); return; }
    const r = renameBoneReal(S.selectedBone, inp.value.trim());
    alert(r.ok ? `Đã đổi: ${r.old} → ${r.new} (backup: ${r.backupVia}).` : r.reason);
    renderBoneList();
  };
  wrap.appendChild(renameRealBtn);
  const wBtn = el('button', null, 'Kiểm tra weight thật');
  wBtn.onclick = () => { checkWeights(); renderWeightSection(); };
  wrap.appendChild(wBtn);
  const wDiv = el('div'); wDiv.id = 'mu-rig-weights';
  wrap.appendChild(wDiv);
  renderWeightSection();
}

function renderWeightSection() {
  const div = document.getElementById('mu-rig-weights');
  if (!div) return;
  div.innerHTML = '';
  div.appendChild(el('h3', null, '2. Weight — kiểm tra thật từ skin'));
  const w = S.weights;
  if (!w) { div.appendChild(el('p', 'mu-note', 'Bấm "Kiểm tra weight thật" — đếm đỉnh 0-weight và heatmap theo xương từ skinIndex/skinWeight của model.')); return; }
  if (!w.ok) { div.appendChild(el('p', 'mu-bad', w.reason)); return; }
  const tbl = el('table');
  tbl.innerHTML = `<tr><th>Chỉ số</th><th>Số đo thật</th></tr>
    <tr><td>SkinnedMesh đọc được</td><td>${w.meshes}</td></tr>
    <tr><td>Tổng số đỉnh</td><td>${w.totalVerts}</td></tr>
    <tr><td>Đỉnh 0-weight (tổng weight = 0)</td><td>${w.zeroWeight} (${fmt(w.zeroWeightPct, 2)}%)</td></tr>
    <tr><td>Influence tối đa / đỉnh (đọc được)</td><td>${w.maxInfluence}</td></tr>
    <tr><td>Đỉnh &gt;4 influence</td><td>không đo được từ GLB — ${esc(w.over4Note)}</td></tr>`;
  div.appendChild(tbl);
  div.appendChild(el('p', 'mu-note', 'Heatmap: số đỉnh chịu ảnh hưởng (weight > 0) và số đỉnh dominant (weight > 0.5) theo từng xương — càng nhiều đỉnh dominant thì xương càng "giữ" vùng đó.'));
  const ht = el('table');
  ht.innerHTML = '<tr><th>Xương (joint)</th><th>Đỉnh ảnh hưởng</th><th>Đỉnh dominant (&gt;0.5)</th><th>Weight lớn nhất</th></tr>';
  for (const r of w.heat.slice(0, 30)) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${esc(r.name)}</td><td>${r.verts}</td><td>${r.dominant}</td><td>${fmt(r.maxW, 3)}</td>`;
    ht.appendChild(tr);
  }
  const sc = el('div', 'mu-scroll'); sc.appendChild(ht);
  div.appendChild(sc);
  if (w.heat.length > 30) div.appendChild(el('p', 'mu-note', `Hiện 30/${w.heat.length} xương có ảnh hưởng.`));
}

function renderMarkers() {
  const sec = document.getElementById('mu-rig-sec-markers');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '1b. Markers — đặt 12 marker (cằm/vai/khuỷu/cổ tay/háng/gối/cổ chân)'));
  sec.appendChild(el('p', 'mu-note', 'Marker tự đặt theo tỉ lệ chiều cao + snap về đỉnh gần nhất (≤ 0,15 m). Validate: marker ngoài mô hình (> 5 cm tới bề mặt) hoặc háng/cằm lệch trục giữa (> 5 cm) thì báo lỗi. Dừng sau 2 lần thất bại — lần 2 vẫn tệ thì sửa mesh, không đặt lại lần 3.'));
  const placeBtn = el('button', null, '📍 Đặt markers tự động (12 marker)');
  placeBtn.onclick = async () => {
    const r = placeMarkers();
    if (!r.ok) { alert(r.reason); return; }
    const d = await drawMarkerSpheres();
    startMarkerOverlayLoop();
    alert(r.valid ? `Đã đặt 12 marker, validate PASS. ${d.ok ? `Đã vẽ ${d.drawn} sphere trong viewport.` : d.reason}` : `Đã đặt 12 marker nhưng validate FAIL: ${r.errors.map((e) => e.message).join(' | ')}`);
  };
  sec.appendChild(placeBtn);
  const mirBtn = el('button', 'mu-ghost', 'Đối xứng trái/phải (mirror)');
  mirBtn.onclick = () => { const r = mirrorMarkersNow(); alert(r.ok ? (r.valid ? 'Đã mirror, validate PASS.' : 'Đã mirror nhưng validate FAIL: ' + r.errors.map((e) => e.message).join(' | ')) : r.reason); };
  sec.appendChild(mirBtn);
  // Symmetry bật/tắt (theo luồng meshy.ai): khi bật, kéo/sửa 1 marker
  // bên L thì bên R đối xứng theo; khi tắt thì 2 bên độc lập.
  const symRow = el('div');
  const symCb = el('input'); symCb.type = 'checkbox'; symCb.id = 'mu-marker-symmetry';
  symCb.checked = S.markerSymmetry !== false;
  symCb.onchange = () => { S.markerSymmetry = symCb.checked; };
  symRow.appendChild(symCb);
  symRow.appendChild(document.createTextNode(' Symmetry (đối xứng L/R khi kéo/sửa marker)'));
  sec.appendChild(symRow);
  // Áp marker vào Auto-Rig: dùng đúng marker đã kéo/chỉnh.
  const applyBtn = el('button', null, 'Áp dụng marker vào Auto-Rig');
  applyBtn.id = 'mu-marker-apply-rig';
  applyBtn.onclick = async () => {
    const r = await applyMarkersToRig();
    alert(!r.ok ? r.reason : `${r.note} Xương đo được: ${r.bones ?? '?'}; marker validate: ${r.markersValid ? 'PASS' : 'FAIL' + (r.markerErrors.length ? ' — ' + r.markerErrors.map((e) => e.message).join(' | ') : '')}.`);
  };
  sec.appendChild(applyBtn);
  sec.appendChild(el('p', 'mu-note', 'Kéo thả trực tiếp: các chấm màu trên viewport là marker — kéo 1 chấm tới khớp cần (cằm/vai/khuỷu/cổ tay/háng/gối/cổ chân), thả chuột để validate. Symmetry bật thì bên đối diện tự đối xứng.'));
  const mk = S.markers;
  if (!mk) {
    sec.appendChild(el('p', 'mu-note', 'Chưa đặt marker — bấm "Đặt markers tự động". Marker dùng để rig theo luật (autoRigMesh lấy tỉ lệ từ mesh, marker là mốc kiểm tra vị trí khớp).'));
    return;
  }
  sec.appendChild(el('p', mk.valid ? 'mu-ok' : 'mu-bad', mk.valid ? `✓ Validate PASS — 12 marker, cao mesh ${mk.height} m, lần đặt ${mk.attempts}${mk.boneJoints != null ? `, khớp từ xương ${mk.boneJoints}/12, snap bề mặt ${mk.snapped ?? 0}/12` : ''}.` : `✗ Validate FAIL (${mk.errors.length} lỗi, lần đặt ${mk.attempts}${mk.canRetry ? ' — được đặt lại' : ' — HẾT lượt, sửa mesh rồi đặt lại'}):`));
  for (const e of mk.errors) sec.appendChild(el('p', 'mu-bad', '• ' + e.message));
  const tbl = el('table');
  tbl.innerHTML = '<tr><th>Nhóm</th><th>Phía</th><th>Vị trí (m)</th><th>Màu</th></tr>';
  for (const g of MARKER_GROUPS) {
    const m = mk.markers[g.id];
    if (!m) continue;
    for (const side of Object.keys(m)) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${esc(g.label)}</td><td>${esc(side)}</td><td>${m[side].map((v) => fmt(v, 3)).join(', ')}</td><td>${esc(g.color)}</td>`;
      tbl.appendChild(tr);
    }
  }
  sec.appendChild(tbl);
  // Sửa 1 marker bằng số.
  sec.appendChild(el('label', null, 'Sửa 1 marker bằng tay (nhập số rồi bấm Đặt lại marker)'));
  const row = el('div');
  const gSel = el('select'); gSel.id = 'mu-marker-group';
  for (const g of MARKER_GROUPS) { const o = el('option', null, g.label); o.value = g.id; gSel.appendChild(o); }
  row.appendChild(gSel);
  const sSel = el('select'); sSel.id = 'mu-marker-side';
  for (const s of ['L', 'R', 'C']) { const o = el('option', null, s); o.value = s; sSel.appendChild(o); }
  row.appendChild(sSel);
  const mkNum = (id, ph) => { const i = el('input'); i.type = 'number'; i.id = id; i.placeholder = ph; i.step = '0.01'; i.style.width = '70px'; return i; };
  const ix = mkNum('mu-marker-x', 'x'); const iy = mkNum('mu-marker-y', 'y'); const iz = mkNum('mu-marker-z', 'z');
  row.appendChild(ix); row.appendChild(iy); row.appendChild(iz);
  const setBtn = el('button', null, 'Đặt lại marker này');
  setBtn.onclick = () => {
    const r = setMarker(gSel.value, sSel.value, [Number(ix.value), Number(iy.value), Number(iz.value)]);
    alert(r.ok ? (r.valid ? `Đã đặt marker ${r.group}/${r.side} → ${r.pos.join(', ')} (validate PASS).` : `Đã đặt nhưng validate FAIL: ${r.errors.map((e) => e.message).join(' | ')}`) : r.reason);
  };
  row.appendChild(setBtn);
  sec.appendChild(row);
}

function renderIKSection() {
  const sec = document.getElementById('mu-rig-sec-ik');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '3. IK / FK — điều khiển procedural trong trình duyệt'));
  sec.appendChild(el('p', 'mu-warn', 'GHI RÕ: đây là điều khiển procedural trong trình duyệt (two-bone IK giải tích + offset xoay), KHÔNG phải IK solver đầy đủ của Blender. Muốn IK thật (pole vector, stretch, constraint) thì xuất GLB sang Blender.'));
  const modeBtn = el('button', null, `Chế độ hiện tại: ${S.ikfk} — bấm để đổi sang ${S.ikfk === 'IK' ? 'FK' : 'IK'}`);
  modeBtn.onclick = () => setIKFK(S.ikfk === 'IK' ? 'FK' : 'IK');
  sec.appendChild(modeBtn);
  const mkSlider = (label, id, val, min, max, oninput) => {
    sec.appendChild(el('label', null, `${label}: ${val}°`));
    const r = el('input'); r.type = 'range'; r.id = id; r.min = min; r.max = max; r.step = 1; r.value = val;
    r.oninput = () => { oninput(Number(r.value)); r.previousSibling.textContent = `${label}: ${r.value}°`; };
    sec.appendChild(r); sec.appendChild(el('br'));
  };
  mkSlider('Pole target khuỷu (elbow)', 'mu-rig-pole-elbow', S.poleElbowDeg, -90, 90, (v) => setPoleTarget('elbow', v));
  mkSlider('Pole target gối (knee)', 'mu-rig-pole-knee', S.poleKneeDeg, -90, 90, (v) => setPoleTarget('knee', v));
  mkSlider('Foot roll (gót → mũi)', 'mu-rig-footroll', S.footRollDeg, -45, 45, (v) => setFootRoll(v, S.toeRollDeg));
  mkSlider('Toe roll', 'mu-rig-toeroll', S.toeRollDeg, -45, 45, (v) => setFootRoll(S.footRollDeg, v));
  const applyBtn = el('button', null, 'Áp offset lên model (backup trước)');
  applyBtn.onclick = async () => { const r = await applyPoseOffsets(); alert(r.ok ? `Đã áp: ${r.applied.join('; ') || 'không có offset nào khác 0'} (backup: ${r.backupVia}).` : r.reason); };
  sec.appendChild(applyBtn);
  const ikBtn = el('button', 'mu-ghost', 'Giải thử two-bone IK tay trái (vai→khuỷu→tay tới target [0.3, 1.2, 0.2])');
  ikBtn.onclick = () => {
    const r = solveLimbIK('mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand', [0.3, 1.2, 0.2], S.poleElbowDeg);
    alert(r.ok ? `IK tay trái: dài ${fmt(r.lenA, 3)} + ${fmt(r.lenB, 3)} m; góc gập khuỷu ${fmt(r.elbowDeg, 1)}°, vai ${fmt(r.shoulderDeg, 1)}°; ${r.reachable ? 'với tới' : 'KHÔNG với tới (đã kẹp)'}; pole ${r.poleDeg}°.` : r.reason);
  };
  sec.appendChild(ikBtn);
  const applyIkBtn = el('button', null, 'Áp IK thật: tay trái tới target [0.3, 1.2, 0.2] (xoay xương + đo lại góc)');
  applyIkBtn.onclick = async () => {
    const r = await applyLimbIK('mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand', [0.3, 1.2, 0.2], S.poleElbowDeg);
    alert(!r.ok ? r.reason : r.applied ? `Đã áp IK tay trái: gập mục tiêu ${r.elbowDegTarget}° — đo thật sau khi áp: trước ${r.bendBeforeDeg}° → sau ${r.bendAfterDeg}°; tay cách target ${r.distToTargetM} m; ${r.reachable ? 'với tới' : 'kẹp tầm với'} (backup: ${r.backupVia}).` : `Chỉ tính được IK (khuỷu ${r.elbowDegTarget ?? r.elbowDeg}°) — ${r.note || ''}`);
  };
  sec.appendChild(applyIkBtn);
  const bendBtn = el('button', null, 'Test gập khuỷu/gối 90° trên model thật (đo góc trước/sau)');
  bendBtn.onclick = async () => {
    const r = await testBend90();
    if (!r.ok) { alert(r.reason); return; }
    alert(`${r.pass}/${r.total} PASS — ` + r.tests.map((t) => t.ok ? `${t.label}: ${t.beforeDeg}° → ${t.afterDeg}° (đo được ${t.measuredDeltaDeg}°, về lại ${t.restoredDeg}°) [${t.status}]` : `${t.label}: ${t.reason}`).join(' · '));
  };
  sec.appendChild(bendBtn);
  if (S.ikAngles) {
    sec.appendChild(el('p', 'mu-note', `IK gần nhất: ${S.ikAngles.limb} — khuỷu ${fmt(S.ikAngles.elbowDeg, 1)}°, vai ${fmt(S.ikAngles.shoulderDeg, 1)}°, ${S.ikAngles.reachable ? 'với tới' : 'kẹp tầm với'}.`));
  }
}

function renderT2M() {
  const sec = document.getElementById('mu-rig-sec-t2m');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '4. Text-to-Animation — tổng hợp theo luật (ghi rõ trong UI)'));
  sec.appendChild(el('p', 'mu-warn', 'TỔNG HỢP THEO LUẬT: parse từ khóa rồi map sang clip PROCEDURAL có sẵn (81 clip) — KHÔNG phải API Text-to-Motion của Meshy (API thật cần tài khoản + credit, chỉ biped, task giữ 3 ngày). Không khớp từ khóa thì báo "không hiểu", không bịa clip.'));
  const stats = clipLibraryStats();
  sec.appendChild(el('p', 'mu-note', `Thư viện: ${stats.total} clip PROCEDURAL (không phải 600+ preset Meshy thật). Từ khóa nhận: idle/thở, walk/đi, run/chạy, jump/nhảy, attack/đánh/chưởng, block, hurt, dead, dance, bow — và các động từ khác trong js/meshy-text2motion.js (múa côn, xoay, vẫy, chém, đá…).`));
  const inp = el('input'); inp.type = 'text'; inp.id = 'mu-rig-t2m-input';
  inp.placeholder = 'VD: chạy nhanh về phía trước rồi vẫy tay'; inp.style.width = '100%';
  // Giữ lại mô tả khi render lại section (sửa 2026-12-07, mục tồn 5):
  // trước đây textToAnimation() gọi renderT2M() vẽ lại toàn bộ section nên
  // ô nhập bị xóa trắng sau mỗi lần bấm "Thử nhanh" / "Tổng hợp".
  inp.value = S.t2mPrompt || '';
  inp.oninput = () => { S.t2mPrompt = inp.value; };
  sec.appendChild(inp);
  const grid = el('div', 'mu-grid');
  const l = el('div');
  l.appendChild(el('label', null, 'Tốc độ (0.5–2)'));
  const sp = el('input'); sp.type = 'number'; sp.id = 'mu-rig-t2m-speed'; sp.value = '1'; sp.min = '0.5'; sp.max = '2'; sp.step = '0.1';
  l.appendChild(sp);
  l.appendChild(el('label', null, 'Thời lượng mục tiêu (giây, để trống = theo clip)'));
  const du = el('input'); du.type = 'number'; du.id = 'mu-rig-t2m-dur'; du.min = '0.5'; du.max = '10'; du.step = '0.5'; du.placeholder = 'VD: 5';
  l.appendChild(du);
  grid.appendChild(l);
  const r = el('div');
  const loopCb = el('input'); loopCb.type = 'checkbox'; loopCb.id = 'mu-rig-t2m-loop'; loopCb.checked = true;
  r.appendChild(loopCb); r.appendChild(document.createTextNode(' Loop'));
  r.appendChild(el('br'));
  const rmCb = el('input'); rmCb.type = 'checkbox'; rmCb.id = 'mu-rig-t2m-root';
  r.appendChild(rmCb); r.appendChild(document.createTextNode(' Root motion (clip procedural phát tại chỗ — xem ghi chú)'));
  grid.appendChild(r);
  sec.appendChild(grid);
  const goBtn = el('button', null, 'Tổng hợp');
  goBtn.onclick = () => {
    S.t2mPrompt = inp.value;
    textToAnimation(inp.value, {
      speed: Number(sp.value) || 1,
      duration: du.value ? Number(du.value) : null,
      loop: loopCb.checked, rootMotion: rmCb.checked,
    });
  };
  sec.appendChild(goBtn);
  const mergeBtn = el('button', null, 'Sinh clip gộp (keyframe thật) + phát');
  mergeBtn.onclick = async () => {
    S.t2mPrompt = inp.value;
    mergeBtn.disabled = true; mergeBtn.textContent = 'Đang sinh clip gộp…';
    const r = await synthesizeAndPlayText(inp.value, { speed: Number(sp.value) || 1, loop: loopCb.checked });
    mergeBtn.disabled = false; mergeBtn.textContent = 'Sinh clip gộp (keyframe thật) + phát';
    alert(r.ok ? `Đã sinh + phát clip gộp "${r.name}" (${r.duration}s, ${r.tracks} track, ${r.actions} đoạn; crossfade ${r.blendSec}s${r.fadedFrom ? ' từ clip trước' : ''}). ${r.honesty}` : (r.reason || 'Không sinh được clip gộp.'));
  };
  sec.appendChild(mergeBtn);
  sec.appendChild(el('p', 'mu-note', '"Tổng hợp" chỉ trả plan tham chiếu clip có sẵn; "Sinh clip gộp" nối các preset thành 1 clip mới có keyframe thật (crossfade 0,25s, đầu/cuối về Idle) rồi phát lên mixer — vẫn là procedural theo luật, không phải AI.'));
  const samples = el('p', 'mu-note', 'Thử nhanh: ');
  for (const s of TEXT2MOTION_SAMPLES.slice(0, 4)) {
    const b = el('button', 'mu-ghost', s);
    b.onclick = () => { S.t2mPrompt = s; inp.value = s; goBtn.onclick(); };
    samples.appendChild(b);
  }
  sec.appendChild(samples);
  const out = el('div'); out.id = 'mu-rig-t2m-out';
  const plan = S.t2m;
  if (plan) {
    if (!plan.ok) {
      out.appendChild(el('p', 'mu-bad', `Không hiểu — chọn clip trong thư viện. (${plan.reason || ''})`));
    } else {
      const tbl = el('table');
      tbl.innerHTML = '<tr><th>Đoạn mô tả</th><th>Động tác</th><th>Clip procedural</th><th>Thời lượng</th></tr>';
      for (const a of plan.actions) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${esc(a.text)}</td><td>${esc(a.label)} (tốc độ ${a.speed}×)</td><td>${esc(a.clipName || '—')}</td><td>${fmt(a.fittedDuration ?? a.duration / a.speed, 2)}s</td>`;
        tbl.appendChild(tr);
      }
      out.appendChild(tbl);
      out.appendChild(el('p', 'mu-note', `Tổng: ${fmt(plan.totalDuration, 2)}s${plan.trimmed ? ` (đã cắt từ ${fmt(plan.originalTotalDuration, 2)}s; bỏ: ${(plan.dropped || []).join(', ')})` : ''}. ${plan.rootMotionNote || ''}`));
      for (const w of plan.warnings || []) out.appendChild(el('p', 'mu-warn', '⚠ ' + w));
      const playBtn = el('button', null, 'Phát clip đầu tiên của plan');
      playBtn.onclick = async () => {
        const first = plan.actions[0];
        if (!first?.clipId) { alert('Plan không có clip.'); return; }
        selectClip(first.clipId);
        const res = await playProceduralClip(S.currentProcClip, { speed: Number(sp.value) || 1, loop: loopCb.checked });
        alert(res.ok ? `Đang phát "${res.name}" (${res.duration}s, ${res.tracks} track).` : res.reason);
      };
      out.appendChild(playBtn);
    }
  }
  sec.appendChild(out);
  // Thư viện clip (chọn để xem timeline).
  sec.appendChild(el('h3', null, 'Thư viện clip procedural (81 clip) — bấm để xem timeline'));
  const filt = el('select'); filt.id = 'mu-rig-clip-filter';
  const kinds = ['', ...Object.keys(stats.byKind).sort()];
  for (const k of kinds) {
    const o = el('option', null, k ? `${k} (${stats.byKind[k]})` : 'Tất cả kind');
    o.value = k; filt.appendChild(o);
  }
  filt.onchange = () => renderClipList(filt.value);
  sec.appendChild(filt);
  const listDiv = el('div'); listDiv.id = 'mu-rig-clip-list'; listDiv.className = 'mu-scroll';
  sec.appendChild(listDiv);
  renderClipList('');
}

function renderClipList(kindFilter) {
  const div = document.getElementById('mu-rig-clip-list');
  if (!div) return;
  div.innerHTML = '';
  const clips = listClips(kindFilter);
  const tbl = el('table');
  tbl.innerHTML = '<tr><th>Clip</th><th>Kind</th><th>Thời lượng</th><th>Pack</th><th></th></tr>';
  for (const c of clips) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${esc(c.name)}</td><td>${esc(c.kind)}</td><td>${fmt(c.duration, 2)}s</td><td>${esc(c.packId)}</td>`;
    const td = document.createElement('td');
    const b = el('button', 'mu-ghost', 'Timeline');
    b.onclick = () => { const r = selectClip(c.id); if (!r.ok) alert(r.reason); };
    td.appendChild(b);
    tr.appendChild(td);
    tbl.appendChild(tr);
  }
  div.appendChild(tbl);
  div.appendChild(el('p', 'mu-note', `${clips.length} clip — tất cả PROCEDURAL, không phải preset Meshy thật.`));
}

// ---------------------------------------------------------------------------
// Library / Added / Download Settings — theo luồng meshy.ai (mục tồn 3).
// Map kind clip procedural -> 5 category của Meshy thật:
//   Walk & Run: walk/run/locomotion · Daily Actions: daily/carry/gesture/
//   greeting/sit/getup/bow/wave/idle · Dancing: dance (thư viện local
//   81 clip KHÔNG có clip dance — hiện trống + ghi rõ) · Fighting: các
//   kind combat/wuxia · Body Movements: jump/fall/qigong/meditate/salute.
// Giới hạn ghi rõ: thư viện local chỉ 81 clip PROCEDURAL (không phải
// 779 preset Meshy thật); Text to Motion local tổng hợp theo luật, không
// tốn credit; không có Video→Motion trong trang.
// ---------------------------------------------------------------------------
export const LIB_CATEGORIES = [
  { id: 'walk-run', label: 'Walk & Run', kinds: ['walk', 'run', 'locomotion'] },
  { id: 'daily', label: 'Daily Actions', kinds: ['daily', 'carry', 'gesture', 'greeting', 'sit', 'getup', 'bow', 'wave', 'idle'] },
  { id: 'dancing', label: 'Dancing', kinds: ['dance'] },
  { id: 'fighting', label: 'Fighting', kinds: ['attack', 'slash', 'thrust', 'jab', 'cross', 'combo', 'block', 'parry', 'dodge', 'kick', 'uppercut', 'hook', 'spin', 'slam', 'lunge', 'counter', 'finisher', 'staff-spin', 'staff-sweep', 'sword-draw', 'flying-kick', 'palm', 'whip', 'tiger', 'crane', 'drunken'] },
  { id: 'body', label: 'Body Movements', kinds: ['jump', 'fall', 'qigong', 'meditate', 'salute'] },
];
export function libCategoryOf(clip) {
  for (const cat of LIB_CATEGORIES) {
    if (cat.kinds.includes(clip.kind)) return cat.id;
  }
  return 'body';
}
export function libFilteredClips() {
  let clips = listClips();
  if (S.libCategory) clips = clips.filter((c) => libCategoryOf(c) === S.libCategory);
  if (S.libSearch) {
    const q = S.libSearch.toLowerCase();
    clips = clips.filter((c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.kind.toLowerCase().includes(q));
  }
  return clips;
}
export function addMotionToLibrary(clipId) {
  if (!S.addedClips.includes(clipId)) S.addedClips.push(clipId);
  renderAnimLibrary();
  return { ok: true, added: S.addedClips.slice() };
}
export function removeMotionFromLibrary(clipId) {
  S.addedClips = S.addedClips.filter((id) => id !== clipId);
  renderAnimLibrary();
  return { ok: true, added: S.addedClips.slice() };
}
// Dựng THREE.AnimationClip cho các motion đã Add (để xuất GLB/FBX).
export async function buildAddedThreeClips() {
  const scene = hostScene();
  const mixer = hostMixer();
  if (!scene || !mixer) return { ok: false, reason: 'Chưa có model — nạp model/case trước khi xuất.' };
  let THREE;
  try { THREE = await import('three'); } catch (e) {
    return { ok: false, reason: 'Không import được three.' };
  }
  const clips = [];
  const missing = [];
  for (const id of S.addedClips) {
    const base = listClips().find((c) => c.id === id);
    if (!base) { missing.push(id); continue; }
    const proc = generateProceduralClip(base);
    const built = buildThreeClipFromProcedural(THREE, proc, scene);
    if (built.ok) clips.push(built.clip);
    else missing.push(id);
  }
  return { ok: clips.length > 0, clips, missing, reason: clips.length ? undefined : 'Không dựng được clip nào từ motion đã thêm.' };
}
export async function downloadLibraryMotions(opts = {}) {
  const format = opts.format || S.libFormat || 'glb';
  const animScope = opts.animScope || S.libAnimScope || 'current';
  const template = opts.template || S.template || 'mixamo';
  const scene = hostScene();
  if (!scene) return { ok: false, reason: 'Chưa có model — nạp model/case trước khi tải.' };
  if (format === 'usbz') {
    return { ok: false, reason: 'usdz_unsupported', message: 'USDZ KHÔNG xuất trực tiếp trong trình duyệt — tải GLB rồi mở trong Blender (Export USDZ) hoặc dùng Meshy API. Không có USDZ giả trong trang.' };
  }
  let clips;
  if (animScope === 'added') {
    if (!S.addedClips.length) return { ok: false, reason: 'no_added', message: 'Tab Added đang trống — bấm Add trên thẻ motion trước.' };
    const built = await buildAddedThreeClips();
    if (!built.ok) return { ok: false, reason: built.reason || 'Không dựng được clip đã thêm.' };
    clips = built.clips;
  } else {
    const host = S.host;
    clips = (host && typeof host.getClips === 'function') ? host.getClips() : [];
    if (!clips.length) return { ok: false, reason: 'no_current', message: 'Model hiện không có clip nào — nạp case hoặc nhân vật mẫu trước.' };
    const st = host.getState ? host.getState() : null;
    const cur = st?.currentClip;
    if (cur) { const found = clips.find((c) => c.name === cur); if (found) clips = [found]; }
  }
  const filenameBase = 'meshy-ultra-character';
  if (format === 'glb') {
    const F = (typeof window !== 'undefined') ? window.MeshyEngineFeatures : null;
    if (!F || typeof F.exportGlbValidated !== 'function') return { ok: false, reason: 'no_glb_exporter', message: 'GLB exporter chưa load.' };
    const r = await F.exportGlbValidated({ clips, filename: `${filenameBase}.glb` });
    // exportGlbValidated chỉ trả blob (không tự tải) — nút "Tải xuống" phải
    // tải file thật, giống nhánh FBX gọi FBX.downloadFbx bên dưới. Trước đây
    // nút báo "Đã xuất GLB" nhưng không có file nào được tải xuống.
    if (r?.ok && r.blob) {
      const X = (typeof window !== 'undefined') ? window.MeshyUltraExport : null;
      if (X && typeof X.downloadBlob === 'function') X.downloadBlob(r.blob, `${filenameBase}.glb`);
    }
    return { ...r, format: 'glb', template, animScope, clipCount: clips.length };
  }
  // FBX: xuất qua FBX exporter của trang (GLB trung gian -> FBX 7400).
  const FBX = (typeof window !== 'undefined') ? window.MeshyEngineFbx : null;
  if (FBX && typeof FBX.exportSceneToFbx === 'function') {
    const r = await FBX.exportSceneToFbx({ scene, clips, template });
    if (r?.ok && r.bytes) FBX.downloadFbx(r.bytes, `${filenameBase}.fbx`);
    return { ...(r || {}), format: 'fbx', template, animScope, clipCount: clips.length };
  }
  // Trang meshy.html KHÔNG load meshy-engine-fbx.js (không có
  // window.MeshyEngineFbx) mà load meshy-fbx-export.js
  // (window.MeshyFbxExport.exportFbx — nút Xuất FBX ở toolbar dùng nó).
  // Trước đây nhánh này trả "FBX exporter chưa load." nên nút Tải xuống
  // với format FBX không bao giờ tải được file.
  const FX = (typeof window !== 'undefined') ? window.MeshyFbxExport : null;
  if (!FX || typeof FX.exportFbx !== 'function') return { ok: false, reason: 'no_fbx_exporter', message: 'FBX exporter chưa load.' };
  const model = hostModel() || scene;
  const r2 = await FX.exportFbx({ model, clips, options: { clipScope: 'all' } });
  if (!r2?.ok) return { ...(r2 || {}), format: 'fbx', template, animScope, clipCount: clips.length };
  const X2 = (typeof window !== 'undefined') ? window.MeshyUltraExport : null;
  if (X2 && typeof X2.downloadBlob === 'function' && r2.blob) X2.downloadBlob(r2.blob, r2.filename || `${filenameBase}.fbx`);
  return { ...r2, format: 'fbx', template, animScope, clipCount: clips.length };
}

export function renderAnimLibrary() {
  const mount = document.getElementById('mu-anim-library');
  if (!mount) return;
  mount.innerHTML = '';
  mount.appendChild(el('h3', null, 'Motion Library — theo luồng meshy.ai'));
  mount.appendChild(el('p', 'mu-warn', 'GIỚI HẠN LOCAL: thư viện này có 81 clip PROCEDURAL sinh tại chỗ (không phải 779 preset Meshy thật); Text to Motion tổng hợp theo luật, KHÔNG tốn credit; không có Video→Motion trong trang (cần upload video lên meshy.ai).'));
  // Text to Motion ở đầu tab.
  const t2m = el('div');
  const t2mInp = el('input'); t2mInp.type = 'text'; t2mInp.id = 'mu-lib-t2m-input';
  t2mInp.placeholder = 'Text to Motion — VD: chạy nhanh rồi vẫy tay'; t2mInp.style.width = '70%';
  t2mInp.value = S.t2mPrompt || '';
  t2mInp.oninput = () => { S.t2mPrompt = t2mInp.value; };
  t2m.appendChild(t2mInp);
  const t2mBtn = el('button', null, 'Tổng hợp');
  t2mBtn.onclick = async () => {
    S.t2mPrompt = t2mInp.value;
    const plan = textToAnimation(t2mInp.value, { speed: 1, loop: true });
    if (!plan.ok) { alert(plan.reason || 'Không hiểu — chọn clip trong thư viện.'); return; }
    const first = plan.actions[0];
    if (first?.clipId) {
      selectClip(first.clipId);
      const res = await playProceduralClip(S.currentProcClip, { speed: 1, loop: true });
      alert(res.ok ? `Đã tổng hợp + phát "${res.name}" (${res.duration}s).` : res.reason);
    } else alert('Plan không có clip để phát.');
  };
  t2m.appendChild(t2mBtn);
  mount.appendChild(t2m);
  // Tabs Library / Added.
  const tabs = el('div', 'mu-row');
  const libBtn = el('button', S.libTab === 'library' ? null : 'mu-ghost', `Library (${clipLibraryStats().total} clip)`);
  libBtn.id = 'mu-lib-tab-library';
  libBtn.onclick = () => { S.libTab = 'library'; renderAnimLibrary(); };
  const addedBtn = el('button', S.libTab === 'added' ? null : 'mu-ghost', `Added (${S.addedClips.length})`);
  addedBtn.id = 'mu-lib-tab-added';
  addedBtn.onclick = () => { S.libTab = 'added'; renderAnimLibrary(); };
  tabs.appendChild(libBtn); tabs.appendChild(addedBtn);
  mount.appendChild(tabs);
  if (S.libTab === 'added') {
    if (!S.addedClips.length) {
      mount.appendChild(el('p', 'mu-note', 'Tab Added đang trống — sang tab Library bấm Add trên thẻ motion để thêm vào đây.'));
    } else {
      const tbl = el('table');
      tbl.innerHTML = '<tr><th>Motion đã thêm</th><th>Kind</th><th>Thời lượng</th><th></th></tr>';
      for (const id of S.addedClips) {
        const c = listClips().find((x) => x.id === id);
        if (!c) continue;
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${esc(c.name)}</td><td>${esc(c.kind)}</td><td>${fmt(c.duration, 2)}s</td>`;
        const td = document.createElement('td');
        const playB = el('button', 'mu-ghost', '▶ Phát');
        playB.onclick = async () => { selectClip(c.id); const r = await playProceduralClip(S.currentProcClip, {}); alert(r.ok ? `Đang phát "${r.name}".` : r.reason); };
        const rmB = el('button', 'mu-ghost', '✕ Bỏ');
        rmB.onclick = () => removeMotionFromLibrary(c.id);
        td.appendChild(playB); td.appendChild(rmB);
        tr.appendChild(td);
        tbl.appendChild(tr);
      }
      mount.appendChild(tbl);
    }
  } else {
    // Search + Category.
    const search = el('input'); search.type = 'search'; search.id = 'mu-lib-search';
    search.placeholder = 'Search motion…'; search.style.width = '100%';
    search.value = S.libSearch || '';
    search.oninput = () => { S.libSearch = search.value; renderLibCards(); };
    mount.appendChild(search);
    const catRow = el('div', 'mu-row');
    const allClips = listClips();
    const counts = {};
    for (const c of allClips) { const k = libCategoryOf(c); counts[k] = (counts[k] || 0) + 1; }
    const mkChip = (id, label, n) => {
      const b = el('button', S.libCategory === id ? null : 'mu-ghost', `${label} (${n})`);
      b.onclick = () => { S.libCategory = id; renderAnimLibrary(); };
      catRow.appendChild(b);
    };
    mkChip('', 'Tất cả', allClips.length);
    for (const cat of LIB_CATEGORIES) mkChip(cat.id, cat.label, counts[cat.id] || 0);
    mount.appendChild(catRow);
    const cards = el('div'); cards.id = 'mu-lib-cards'; cards.className = 'mu-scroll';
    mount.appendChild(cards);
    renderLibCards();
  }
  // Download Settings.
  mount.appendChild(el('h3', null, 'Download Settings'));
  const ds = el('div', 'mu-row');
  const fmtSel = el('select'); fmtSel.id = 'mu-lib-format';
  for (const [v, label] of [['fbx', 'FBX'], ['glb', 'GLB'], ['usbz', 'USBZ']]) {
    const o = el('option', null, label); o.value = v; if ((S.libFormat || 'glb') === v) o.selected = true; fmtSel.appendChild(o);
  }
  fmtSel.onchange = () => { S.libFormat = fmtSel.value; };
  ds.appendChild(el('label', null, 'Format ')); ds.appendChild(fmtSel);
  const scopeSel = el('select'); scopeSel.id = 'mu-lib-anim-scope';
  for (const [v, label] of [['current', 'Animation: Current (clip đang phát)'], ['added', 'Animation: All Added (mọi motion đã thêm)']]) {
    const o = el('option', null, label); o.value = v; if ((S.libAnimScope || 'current') === v) o.selected = true; scopeSel.appendChild(o);
  }
  scopeSel.onchange = () => { S.libAnimScope = scopeSel.value; };
  ds.appendChild(scopeSel);
  const tplSel = el('select'); tplSel.id = 'mu-lib-template';
  for (const t of SKELETON_TEMPLATES) {
    const o = el('option', null, t.label + (t.id === 'mixamo' ? ' (mặc định)' : '')); o.value = t.id; if ((S.template || 'mixamo') === t.id) o.selected = true; tplSel.appendChild(o);
  }
  tplSel.onchange = () => { S.template = tplSel.value; };
  ds.appendChild(el('label', null, 'Skeleton template ')); ds.appendChild(tplSel);
  mount.appendChild(ds);
  const dlBtn = el('button', null, 'Tải xuống');
  dlBtn.id = 'mu-lib-download';
  dlBtn.onclick = async () => {
    dlBtn.disabled = true; dlBtn.textContent = 'Đang xuất…';
    const r = await downloadLibraryMotions({ format: fmtSel.value, animScope: scopeSel.value, template: tplSel.value });
    dlBtn.disabled = false; dlBtn.textContent = 'Tải xuống';
    alert(r.ok ? `Đã xuất ${r.format?.toUpperCase() || ''} (${r.clipCount ?? '?'} clip, template ${r.template || tplSel.value}).` : (r.message || r.reason || 'Không xuất được.'));
  };
  mount.appendChild(dlBtn);
  mount.appendChild(el('p', 'mu-note', 'USBZ: trình duyệt không xuất trực tiếp — bấm Tải xuống với USBZ sẽ báo rõ và hướng dẫn đổi qua Blender. Skeleton template mặc định Mixamo.'));
}

function renderLibCards() {
  const div = document.getElementById('mu-lib-cards');
  if (!div) return;
  div.innerHTML = '';
  const clips = libFilteredClips();
  if (!clips.length) {
    div.appendChild(el('p', 'mu-note', S.libCategory === 'dancing'
      ? 'Category Dancing đang trống: thư viện local 81 clip procedural không có clip nhảy — Meshy thật có preset Dancing (cần API/tài khoản Meshy).'
      : 'Không tìm thấy motion nào khớp từ khóa/category.'));
    return;
  }
  for (const c of clips) {
    const card = el('div', 'mu-lib-card');
    card.style.cssText = 'border:1px solid #374151;border-radius:8px;padding:8px;margin:6px 0;display:flex;gap:8px;align-items:center;justify-content:space-between;';
    const info = el('div');
    info.appendChild(el('strong', null, c.name));
    info.appendChild(el('p', 'mu-note', `${c.kind} · ${fmt(c.duration, 2)}s · ${c.packId}`));
    card.appendChild(info);
    const btns = el('div');
    const playB = el('button', 'mu-ghost', '▶');
    playB.title = 'Phát thử clip này';
    playB.onclick = async () => { selectClip(c.id); const r = await playProceduralClip(S.currentProcClip, {}); if (!r.ok) alert(r.reason); };
    const addB = el('button', null, S.addedClips.includes(c.id) ? '✓ Đã thêm' : 'Add');
    addB.onclick = () => { addMotionToLibrary(c.id); };
    btns.appendChild(playB); btns.appendChild(addB);
    card.appendChild(btns);
    div.appendChild(card);
  }
  div.appendChild(el('p', 'mu-note', `${clips.length} motion — tất cả PROCEDURAL, không phải preset Meshy thật.`));
}

function renderTimeline() {
  const sec = document.getElementById('mu-rig-sec-timeline');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '5. Timeline + Graph Editor'));
  sec.appendChild(el('p', 'mu-note', 'Timeline hiển thị keyframe thật của clip procedural đang chọn. Kéo keyframe trên graph = đổi thời gian — backup trước mỗi lần sửa.'));
  const tl = el('div'); tl.id = 'mu-rig-timeline';
  const kf = timelineKeyframes();
  if (!kf.ok) {
    tl.appendChild(el('p', 'mu-note', kf.reason));
  } else {
    tl.appendChild(el('p', null, `Clip: ${kf.name} — ${fmt(kf.duration, 2)}s — ${kf.count} keyframe.`));
    const tbl = el('table');
    tbl.innerHTML = '<tr><th>Thời gian (s)</th><th>Xương</th><th>Trục</th><th>Giá trị</th></tr>';
    for (const k of kf.keyframes.slice(0, 120)) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${fmt(k.time, 3)}</td><td>${esc(k.bone)}</td><td>${esc(k.axis)}</td><td>${fmt(k.value, 2)} ${esc(k.unit)}</td>`;
      tr.style.cursor = 'pointer';
      tr.onclick = () => { S.graphBone = k.bone; S.graphAxis = k.axis; renderGraph(); };
      tbl.appendChild(tr);
    }
    const sc = el('div', 'mu-scroll'); sc.appendChild(tbl);
    tl.appendChild(sc);
    if (kf.keyframes.length > 120) tl.appendChild(el('p', 'mu-note', `Hiện 120/${kf.keyframes.length} keyframe. Bấm 1 dòng để xem curve của xương đó ở graph editor.`));
  }
  sec.appendChild(tl);
  const gDiv = el('div'); gDiv.id = 'mu-rig-graph';
  sec.appendChild(gDiv);
  renderGraph();
}

function renderGraph() {
  const div = document.getElementById('mu-rig-graph');
  if (!div) return;
  div.innerHTML = '';
  const clip = S.currentProcClip;
  const bones = [...new Set((clip?.tracks || []).map((t) => t.bone))];
  const axes = ['x', 'y', 'z'];
  div.appendChild(el('label', null, 'Graph editor — curve rotation của 1 xương (kéo chấm vàng ngang để đổi thời gian keyframe)'));
  const boneSel = el('select'); boneSel.id = 'mu-graph-bone';
  for (const b of bones) {
    const o = el('option', null, b);
    o.value = b; if (b === S.graphBone) o.selected = true;
    boneSel.appendChild(o);
  }
  if (!bones.includes(S.graphBone) && bones.length) S.graphBone = bones[0];
  boneSel.onchange = () => { S.graphBone = boneSel.value; drawGraph(); };
  div.appendChild(boneSel);
  const axisSel = el('select'); axisSel.id = 'mu-graph-axis';
  for (const a of axes) {
    const o = el('option', null, `trục ${a}`);
    o.value = a; if (a === S.graphAxis) o.selected = true;
    axisSel.appendChild(o);
  }
  axisSel.onchange = () => { S.graphAxis = axisSel.value; drawGraph(); };
  div.appendChild(axisSel);
  const cv = document.createElement('canvas');
  cv.id = 'mu-graph-canvas'; cv.width = 900; cv.height = 260;
  div.appendChild(cv);
  // Kéo keyframe: pointerdown gần 1 chấm -> drag ngang -> moveKeyframe.
  let drag = null;
  const posOf = (ev) => {
    const rect = cv.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) * (cv.width / rect.width), y: (ev.clientY - rect.top) * (cv.height / rect.height) };
  };
  const curveXY = () => {
    const data = graphCurveData();
    if (!data.ok) return null;
    const W = cv.width, H = cv.height;
    const vals = data.points.map((p) => p.value);
    const vMin = Math.min(...vals, 0), vMax = Math.max(...vals, 0);
    const span = (vMax - vMin) || 1;
    return {
      data,
      X: (t) => 30 + (t / (data.duration || 1)) * (W - 40),
      Y: (v) => H - 20 - ((v - vMin) / span) * (H - 40),
      T: (x) => ((x - 30) / (W - 40)) * (data.duration || 1),
    };
  };
  cv.addEventListener('pointerdown', (ev) => {
    const c = curveXY(); if (!c) return;
    const p = posOf(ev);
    let best = null, bestD = 12;
    for (const pt of c.data.points) {
      const d = Math.hypot(c.X(pt.time) - p.x, c.Y(pt.value) - p.y);
      if (d < bestD) { bestD = d; best = pt; }
    }
    if (best) { drag = best; cv.setPointerCapture(ev.pointerId); }
  });
  cv.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const c = curveXY(); if (!c) return;
    const p = posOf(ev);
    drag._previewTime = Math.min(Math.max(c.T(p.x), 0), c.data.duration);
    // Vẽ lại với vị trí preview (không commit).
    drawGraph();
  });
  cv.addEventListener('pointerup', (ev) => {
    if (!drag) return;
    const c = curveXY();
    const done = drag; drag = null;
    if (!c) return;
    const p = posOf(ev);
    const nt = Math.min(Math.max(c.T(p.x), 0), c.data.duration);
    const r = moveKeyframe(c.data.bone, c.data.axis, done.index, nt);
    if (!r.ok) alert(r.reason);
  });
  drawGraph();
  if (S.clipEdits.length) {
    div.appendChild(el('p', 'mu-note', `Đã sửa ${S.clipEdits.length} lần trên clip này (đều đã backup): ` + S.clipEdits.slice(-3).map((e) => `${e.type} ${e.bone || ''} ${e.axis || ''} → ${fmt(e.newTime ?? 0, 2)}s`).join(' | ')));
  }
}

function renderStateMachine() {
  const sec = document.getElementById('mu-rig-sec-sm');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '6. Layers + State Machine — 14 trạng thái, crossfade có ghi thời gian blend'));
  const st = stateMachineStatus();
  const dbg = el('p');
  dbg.innerHTML = `Trạng thái hiện tại: <span class="mu-state-on">${esc(st.current)}</span> &nbsp;|&nbsp; Blend mặc định: ${fmt(st.blendSec, 2)}s &nbsp;|&nbsp; Transition vừa chạy: ${st.last ? esc(`${st.last.from} → ${st.last.to} (blend ${fmt(st.last.blendSec, 2)}s)`) : 'chưa có'}`;
  sec.appendChild(dbg);
  if (st.last?.clipNote) sec.appendChild(el('p', 'mu-note', st.last.clipNote));
  sec.appendChild(el('label', null, 'Thời gian blend / crossfade (giây, 0–2)'));
  const bl = el('input'); bl.type = 'number'; bl.id = 'mu-rig-blend'; bl.value = String(st.blendSec); bl.min = '0'; bl.max = '2'; bl.step = '0.05';
  bl.onchange = () => setBlendSec(Number(bl.value));
  sec.appendChild(bl);
  const btns = el('div');
  for (const s of st.states) {
    const b = el('button', s.id === st.current ? null : 'mu-ghost', s.id + (s.hasClip ? '' : ' (chưa có clip)'));
    b.onclick = () => transitionTo(s.id);
    btns.appendChild(b);
  }
  sec.appendChild(btns);
  sec.appendChild(el('p', 'mu-note', 'Trạng thái có "(chưa có clip)": thư viện 81 clip procedural không có clip cho trạng thái đó — chuyển trạng thái vẫn ghi log + debugger nhưng không phát animation, không bịa clip. Crossfade chỉ áp dụng khi cả 2 trạng thái đều có clip.'));
  if (st.history.length) {
    const tbl = el('table');
    tbl.innerHTML = '<tr><th>Thời gian</th><th>Transition</th><th>Blend</th><th>Clip</th></tr>';
    for (const h of [...st.history].reverse()) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${esc(h.at)}</td><td>${esc(h.from)} → ${esc(h.to)}</td><td>${fmt(h.blendSec, 2)}s</td><td>${esc(h.clip || '—')}</td>`;
      tbl.appendChild(tr);
    }
    const sc = el('div', 'mu-scroll'); sc.appendChild(tbl);
    sec.appendChild(sc);
  }
}

function renderRepair() {
  const sec = document.getElementById('mu-rig-sec-repair');
  if (!sec) return;
  sec.innerHTML = '';
  sec.appendChild(el('h3', null, '7. Repair checks — đo thật, không bịa tỉ lệ pass'));
  sec.appendChild(el('p', 'mu-note', `Ngưỡng đo: trượt chân &gt; ${REPAIR_THRESHOLDS.slidePerFrameM} m/frame khi tiếp đất (y &lt; ${REPAIR_THRESHOLDS.contactYM} m); chân dưới y=${REPAIR_THRESHOLDS.groundPenM} m; tay cách trục thân &lt; ${REPAIR_THRESHOLDS.handBodyM} m; jitter &gt; ${REPAIR_THRESHOLDS.jitterDegPerFrame}°/frame; loop seam: tư thế cuối lệch đầu &gt; ${REPAIR_THRESHOLDS.loopSeamM} m. Đo bằng cách chạy clip trên mixer rồi đọc vị trí world từng frame.`));
  const runBtn = el('button', null, 'Chạy kiểm tra repair trên clip đang phát');
  runBtn.onclick = async () => { runBtn.disabled = true; runBtn.textContent = 'Đang đo…'; await runRepairChecks(); runBtn.disabled = false; runBtn.textContent = 'Chạy kiểm tra repair trên clip đang phát'; };
  sec.appendChild(runBtn);
  const footBtn = el('button', 'mu-ghost', 'Foot lock IK — khóa chân tiếp đất (đo trượt trước/sau thật)');
  footBtn.onclick = async () => {
    footBtn.disabled = true; footBtn.textContent = 'Đang foot lock…';
    try {
      const feat = await import('./meshy-engine-features.js');
      const r = await feat.applyFootLock(null, {});
      alert(r.ok ? `Foot lock xong: clip mới "${r.clipName}" — trượt tệ nhất ${r.maxSlideBeforeM} → ${r.maxSlideAfterM} m/frame (giảm ${r.slideReducedPct}%), ${r.slideFramesBefore} frame trượt trước khi sửa, ${r.framesLocked.footL + r.framesLocked.footR} frame đã khóa. ${r.note}` : (r.message || r.reason || 'Foot lock thất bại.'));
    } catch (e) {
      alert(`Foot lock lỗi: ${e?.message || e}`);
    }
    footBtn.disabled = false; footBtn.textContent = 'Foot lock IK — khóa chân tiếp đất (đo trượt trước/sau thật)';
  };
  sec.appendChild(footBtn);
  const r = S.repair;
  if (r) {
    if (!r.measured) {
      sec.appendChild(el('p', 'mu-bad', r.reason));
    } else {
      sec.appendChild(el('p', null, `Clip: ${r.clip} — ${fmt(r.duration, 2)}s @ ${r.fps}fps — ${r.frames} frame đã đo.`));
      const tbl = el('table');
      tbl.innerHTML = '<tr><th>Kiểm tra</th><th>Frame lỗi</th><th>% frame</th><th>Tệ nhất</th><th>Kết quả</th></tr>';
      for (const s of r.summary) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${esc(s.check)}</td><td>${s.frames}</td><td>${fmt(s.pct, 1)}%</td><td>${esc(s.worst)}</td><td class="${s.status === 'PASS' ? 'mu-ok' : 'mu-bad'}">${s.status}</td>`;
        tbl.appendChild(tr);
      }
      sec.appendChild(tbl);
      // Frame lỗi (tối đa 10 mỗi loại).
      for (const [key, label] of [['slide', 'Foot sliding'], ['ground', 'Ground penetration'], ['handBody', 'Hand-body'], ['jitter', 'Jitter']]) {
        const rows = r.badFrames[key];
        if (!rows?.length) continue;
        sec.appendChild(el('p', 'mu-bad', `${label} — ${rows.length} frame lỗi (hiện 10 đầu): ` + rows.slice(0, 10).map((x) => `f${x.frame}@${fmt(x.time, 2)}s`).join(', ')));
      }
      for (const s of r.suggestions || []) sec.appendChild(el('p', 'mu-warn', 'Đề xuất: ' + s));
      const fix1 = el('button', null, 'Sửa: làm mịn jitter (clip procedural đang chọn, backup trước)');
      fix1.onclick = () => { const res = applyRepairFix('smooth-jitter'); alert(res.ok ? `Đã làm mịn ${res.changed} giá trị key (backup: ${res.backupVia}). Chạy lại kiểm tra để đo lại.` : res.reason); };
      sec.appendChild(fix1);
      const fix2 = el('button', null, 'Sửa: nâng hips khỏi chìm đất (clip procedural đang chọn, backup trước)');
      fix2.onclick = () => { const res = applyRepairFix('clamp-ground'); alert(res.ok ? `Đã kẹp ${res.changed} giá trị hips bob (backup: ${res.backupVia}). Chạy lại kiểm tra để đo lại.` : res.reason); };
      sec.appendChild(fix2);
      sec.appendChild(el('p', 'mu-note', 'Nút "Sửa" chỉ sửa CLIP PROCEDURAL đang chọn — clip import từ host không sửa trực tiếp được.'));
    }
  }
  // Panel lỗi đã biết — Hòa Thượng 3 (dữ liệu lịch sử, không phải đo lại).
  sec.appendChild(el('h3', null, 'Lỗi đã biết — case Hòa Thượng 3 (dữ liệu từ BAO_CAO.md, không phải đo lại)'));
  sec.appendChild(el('p', 'mu-note', `${HOATHUONG3_META.file} — ${HOATHUONG3_META.bones} xương, ${HOATHUONG3_META.clips} clip, bộ test ${HOATHUONG3_META.testPoints} điểm: ${HOATHUONG3_META.fails} FAIL, điểm legacy ${HOATHUONG3_META.scoreLegacy} / điểm mới ${HOATHUONG3_META.scoreNew}. Nguồn: ${HOATHUONG3_META.source}.`));
  const tbl = el('table');
  tbl.innerHTML = '<tr><th>Bộ phận</th><th>Lỗi đã biết</th><th>Nguồn</th></tr>';
  for (const it of HOATHUONG3_KNOWN_ISSUES) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${esc(it.part)}</td><td>${esc(it.issue)}</td><td>${esc(it.source)}</td>`;
    tbl.appendChild(tr);
  }
  sec.appendChild(tbl);
}

// ---------------------------------------------------------------------------
// init + API công khai
// ---------------------------------------------------------------------------

export function init(mount, hostArg) {
  S.host = resolveHost(hostArg);
  S.mounted = true;
  clipLibraryStats();
  const root = mountRoot(mount);
  S.root = root;
  root.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = CSS;
  root.appendChild(style);
  const h = el('h2', null, 'Rig + Animator — Meshy Ultra (Đội C)');
  root.appendChild(h);
  const hostNote = el('p', 'mu-note');
  hostNote.textContent = S.host
    ? 'Đã kết nối window.MeshyUltra (Đội B): dùng scene/mixer/backup của trang chính. Module này không tự tạo viewport hay loader.'
    : 'CHƯA có window.MeshyUltra (Đội B chưa giao hoặc trang chưa load xong): chạy standalone — UI đầy đủ, clip procedural xem/sửa được ở dạng dữ liệu, đo xương/weight/repair báo "chưa có model" cho tới khi host xuất hiện. Gọi lại MeshyUltraRig.refreshHost() sau khi Đội B load xong.';
  root.appendChild(hostNote);
  root.appendChild(el('p', 'mu-note', 'Thư viện clip: 81 clip PROCEDURAL (sinh tại chỗ) — KHÔNG phải 600+ preset Meshy thật. Text-to-Animation là tổng hợp theo luật. IK/FK là điều khiển procedural trong trình duyệt, không phải IK solver đầy đủ của Blender.'));
  sectionShell(root, 'mu-rig-sec-rig', '', null);
  sectionShell(root, 'mu-rig-sec-cases', '', null);
  sectionShell(root, 'mu-rig-sec-markers', '', null);
  sectionShell(root, 'mu-rig-sec-ik', '', null);
  sectionShell(root, 'mu-rig-sec-t2m', '', null);
  sectionShell(root, 'mu-rig-sec-timeline', '', null);
  sectionShell(root, 'mu-rig-sec-sm', '', null);
  sectionShell(root, 'mu-rig-sec-repair', '', null);
  renderRigSection();
  renderCaseSection();
  renderMarkers();
  renderIKSection();
  renderT2M();
  renderAnimLibrary(); // Library/Added/Download Settings (mount #mu-anim-library ở tab Library)
  renderTimeline();
  renderStateMachine();
  renderRepair();
  // Quét xương lần đầu nếu host đã có scene.
  if (hostScene()) { scanBones(); renderBoneList(); }
  return { ok: true, host: !!S.host, clips: S.clipLib.total };
}

export function refreshHost(hostArg) {
  S.host = resolveHost(hostArg);
  if (hostScene()) { scanBones(); renderBoneList(); }
  return { ok: true, host: !!S.host, bones: S.bones.length };
}

export function getState() {
  return {
    rigType: S.rigType, template: S.template,
    bones: S.bones.length, selectedBone: S.selectedBone,
    ikfk: S.ikfk, poleElbowDeg: S.poleElbowDeg, poleKneeDeg: S.poleKneeDeg,
    footRollDeg: S.footRollDeg, toeRollDeg: S.toeRollDeg,
    currentClip: S.currentProcClip?.id || null,
    stateMachine: stateMachineStatus(),
    weights: S.weights, repair: S.repair,
    markers: S.markers ? { valid: S.markers.valid, count: S.markers.count, attempts: S.markers.attempts } : null,
    lastAutoRig: S.lastAutoRig ? { markerSource: S.lastAutoRig.markers?.source || null, markersValid: S.lastAutoRig.markers?.valid ?? null, bones: S.lastAutoRig.measured?.bones ?? null } : null,
    addedClips: S.addedClips.slice(),
    lastRigApplied: S.lastRigApplied ? { rigType: S.lastRigApplied.rigType, meshes: S.lastRigApplied.replaced.length } : null,
    backupLog: S.backupLog.slice(-10),
    clipEdits: S.clipEdits,
  };
}

export const MeshyUltraRig = {
  init, refreshHost, getState,
  resolveHost, getHostState, backupBefore,
  setRigType, setTemplate, templateBoneMap, scanBones, analyzeSmartRig,
  setBoneDisplayName, renameBoneReal,
  checkWeights,
  setIKFK, setPoleTarget, setFootRoll, solveTwoBoneIK, solveLimbIK, applyPoseOffsets,
  // Mới 2026-12-07 (làm cho chạy thật): HT3 rules, auto-rig thật, markers,
  // IK áp thật + test 90°, crossfade/weight, loop seam, clip gộp từ chữ.
  // Mới 2026-12-07 (vòng sửa tồn): resolve tên xương theo scene thật
  // (GLB lược dấu ':') + builder clip procedural dùng chung.
  normalizeBoneName, resolveBoneNameInScene, findBoneInSceneByName,
  PROC_BONE_MAP, buildThreeClipFromProcedural,
  HT3_RIG_RULES, applyHT3Rules,
  RIG_CASES, FINGER_BONES_NOTE, applyCaseRules, verifyCaseRules,
  measureElbowRatio, measureElbowRatioHT3Style, placeElbowAnatomical,
  detectFingerBones, findPropAttachment, classifyBoneForDeletion, checkSwordKept,
  RIG_BONE_ROLES, RIG_BONE_NAMES, RIG_BONE_PARENTS, planRigBones,
  applyAutoRigToScene, rollbackAutoRig,
  MARKER_GROUPS, MARKER_TOTAL, placeMarkers, setMarker, mirrorMarkersNow, drawMarkerSpheres,
  applyMarkerSymmetry, markerCenterX, applyMarkersToRig,
  MARKER_BONE_MAP, applyBoneJointMarkers, snapMarkersToSurface,
  startMarkerOverlayLoop, stopMarkerOverlayLoop,
  angleBetweenPoints, quatFromAxisAngleArr, quatMulArr, quatRotateVecArr,
  crossfadeActions, maxPoseDelta, computeLimbIKDeltas, applyLimbIK, testBend90,
  synthesizeAndPlayText,
  clipLibraryStats, findClipByKind, listClips, selectClip,
  textToAnimation, playProceduralClip,
  LIB_CATEGORIES, libCategoryOf, libFilteredClips,
  addMotionToLibrary, removeMotionFromLibrary,
  buildAddedThreeClips, downloadLibraryMotions, renderAnimLibrary,
  timelineKeyframes, moveKeyframe, graphCurveData,
  transitionTo, setBlendSec, stateMachineStatus,
  runRepairChecks, applyRepairFix,
  RIG_TYPES, SKELETON_TEMPLATES, RIG_STATES, REPAIR_THRESHOLDS,
  HOATHUONG3_KNOWN_ISSUES, HOATHUONG3_META,
};

if (typeof window !== 'undefined') window.MeshyUltraRig = MeshyUltraRig;
export default MeshyUltraRig;
