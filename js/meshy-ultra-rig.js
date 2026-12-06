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
};

// Lỗi ĐÃ BIẾT của case Hòa Thượng 3 — lấy từ
// ~/workspace/hoathuong3-zip-analysis/pkg/BAO_CAO.md (không bịa thêm).
// rc_hoathuong.json kèm theo: 59 xương, 9 clip, 51 FAIL / 81 điểm kiểm,
// điểm legacy 90 / điểm mới 81. Panel này là DỮ LIỆU LỊCH SỬ, không phải
// kết quả đo lại từ file đang mở.
export const HOATHUONG3_KNOWN_ISSUES = [
  { id: 'HT3-head-chest', part: 'Đầu / ngực', issue: 'Đầu chibi ăn vào ngực lúc nghỉ (do lưới Meshy, phải sửa trong Blender).', source: 'BAO_CAO.md — "Do lưới Meshy, phải sửa trong Blender"' },
  { id: 'HT3-knee-rest', part: 'Gối (rest pose)', issue: 'Rest pose gối gập sẵn 24–27°.', source: 'BAO_CAO.md — "Do lưới Meshy, phải sửa trong Blender"' },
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
  clipEdits: [],        // log các lần sửa keyframe (đã backup)
  backupLog: [],
  t2m: null,            // plan text-to-motion gần nhất
  sm: { current: 'Idle', blendSec: 0.25, last: null, history: [] },
  repair: null,         // kết quả runRepairChecks() gần nhất
  graphBone: 'hips', graphAxis: 'y',
  smartRig: null,       // kết quả generateSmartRig gần nhất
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
  const byName = Object.fromEntries(S.bones.map((b) => [b.name, b]));
  const r = byName[rootName], m = byName[midName], e = byName[endName];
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
  scene.traverse((o) => { if (o && o.isBone) byName[o.name] = o; });
  const applied = [];
  const rotX = (bone, deg, label) => {
    if (!bone) return;
    bone.rotateX(rad(deg));
    applied.push(`${label || bone.name}: ${deg}°`);
  };
  // Foot roll: gót -> mũi = xoay Foot quanh X; toe roll = xoay Toe/Ball.
  const footL = byName['mixamorig:LeftFoot'] || byName.LeftFoot;
  const footR = byName['mixamorig:RightFoot'] || byName.RightFoot;
  const toeL = byName['mixamorig:LeftToeBase'] || byName.LeftToeBase;
  const toeR = byName['mixamorig:RightToeBase'] || byName.RightToeBase;
  if (S.footRollDeg) { rotX(footL, S.footRollDeg, 'Foot_L roll'); rotX(footR, S.footRollDeg, 'Foot_R roll'); }
  if (S.toeRollDeg) { rotX(toeL, S.toeRollDeg, 'Toe_L roll'); rotX(toeR, S.toeRollDeg, 'Toe_R roll'); }
  // Pole target: xoay nhẹ khớp giữa (khuỷu/gối) theo góc pole đã đặt.
  const elbL = byName['mixamorig:LeftForeArm'], elbR = byName['mixamorig:RightForeArm'];
  const kneeL = byName['mixamorig:LeftLeg'], kneeR = byName['mixamorig:RightLeg'];
  if (S.poleElbowDeg) { rotX(elbL, S.poleElbowDeg, 'Elbow pole'); rotX(elbR, S.poleElbowDeg, 'Elbow pole'); }
  if (S.poleKneeDeg) { rotX(kneeL, S.poleKneeDeg, 'Knee pole'); rotX(kneeR, S.poleKneeDeg, 'Knee pole'); }
  scene.updateMatrixWorld(true);
  scanBones();
  return { ok: true, applied, backupVia: bk.via, note: 'Offset procedural trong trình duyệt — không phải IK solver đầy đủ của Blender; muốn IK thật thì xuất GLB sang Blender.' };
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

// Phát 1 clip procedural lên mixer của host (nếu có). Cần THREE để dựng
// THREE.AnimationClip từ track dữ liệu {bone, axis, unit, times, values}.
export async function playProceduralClip(procClip, { speed = 1, loop = true } = {}) {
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
  // Map tên bone procedural (hips/spine/armL...) -> tên xương thật (Mixamo).
  const boneMap = {
    hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2',
    head: 'mixamorig:Head', neck: 'mixamorig:Neck',
    armL: 'mixamorig:LeftArm', armR: 'mixamorig:RightArm',
    forearmL: 'mixamorig:LeftForeArm', forearmR: 'mixamorig:RightForeArm',
    legL: 'mixamorig:LeftUpLeg', legR: 'mixamorig:RightUpLeg',
    calfL: 'mixamorig:LeftLeg', calfR: 'mixamorig:RightLeg',
    footL: 'mixamorig:LeftFoot', footR: 'mixamorig:RightFoot',
  };
  const tracks = [];
  for (const t of clip.tracks || []) {
    const boneName = boneMap[t.bone] || t.bone;
    const times = Float32Array.from(t.times);
    let values;
    if (t.unit === 'm') {
      // Track dịch chuyển (hips bob): VectorKeyframeTrack, chỉ trục y.
      values = new Float32Array(t.times.length * 3);
      for (let i = 0; i < t.times.length; i++) values[i * 3 + 1] = t.values[i];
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
  if (!tracks.length) return { ok: false, reason: 'Clip không có track nào.' };
  const threeClip = new THREE.AnimationClip(clip.name || clip.id, clip.duration, tracks);
  const action = mixer.clipAction(threeClip);
  action.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  action.timeScale = speed;
  action.play();
  return { ok: true, clip: clip.id, name: clip.name, duration: clip.duration, tracks: tracks.length, speed, loop };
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
      selectClip(clip.id);
      playProceduralClip(S.currentProcClip, { speed: 1, loop: true }).catch(() => {});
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
    ],
    badFrames: rows,
    suggestions: [
      rows.slide.length ? `Foot sliding ${rows.slide.length} frame (tệ nhất ${fmt(maxSlide, 4)} m/frame): khóa chân tiếp đất (foot lock) hoặc giảm tốc độ root — nút "Sửa" bên dưới chỉ sửa trên clip procedural đang chọn.` : null,
      rows.ground.length ? `Chân chìm dưới đất ${rows.ground.length} frame (thấp nhất ${fmt(minFootY, 4)} m): nâng hips/root ở các frame lỗi.` : null,
      rows.handBody.length ? `Tay chạm thân ${rows.handBody.length} frame (gần nhất ${fmt(minHandBody, 4)} m): đẩy tay ra ngoài thân ở các frame lỗi — xem thêm lỗi đã biết Hòa Thượng 3 (tay chạm thân 11–17%).` : null,
      rows.jitter.length ? `Jitter ${rows.jitter.length} frame (tệ nhất ${fmt(maxJitter, 2)}°/frame): làm mịn (smooth) track rotation.` : null,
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
    textToAnimation(inp.value, {
      speed: Number(sp.value) || 1,
      duration: du.value ? Number(du.value) : null,
      loop: loopCb.checked, rootMotion: rmCb.checked,
    });
  };
  sec.appendChild(goBtn);
  const samples = el('p', 'mu-note', 'Thử nhanh: ');
  for (const s of TEXT2MOTION_SAMPLES.slice(0, 4)) {
    const b = el('button', 'mu-ghost', s);
    b.onclick = () => { inp.value = s; goBtn.onclick(); };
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
  sec.appendChild(el('p', 'mu-note', `Ngưỡng đo: trượt chân &gt; ${REPAIR_THRESHOLDS.slidePerFrameM} m/frame khi tiếp đất (y &lt; ${REPAIR_THRESHOLDS.contactYM} m); chân dưới y=${REPAIR_THRESHOLDS.groundPenM} m; tay cách trục thân &lt; ${REPAIR_THRESHOLDS.handBodyM} m; jitter &gt; ${REPAIR_THRESHOLDS.jitterDegPerFrame}°/frame. Đo bằng cách chạy clip trên mixer rồi đọc vị trí world từng frame.`));
  const runBtn = el('button', null, 'Chạy kiểm tra repair trên clip đang phát');
  runBtn.onclick = async () => { runBtn.disabled = true; runBtn.textContent = 'Đang đo…'; await runRepairChecks(); runBtn.disabled = false; runBtn.textContent = 'Chạy kiểm tra repair trên clip đang phát'; };
  sec.appendChild(runBtn);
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
  sectionShell(root, 'mu-rig-sec-ik', '', null);
  sectionShell(root, 'mu-rig-sec-t2m', '', null);
  sectionShell(root, 'mu-rig-sec-timeline', '', null);
  sectionShell(root, 'mu-rig-sec-sm', '', null);
  sectionShell(root, 'mu-rig-sec-repair', '', null);
  renderRigSection();
  renderIKSection();
  renderT2M();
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
  clipLibraryStats, findClipByKind, listClips, selectClip,
  textToAnimation, playProceduralClip,
  timelineKeyframes, moveKeyframe, graphCurveData,
  transitionTo, setBlendSec, stateMachineStatus,
  runRepairChecks, applyRepairFix,
  RIG_TYPES, SKELETON_TEMPLATES, RIG_STATES, REPAIR_THRESHOLDS,
  HOATHUONG3_KNOWN_ISSUES, HOATHUONG3_META,
};

if (typeof window !== 'undefined') window.MeshyUltraRig = MeshyUltraRig;
export default MeshyUltraRig;
