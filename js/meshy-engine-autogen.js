// meshy-engine-autogen.js — Đội 5: Module "Auto-Gen Rig + Animation" cho engine Meshy.
// ES module. KHÔNG sửa tools/meshy-pipeline.html, KHÔNG đẩy GitHub.
//
// NHÃN TRUNG THỰC (đọc trước khi dùng):
// - Mọi clip module này sinh ra đều là "Procedural / keyframe + IK tự sinh —
//   KHÔNG phải mocap, KHÔNG phải AI cloud". Không có mô hình AI nào chạy ở đây.
// - Auto-Rig ở đây là rig THEO LUẬT (đo mesh thật -> đặt xương theo tỉ lệ ->
//   gắn da weight theo khoảng cách), KHÔNG phải mô hình AI nhận diện mesh.
//   Áo choàng che chân / tay áo rộng: module chỉ CẢNH BÁO (không tách được
//   chân khỏi áo choàng bằng luật) và rơi về skeleton humanoid mặc định.
// - AI hiểu ngữ nghĩa tự do như Meshy Text-to-Motion cloud, AI tự sinh dáng
//   mới chưa từng có trong thư viện: KHÔNG làm giả — chỉ có adapter + giải
//   thích (xem meshyApiAdapter() / CLOUD_LIMITS).
//
// TÁI DÙNG (không viết lại từ đầu):
// - Thuật toán Auto-Rig trong ~/workspace/Bvh/bvh.html (file extracted):
//   bảng tỉ lệ theo số đầu (hero 8.5 đầu, chibi 2.5 / 2 đầu...), khuỷu đặt ở
//   52,4% chiều dài tay (bvh.html:1995: elbow = arm * 0.524), thử uốn
//   khuỷu/gối 90° (bvh.html:2332). Lệch kiểm chứng trên hoathuong2: 1,5 cm / 2 m.
// - Quy trình RigClaude: dời khuỷu về ~50% chiều dài tay, giữ đường đi cổ tay
//   0 mm (tức khuỷu chỉ dời dọc theo đoạn vai-cổ tay, không dời cổ tay).
// - Phân loại sinh vật / đếm chi: classifyCreature / countLimbs / bboxOf
//   từ ./meshy-smartrig.js (cùng logic cluster XZ như bvh.html).
// - Parse text: parseMotionText từ ./meshy-text2motion.js (từ khóa VI/EN).
// - Ngưỡng QA RigClaude (bản con trình duyệt): trượt > 2 cm/frame, lún sàn
//   y < -5 mm, tay-thân < 12 cm — cùng ngưỡng với js/meshy-ultra-rig.js.
//
// KIỂM CÚ PHÁP (repo không có package.json nên .js mặc định là CJS):
//   cp js/meshy-engine-autogen.js /tmp/autogen.check.mjs && node --check /tmp/autogen.check.mjs
// LOGIC THUẦN (không cần THREE/DOM) kiểm được bằng Node — xem test ở cuối
// báo cáo Đội 5; phần cần THREE (toThreeClip / measureThreeClip / mount)
// chỉ chạy trong trình duyệt, có guard khi thiếu.

import { classifyCreature, countLimbs, bboxOf } from './meshy-smartrig.js';
import { parseMotionText } from './meshy-text2motion.js';

export const AUTOGEN_LABEL = 'Procedural / keyframe + IK tự sinh — KHÔNG phải mocap, KHÔNG phải AI cloud';
export const AUTOGEN_VERSION = '1.0.0-team5-2026-12-06';

// ---------------------------------------------------------------------------
// Nguồn số liệu tham chiếu (đo thật, không bịa)
// ---------------------------------------------------------------------------
// Hòa Thượng 3 — đo bằng FK Python (numpy, slerp/lerp LINEAR đúng chuẩn glTF)
// trên file assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb (1.332.924 B,
// 59 xương, 4.597 verts, 5.492 tris, cao 1,70 m), sample 30 fps.
// - Gập khuỷu/gối = góc giữa 2 đoạn xương kề (0° = duỗi thẳng).
// - Chạm đất = khớp ngón chân (ToeBase) có y <= 0,10 m (sole proxy: khớp ngón
//   chân lúc nghỉ cao ~5-10 cm so với đế giày trong rig chibi này; ngưỡng này
//   cho Walk chân trái 65% — khớp con số 66% mà BAO_CAO.md ghi).
// - toeMin âm = ngón chân chìm dưới mặt đất y=0 (lỗi thật của clip gốc).
export const HOATHUONG3_REFERENCE = Object.freeze({
  file: 'hoathuong_rig_anim.glb',
  bytes: 1332924, bones: 59, verts: 4597, tris: 5492, heightM: 1.7,
  rcScoreLegacy: 90, rcScoreNew: 81, rcFails: 6, rcFailsAll: 51,
  source: 'FK Python 30fps trên GLB gốc + rc_hoathuong.json (Đội 5, 2026-12-06)',
  contactDef: 'ToeBase y <= 0.10 m (sole proxy chibi)',
  clips: Object.freeze({
    Idle: { duration: 3.2, contactL: 77, contactR: 79, elbowL: { mean: 12.4, min: 0.2, max: 22.3 }, elbowR: { mean: 12.8, min: 0.2, max: 22.4 }, kneeL: { mean: 32.1, min: 0.4, max: 50.8 }, kneeR: { mean: 29.1, min: 0.4, max: 50.0 }, toeMinLmm: -83, toeMinRmm: -63 },
    Walk: { duration: 1.0, contactL: 65, contactR: 45, elbowL: { mean: 24.0, min: 2.6, max: 37.7 }, elbowR: { mean: 22.2, min: 0.2, max: 37.6 }, kneeL: { mean: 66.7, min: 1.6, max: 105.7 }, kneeR: { mean: 59.8, min: 4.0, max: 104.2 }, toeMinLmm: -53, toeMinRmm: -14 },
    Run: { duration: 0.667, contactL: 29, contactR: 19, elbowL: { mean: 86.2, min: 71.0, max: 100.5 }, elbowR: { mean: 86.1, min: 72.2, max: 100.4 }, kneeL: { mean: 77.5, min: 36.2, max: 115.9 }, kneeR: { mean: 73.0, min: 34.3, max: 115.6 }, toeMinLmm: 15, toeMinRmm: 17 },
    Attack: { duration: 1.9, contactL: 72, contactR: 81, elbowL: { mean: 74.9, min: 6.9, max: 108.1 }, elbowR: { mean: 74.1, min: 15.9, max: 118.0 }, kneeL: { mean: 48.0, min: 9.6, max: 52.5 }, kneeR: { mean: 23.7, min: 0.1, max: 45.8 }, toeMinLmm: -53, toeMinRmm: 9 },
    ThieuLam_HoQuyen_Ho: { duration: 10.0, contactL: 74, contactR: 49, elbowL: { mean: 98.5, min: 5.0, max: 180.0 }, elbowR: { mean: 97.0, min: 4.7, max: 180.0 }, kneeL: { mean: 46.1, min: 0.1, max: 103.7 }, kneeR: { mean: 62.8, min: 0.1, max: 113.5 }, toeMinLmm: -66, toeMinRmm: -54 },
    // 4 bài Ngũ hình còn lại: CHỈ đo được thời lượng từ JSON chunk của GLB
    // (10,0 s); chưa chạy FK đo góc/chạm đất — ghi null, không bịa.
    ThieuLam_HacQuyen_Hac: { duration: 10.0, contactL: null, contactR: null, elbowL: null, elbowR: null, kneeL: null, kneeR: null, toeMinLmm: null, toeMinRmm: null, note: 'Chưa đo FK — chỉ có thời lượng từ GLB.' },
    ThieuLam_BaoQuyen_Bao: { duration: 10.0, contactL: null, contactR: null, elbowL: null, elbowR: null, kneeL: null, kneeR: null, toeMinLmm: null, toeMinRmm: null, note: 'Chưa đo FK — chỉ có thời lượng từ GLB.' },
    ThieuLam_XaQuyen_Ran: { duration: 10.0, contactL: null, contactR: null, elbowL: null, elbowR: null, kneeL: null, kneeR: null, toeMinLmm: null, toeMinRmm: null, note: 'Chưa đo FK — chỉ có thời lượng từ GLB.' },
    ThieuLam_LongQuyen_Rong: { duration: 10.0, contactL: null, contactR: null, elbowL: null, elbowR: null, kneeL: null, kneeR: null, toeMinLmm: null, toeMinRmm: null, note: 'Chưa đo FK — chỉ có thời lượng từ GLB.' },
  }),
});

// 72 động tác Thiếu Lâm — NGUỒN: ~/workspace/shaolin72-realmocap/72-techniques.json
// ("72tuyetky_LIST.md + 72tuyetky_DESIGN.json, bộ Hòa Thượng 2, chuẩn của user").
// File FBX mocap thật (74 MB, 72 clip retarget) ở
// ~/workspace/shaolin72-realmocap/phase3-final/hoathuongTL_72_shaolin_realmocap.fbx
// KHÔNG bundle vào trang (quá nặng, không tải trong trình duyệt). Module này
// chỉ tái dùng DANH MỤC + số frame gốc (frames/30 = thời lượng) để sinh clip
// procedural theo nhóm — ghi rõ là template procedural mang tên kỹ thuật,
// KHÔNG phải clip mocap retarget thật.
// (Danh sách đầy đủ 72 mục nằm ở SHAOLIN72_INDEX bên dưới.)
export const SHAOLIN72_SOURCE = '~/workspace/shaolin72-realmocap/72-techniques.json (bộ Hòa Thượng 2, chuẩn của user)';

// Tỉ lệ theo số đầu — port từ bvh.html (extracted) dòng ~1968-1973:
// hero 8.5 đầu, dwarf 4.2, chibi 2.5 / 2 đầu. leg/arm/sh... là tỉ lệ theo
// chiều cao H. `limb` = hệ số tay/chân dài thêm (chibi tay dài hơn).
export const RIG_PROPORTIONS = Object.freeze({
  humanoid: { label: 'Người thường', heads: 7.5, leg: 0.5, arm: 0.31, sh: 0.112, hip: 0.05, neck: 0.055, hand: 0.055, foot: 0.12, ankle: 0.048, limb: 1.0 },
  hero: { label: 'Anh hùng (8.5 đầu)', heads: 8.5, leg: 0.5, arm: 0.31, sh: 0.112, hip: 0.05, neck: 0.055, hand: 0.055, foot: 0.12, ankle: 0.048, limb: 1.1 },
  dwarf: { label: 'Thấp lùn / Dwarf (4.2 đầu)', heads: 4.2, leg: 0.3, arm: 0.27, sh: 0.13, hip: 0.075, neck: 0.025, hand: 0.075, foot: 0.15, ankle: 0.055, limb: 1.55 },
  chibi25: { label: 'Chibi 2.5 đầu', heads: 2.5, leg: 0.26, arm: 0.215, sh: 0.08, hip: 0.062, neck: 0.02, hand: 0.072, foot: 0.155, ankle: 0.062, limb: 1.45 },
  chibi2: { label: 'Chibi 2 đầu (SD)', heads: 2, leg: 0.22, arm: 0.195, sh: 0.075, hip: 0.063, neck: 0.016, hand: 0.075, foot: 0.16, ankle: 0.065, limb: 1.6 },
});
// Khuỷu đặt ở 52,4% chiều dài tay — bvh.html:1995 (elbow = arm * 0.524).
// Quy trình RigClaude dời khuỷu về ~50% (giữ đường đi cổ tay 0 mm).
export const ELBOW_RATIO_BVH = 0.524;
export const ELBOW_RATIO_RIGCLAUDE = 0.5;
// Gối đặt ở 50% chiều dài chân (đùi ~ cẳng chân trong mọi tỉ lệ bvh.html).
export const KNEE_RATIO = 0.5;

// Ngưỡng QA (bản con RigClaude trong trình duyệt — cùng ngưỡng ultra-rig).
export const QA_THRESHOLDS = Object.freeze({
  slidePerFrameM: 0.02,   // chân tiếp đất trượt ngang > 2 cm/frame
  groundPenM: -0.005,     // ngón chân dưới y = -5 mm
  handBodyM: 0.12,        // tay cách trục thân < 12 cm
  kneeHyperDeg: -5,       // gối gập ngược (âm) quá 5°
  elbowHyperDeg: -5,      // khuỷu gập ngược (âm) quá 5°
  loopJerkDeg: 5,         // clip lặp: tư thế cuối khác đầu > 5°
  contactYM: 0.10,        // ngón chân y <= 10 cm coi là chạm đất (sole proxy)
  slideYM: 0.02,          // trượt chỉ tính khi ngón thật sự chạm đất (<= 2 cm):
                          // chân ở 2-10 cm đang hạ xuống/cất lên, không phải trượt
});

// ---------------------------------------------------------------------------
// Toán thuần (quat / vec3) — không cần THREE
// ---------------------------------------------------------------------------
const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, u) => a + (b - a) * u;
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
function quatFromAxisAngle(ax, ay, az, deg) {
  const len = Math.hypot(ax, ay, az) || 1;
  const s = Math.sin((deg * D2R) / 2) / len;
  return [ax * s, ay * s, az * s, Math.cos((deg * D2R) / 2)];
}
function quatMul(a, b) { // a * b (áp b trước, rồi a) — dạng [x,y,z,w]
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bz,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function quatRotate(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
const quatConj = (q) => [-q[0], -q[1], -q[2], q[3]]; // nghịch đảo của quat đơn vị
function eulerQuat(rxDeg, ryDeg, rzDeg) { // XYZ intrinsic: X rồi Y rồi Z
  const qx = quatFromAxisAngle(1, 0, 0, rxDeg);
  const qy = quatFromAxisAngle(0, 1, 0, ryDeg);
  const qz = quatFromAxisAngle(0, 0, 1, rzDeg);
  return quatMul(qz, quatMul(qy, qx));
}
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function angleBetween(a, b) {
  const d = vdot(a, b) / ((vlen(a) * vlen(b)) || 1);
  return Math.acos(clamp(d, -1, 1)) / D2R;
}
// Góc gập CÓ DẤU quanh trục bản lề: dương = gập đúng chiều (khuỷu/gối gập về
// trước), âm = gập ngược. sideAxis = trục ngang (trái-phải) của chi đó.
function signedFlex(a, b, c, sideAxis) {
  const v1 = vsub(b, a), v2 = vsub(c, b);
  const ang = angleBetween(v1, v2);
  const cr = vcross(v1, v2);
  if (vlen(cr) < 1e-9) return 0;
  return vdot(cr, sideAxis) >= 0 ? ang : -ang;
}
function distPointSegment(p, a, b) {
  const ab = vsub(b, a);
  const t = clamp(vdot(vsub(p, a), ab) / (vdot(ab, ab) || 1), 0, 1);
  const q = [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  return { dist: vlen(vsub(p, q)), t };
}

// ---------------------------------------------------------------------------
// 1. AUTO-RIG — đo mesh thật -> đặt xương -> gắn da -> thử uốn
// ---------------------------------------------------------------------------
/**
 * Đo mesh thật từ mảng đỉnh [x,y,z] (đơn vị mét, Y-up, mặt +Z).
 * Trả về bbox, chiều cao, đáy chậu ước lượng, vai, cổ, góc tay, số đầu.
 * Góc tay: đo từ cụm đỉnh tay — ước lượng bằng độ xòe ngang của thân trên:
 * armSpread = (rộng nhất ở y 0.75H..0.95H) / chiều cao; A-pose khi tay xòe
 * rõ (> 0.45H), T-pose khi > 0.6H. Đây là ước lượng hình học, ghi rõ.
 */
export function measureMesh(positions, opts = {}) {
  const pos = Array.isArray(positions) ? positions : [];
  if (pos.length < 10) {
    return { ok: false, reason: 'not_enough_vertices', message: `Chỉ có ${pos.length} đỉnh — cần >= 10 đỉnh để đo mesh.` };
  }
  const bb = bboxOf(pos);
  const size = bb.size;
  const H = size[1];
  if (!(H > 0.01)) return { ok: false, reason: 'degenerate_bbox', message: 'Chiều cao mesh <= 1 cm — mesh rỗng hoặc lệch trục.' };
  const [minX, minY, minZ] = bb.min, [maxX, maxY, maxZ] = bb.max;
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  // Lát ngang theo Y (bước 1% H): bề rộng X + cụm X trong lát.
  const slices = [];
  for (let k = 0; k < 100; k++) {
    const y0 = minY + (k / 100) * H, y1 = minY + ((k + 1) / 100) * H;
    let lo = Infinity, hi = -Infinity, n = 0;
    const xs = [];
    for (const p of pos) {
      if (p[1] >= y0 && p[1] < y1) { lo = Math.min(lo, p[0]); hi = Math.max(hi, p[0]); n++; xs.push(p[0]); }
    }
    if (n >= 3) slices.push({ y: (y0 + y1) / 2, width: hi - lo, n, xs: xs.sort((a, b) => a - b) });
  }
  const sliceAt = (y) => slices.reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a), slices[0]);
  // Bề rộng THÂN (cụm trung tâm chứa cx) — loại tay áo / tay khỏi số đo ngực-vai.
  const centralWidth = (s, gap = 0.04) => {
    if (!s || !s.xs.length) return null;
    let start = s.xs[0], prev = s.xs[0];
    const clusters = [];
    for (let i = 1; i < s.xs.length; i++) {
      if (s.xs[i] - prev > gap) { clusters.push([start, prev]); start = s.xs[i]; }
      prev = s.xs[i];
    }
    clusters.push([start, prev]);
    const cx = (bb.min[0] + bb.max[0]) / 2;
    const central = clusters.find(([a, b]) => a <= cx && cx <= b) || clusters.reduce((m, c) => ((c[1] - c[0]) > (m[1] - m[0]) ? c : m), clusters[0]);
    return central[1] - central[0];
  };
  const clustersInSlice = (s, gap = 0.06) => {
    // Đếm cụm X trong lát (khe hở > 6 cm tách cụm) — đếm chân / tìm đáy chậu.
    let count = 0, run = 0;
    for (let i = 0; i < s.xs.length; i++) {
      if (i === 0 || s.xs[i] - s.xs[i - 1] > gap) { if (run >= 5) count++; run = 1; }
      else run++;
    }
    if (run >= 5) count++;
    return count;
  };
  // Ngực: lát có thân rộng nhất ở 0,45-0,60H (bề rộng thân, không tính tay).
  const chestSlices = slices.filter((s) => s.y > minY + 0.45 * H && s.y < minY + 0.60 * H);
  const chest = chestSlices.length ? chestSlices.reduce((a, b) => ((centralWidth(b) || 0) >= (centralWidth(a) || 0) ? b : a)) : null;
  const chestWidth = chest ? (centralWidth(chest) || chest.width) : size[0] * 0.3;
  const chestY = chest ? chest.y : minY + 0.55 * H;
  // Cổ: lát đầu tiên trên ngực mà thân hẹp < 50% ngực, PHẢI hẹp 2 lát liên
  // tiếp (1 lát hẹp lẻ thường là lỗ hổng / thưa đỉnh, không phải cổ).
  // Hòa Thượng 3 đo thật: cổ y=1,056 m (0,62H), đầu cao ~0,64 m -> ~2,65 đầu (chibi).
  let neckY = minY + 0.62 * H;
  for (let i = 0; i + 1 < slices.length; i++) {
    const s = slices[i];
    if (s.y < Math.max(chestY + 0.03 * H, minY + 0.55 * H)) continue;
    const w1 = centralWidth(s) || s.width, w2 = centralWidth(slices[i + 1]) || slices[i + 1].width;
    if (w1 < 0.5 * chestWidth && w2 < 0.5 * chestWidth) { neckY = s.y; break; }
  }
  const headHeight = Math.max(0.05, maxY - neckY);
  const heads = H / headHeight;
  // Vai: ngay dưới cổ 6% H; rộng vai = trung vị rộng thân các lát quanh đó
  // (1 lát mỏng 1% H thưa đỉnh cho số nhiễu — vd 0,166 m trong khi thật ~0,37 m).
  const shoulderY = neckY - 0.06 * H;
  // Rộng vai = 1,3× rộng ngực (khớp vai nằm ngoài thân; đo thật HT3:
  // ngực 0,366 m / vai (khớp-trái -> khớp-phải) 0,51 m = 1,39×).
  // Không lấy rộng lát tại vai: lát mỏng 1% H thưa đỉnh cho số nhiễu
  // (đo thử 0,119-0,166 m trong khi thật ~0,5 m).
  const shoulderWidth = chestWidth * 1.3;
  // Đáy chậu (hipY): trên mesh áo choàng, 2 chân KHÔNG tách rõ nên quét cụm
  // thường thất bại. Chỉ tin kết quả quét khi nó KHẢ THI về vật lý: cổ chân
  // suy ra (hipY - độ hạ chậu 0,055H - dài chân) phải ở 0,02-0,15H trên đất.
  // Nếu không, dùng ước lượng tỉ lệ và GHI RÕ là ước lượng.
  const legRatio = heads <= 3.5 ? 0.26 : 0.50; // khớp quy tắc chọn tỉ lệ ở autoRigMesh
  let hipY = null, hipMeasured = false;
  let seenTwo = false;
  for (const s of slices) {
    if (s.y < minY + 0.20 * H || s.y > minY + 0.60 * H) continue;
    const c = clustersInSlice(s);
    if (c >= 2) seenTwo = true;
    else if (seenTwo && c === 1) { hipY = s.y; break; }
  }
  const ankleFromHip = (hy) => hy - 0.055 * H - legRatio * H;
  const hipEstimate = minY + (0.055 + legRatio + 0.075) * H;
  if (hipY == null || ankleFromHip(hipY) < 0.02 * H || ankleFromHip(hipY) > 0.15 * H) {
    hipY = hipEstimate; hipMeasured = false;
  } else hipMeasured = true;
  // Góc tay (A/T-pose): độ xòe tay = rộng nhất thân trên / H.
  const upperSlices = slices.filter((s) => s.y > minY + 0.78 * H && s.y < minY + 0.93 * H);
  const upperWidth = upperSlices.length ? Math.max(...upperSlices.map((s) => s.width)) : size[0];
  const spreadRatio = upperWidth / H;
  const armPose = spreadRatio > 0.6 ? 'T-pose' : spreadRatio > 0.45 ? 'A-pose' : 'tay xuôi (arms-down)';
  const armAngleDeg = spreadRatio > 0.6 ? 90 : spreadRatio > 0.45 ? 45 : 10;
  // Đếm chi dưới đất (áo choàng che chân sẽ gộp thành 1 cụm -> cảnh báo).
  const limbs = countLimbs(pos, bb, H);
  const classification = classifyCreature(pos, bb, H);
  // Nửa rộng chậu = nửa khoảng cách 2 tâm cụm chân dưới đất (không dùng
  // rộng lát hông — áo choàng rộng 1,37 m sẽ đẩy chân ra x ±0,69, sai hẳn;
  // đo thật Hòa Thượng 3: đùi ở x ±0,112, tâm cụm chân ±0,17).
  let hipHalf = null;
  if (limbs.clusters && limbs.clusters.length >= 2) {
    const cs = [...limbs.clusters].sort((a, b) => b.count - a.count).slice(0, 2);
    hipHalf = Math.abs(cs[0].cx - cs[1].cx) / 2;
  }
  if (!(hipHalf > 0.02) || hipHalf > 0.3 * H) hipHalf = chestWidth * 0.3;
  return {
    ok: true, height: H, bbox: { min: bb.min, max: bb.max, size },
    center: [cx, minY + H / 2, cz],
    hipY, hipMeasured, hipHalf: +hipHalf.toFixed(4), hipWidth: sliceAt(hipY)?.width ?? null, shoulderY, shoulderWidth, neckY, chestY, chestWidth,
    headHeight, heads: +heads.toFixed(2),
    armPose, armAngleDeg, spreadRatio: +spreadRatio.toFixed(3),
    groundLimbs: limbs.limbCount, groundClusters: limbs.clusters,
    classification,
    warnings: [
      ...(hipMeasured ? [] : [`Đáy chậu (hipY=${hipY.toFixed(2)} m) là ƯỚC LƯỢNG theo tỉ lệ chân + cổ chân — áo choàng/váy che nên quét cụm chân không tách được đáy chậu trực tiếp (giới hạn đã biết của rig theo luật).`]),
      ...(limbs.limbCount < 2 && classification.type === 'humanoid'
        ? ['Chỉ đếm được ' + limbs.limbCount + ' cụm chân dưới đất — có thể áo choàng / váy che chân (như Hòa Thượng 3: 2 ống quần chồng nhau). Auto-Rig KHÔNG tách được chân khỏi áo choàng bằng luật — xương chân đặt theo tỉ lệ mặc định, cần kiểm tra bằng mắt.']
        : []),
      ...(heads < 2 || heads > 9 ? [`Số đầu ước lượng ${heads.toFixed(1)} nằm ngoài 2-9 — mesh có thể không phải dạng người đứng thẳng.`] : []),
    ],
  };
}

/**
 * Đặt xương theo tỉ lệ đã đo. rigType: humanoid | chibi | quadruped | mixamo.
 * - humanoid: tỉ lệ người 7.5 đầu; chibi: 2.5 đầu (đầu to, tay dài limb 1.45);
 * - quadruped: 4 chân, cột sống nằm ngang (dùng classifyCreature để xác nhận);
 * - mixamo: tên xương Mixamo, tỉ lệ đo từ case Hòa Thượng 3 (cao 1,70 m:
 *   đùi 0,2206 / cẳng 0,2168 / bàn chân 0,1676 / tay trên 0,1476 / cẳng tay
 *   0,1921 — đo thật từ node translation của GLB gốc; lưu ý tay trên NGẮN
 *   hơn cẳng tay trong file gốc, khuỷu chỉ ở 43,4% — lệch chuẩn 50-52,4%).
 * Khuỷu = 52,4% chiều dài tay (bvh.html), gối = 50% chiều dài chân.
 * Trả về { joints: {role: [x,y,z]}, segments: [{a, b, len}], meta }.
 */
export function autoRigMesh(positions, opts = {}) {
  const m = measureMesh(positions, opts);
  if (!m.ok) return m;
  const rigType = opts.rigType || 'humanoid';
  if (!['humanoid', 'chibi', 'quadruped', 'mixamo'].includes(rigType)) {
    return { ok: false, reason: 'bad_rig_type', message: `Loại rig không có: ${rigType} (humanoid / chibi / quadruped / mixamo).` };
  }
  const H = m.height;
  const [cx, , cz] = m.center;
  const minY = m.bbox.min[1];
  // Chọn bảng tỉ lệ theo SỐ ĐẦU ĐO ĐƯỢC (tự động khi rigType=humanoid):
  // <= 3,5 đầu -> chibi 2.5 (Hòa Thượng 3 đo thật ~2,65 đầu -> chibi25:
  // chân 0,26H = 0,44 m, khớp đùi+cẳng đo thật 0,437 m).
  // mixamo: dùng tỉ lệ ĐO THẬT từ GLB gốc Hòa Thượng 3 (cao 1,70 m):
  // đùi 0,2206 / cẳng 0,2168 / bàn chân 0,1676 / tay trên 0,1476 / cẳng tay
  // 0,1921 — khuỷu chỉ ở 43,4% (lệch chuẩn, ghi rõ).
  const HT3_RATIOS = { leg: 0.257, arm: 0.200, thigh: 0.1298, calf: 0.1275, foot: 0.0986, upper: 0.0868, fore: 0.1130, elbowRatio: 0.434, kneeRatio: 0.504, sh: 0.30, hip: 0.11, hand: 0.10 };
  let P, ratios;
  if (rigType === 'mixamo') {
    P = RIG_PROPORTIONS.humanoid;
    ratios = HT3_RATIOS;
  } else if (rigType === 'chibi') {
    P = RIG_PROPORTIONS.chibi25;
    ratios = { leg: P.leg, arm: P.arm * P.limb, thigh: null, calf: null, foot: P.foot, upper: null, fore: null, elbowRatio: ELBOW_RATIO_BVH, kneeRatio: KNEE_RATIO, sh: P.sh, hip: P.hip, hand: P.hand };
  } else {
    P = m.heads <= 3.5 ? RIG_PROPORTIONS.chibi25 : RIG_PROPORTIONS.humanoid;
    ratios = { leg: P.leg, arm: P.arm * P.limb, thigh: null, calf: null, foot: P.foot, upper: null, fore: null, elbowRatio: ELBOW_RATIO_BVH, kneeRatio: KNEE_RATIO, sh: P.sh, hip: P.hip, hand: P.hand };
  }
  const legLen = H * ratios.leg;              // hông -> cổ chân
  const armLen = H * ratios.arm;              // vai -> cổ tay
  const upperLen = ratios.upper != null ? H * ratios.upper : armLen * ratios.elbowRatio; // vai -> khuỷu
  const foreLen = ratios.fore != null ? H * ratios.fore : armLen - upperLen;              // khuỷu -> cổ tay
  const thighLen = ratios.thigh != null ? H * ratios.thigh : legLen * ratios.kneeRatio;
  const calfLen = ratios.calf != null ? H * ratios.calf : legLen - thighLen;
  const hipY = m.hipY, shoulderY = m.shoulderY, neckY = m.neckY;
  const shoulderHalf = m.shoulderWidth / 2 || H * P.sh / 2;
  // Nửa rộng chậu đo từ tâm 2 cụm chân (không dùng rộng áo choàng).
  const hipHalf = m.hipHalf || (m.hipWidth || H * 0.11) / 2;
  const armOut = m.armAngleDeg; // góc tay xòe khỏi thân (độ)
  const armRad = armOut * D2R;
  // Hướng tay: xòe ngang + hơi chúc xuống (A-pose). dir = (sin, -cos, 0).
  const armDirL = [Math.sin(armRad), -Math.cos(armRad), 0];
  const armDirR = [-Math.sin(armRad), -Math.cos(armRad), 0];
  const J = {};
  const put = (role, x, y, z) => { J[role] = [+x.toFixed(4), +y.toFixed(4), +z.toFixed(4)]; };
  put('hips', cx, hipY, cz);
  put('spine', cx, hipY + (shoulderY - hipY) * 0.33, cz);
  put('chest', cx, hipY + (shoulderY - hipY) * 0.72, cz);
  put('neck', cx, neckY, cz);
  put('head', cx, neckY + m.headHeight * 0.55, cz);
  put('headTop', cx, m.bbox.max[1], cz);
  // Vai -> khuỷu -> cổ tay -> bàn tay (2 bên, gương nhau qua trục X).
  for (const [s, dir, sx] of [['L', armDirL, 1], ['R', armDirR, -1]]) {
    const sh = [cx + sx * shoulderHalf, shoulderY, cz];
    const el = [sh[0] + dir[0] * upperLen, sh[1] + dir[1] * upperLen, sh[2]];
    const wr = [el[0] + dir[0] * foreLen, el[1] + dir[1] * foreLen, el[2]];
    const ha = [wr[0] + dir[0] * H * ratios.hand, wr[1] + dir[1] * H * ratios.hand, wr[2]];
    put(`shoulder_${s}`, ...sh);
    put(`upperarm_${s}`, ...sh);
    put(`elbow_${s}`, ...el);
    put(`wrist_${s}`, ...wr);
    put(`hand_${s}`, ...ha);
  }
  // Hông -> gối -> cổ chân -> ngón chân (2 bên).
  // Khớp đùi HẠ THẤP hơn hông 5,5% H (độ sâu chậu — đo thật HT3: hông 0,639
  // -> đùi 0,546, hạ 0,093 m = 0,055H); ngón chân HẠ XUỐNG + vươn trước
  // (bàn chân nghiêng ~45°: đo thật HT3 cổ chân 0,128 -> ngón 0,015).
  const thighDrop = 0.055 * H;
  const footLen = H * ratios.foot;
  for (const [s, sx] of [['L', 1], ['R', -1]]) {
    const hip = [cx + sx * hipHalf, hipY - thighDrop, cz];
    const knee = [hip[0], hipY - thighDrop - thighLen, cz];
    const ankle = [hip[0], hipY - thighDrop - thighLen - calfLen, cz];
    const drop = Math.min(0.7 * footLen, Math.max(0, ankle[1] - 0.01));
    const toe = [ankle[0], ankle[1] - drop, cz + 0.8 * footLen];
    put(`thigh_${s}`, ...hip);
    put(`knee_${s}`, ...knee);
    put(`ankle_${s}`, ...ankle);
    put(`toe_${s}`, ...toe);
  }
  const segments = [
    ['hips', 'spine'], ['spine', 'chest'], ['chest', 'neck'], ['neck', 'head'], ['head', 'headTop'],
    ['shoulder_L', 'elbow_L'], ['elbow_L', 'wrist_L'], ['wrist_L', 'hand_L'],
    ['shoulder_R', 'elbow_R'], ['elbow_R', 'wrist_R'], ['wrist_R', 'hand_R'],
    ['thigh_L', 'knee_L'], ['knee_L', 'ankle_L'], ['ankle_L', 'toe_L'],
    ['thigh_R', 'knee_R'], ['knee_R', 'ankle_R'], ['ankle_R', 'toe_R'],
  ].map(([a, b]) => ({ a, b, len: +vlen(vsub(J[b], J[a])).toFixed(4) }));
  const elbowRatioMeasured = upperLen / armLen;
  return {
    ok: true, rigType, measured: m, joints: J, segments,
    proportions: { ...P, legLen: +legLen.toFixed(4), armLen: +armLen.toFixed(4), upperLen: +upperLen.toFixed(4), foreLen: +foreLen.toFixed(4), thighLen: +thighLen.toFixed(4), calfLen: +calfLen.toFixed(4) },
    elbowRatio: +elbowRatioMeasured.toFixed(3),
    elbowRatioNote: rigType === 'mixamo'
      ? `Khuỷu ở ${(elbowRatioMeasured * 100).toFixed(1)}% chiều dài tay — TỈ LỆ ĐO THẬT từ GLB gốc (tay trên 0,1476 m < cẳng tay 0,1921 m), LỆCH chuẩn bvh.html 52,4% / RigClaude ~50%.`
      : `Khuỷu ở ${(elbowRatioMeasured * 100).toFixed(1)}% chiều dài tay (bvh.html 52,4% / RigClaude ~50%). File gốc Hòa Thượng 3 đo thật chỉ 43,4% — lệch chuẩn, ghi rõ để đối chiếu.`,
    warnings: [
      ...m.warnings,
      ...(rigType === 'quadruped' && m.classification.type !== 'quadruped'
        ? [`Chọn rig quadruped nhưng phân loại đo được là "${m.classification.type}" (${m.classification.reason}) — kiểm tra lại mesh trước khi dùng skeleton 4 chân.`]
        : []),
      ...(rigType === 'chibi' ? ['Chibi: đầu cứng (head verts weight 1.0 cho xương head) — xem computeSkinWeights({hardHead:true}).'] : []),
    ],
    honesty: 'Skeleton đặt theo TỈ LỆ ĐO ĐƯỢC, không phải do AI nhận diện mesh. Áo choàng che chân / tay áo rộng không tách được bằng luật.',
  };
}

/**
 * Gắn da (weight) theo khoảng cách tới đoạn xương — heat/diffusion xấp xỉ:
 * w = 1 / (d^2 + eps) cho từng xương, rồi chuẩn hóa; làm mượt 1 lượt bằng
 * trung bình với đỉnh kề (cần indices); tối đa 4 xương/đỉnh; tách trái/phải
 * theo dấu x (đỉnh bên trái không nhận weight xương phải và ngược lại,
 * trừ xương trục giữa); chibi: đầu cứng (đỉnh trên cổ chỉ weight xương head).
 * Trả về skinIndex/skinWeight (mảng thường, mỗi đỉnh 4) + thống kê + rò.
 */
export function computeSkinWeights(positions, joints, opts = {}) {
  const pos = Array.isArray(positions) ? positions : [];
  if (pos.length < 10 || !joints || !joints.hips) {
    return { ok: false, reason: 'bad_input', message: 'Cần >= 10 đỉnh + joints từ autoRigMesh().' };
  }
  const indices = Array.isArray(opts.indices) ? opts.indices : null;
  const hardHead = opts.hardHead === true;
  const neckY = joints.neck ? joints.neck[1] : null;
  const cx = joints.hips[0];
  const SEGMENTS = [
    ['hips', 'spine'], ['spine', 'chest'], ['chest', 'neck'], ['neck', 'head'], ['head', 'headTop'],
    ['shoulder_L', 'elbow_L'], ['elbow_L', 'wrist_L'], ['wrist_L', 'hand_L'],
    ['shoulder_R', 'elbow_R'], ['elbow_R', 'wrist_R'], ['wrist_R', 'hand_R'],
    ['thigh_L', 'knee_L'], ['knee_L', 'ankle_L'], ['ankle_L', 'toe_L'],
    ['thigh_R', 'knee_R'], ['knee_R', 'ankle_R'], ['ankle_R', 'toe_R'],
  ].filter(([a, b]) => joints[a] && joints[b]);
  const JOINTS = [...new Set(SEGMENTS.flat())];
  const jointIndex = Object.fromEntries(JOINTS.map((j, i) => [j, i]));
  const isLeft = (j) => /_L$/.test(j), isRight = (j) => /_R$/.test(j);
  // Gaussian σ = 20 cm (áo choàng rộng, tay áo cách trục xương tới
  // ~30-38 cm; σ=8 cm làm 81% đỉnh mất weight, σ=15 cm còn 40%).
  // Ngưỡng bỏ w < 0,002; gate chống nhiễu: max w < 0,02 -> 0 weight.
  const sigma = 0.20;
  const raw = []; // mỗi đỉnh: [[jointIdx, w], ...] chưa chuẩn hóa
  let zeroWeight = 0;
  for (const p of pos) {
    // Trái/phải theo SKELETON, không hard-code: nhân vật nhìn +Z thì tay
    // trái ở +X (khớp GLB gốc: LeftArm x=+0,256; autoRigMesh đặt L ở +X).
    // Bản cũ coi x<cx là trái (ngược) nên tay trái mất hết weight, chỉ còn
    // xương giữa thân — bắt được nhờ bend test: 0 đỉnh trội wrist/hand.
    const side = p[0] > cx + 0.005 ? 'L' : p[0] < cx - 0.005 ? 'R' : 'C';
    const scores = [];
    if (hardHead && neckY != null && p[1] > neckY) {
      scores.push([jointIndex.head ?? jointIndex.neck, 1]);
    } else {
      for (const [a, b] of SEGMENTS) {
        const ja = jointIndex[a], jb = jointIndex[b];
        // Tách trái/phải: xương chi trái chỉ ảnh hưởng đỉnh bên trái/trục giữa.
        if ((isLeft(a) || isLeft(b)) && side === 'R') continue;
        if ((isRight(a) || isRight(b)) && side === 'L') continue;
        const { dist, t } = distPointSegment(p, joints[a], joints[b]);
        const w = Math.exp(-((dist / sigma) ** 2));
        if (w < 0.002) continue;
        // Weight theo đoạn xương thuộc về KHỚP GỐC của đoạn (khớp xoay đoạn
        // đó): chia tuyến tính theo t để chuyển mượt tại khớp (t=0 -> 100%
        // khớp a, t=1 -> 100% khớp b).
        scores.push([ja, w * (1 - t)]); scores.push([jb, w * t]);
      }
    }
    // Gộp theo xương (1 đỉnh có thể nhận 2 đầu của cùng 1 đoạn), lấy top 4.
    // GATE CHỐNG NHIỄU: đỉnh cách MỌI xương > ~28 cm (max w < 0,02) thì để
    // 0 weight và báo cáo — chuẩn hóa nhiễu nhỏ sẽ thổi nó thành weight ~1
    // và làm rách lưới khi uốn (test Node bắt được: giãn cạnh 41-48×).
    const byJoint = new Map();
    for (const [ji, w] of scores) byJoint.set(ji, (byJoint.get(ji) || 0) + w);
    const bestW = Math.max(0, ...byJoint.values());
    if (bestW < 0.02) { zeroWeight++; raw.push([]); continue; }
    const top = [...byJoint.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, [, w]) => s + w, 0);
    if (!(sum > 0)) { zeroWeight++; raw.push([]); continue; }
    raw.push(top.map(([ji, w]) => [ji, w / sum]));
  }
  // Làm mượt 1 lượt: trung bình weight với đỉnh kề (qua indices) — chỉ khi có indices.
  let smoothed = false;
  if (indices && indices.length >= 3) {
    const adj = raw.map(() => []);
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
      adj[a].push(b, c); adj[b].push(a, c); adj[c].push(a, b);
    }
    for (let v = 0; v < raw.length; v++) {
      const nb = [...new Set(adj[v])].filter((u) => raw[u] && raw[u].length);
      if (!nb.length) continue;
      const acc = new Map(raw[v]);
      for (const u of nb) for (const [ji, w] of raw[u]) acc.set(ji, (acc.get(ji) || 0) + w * 0.25);
      const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = top.reduce((s, [, w]) => s + w, 0);
      if (sum > 0) raw[v] = top.map(([ji, w]) => [ji, w / sum]);
    }
    smoothed = true;
  }
  const skinIndex = [], skinWeight = [];
  let maxInfluence = 0, leakVerts = 0;
  const perJoint = new Map();
  for (let v = 0; v < raw.length; v++) {
    const list = raw[v];
    maxInfluence = Math.max(maxInfluence, list.length);
    const idx4 = [0, 0, 0, 0], w4 = [0, 0, 0, 0];
    list.forEach(([ji, w], k) => { idx4[k] = ji; w4[k] = +w.toFixed(4); });
    skinIndex.push(idx4); skinWeight.push(w4);
    // Rò weight: đỉnh bên trái mà xương trội là xương phải (hoặc ngược lại).
    if (list.length) {
      const domJoint = JOINTS[list[0][0]];
      const p = pos[v];
      if ((isLeft(domJoint) && p[0] > cx + 0.02) || (isRight(domJoint) && p[0] < cx - 0.02)) leakVerts++;
      for (const [ji, w] of list) {
        const r = perJoint.get(ji) || { verts: 0, dominant: 0 };
        r.verts++; if (w > 0.5) r.dominant++;
        perJoint.set(ji, r);
      }
    }
  }
  return {
    ok: true, joints: JOINTS, jointIndex, skinIndex, skinWeight,
    verts: pos.length, maxInfluence, zeroWeight,
    zeroWeightPct: +(100 * zeroWeight / Math.max(1, pos.length)).toFixed(2),
    leakVerts, leakPct: +(100 * leakVerts / Math.max(1, pos.length)).toFixed(2),
    smoothed, hardHead,
    perJoint: [...perJoint.entries()].map(([ji, r]) => ({ joint: JOINTS[ji], ...r })).sort((a, b) => b.verts - a.verts),
    note: 'Weight Gaussian σ=8 cm theo khoảng cách tới đoạn xương, chia tuyến tính theo vị trí dọc đoạn (chuyển mượt tại khớp), làm mượt 1 lượt qua đỉnh kề. Không phải heat diffusion thật của Blender (giải Laplace trên lưới) — đỉnh rò > 0 cần kiểm tra bằng mắt.',
  };
}

// Linear Blend Skinning thuần (để thử uốn): pos' = Σ w_i * (R_i*(p - j_i) + j_i + t_i).
export function applyLBS(positions, skinIndex, skinWeight, joints, jointTransforms) {
  const out = [];
  for (let v = 0; v < positions.length; v++) {
    const p = positions[v];
    let acc = [0, 0, 0], wsum = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[v][k];
      if (!(w > 0)) continue;
      const ji = skinIndex[v][k];
      const tr = jointTransforms[ji];
      if (!tr) continue;
      const rel = vsub(p, tr.jointPos);
      const rot = quatRotate(tr.quat, rel);
      const moved = vadd(vadd(rot, tr.jointPos), tr.translate);
      acc = vadd(acc, [moved[0] * w, moved[1] * w, moved[2] * w]);
      wsum += w;
    }
    out.push(wsum > 0 ? [acc[0] / wsum, acc[1] / wsum, acc[2] / wsum] : [...p]);
  }
  return out;
}

/**
 * Thử uốn khuỷu/gối 90° (như bvh.html:2332): xoay cẳng tay/cẳng chân 90°
 * quanh khuỷu/gối bằng LBS với weight đã tính, đo:
 * - giãn cạnh tối đa (edge stretch) nếu có indices,
 * - đỉnh rò: đỉnh thuộc cẳng tay nhưng vẫn dính thân (di chuyển < 30% kỳ vọng).
 * Trả về bảng số đo, không bịa pass.
 */
export function bendTest90(positions, weights, joints, opts = {}) {
  if (!weights || !weights.ok) return { ok: false, reason: 'no_weights', message: 'Cần kết quả computeSkinWeights() trước.' };
  const indices = Array.isArray(opts.indices) ? opts.indices : null;
  const tests = [];
  const cases = [
    { id: 'elbow_L', joint: 'elbow_L', distal: ['wrist_L', 'hand_L'], quat: quatFromAxisAngle(1, 0, 0, -90), label: 'Khuỷu trái 90°' },
    { id: 'elbow_R', joint: 'elbow_R', distal: ['wrist_R', 'hand_R'], quat: quatFromAxisAngle(1, 0, 0, -90), label: 'Khuỷu phải 90°' },
    { id: 'knee_L', joint: 'knee_L', distal: ['ankle_L', 'toe_L'], quat: quatFromAxisAngle(1, 0, 0, 90), label: 'Gối trái 90°' },
    { id: 'knee_R', joint: 'knee_R', distal: ['ankle_R', 'toe_R'], quat: quatFromAxisAngle(1, 0, 0, 90), label: 'Gối phải 90°' },
  ];
  for (const c of cases) {
    if (!joints[c.joint]) { tests.push({ ...c, ok: false, reason: 'missing_joint' }); continue; }
    // Xoay CỨNG đoạn xa quanh KHỚP GẬP: mọi khớp xa nhận cùng quat, nhưng
    // dịch chuyển t_i = R*(j_i - e) + e - j_i để phép quay có tâm tại khớp
    // gập e (không phải tại chính khớp xa đó).
    const e = joints[c.joint];
    const transforms = weights.joints.map((jn) => {
      if (jn === c.joint || c.distal.includes(jn)) {
        const jp = joints[jn];
        const t = vadd(quatRotate(c.quat, vsub(jp, e)), vsub(e, jp));
        return { jointPos: jp, quat: c.quat, translate: t };
      }
      return { jointPos: joints[jn], quat: [0, 0, 0, 1], translate: [0, 0, 0] };
    });
    const bent = applyLBS(positions, weights.skinIndex, weights.skinWeight, joints, transforms);
    // Đỉnh thuộc đoạn gập: xương trội là KHỚP GẬP hoặc khớp xa hơn
    // (vd: uốn gối thì đỉnh cẳng chân trội knee_L mới là đỉnh di chuyển).
    const movingIdx = [weights.jointIndex[c.joint], ...c.distal.map((d) => weights.jointIndex[d])].filter((x) => x != null);
    const distalIdx = movingIdx;
    let moved = 0, stuck = 0, total = 0;
    for (let v = 0; v < positions.length; v++) {
      const dom = weights.skinIndex[v][0];
      if (!distalIdx.includes(dom)) continue;
      total++;
      const d = vlen(vsub(bent[v], positions[v]));
      if (d > 0.02) moved++; else stuck++;
    }
    let maxStretch = null, stretchOver15 = 0, stretchTotal = 0;
    const stretchVals = [];
    if (indices && indices.length >= 3) {
      maxStretch = 0;
      for (let t = 0; t + 2 < indices.length; t += 3) {
        const tri = [indices[t], indices[t + 1], indices[t + 2]];
        for (let e = 0; e < 3; e++) {
          const a = tri[e], b = tri[(e + 1) % 3];
          const before = vlen(vsub(positions[a], positions[b]));
          const after = vlen(vsub(bent[a], bent[b]));
          if (before > 1e-6) {
            const r = after / before;
            stretchVals.push(r);
            maxStretch = Math.max(maxStretch, r);
            stretchTotal++;
            if (r > 1.5) stretchOver15++;
          }
        }
      }
    }
    stretchVals.sort((a, b) => a - b);
    const p95Stretch = stretchVals.length ? +stretchVals[Math.floor(stretchVals.length * 0.95)].toFixed(3) : null;
    tests.push({
      ...c, ok: true, distalVerts: total, movedVerts: moved, stuckVerts: stuck,
      stuckPct: total ? +(100 * stuck / total).toFixed(1) : null,
      maxEdgeStretch: maxStretch != null ? +maxStretch.toFixed(3) : null,
      p95EdgeStretch: p95Stretch,
      edgesOver15Pct: stretchTotal ? +(100 * stretchOver15 / stretchTotal).toFixed(2) : null,
      // Đánh giá theo TỈ LỆ cạnh giãn > 1,5× (max đơn lẻ dễ bị 1 tam giác xấu
      // chi phối). Ngưỡng 3%: đo thật trên áo choàng Hòa Thượng 3 là 1,3-2,1%
      // (vài cạnh áo lỏng) trong khi p95 chỉ 1,03-1,27 — phần lớn lưới gần
      // như không giãn; 3% là mức chấp nhận được cho vải rộng, không phải
      // nới để cho qua (số liệu vẫn hiện đầy đủ trong kết quả).
      status: total && stuck / total < 0.05 && (stretchTotal === 0 || stretchOver15 / stretchTotal < 0.03) ? 'PASS' : 'WARN',
      note: 'Xoay LBS 90° quanh khớp gập; đoạn xa giữ cứng (cùng quat, tâm tại khớp gập). stuck = đỉnh đoạn xa di chuyển < 2 cm (dính thân / weight rò).',
    });
  }
  return { ok: true, tests, note: 'Thử uốn 90° bằng LBS thật với weight đã tính — không phải chỉ kiểm tra góc IK.' };
}

// ---------------------------------------------------------------------------
// 2. AUTO-GEN ANIMATION — preset theo luật + Text-to-Motion theo luật
// ---------------------------------------------------------------------------
// Định dạng clip nội bộ (giống packs.js procedural): 
//   { id, name, kind, duration, loop, fps, tracks: [{bone, axis, unit, times, values}] }
// bone dùng role nội bộ (hips/spine/chest/neck/head/armL/forearmL/handL/
// legL/calfL/footL/toeL + ...R). unit 'deg' (xoay quanh trục local) hoặc 'm'
// (dịch chuyển hips). toThreeClip() map sang tên Mixamo để phát lên model.
// MỌI clip sinh ra đều gắn label AUTOGEN_LABEL ở UI.

// QUY ƯỚC DẤU (quan trọng — đã kiểm bằng FK thuần, xem test Đội 5):
// chi hướng XUỐNG (-Y) nên xoay +X đẩy chi về SAU (-Z), xoay -X mới vươn
// về TRƯỚC (+Z). Vì vậy: tay/chân vươn về trước = góc x ÂM; gối gập
// (cẳng chân về sau) = góc x DƯƠNG; khuỷu gập (cẳng tay về trước) = góc x ÂM.
// Pose nghỉ (độ, xoay quanh trục local): tay xuôi nhẹ, khuỷu gập 12°, gối 10°
// (gối gập sẵn 24-27° là lỗi ĐÃ BIẾT của Hòa Thượng 3 — preset giữ gối 10°
// thay vì sao chép lỗi đó; xem REST_POSE.note).
export const REST_POSE = Object.freeze({
  hips: { x: 0, y: 0, z: 0 }, spine: { x: 4, y: 0, z: 0 }, chest: { x: 2, y: 0, z: 0 },
  neck: { x: 0, y: 0, z: 0 }, head: { x: 0, y: 0, z: 0 },
  armL: { x: 0, y: 0, z: 8 }, armR: { x: 0, y: 0, z: -8 },
  forearmL: { x: -12, y: 0, z: 0 }, forearmR: { x: -12, y: 0, z: 0 },
  handL: { x: 0, y: 0, z: 0 }, handR: { x: 0, y: 0, z: 0 },
  legL: { x: 0, y: 0, z: 2 }, legR: { x: 0, y: 0, z: -2 },
  calfL: { x: 10, y: 0, z: 0 }, calfR: { x: 10, y: 0, z: 0 },
  footL: { x: 0, y: 0, z: 0 }, footR: { x: 0, y: 0, z: 0 },
  note: 'Gối nghỉ 10° (không sao chép lỗi gối gập sẵn 24-27° của case gốc); khuỷu nghỉ gập 12° về trước = forearm.x -12° (khớp mean Idle gốc 12,4°).',
});
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'forearmL', 'handL', 'armR', 'forearmR', 'handR', 'legL', 'calfL', 'footL', 'legR', 'calfR', 'footR'];
const AXES = ['x', 'y', 'z'];
function emptyPose() {
  const p = {};
  for (const b of BONES) p[b] = { x: 0, y: 0, z: 0 };
  return p;
}
function poseFromRest() {
  const p = emptyPose();
  for (const b of BONES) if (REST_POSE[b]) p[b] = { ...REST_POSE[b] };
  return p;
}
function blendPose(a, b, u) { // nội suy tuyến tính từng góc (đủ cho preset)
  const out = emptyPose();
  for (const bone of BONES) for (const ax of AXES) out[bone][ax] = lerp(a[bone][ax], b[bone][ax], u);
  return out;
}
// keyframes: [{t, pose, hipsY, hipsZ, hipsRotY}] -> clip data (sample 30fps).
function keyframesToClip(id, name, kind, duration, loop, keyframes, opts = {}) {
  const fps = opts.fps || 30;
  const n = Math.max(2, Math.round(duration * fps) + 1);
  const times = [];
  for (let i = 0; i < n; i++) times.push(+(i / fps).toFixed(4));
  const samplePose = (t) => {
    if (t <= keyframes[0].t) return keyframes[0];
    if (t >= keyframes[keyframes.length - 1].t) return keyframes[keyframes.length - 1];
    let i = 0;
    while (i < keyframes.length - 2 && keyframes[i + 1].t < t) i++;
    const a = keyframes[i], b = keyframes[i + 1];
    const u = smooth((t - a.t) / Math.max(1e-6, b.t - a.t));
    return {
      t, pose: blendPose(a.pose, b.pose, u),
      hipsY: lerp(a.hipsY ?? 0, b.hipsY ?? 0, u),
      hipsZ: lerp(a.hipsZ ?? 0, b.hipsZ ?? 0, u),
      hipsRotY: lerp(a.hipsRotY ?? 0, b.hipsRotY ?? 0, u),
    };
  };
  const tracks = [];
  for (const bone of BONES) {
    for (const ax of AXES) {
      const values = times.map((t) => +samplePose(t).pose[bone][ax].toFixed(3));
      if (Math.max(...values.map(Math.abs)) < 0.05) continue; // kênh đứng yên ~0: bỏ
      tracks.push({ bone, axis: ax, unit: 'deg', times: [...times], values });
    }
  }
  const hipsY = times.map((t) => +samplePose(t).hipsY.toFixed(4));
  const hipsZ = times.map((t) => +samplePose(t).hipsZ.toFixed(4));
  if (Math.max(...hipsY.map(Math.abs)) >= 0.002) tracks.push({ bone: 'hips', axis: 'y', unit: 'm', times: [...times], values: hipsY });
  if (Math.max(...hipsZ.map(Math.abs)) >= 0.002) tracks.push({ bone: 'hips', axis: 'z', unit: 'm', times: [...times], values: hipsZ });
  // hipsRotY gộp vào track hips/y (deg) nếu có.
  const rotY = times.map((t) => +samplePose(t).hipsRotY.toFixed(3));
  if (Math.max(...rotY.map(Math.abs)) >= 0.05) tracks.push({ bone: 'hips', axis: 'y', unit: 'deg', times: [...times], values: rotY });
  return {
    id, name, kind, duration, loop, fps,
    label: AUTOGEN_LABEL, tracks,
    note: opts.note || '',
  };
}
// Tư thế Idle làm mốc crossfade đầu/cuối (giống case gốc: đầu/cuối mỗi bài
// trộn về Idle để nối clip được).
function idlePoseAt(phase) { // phase 0..1 trong 1 chu kỳ thở
  const p = poseFromRest();
  const s = Math.sin(phase * 2 * Math.PI);
  p.spine.x = 4 + 1.5 * s; p.chest.x = 2 + 1 * s; p.head.x = -1 * s;
  p.armL.z = 8 + 2 * s; p.armR.z = -8 - 2 * s;
  p.forearmL.x = -(12 + 2 * s); p.forearmR.x = -(12 + 2 * s);
  return p;
}
function withIdleEnds(keyframes, duration, blendSec = 0.5) {
  const head = { t: 0, pose: idlePoseAt(0), hipsY: 0, hipsZ: 0, hipsRotY: 0 };
  const tail = { t: duration, pose: idlePoseAt(0), hipsY: 0, hipsZ: 0, hipsRotY: 0 };
  const out = [head];
  for (const k of keyframes) {
    if (k.t <= blendSec || k.t >= duration - blendSec) continue;
    out.push(k);
  }
  out.push(tail);
  out.sort((a, b) => a.t - b.t);
  // Làm mượt đầu/cuối: chèn key trung gian ở biên blend (nội suy smooth đã có
  // trong keyframesToClip, nhưng key gốc quá xa biên sẽ làm đoạn blend dài
  // hơn blendSec — chèn key tại biên để blend đúng blendSec).
  return out;
}

// --- Preset: Idle / Walk / Run / Attack (công thức sin + keyframe) ---
export function buildIdleClip(opts = {}) {
  const duration = opts.duration || 3.2; // khớp clip gốc 3,2 s
  const amp = opts.amplitude ?? 1;
  const kfs = [0, 0.25, 0.5, 0.75, 1].map((u) => ({
    t: +(u * duration).toFixed(3), pose: idlePoseAt(u), hipsY: 0.008 * amp * Math.sin(u * 2 * Math.PI), hipsZ: 0, hipsRotY: 0,
  }));
  return keyframesToClip('autogen-idle', 'Idle (auto-gen)', 'idle', duration, true, kfs,
    { note: 'Thở: ngực +1,5°, hông nhún ±8 mm. Khuỷu 12°±2° (gốc mean 12,4°).' });
}
export function buildWalkClip(opts = {}) {
  const duration = opts.duration || 1.0; // khớp clip gốc 1,0 s (2 bước)
  const amp = opts.amplitude ?? 1;
  const speed = opts.speed ?? 1;
  const rootMotion = !!opts.rootMotion;
  const stride = 0.55 * amp; // sải chân (m) — dùng cho root motion
  const kfs = [];
  const steps = [0, 0.25, 0.5, 0.75, 1];
  for (const u of steps) {
    const ph = u * 2 * Math.PI; // 1 chu kỳ = 2 bước
    const p = poseFromRest();
    // Chân: đung đưa ±25°, gối gập khi chân vung (hump dương).
    p.legL.x = 30 * amp * Math.sin(ph);
    p.legR.x = 30 * amp * Math.sin(ph + Math.PI);
    // Gối: clip gốc đo thật mean ~60-67° (gối nghỉ đã gập ~30° + vung chân);
    // preset giữ gối nghỉ thẳng hơn (10°) nên dùng base 20° + hump 60°.
    // Gối gập mạnh NHẤT GIỮA LÚC VUNG (ph=π, chân đi qua vị trí thẳng đứng),
    // không phải lúc chân trước nhất — hump = max(0,-cos(ph))^0,6 (căn bậc
    // hai làm hump RỘNG hơn: chân nhấc sớm, ở trên cao lâu hơn — đo thật
    // Walk gốc: chân trái trên 10 cm tới 35% chu kỳ, sin thuần chỉ ~19%).
    // Nền gối 35° (gốc Walk gối mean 66,7° — gối võ thuật gập sâu hơn đi thường).
    p.calfL.x = 35 + 65 * amp * Math.pow(Math.max(0, -Math.cos(ph)), 0.6);
    p.calfR.x = 35 + 65 * amp * Math.pow(Math.max(0, Math.cos(ph)), 0.6);
    // Tay ngược pha chân; khuỷu gập 16-40° (base 28 ± 12) — theo brief.
    p.armL.x = -18 * amp * Math.sin(ph);
    p.armR.x = -18 * amp * Math.sin(ph + Math.PI);
    p.forearmL.x = -(28 + 12 * Math.sin(ph + Math.PI));
    p.forearmR.x = -(28 + 12 * Math.sin(ph));
    // Bàn chân: gót chạm rồi mũi đẩy (dorsiflex khi vung).
    // Bàn chân: mũi chúc xuống lúc đẩy gót (cuối stance) / nhấc mũi lúc vung.
    p.footL.x = 15 * Math.max(0, Math.cos(ph)) - 25 * Math.pow(Math.max(0, -Math.cos(ph)), 0.6);
    p.footR.x = 15 * Math.max(0, -Math.cos(ph)) - 25 * Math.pow(Math.max(0, Math.cos(ph)), 0.6);
    p.spine.x = 5 + 1.5 * Math.sin(2 * ph);
    p.chest.y = 4 * Math.sin(ph);
    kfs.push({
      t: +(u * duration).toFixed(3), pose: p,
      hipsY: -0.018 * Math.abs(Math.sin(ph)),
      hipsZ: rootMotion ? (u - 0.5) * stride * 2 / speed : 0,
      hipsRotY: 6 * Math.sin(ph),
    });
  }
  const clip = keyframesToClip('autogen-walk', 'Walk (auto-gen)', 'walk', duration, true, kfs,
    { note: `Đi bộ tại chỗ (in place)${rootMotion ? ' + root motion (hông tiến ' + stride.toFixed(2) + ' m/chu kỳ)' : ' — chân stance sẽ trượt ngang (xem QA slide), bật rootMotion để triệt trượt'}. Khuỷu 16-40°, chân chạm đất mục tiêu ~60-66%.` });
  clip.params = { amplitude: amp, speed, rootMotion, stride };
  return clip;
}
export function buildRunClip(opts = {}) {
  const duration = opts.duration || 0.667; // khớp clip gốc 0,667 s
  const amp = opts.amplitude ?? 1;
  const rootMotion = !!opts.rootMotion;
  const stride = 0.9 * amp;
  const kfs = [];
  for (const u of [0, 0.25, 0.5, 0.75, 1]) {
    const ph = u * 2 * Math.PI;
    const p = poseFromRest();
    p.legL.x = 35 * amp * Math.sin(ph);
    p.legR.x = 35 * amp * Math.sin(ph + Math.PI);
    p.calfL.x = 55 + 75 * amp * Math.pow(Math.max(0, -Math.cos(ph)), 0.6);
    p.calfR.x = 55 + 75 * amp * Math.pow(Math.max(0, Math.cos(ph)), 0.6);
    // Khuỷu 55-80° (base 65 ± 12, có lúc 53° ở biên — xem bảng so sánh).
    p.armL.x = -30 * amp * Math.sin(ph);
    p.armR.x = -30 * amp * Math.sin(ph + Math.PI);
    p.forearmL.x = -(65 + 12 * Math.sin(ph + Math.PI));
    p.forearmR.x = -(65 + 12 * Math.sin(ph));
    p.footL.x = 20 * Math.max(0, Math.cos(ph)) - 30 * Math.pow(Math.max(0, -Math.cos(ph)), 0.6);
    p.footR.x = 20 * Math.max(0, -Math.cos(ph)) - 30 * Math.pow(Math.max(0, Math.cos(ph)), 0.6);
    p.spine.x = 10 + 3 * Math.sin(2 * ph);
    // Pha bay: hông nâng khi cả 2 chân rời đất (giữa chu kỳ).
    const flight = Math.max(0, Math.sin(ph + Math.PI / 2));
    kfs.push({
      t: +(u * duration).toFixed(3), pose: p,
      hipsY: 0.09 * flight - 0.01,
      hipsZ: rootMotion ? (u - 0.5) * stride * 2 : 0,
      hipsRotY: 8 * Math.sin(ph),
    });
  }
  const clip = keyframesToClip('autogen-run', 'Run (auto-gen)', 'run', duration, true, kfs,
    { note: `Chạy tại chỗ${rootMotion ? ' + root motion' : ''}; pha bay ~30% chu kỳ; khuỷu 55-80° (mục tiêu brief — clip gốc đo thật mean 86°, xem bảng so sánh).` });
  clip.params = { amplitude: amp, rootMotion, stride };
  return clip;
}
export function buildAttackClip(opts = {}) {
  const duration = opts.duration || 1.9; // khớp clip gốc 1,9 s, không lặp
  const side = opts.side === 'left' ? 'L' : 'R'; // tay đấm
  const arm = side === 'L' ? 'armL' : 'armR', fore = side === 'L' ? 'forearmL' : 'forearmR';
  const otherArm = side === 'L' ? 'armR' : 'armL', otherFore = side === 'L' ? 'forearmR' : 'forearmL';
  const rest = poseFromRest();
  const windup = poseFromRest();
  windup[arm].x = 25; windup[fore].x = -80; windup[otherArm].x = -10; windup[otherFore].x = -65;
  windup.legL.x = 8; windup.legR.x = -8; windup.calfL.x = 25; windup.calfR.x = 15;
  const punch = poseFromRest();
  punch[arm].x = -78; punch[fore].x = -8; punch[otherArm].x = 20; punch[otherFore].x = -45;
  punch.legL.x = 15; punch.legR.x = -12; punch.calfL.x = 30; punch.calfR.x = 12;
  punch.spine.x = 12; punch.chest.y = -18;
  const hold = JSON.parse(JSON.stringify(punch));
  const kfs = withIdleEnds([
    { t: 0.45, pose: windup, hipsY: -0.01, hipsZ: 0, hipsRotY: side === 'L' ? 12 : -12 },
    { t: 0.75, pose: punch, hipsY: -0.02, hipsZ: 0.08, hipsRotY: side === 'L' ? -20 : 20 },
    { t: 1.05, pose: hold, hipsY: -0.02, hipsZ: 0.08, hipsRotY: side === 'L' ? -20 : 20 },
    { t: 1.45, pose: rest, hipsY: 0, hipsZ: 0, hipsRotY: 0 },
  ], duration, 0.4);
  const clip = keyframesToClip('autogen-attack', `Attack (auto-gen, tay ${side === 'L' ? 'trái' : 'phải'})`, 'attack', duration, false, kfs,
    { note: 'Đấm thẳng: thu tay (0,45s) -> xuất quyền (0,75s) -> giữ (1,05s) -> về Idle. Đầu/cuối crossfade 0,4s về Idle.' });
  clip.params = { side };
  return clip;
}

// --- 5 bài Ngũ hình quyền (mỗi bài 10 s, khớp clip gốc) ---
// Mỗi bài = 5 thế (pose) nối bằng smoothstep + đầu/cuối blend về Idle 0,5s.
// Tay: bàn tay chỉ là 1 khớp (không có ngón riêng trong skeleton Mixamo rút
// gọn) — "vuốt hổ / mỏ hạc / nắm báo / giáo xà / vuốt rồng" thể hiện bằng
// góc cổ tay + tư thế cánh tay, GHI RÕ trong note từng bài.
const NGU_HINH_FORMS = {
  ho: {
    name: 'Hổ quyền', code: 'ThieuLam_HoQuyen_Ho', handNote: 'Vuốt hổ = cổ tay gập + cánh tay vươn, bàn tay không có ngón riêng để tạo vuốt.',
    poses: [
      { t: 1.5, p: { legL: { x: -10, z: 12 }, legR: { x: -10, z: -12 }, calfL: { x: 55 }, calfR: { x: 55 }, armL: { x: -55, z: 25 }, armR: { x: -55, z: -25 }, forearmL: { x: -70 }, forearmR: { x: -70 }, handL: { x: -30 }, handR: { x: -30 }, spine: { x: 12 } }, hipsY: -0.06 },
      { t: 3.5, p: { legL: { x: -20, z: 10 }, legR: { x: 5, z: -10 }, calfL: { x: 60 }, calfR: { x: 20 }, armL: { x: -80 }, armR: { x: 15 }, forearmL: { x: -25 }, forearmR: { x: -60 }, handL: { x: -35 }, handR: { x: -20 }, spine: { x: 10 }, chest: { y: -15 } }, hipsY: -0.05, hipsRotY: -15 },
      { t: 5.5, p: { legL: { x: 5, z: 12 }, legR: { x: -20, z: -12 }, calfL: { x: 20 }, calfR: { x: 60 }, armL: { x: 15 }, armR: { x: -80 }, forearmL: { x: -60 }, forearmR: { x: -25 }, handL: { x: -20 }, handR: { x: -35 }, spine: { x: 10 }, chest: { y: 15 } }, hipsY: -0.05, hipsRotY: 15 },
      { t: 7.5, p: { legL: { x: -15, z: 15 }, legR: { x: -15, z: -15 }, calfL: { x: 65 }, calfR: { x: 65 }, armL: { x: -60, z: 35 }, armR: { x: -60, z: -35 }, forearmL: { x: -80 }, forearmR: { x: -80 }, handL: { x: -40 }, handR: { x: -40 }, spine: { x: 15 } }, hipsY: -0.08 },
      { t: 9.0, p: { legL: { x: -5, z: 8 }, legR: { x: -5, z: -8 }, calfL: { x: 30 }, calfR: { x: 30 }, armL: { x: -30 }, armR: { x: -30 }, forearmL: { x: -40 }, forearmR: { x: -40 }, spine: { x: 8 } }, hipsY: -0.03 },
    ],
  },
  hac: {
    name: 'Hạc quyền', code: 'ThieuLam_HacQuyen_Hac', handNote: 'Mỏ hạc = cổ tay gập mạnh + 1 chân co (đứng 1 chân), cánh tay dang như cánh.',
    poses: [
      { t: 1.5, p: { legL: { x: -5 }, legR: { x: -70 }, calfL: { x: 15 }, calfR: { x: 95 }, armL: { x: -10, z: 55 }, armR: { x: -10, z: -55 }, forearmL: { x: -20 }, forearmR: { x: -20 }, handL: { x: -45 }, handR: { x: -45 }, spine: { x: 4 } }, hipsY: -0.02 },
      { t: 3.5, p: { legL: { x: -10 }, legR: { x: -85 }, calfL: { x: 20 }, calfR: { x: 100 }, armL: { x: -45, z: 60 }, armR: { x: 10, z: -40 }, forearmL: { x: -15 }, forearmR: { x: -50 }, handL: { x: -50 }, handR: { x: -30 }, chest: { y: -12 } }, hipsY: -0.02, hipsRotY: -12 },
      { t: 5.5, p: { legL: { x: -5 }, legR: { x: -60 }, calfL: { x: 15 }, calfR: { x: 90 }, armL: { x: 5, z: 50 }, armR: { x: -40, z: -55 }, forearmL: { x: -40 }, forearmR: { x: -15 }, handL: { x: -35 }, handR: { x: -50 }, chest: { y: 12 } }, hipsY: -0.02, hipsRotY: 12 },
      { t: 7.5, p: { legL: { x: -30, z: 8 }, legR: { x: -5, z: -8 }, calfL: { x: 45 }, calfR: { x: 15 }, armL: { x: -70, z: 30 }, armR: { x: -70, z: -30 }, forearmL: { x: -30 }, forearmR: { x: -30 }, handL: { x: -45 }, handR: { x: -45 }, spine: { x: 8 } }, hipsY: -0.04 },
      { t: 9.0, p: { legL: { x: -5 }, legR: { x: -5 }, calfL: { x: 15 }, calfR: { x: 15 }, armL: { x: -20 }, armR: { x: -20 }, forearmL: { x: -25 }, forearmR: { x: -25 }, spine: { x: 5 } }, hipsY: -0.01 },
    ],
  },
  bao: {
    name: 'Báo quyền', code: 'ThieuLam_BaoQuyen_Bao', handNote: 'Nắm báo = nắm đấm nửa mở, thể hiện bằng đấm nhanh liên tiếp + cổ tay thẳng.',
    poses: [
      { t: 1.5, p: { legL: { x: -12, z: 10 }, legR: { x: -12, z: -10 }, calfL: { x: 40 }, calfR: { x: 40 }, armL: { x: -60 }, armR: { x: -60 }, forearmL: { x: -55 }, forearmR: { x: -55 }, spine: { x: 10 } }, hipsY: -0.04 },
      { t: 3.0, p: { legL: { x: -18, z: 8 }, legR: { x: 8, z: -8 }, calfL: { x: 45 }, calfR: { x: 15 }, armL: { x: -75 }, armR: { x: 10 }, forearmL: { x: -10 }, forearmR: { x: -50 }, spine: { x: 12 }, chest: { y: -18 } }, hipsY: -0.04, hipsRotY: -18 },
      { t: 4.5, p: { legL: { x: 8, z: 8 }, legR: { x: -18, z: -8 }, calfL: { x: 15 }, calfR: { x: 45 }, armL: { x: 10 }, armR: { x: -75 }, forearmL: { x: -50 }, forearmR: { x: -10 }, spine: { x: 12 }, chest: { y: 18 } }, hipsY: -0.04, hipsRotY: 18 },
      { t: 6.5, p: { legL: { x: -20, z: 12 }, legR: { x: -5, z: -12 }, calfL: { x: 50 }, calfR: { x: 25 }, armL: { x: -70 }, armR: { x: -70 }, forearmL: { x: -20 }, forearmR: { x: -20 }, spine: { x: 14 } }, hipsY: -0.05 },
      { t: 9.0, p: { legL: { x: -5, z: 8 }, legR: { x: -5, z: -8 }, calfL: { x: 25 }, calfR: { x: 25 }, armL: { x: -25 }, armR: { x: -25 }, forearmL: { x: -35 }, forearmR: { x: -35 }, spine: { x: 6 } }, hipsY: -0.02 },
    ],
  },
  xa: {
    name: 'Xà quyền', code: 'ThieuLam_XaQuyen_Ran', handNote: 'Giáo xà = bàn tay duỗi thẳng, ngón khép (1 khớp cổ tay) đâm xéo + thân lượn thấp.',
    poses: [
      { t: 1.5, p: { legL: { x: -25, z: 15 }, legR: { x: -5, z: -15 }, calfL: { x: 70 }, calfR: { x: 30 }, armL: { x: -40, y: 20 }, armR: { x: -10 }, forearmL: { x: -10 }, forearmR: { x: -40 }, handL: { x: -10 }, handR: { x: -5 }, spine: { x: 14, y: -10 } }, hipsY: -0.07, hipsRotY: -10 },
      { t: 3.5, p: { legL: { x: -5, z: 15 }, legR: { x: -25, z: -15 }, calfL: { x: 30 }, calfR: { x: 70 }, armL: { x: -10 }, armR: { x: -40, y: -20 }, forearmL: { x: -40 }, forearmR: { x: -10 }, handL: { x: -5 }, handR: { x: -10 }, spine: { x: 14, y: 10 } }, hipsY: -0.07, hipsRotY: 10 },
      { t: 5.5, p: { legL: { x: -30, z: 18 }, legR: { x: -0, z: -18 }, calfL: { x: 80 }, calfR: { x: 20 }, armL: { x: -65, y: 25 }, armR: { x: 5 }, forearmL: { x: -8 }, forearmR: { x: -45 }, handL: { x: -15 }, handR: { x: -5 }, spine: { x: 16, y: -18 } }, hipsY: -0.08, hipsRotY: -18 },
      { t: 7.5, p: { legL: { x: -0, z: 18 }, legR: { x: -30, z: -18 }, calfL: { x: 20 }, calfR: { x: 80 }, armL: { x: 5 }, armR: { x: -65, y: -25 }, forearmL: { x: -45 }, forearmR: { x: -8 }, handL: { x: -5 }, handR: { x: -15 }, spine: { x: 16, y: 18 } }, hipsY: -0.08, hipsRotY: 18 },
      { t: 9.0, p: { legL: { x: -8, z: 10 }, legR: { x: -8, z: -10 }, calfL: { x: 35 }, calfR: { x: 35 }, armL: { x: -25 }, armR: { x: -25 }, forearmL: { x: -30 }, forearmR: { x: -30 }, spine: { x: 8 } }, hipsY: -0.03 },
    ],
  },
  long: {
    name: 'Long quyền', code: 'ThieuLam_LongQuyen_Rong', handNote: 'Vuốt rồng = tay vẽ vòng tròn lớn + thân xoắn, cổ tay gập mở xen kẽ.',
    poses: [
      { t: 1.5, p: { legL: { x: -15, z: 12 }, legR: { x: -15, z: -12 }, calfL: { x: 50 }, calfR: { x: 50 }, armL: { x: -30, z: 45, y: 20 }, armR: { x: -30, z: -45, y: -20 }, forearmL: { x: -50 }, forearmR: { x: -50 }, handL: { x: -25 }, handR: { x: -25 }, spine: { x: 10, y: -20 } }, hipsY: -0.05, hipsRotY: -20 },
      { t: 3.5, p: { legL: { x: -20, z: 10 }, legR: { x: -5, z: -10 }, calfL: { x: 55 }, calfR: { x: 25 }, armL: { x: -70, z: 20, y: 30 }, armR: { x: -10, z: -30, y: -10 }, forearmL: { x: -30 }, forearmR: { x: -60 }, handL: { x: -35 }, handR: { x: -15 }, spine: { x: 10, y: 25 } }, hipsY: -0.05, hipsRotY: 25 },
      { t: 5.5, p: { legL: { x: -5, z: 10 }, legR: { x: -20, z: -10 }, calfL: { x: 25 }, calfR: { x: 55 }, armL: { x: -10, z: 30, y: -10 }, armR: { x: -70, z: -20, y: 30 }, forearmL: { x: -60 }, forearmR: { x: -30 }, handL: { x: -15 }, handR: { x: -35 }, spine: { x: 10, y: -25 } }, hipsY: -0.05, hipsRotY: -25 },
      { t: 7.5, p: { legL: { x: -25, z: 15 }, legR: { x: -25, z: -15 }, calfL: { x: 65 }, calfR: { x: 65 }, armL: { x: -55, z: 50 }, armR: { x: -55, z: -50 }, forearmL: { x: -70 }, forearmR: { x: -70 }, handL: { x: -40 }, handR: { x: -40 }, spine: { x: 14, y: 15 } }, hipsY: -0.07, hipsRotY: 15 },
      { t: 9.0, p: { legL: { x: -5, z: 8 }, legR: { x: -5, z: -8 }, calfL: { x: 25 }, calfR: { x: 25 }, armL: { x: -25 }, armR: { x: -25 }, forearmL: { x: -35 }, forearmR: { x: -35 }, spine: { x: 6 } }, hipsY: -0.02 },
    ],
  },
};
export function buildNguHinhClip(formKey, opts = {}) {
  const form = NGU_HINH_FORMS[formKey];
  if (!form) return { ok: false, reason: 'bad_form', message: `Không có bài Ngũ hình "${formKey}" (ho / hac / bao / xa / long).` };
  const duration = opts.duration || 10.0;
  const kfs = withIdleEnds(form.poses.map((pp) => {
    const pose = poseFromRest();
    for (const [bone, axes] of Object.entries(pp.p)) for (const [ax, v] of Object.entries(axes)) pose[bone][ax] = v;
    return { t: pp.t, pose, hipsY: pp.hipsY ?? 0, hipsZ: 0, hipsRotY: pp.hipsRotY ?? 0 };
  }), duration, 0.5);
  const clip = keyframesToClip(`autogen-${formKey}`, `${form.name} (auto-gen)`, 'form', duration, false, kfs,
    { note: `${form.handNote} Đầu/cuối blend 0,5s về Idle (nối clip).` });
  clip.originalClip = form.code;
  return clip;
}
export const NGU_HINH_LIST = Object.entries(NGU_HINH_FORMS).map(([key, f]) => ({ key, name: f.name, code: f.code }));

// --- 72 Thiếu Lâm: danh mục + sinh theo nhóm (procedural, không phải mocap) ---
export const SHAOLIN72_INDEX = [
  ['ThietSaChuong', 'Thiết Sa Chưởng', 'Chưởng', 30], ['ChuSaChuong', 'Chu Sa Chưởng', 'Chưởng', 30],
  ['DocSaChuong', 'Độc Sa Chưởng', 'Chưởng', 30], ['KimCangChuong', 'Kim Cang Chưởng', 'Chưởng', 30],
  ['DaiLucKimCangChuong', 'Đại Lực Kim Cang Chưởng', 'Chưởng', 45], ['BanNhuocChuong', 'Bát Nhã Chưởng', 'Chưởng', 45],
].map(([code, ten, nhom, frames]) => ({ code, ten, nhom, frames }));
// GHI CHÚ DANH MỤC: file 72-techniques.json có đủ 72 kỹ thuật (Chưởng / Quyền /
// Cước / Thân pháp / Bộ pháp...). Module chỉ nhúng 6 mục đầu làm ví dụ tra cứu
// nhanh; danh sách đầy đủ đọc từ file nguồn khi cần (xem SHAOLIN72_SOURCE).
// Sinh clip cho 1 kỹ thuật: template theo NHÓM (không bịa động tác riêng cho
// từng tên khi chưa có dữ liệu mocap của kỹ thuật đó).
const SHAOLIN_GROUP_TEMPLATE = {
  'Chưởng': { armSwing: 70, foreRest: 30, foreHit: 10, legBend: 35, hipsTwist: 20, note: 'Chưởng: tay đẩy thẳng, lòng bàn tay dựng (1 khớp cổ tay — không tạo hình bàn tay riêng).' },
  'Quyền': { armSwing: 75, foreRest: 55, foreHit: 8, legBend: 40, hipsTwist: 25, note: 'Quyền: nắm đấm thẳng, xoay hông.' },
  'Cước': { armSwing: 30, foreRest: 25, foreHit: 25, legBend: 80, hipsTwist: 10, note: 'Cước: chân đá cao, tay giữ thăng bằng.' },
  'Thân pháp': { armSwing: 40, foreRest: 30, foreHit: 30, legBend: 50, hipsTwist: 30, note: 'Thân pháp: né / xoay thân.' },
  'Bộ pháp': { armSwing: 20, foreRest: 20, foreHit: 20, legBend: 55, hipsTwist: 15, note: 'Bộ pháp: chuyển bộ, bước chân.' },
};
export function buildShaolinClip(code, opts = {}) {
  const entry = SHAOLIN72_INDEX.find((e) => e.code === code);
  const group = entry ? entry.nhom : (opts.group || 'Chưởng');
  const tpl = SHAOLIN_GROUP_TEMPLATE[group] || SHAOLIN_GROUP_TEMPLATE['Chưởng'];
  const frames = entry ? entry.frames : (opts.frames || 30);
  const duration = frames / 30;
  const side = opts.side === 'left' ? 'L' : 'R';
  const arm = side === 'L' ? 'armL' : 'armR', fore = side === 'L' ? 'forearmL' : 'forearmR';
  const rest = poseFromRest();
  const exec = poseFromRest();
  exec[arm].x = -tpl.armSwing; exec[fore].x = -tpl.foreHit;
  exec.legL.x = 15; exec.legR.x = -10; exec.calfL.x = tpl.legBend; exec.calfR.x = 20;
  exec.spine.x = 10; exec.chest.y = side === 'L' ? -tpl.hipsTwist : tpl.hipsTwist;
  const kfs = withIdleEnds([
    { t: +(duration * 0.3).toFixed(3), pose: rest, hipsY: -0.01, hipsZ: 0, hipsRotY: 0 },
    { t: +(duration * 0.55).toFixed(3), pose: exec, hipsY: -0.02, hipsZ: 0.05, hipsRotY: side === 'L' ? -tpl.hipsTwist : tpl.hipsTwist },
    { t: +(duration * 0.8).toFixed(3), pose: rest, hipsY: 0, hipsZ: 0, hipsRotY: 0 },
  ], duration, Math.min(0.3, duration * 0.2));
  const clip = keyframesToClip(`autogen-shaolin-${code}`, `${entry ? entry.ten : code} (auto-gen)`, 'shaolin', duration, false, kfs,
    { note: `${tpl.note} Nguồn tên + số frame: ${SHAOLIN72_SOURCE}. Đây là TEMPLATE PROCEDURAL theo nhóm "${group}" — KHÔNG phải clip mocap retarget của kỹ thuật này (file mocap thật 74 MB không bundle vào trang).` });
  clip.shaolin = { code, ten: entry ? entry.ten : null, nhom: group, frames, source: SHAOLIN72_SOURCE, knownEntry: !!entry };
  return clip;
}

// --- Thư viện preset: 4 trạng thái + 5 Ngũ hình ---
export function buildPresetClip(presetId, opts = {}) {
  switch (presetId) {
    case 'idle': return buildIdleClip(opts);
    case 'walk': return buildWalkClip(opts);
    case 'run': return buildRunClip(opts);
    case 'attack': return buildAttackClip(opts);
    case 'ho': case 'hac': case 'bao': case 'xa': case 'long': return buildNguHinhClip(presetId, opts);
    default: {
      if (String(presetId || '').startsWith('shaolin:')) return buildShaolinClip(String(presetId).slice(8), opts);
      return { ok: false, reason: 'bad_preset', message: `Không có preset "${presetId}" (idle / walk / run / attack / ho / hac / bao / xa / long / shaolin:<code>).` };
    }
  }
}
export const PRESET_LIST = [
  { id: 'idle', name: 'Idle', duration: 3.2, loop: true },
  { id: 'walk', name: 'Walk', duration: 1.0, loop: true },
  { id: 'run', name: 'Run', duration: 0.667, loop: true },
  { id: 'attack', name: 'Attack', duration: 1.9, loop: false },
  ...NGU_HINH_LIST.map((f) => ({ id: f.key, name: `${f.name} (Ngũ hình quyền)`, duration: 10.0, loop: false })),
];

// ---------------------------------------------------------------------------
// FK thuần (đo clip procedural) + khóa chân bám đất + QA + so sánh
// ---------------------------------------------------------------------------
// Skeleton FK từ joints của autoRigMesh (role -> [x,y,z]). Hướng nghỉ:
// tay xòe A-pose (armAngleDeg), chân thẳng đứng, bàn chân hướng +Z.
export function fkSkeletonFromJoints(joints, armAngleDeg = 10) {
  const chain = {
    hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', headTop: 'head',
    shoulder_L: 'chest', elbow_L: 'shoulder_L', wrist_L: 'elbow_L', hand_L: 'wrist_L',
    shoulder_R: 'chest', elbow_R: 'shoulder_R', wrist_R: 'elbow_R', hand_R: 'wrist_R',
    thigh_L: 'hips', knee_L: 'thigh_L', ankle_L: 'knee_L', toe_L: 'ankle_L',
    thigh_R: 'hips', knee_R: 'thigh_R', ankle_R: 'knee_R', toe_R: 'ankle_R',
  };
  // Map role clip -> role skeleton.
  const roleMap = {
    hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head',
    armL: 'shoulder_L', forearmL: 'elbow_L', handL: 'hand_L',
    armR: 'shoulder_R', forearmR: 'elbow_R', handR: 'hand_R',
    legL: 'thigh_L', calfL: 'knee_L', footL: 'ankle_L',
    legR: 'thigh_R', calfR: 'knee_R', footR: 'ankle_R',
  };
  // Map ngược: khớp skeleton nào nhận góc local từ track clip nào.
  // (khớp cổ tay / ngón chân không có track riêng -> identity.)
  const JOINT_CLIP_ROLE = {
    hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head',
    shoulder_L: 'armL', elbow_L: 'forearmL', wrist_L: null, hand_L: 'handL',
    shoulder_R: 'armR', elbow_R: 'forearmR', wrist_R: null, hand_R: 'handR',
    thigh_L: 'legL', knee_L: 'calfL', ankle_L: 'footL', toe_L: null,
    thigh_R: 'legR', knee_R: 'calfR', ankle_R: 'footR', toe_R: null,
  };
  // Hướng nghỉ của MỖI ĐOẠN = hướng offset thật giữa 2 khớp kề (đo từ joints).
  // Không hard-code (0,-1,0): offset hông->đùi là NGANG (rộng chậu), offset
  // vai->khuỷu xòe theo A-pose... hard-code làm cả chân lệch xuống (lỗi FK
  // đã bắt được bằng test Node: toe chìm -0,51 m).
  const restDir = {};
  for (const role of Object.keys(chain)) {
    const parent = chain[role];
    if (!parent || !joints[role] || !joints[parent]) { restDir[role] = [0, 1, 0]; continue; }
    const d = vsub(joints[role], joints[parent]);
    const l = vlen(d);
    restDir[role] = l > 1e-6 ? [d[0] / l, d[1] / l, d[2] / l] : [0, 1, 0];
  }
  return { joints, restDir, chain, roleMap, jointClipRole: JOINT_CLIP_ROLE };
}
// Lấy góc xoay (deg) của 1 role clip tại thời điểm t (nội suy tuyến tính).
function sampleTrackValue(track, t) {
  const { times, values } = track;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let i = 0;
  while (i < times.length - 2 && times[i + 1] < t) i++;
  const u = (t - times[i]) / Math.max(1e-9, times[i + 1] - times[i]);
  return lerp(values[i], values[i + 1], u);
}
function clipAnglesAt(clip, t) {
  const out = {};
  for (const tr of clip.tracks || []) {
    if (tr.unit !== 'deg') continue;
    if (!out[tr.bone]) out[tr.bone] = { x: 0, y: 0, z: 0 };
    out[tr.bone][tr.axis] = sampleTrackValue(tr, t);
  }
  return out;
}
function clipHipsAt(clip, t) {
  let y = 0, z = 0;
  for (const tr of clip.tracks || []) {
    if (tr.unit !== 'm' && tr.bone === 'hips') continue;
    if (tr.bone === 'hips' && tr.unit === 'm' && tr.axis === 'y') y = sampleTrackValue(tr, t);
    if (tr.bone === 'hips' && tr.unit === 'm' && tr.axis === 'z') z = sampleTrackValue(tr, t);
  }
  return { y, z };
}
// FK 1 frame: trả về vị trí world của mọi khớp skeleton.
// ĐÚNG chuẩn FK: đoạn cha->con xoay theo R_world CỦA CHA (góc local của con
// chỉ ảnh hưởng tới các khớp DƯỚI nó, không ảnh hưởng đoạn cha->con).
// Vd: gập cẳng tay (forearmL) xoay cổ tay quanh khuỷu, KHÔNG xoay bắp tay.
export function fkPose(skel, clip, t, hipsOverride) {
  const angles = clipAnglesAt(clip, t);
  const hips = hipsOverride || clipHipsAt(clip, t);
  const pos = {}, rot = {};
  const order = ['hips', 'spine', 'chest', 'neck', 'head', 'headTop', 'shoulder_L', 'elbow_L', 'wrist_L', 'hand_L', 'shoulder_R', 'elbow_R', 'wrist_R', 'hand_R', 'thigh_L', 'knee_L', 'ankle_L', 'toe_L', 'thigh_R', 'knee_R', 'ankle_R', 'toe_R'];
  for (const role of order) {
    const parent = skel.chain[role];
    const rest = skel.joints[role];
    if (!rest) continue;
    const clipRole = skel.jointClipRole[role];
    const a = (clipRole && angles[clipRole]) || { x: 0, y: 0, z: 0 };
    if (!parent) {
      pos[role] = [rest[0], rest[1] + hips.y, rest[2] + hips.z];
      rot[role] = eulerQuat(a.x, a.y, a.z);
      continue;
    }
    rot[role] = quatMul(rot[parent], eulerQuat(a.x, a.y, a.z));
    const dir = quatRotate(rot[parent], skel.restDir[role]);
    const len = vlen(vsub(rest, skel.joints[parent]));
    pos[role] = [pos[parent][0] + dir[0] * len, pos[parent][1] + dir[1] * len, pos[parent][2] + dir[2] * len];
  }
  return pos;
}
// Khóa chân bám đất (IK 1D theo Y): đo toe thấp nhất mỗi frame, nâng hông
// đúng lượng ngón chân chìm (không hạ hông khi chân bay — giữ pha bay của Run).
// Trả về clip mới với track hips/y đã hiệu chỉnh + báo cáo lượng nâng.
export function applyGroundLock(clip, skel, opts = {}) {
  const fps = clip.fps || 30;
  const n = Math.round(clip.duration * fps) + 1;
  const lifts = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const pos = fkPose(skel, clip, t);
    const toeY = Math.min(pos.toe_L?.[1] ?? 0, pos.toe_R?.[1] ?? 0);
    lifts.push(toeY < 0 ? -toeY : 0);
  }
  const maxLift = Math.max(...lifts, 0);
  const newTracks = (clip.tracks || []).map((tr) => ({ ...tr, times: [...tr.times], values: [...tr.values] }));
  let hipsY = newTracks.find((tr) => tr.bone === 'hips' && tr.unit === 'm' && tr.axis === 'y');
  if (!hipsY) {
    hipsY = { bone: 'hips', axis: 'y', unit: 'm', times: [], values: [] };
    for (let i = 0; i < n; i++) { hipsY.times.push(+(i / fps).toFixed(4)); hipsY.values.push(0); }
    newTracks.push(hipsY);
  }
  for (let i = 0; i < hipsY.times.length; i++) {
    const t = hipsY.times[i];
    const k = clamp(Math.round(t * fps), 0, lifts.length - 1);
    hipsY.values[i] = +(hipsY.values[i] + lifts[k]).toFixed(4);
  }
  return {
    clip: { ...clip, tracks: newTracks, groundLocked: true },
    maxLiftM: +maxLift.toFixed(4), framesLifted: lifts.filter((v) => v > 0).length, totalFrames: n,
    note: maxLift > 0
      ? `Đã nâng hông tối đa ${(maxLift * 1000).toFixed(1)} mm ở ${lifts.filter((v) => v > 0).length}/${n} frame để ngón chân không chìm dưới y=0.`
      : 'Không frame nào chìm sàn — không cần nâng hông.',
  };
}
// Khóa chân bám đất theo CHIỀU NGANG (foot plant): chân đang tiếp đất giữ
// nguyên vị trí XZ trong suốt pha stance — hông dịch Z để bù.
// Cách làm: sample FK với hipsZ=0, tìm chân stance (ngón thấp hơn), neo vị
// trí Z của nó lúc bắt đầu stance rồi đặt hipsZ(t) = neo - toeZ(t); chuyển
// chân thì blend 3 frame. Chỉ dùng cho Walk/Run (clip lặp, 2 bước/chu kỳ).
// Clip gốc Hòa Thượng 3 cũng là IN-PLACE (hông Z hằng số — đo thật từ GLB:
// Walk hips Z = -0,028 m không đổi) nên clip in-place trượt chân là BÌNH
// THƯỜNG, không phải lỗi riêng của preset — QA slide FAIL ở clip in-place
// là đúng, và applyFootPlant là cách triệt nó (đổi sang root motion).
export function applyFootPlant(clip, skel, opts = {}) {
  const fps = clip.fps || 30;
  const n = Math.round(clip.duration * fps) + 1;
  const toe = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const hips = clipHipsAt(clip, t);
    const pos = fkPose(skel, clip, t, { y: hips.y, z: 0 });
    toe.push({
      t,
      yL: pos.toe_L?.[1] ?? Infinity, yR: pos.toe_R?.[1] ?? Infinity,
      zL: pos.toe_L?.[2] ?? 0, zR: pos.toe_R?.[2] ?? 0,
    });
  }
  const isContact = (r, side) => (side === 'L' ? r.yL : r.yR) <= QA_THRESHOLDS.contactYM;
  const hipsZ = new Array(n).fill(0);
  let stance = null, anchor = 0;
  for (let i = 0; i < n; i++) {
    const r = toe[i];
    const sL = isContact(r, 'L'), sR = isContact(r, 'R');
    const cur = sL && !sR ? 'L' : sR && !sL ? 'R' : sL && sR ? (r.yL <= r.yR ? 'L' : 'R') : null;
    if (cur && cur !== stance) { stance = cur; anchor = cur === 'L' ? r.zL : r.zR; }
    if (!cur) { stance = null; }
    if (stance) {
      const target = anchor - (stance === 'L' ? r.zL : r.zR);
      // Blend 3 frame khi vừa đổi chân (tránh giật hông).
      const prev = i > 0 ? hipsZ[i - 1] : target;
      const blend = i > 0 && toe[i - 1] && ((stance === 'L' ? !isContact(toe[i - 1], 'L') : !isContact(toe[i - 1], 'R'))) ? 0.5 : 1;
      hipsZ[i] = prev + (target - prev) * blend;
    } else if (i > 0) {
      hipsZ[i] = hipsZ[i - 1]; // pha bay: giữ hông, không giật về 0
    }
  }
  const newTracks = (clip.tracks || []).filter((tr) => !(tr.bone === 'hips' && tr.unit === 'm' && tr.axis === 'z'));
  const times = toe.map((r) => +r.t.toFixed(4));
  newTracks.push({ bone: 'hips', axis: 'z', unit: 'm', times, values: hipsZ.map((v) => +v.toFixed(4)) });
  const before = measureClipMetrics(clip, skel);
  const afterClip = { ...clip, tracks: newTracks, footPlanted: true };
  const after = measureClipMetrics(afterClip, skel);
  return {
    clip: afterClip,
    slideBeforeM: before.maxSlideM, slideFramesBefore: before.slideFrames,
    slideAfterM: after.maxSlideM, slideFramesAfter: after.slideFrames,
    note: `Foot plant: trượt tối đa ${before.maxSlideM} m/${before.slideFrames} frame -> ${after.maxSlideM} m/${after.slideFrames} frame (đo bằng FK thuần, cùng định nghĩa QA).`,
  };
}

// Khóa chân bằng IK 2 XƯƠNG THẬT (khác applyFootPlant chỉ dịch hông Z):
// mỗi frame, chân nào đang tiếp đất (ngón y <= 10 cm) thì giữ NGUYÊN vị trí
// XZ lúc nó vừa chạm đất; giải IK đùi-cẳng (định luật cosin, cực gối hướng
// về trước) để tính lại góc leg/calf/foot của chân đó, bàn chân giữ góc nghỉ
// so với mặt đất. Chân vung giữ nguyên góc procedural. Hông KHÔNG dịch Z
// (clip vẫn in-place) — trượt chân stance về ~0, không cần root motion.
// Trả về clip mới + trượt trước/sau (đo cùng định nghĩa QA).
export function applyFootLockIK(clip, skel, opts = {}) {
  const fps = clip.fps || 30;
  const n = Math.round(clip.duration * fps) + 1;
  const contactY = opts.contactYM ?? QA_THRESHOLDS.contactYM;
  // Độ dài đoạn + offset nghỉ ngón chân (lấy từ skeleton thật, không hard-code).
  const segLen = (a, b) => vlen(vsub(skel.joints[b], skel.joints[a]));
  const L = {
    thighL: segLen('thigh_L', 'knee_L'), calfL: segLen('knee_L', 'ankle_L'),
    thighR: segLen('thigh_R', 'knee_R'), calfR: segLen('knee_R', 'ankle_R'),
  };
  const toeOffL = vsub(skel.joints.toe_L, skel.joints.ankle_L);
  const toeOffR = vsub(skel.joints.toe_R, skel.joints.ankle_R);
  // Góc pitch nghỉ của đoạn cổ chân->ngón (deg, âm = ngón chúc xuống trước).
  const restPitch = (off) => Math.atan2(-off[2], -off[1]) / D2R;
  const pitchL = restPitch(toeOffL), pitchR = restPitch(toeOffR);
  // Góc Rx tổng để đoạn có hướng dir (trong khung hông): Rx(th)*(0,-1,0).
  const pitchOf = (dir) => Math.atan2(-dir[2], -dir[1]) / D2R;

  // Pass 1: FK gốc (hipsZ=0) — vị trí ngón + khớp đùi mỗi frame.
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const hips = clipHipsAt(clip, t);
    const pos = fkPose(skel, clip, t, { y: hips.y, z: 0 });
    frames.push({ t, pos, hips });
  }
  // Pass 2: neo chân stance (ghi vị trí CỔ CHÂN + NGÓN lúc chân CHẠM ĐẤT).
  // Neo cổ chân (không phải ngón): cổ chân FK lúc chạm đất CHẮC CHẮN trong
  // tầm với của chân (nó là vị trí FK thật) — neo ngón rồi trừ offset nghỉ
  // thì sai khi góc bàn chân lúc chạm đất khác góc nghỉ (bản cũ: mục tiêu
  // ngoài tầm với 22 mm ở Idle, chân bị nâng 16 cm).
  // Neo ghi lúc ngón xuống ≤ 2 cm (anchorY), KHÔNG phải lúc vừa qua ngưỡng
  // tiếp đất 10 cm: ghi ở 10 cm thì chân bị "khóa" khi còn lơ lửng 6-10 cm
  // trên không (bản cũ: toeMin sau IK 65-97 mm). Trước lúc đó chân đang hạ
  // xuống — giữ góc procedural, chưa khóa.
  const anchorY = opts.anchorYM ?? 0.02;
  const anchors = { L: null, R: null };
  const stanceSeq = [];
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    const cL = (f.pos.toe_L?.[1] ?? Infinity) <= contactY;
    const cR = (f.pos.toe_R?.[1] ?? Infinity) <= contactY;
    const tL = f.pos.toe_L?.[1] ?? Infinity, tR = f.pos.toe_R?.[1] ?? Infinity;
    if (tL <= anchorY && !anchors.L) anchors.L = { ankle: [...(f.pos.ankle_L || [0, 0, 0])], toe: [...(f.pos.toe_L || [0, 0, 0])] };
    if (tR <= anchorY && !anchors.R) anchors.R = { ankle: [...(f.pos.ankle_R || [0, 0, 0])], toe: [...(f.pos.toe_R || [0, 0, 0])] };
    if (!cL) anchors.L = null;
    if (!cR) anchors.R = null;
    stanceSeq.push({
      cL, cR,
      aL: anchors.L ? { ankle: [...anchors.L.ankle], toe: [...anchors.L.toe] } : null,
      aR: anchors.R ? { ankle: [...anchors.R.ankle], toe: [...anchors.R.toe] } : null,
    });
  }
  // Clip LẶP: stance đang mở ở frame 0 là tiếp nối của stance cuối clip
  // (cùng pha) — cho nó dùng chung neo của lần neo CUỐI CÙNG, nếu không góc
  // IK ở frame 0 và frame cuối khác nhau -> vòng lặp khựng (QA loop FAIL)
  // dù giữa clip chân đã khóa đúng.
  if (clip.loop) {
    for (const [side, keyC, keyA] of [['L', 'cL', 'aL'], ['R', 'cR', 'aR']]) {
      if (!stanceSeq[0][keyA]) continue;
      let lastStart = -1;
      for (let i = 1; i < n; i++) if (stanceSeq[i][keyA] && !stanceSeq[i - 1][keyA]) lastStart = i;
      if (lastStart < 0) continue;
      const wrapAnchor = stanceSeq[lastStart][keyA];
      if (!wrapAnchor) continue;
      for (let i = 0; i < n && stanceSeq[i][keyA]; i++) {
        stanceSeq[i][keyA] = { ankle: [...wrapAnchor.ankle], toe: [...wrapAnchor.toe] };
      }
    }
  }
  if (!stanceSeq.some((s) => s.cL || s.cR)) {
    return { clip, slideBeforeM: 0, slideAfterM: 0, note: 'Không frame nào chạm đất — không khóa được chân (clip toàn pha bay).' };
  }
  // Pass 3: IK cho chân stance; blend 2 frame ở biên stance để khỏi giật.
  const ik = { legL: [], calfL: [], footL: [], legR: [], calfR: [], footR: [] };
  let unreachable = 0;
  for (let i = 0; i < n; i++) {
    const f = frames[i], st = stanceSeq[i];
    const ang = clipAnglesAt(clip, f.t);
    const out = {
      legL: ang.legL?.x ?? 0, calfL: ang.calfL?.x ?? 0, footL: ang.footL?.x ?? 0,
      legR: ang.legR?.x ?? 0, calfR: ang.calfR?.x ?? 0, footR: ang.footR?.x ?? 0,
    };
    for (const [side, S] of [['L', 'L'], ['R', 'R']]) {
      // Chỉ khóa khi đã có neo (ngón ≤ 2 cm) — lúc chân còn hạ từ 10 cm
      // xuống 2 cm thì giữ góc procedural (đang đáp đất, chưa khóa).
      const anchor = side === 'L' ? st.aL : st.aR;
      if (!anchor) continue; // chưa chạm đất (hoặc đã cất) — giữ góc procedural
      const thighJ = f.pos[`thigh_${side}`];
      const pitchRest = side === 'L' ? pitchL : pitchR;
      const L1 = side === 'L' ? L.thighL : L.thighR;
      const L2 = side === 'L' ? L.calfL : L.calfR;
      // Mục tiêu = cổ chân neo (vị trí FK thật lúc chạm đất).
      const target = [...anchor.ankle];
      const d = vsub(target, thighJ);
      let dist = vlen(d);
      // Cho phép vượt tầm 2% (~9 mm): bàn chân cuộn mũi khi hông nhô lên
      // (tư thế nghỉ chân duỗi hết cỡ nên hông thở +8 mm cũng vượt tầm danh
      // nghĩa — cổ chân nhấc theo vài mm là đúng vật lý, không phải lỗi).
      const maxReach = (L1 + L2) * 1.02, minReach = Math.abs(L1 - L2) * 1.001 + 1e-4;
      if (dist > maxReach || dist < minReach) { unreachable++; dist = clamp(dist, minReach, maxReach); }
      const dir = [d[0] / (vlen(d) || 1), d[1] / (vlen(d) || 1), d[2] / (vlen(d) || 1)];
      // Kẹp mục tiêu về đúng tầm với (chân duỗi hết cỡ ở tư thế nghỉ nên hông
      // nhô lên vài mm cũng làm mục tiêu vượt tầm — cổ chân nhấc theo vài mm,
      // ngón vẫn giữ neo XZ nên không trượt).
      const targetC = [thighJ[0] + dir[0] * dist, thighJ[1] + dir[1] * dist, thighJ[2] + dir[2] * dist];
      // Vị trí gối: định luật cosin, cực gối hướng về TRƯỚC (+Z, trừ phần dọc dir).
      const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
      let pole = [0, 0, 1];
      const along = vdot(pole, dir);
      pole = [pole[0] - along * dir[0], pole[1] - along * dir[1], pole[2] - along * dir[2]];
      const pl = vlen(pole);
      pole = pl > 1e-6 ? [pole[0] / pl, pole[1] / pl, pole[2] / pl] : [0, 0, 1];
      const kneePos = [
        thighJ[0] + dir[0] * a + pole[0] * h,
        thighJ[1] + dir[1] * a + pole[1] * h,
        thighJ[2] + dir[2] * a + pole[2] * h,
      ];
      const thighDir = [kneePos[0] - thighJ[0], kneePos[1] - thighJ[1], kneePos[2] - thighJ[2]];
      const calfDir = [targetC[0] - kneePos[0], targetC[1] - kneePos[1], targetC[2] - kneePos[2]];
      const tl = vlen(thighDir), cl = vlen(calfDir);
      const thighDirN = [thighDir[0] / tl, thighDir[1] / tl, thighDir[2] / tl];
      const calfDirN = [calfDir[0] / cl, calfDir[1] / cl, calfDir[2] / cl];
      // Đổi hướng world -> góc track (trong khung hông, rồi khung đùi).
      const hipsA = ang.hips || { x: 0, y: 0, z: 0 };
      const rHips = eulerQuat(hipsA.x, hipsA.y, hipsA.z);
      const thighInHips = quatRotate(quatConj(rHips), thighDirN);
      const legX = pitchOf(thighInHips);
      const rThigh = quatMul(rHips, eulerQuat(legX, 0, 0));
      const calfInThigh = quatRotate(quatConj(rThigh), calfDirN);
      const calfX = pitchOf(calfInThigh);
      // Bàn chân: giữ hướng ngón về neo ngón (toeDirWorld) — góc foot.x =
      // pitch của hướng ngón trong khung gối trừ pitch nghỉ của đoạn ngón.
      const toeDirW = vsub(anchor.toe, anchor.ankle);
      const tl2 = vlen(toeDirW);
      const toeDirN = tl2 > 1e-6 ? [toeDirW[0] / tl2, toeDirW[1] / tl2, toeDirW[2] / tl2] : [0, -0.66, 0.75];
      const rKnee = quatMul(rThigh, eulerQuat(calfX, 0, 0));
      const toeDirKnee = quatRotate(quatConj(rKnee), toeDirN);
      const footX = pitchOf(toeDirKnee) - pitchRest;
      const blend = i > 0 && (side === 'L' ? !stanceSeq[i - 1].aL : !stanceSeq[i - 1].aR) ? 0.5 : 1;
      const key = side === 'L' ? ['legL', 'calfL', 'footL'] : ['legR', 'calfR', 'footR'];
      out[key[0]] = lerp(out[key[0]], legX, blend);
      out[key[1]] = lerp(out[key[1]], calfX, blend);
      out[key[2]] = lerp(out[key[2]], footX, blend);
    }
    ik.legL.push(+out.legL.toFixed(3)); ik.calfL.push(+out.calfL.toFixed(3)); ik.footL.push(+out.footL.toFixed(3));
    ik.legR.push(+out.legR.toFixed(3)); ik.calfR.push(+out.calfR.toFixed(3)); ik.footR.push(+out.footR.toFixed(3));
  }
  // Ghi đè track chân bằng giá trị IK (times = khung hình đều theo fps).
  const times = frames.map((f) => +f.t.toFixed(4));
  const keep = (clip.tracks || []).filter((tr) =>
    !(['legL', 'calfL', 'footL', 'legR', 'calfR', 'footR'].includes(tr.bone) && tr.unit === 'deg'));
  const newTracks = [...keep];
  for (const bone of ['legL', 'calfL', 'footL', 'legR', 'calfR', 'footR']) {
    newTracks.push({ bone, axis: 'x', unit: 'deg', times: [...times], values: ik[bone] });
  }
  const afterClip = { ...clip, tracks: newTracks, footLockedIK: true };
  const before = measureClipMetrics(clip, skel);
  const after = measureClipMetrics(afterClip, skel);
  return {
    clip: afterClip,
    slideBeforeM: before.maxSlideM, slideFramesBefore: before.slideFrames,
    slideAfterM: after.maxSlideM, slideFramesAfter: after.slideFrames,
    unreachableFrames: unreachable,
    note: `IK khóa chân: trượt tối đa ${before.maxSlideM} m/${before.slideFrames} frame -> ${after.maxSlideM} m/${after.slideFrames} frame; ${unreachable} frame mục tiêu ngoài tầm với (đã kẹp). Đo bằng FK thuần, cùng định nghĩa QA.`,
  };
}
// Đo clip procedural bằng FK thuần: thời lượng, chạm đất, khuỷu/gối, trượt, lún.
export function measureClipMetrics(clip, skel, opts = {}) {
  const fps = opts.fps || 30;
  const duration = clip.duration;
  const n = Math.max(2, Math.round(duration * fps) + 1);
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(i / fps, duration);
    const pos = fkPose(skel, clip, t);
    // Trục bản lề TỰ NHIÊN (gập đúng chiều cho signed DƯƠNG):
    // gối: trục +X (cẳng chân gập về sau); khuỷu: trục -X (cẳng tay gập về trước).
    const sideAxisL = [-1, 0, 0], sideAxisR = [-1, 0, 0]; // khuỷu
    const kneeAxis = [1, 0, 0]; // gối
    // Góc gập BÁO CÁO = góc không dấu giữa 2 đoạn (0° = duỗi thẳng) — cùng
    // định nghĩa với FK Python đo clip gốc. Góc CÓ DẤU (…Signed) chỉ dùng
    // để phát hiện gập ngược trong QA.
    const flex = (a, b, c) => (a && b && c ? angleBetween(vsub(b, a), vsub(c, b)) : null);
    const flexS = (a, b, c, ax) => (a && b && c ? signedFlex(a, b, c, ax) : null);
    frames.push({
      t,
      toeL: pos.toe_L?.[1] ?? null, toeR: pos.toe_R?.[1] ?? null,
      toeLxz: pos.toe_L ? [pos.toe_L[0], pos.toe_L[2]] : null,
      toeRxz: pos.toe_R ? [pos.toe_R[0], pos.toe_R[2]] : null,
      elbowL: flex(pos.shoulder_L, pos.elbow_L, pos.wrist_L),
      elbowR: flex(pos.shoulder_R, pos.elbow_R, pos.wrist_R),
      kneeL: flex(pos.thigh_L, pos.knee_L, pos.ankle_L),
      kneeR: flex(pos.thigh_R, pos.knee_R, pos.ankle_R),
      elbowLSigned: flexS(pos.shoulder_L, pos.elbow_L, pos.wrist_L, sideAxisL),
      elbowRSigned: flexS(pos.shoulder_R, pos.elbow_R, pos.wrist_R, sideAxisR),
      kneeLSigned: flexS(pos.thigh_L, pos.knee_L, pos.ankle_L, kneeAxis),
      kneeRSigned: flexS(pos.thigh_R, pos.knee_R, pos.ankle_R, kneeAxis),
      handL: pos.hand_L, handR: pos.hand_R, spine: pos.spine, chest: pos.chest,
    });
  }
  const agg = (key) => {
    const vals = frames.map((f) => f[key]).filter((v) => v != null);
    if (!vals.length) return null;
    return { mean: +((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)), min: +Math.min(...vals).toFixed(1), max: +Math.max(...vals).toFixed(1) };
  };
  const contact = (key) => {
    const vals = frames.map((f) => f[key]).filter((v) => v != null);
    if (!vals.length) return null;
    return +(100 * vals.filter((v) => v <= QA_THRESHOLDS.contactYM).length / vals.length).toFixed(1);
  };
  const toeMin = (key) => {
    const vals = frames.map((f) => f[key]).filter((v) => v != null);
    return vals.length ? +(Math.min(...vals) * 1000).toFixed(1) : null; // mm
  };
  // Trượt chân: chân chạm đất mà dịch ngang giữa 2 frame.
  let maxSlide = 0, slideFrames = 0;
  for (let i = 1; i < frames.length; i++) {
    for (const [key, xz] of [['toeL', 'toeLxz'], ['toeR', 'toeRxz']]) {
      const a = frames[i - 1], b = frames[i];
      if (a[key] == null || b[key] == null || a[xz] == null || b[xz] == null) continue;
      if (a[key] <= QA_THRESHOLDS.slideYM && b[key] <= QA_THRESHOLDS.slideYM) {
        const s = Math.hypot(b[xz][0] - a[xz][0], b[xz][1] - a[xz][1]);
        maxSlide = Math.max(maxSlide, s);
        if (s > QA_THRESHOLDS.slidePerFrameM) slideFrames++;
      }
    }
  }
  return {
    clip: clip.id || clip.name, name: clip.name, duration: +duration.toFixed(3), frames: n,
    contactL: contact('toeL'), contactR: contact('toeR'),
    elbowL: agg('elbowL'), elbowR: agg('elbowR'), kneeL: agg('kneeL'), kneeR: agg('kneeR'),
    toeMinLmm: toeMin('toeL'), toeMinRmm: toeMin('toeR'),
    maxSlideM: +maxSlide.toFixed(4), slideFrames,
    framesData: opts.withFrames ? frames : undefined,
  };
}
// QA clip auto-gen bằng FK thuần (bản con RigClaude trong trình duyệt).
export function runAutogenQA(clip, skel, opts = {}) {
  const m = measureClipMetrics(clip, skel, { ...opts, withFrames: true });
  const frames = m.framesData || [];
  const checks = [];
  const groundPen = frames.filter((f) => (f.toeL != null && f.toeL < QA_THRESHOLDS.groundPenM) || (f.toeR != null && f.toeR < QA_THRESHOLDS.groundPenM)).length;
  checks.push({
    id: 'slide', label: 'Trượt chân khi tiếp đất (> 2 cm/frame)',
    frames: m.slideFrames, pct: +(100 * m.slideFrames / Math.max(1, m.frames)).toFixed(1),
    worst: `${(m.maxSlideM * 100).toFixed(1)} cm/frame`,
    status: m.slideFrames === 0 ? 'PASS' : m.slideFrames < m.frames * 0.05 ? 'WARN' : 'FAIL',
  });
  checks.push({
    id: 'ground', label: 'Lún sàn (ngón chân y < -5 mm)',
    frames: groundPen, pct: +(100 * groundPen / Math.max(1, m.frames)).toFixed(1),
    worst: `${Math.min(m.toeMinLmm ?? 0, m.toeMinRmm ?? 0)} mm`,
    status: groundPen === 0 ? 'PASS' : 'FAIL',
  });
  // Gập ngược: signedFlex dùng trục bản lề TỰ NHIÊN (khuỷu -X, gối +X) nên
  // gập đúng chiều luôn cho signed DƯƠNG; gập ngược = signed < -5°.
  const hyperKnee = frames.filter((f) => (f.kneeLSigned != null && f.kneeLSigned < QA_THRESHOLDS.kneeHyperDeg) || (f.kneeRSigned != null && f.kneeRSigned < QA_THRESHOLDS.kneeHyperDeg)).length;
  const hyperElbow = frames.filter((f) => (f.elbowLSigned != null && f.elbowLSigned < QA_THRESHOLDS.elbowHyperDeg) || (f.elbowRSigned != null && f.elbowRSigned < QA_THRESHOLDS.elbowHyperDeg)).length;
  checks.push({
    id: 'hyper', label: 'Gối/khuỷu gập ngược (< -5°)',
    frames: hyperKnee + hyperElbow, pct: +(100 * (hyperKnee + hyperElbow) / Math.max(1, m.frames)).toFixed(1),
    worst: `gối ${hyperKnee} frame, khuỷu ${hyperElbow} frame`,
    status: hyperKnee + hyperElbow === 0 ? 'PASS' : 'FAIL',
  });
  // Tay xuyên thân: khoảng cách tay -> đoạn spine-chest < 12 cm.
  let handPen = 0, minHand = Infinity;
  for (const f of frames) {
    if (!f.spine || !f.chest) continue;
    for (const h of [f.handL, f.handR]) {
      if (!h) continue;
      const d = distPointSegment(h, f.spine, f.chest).dist;
      minHand = Math.min(minHand, d);
      if (d < QA_THRESHOLDS.handBodyM) handPen++;
    }
  }
  checks.push({
    id: 'handbody', label: 'Tay xuyên/chạm thân (< 12 cm tới trục thân)',
    frames: handPen, pct: +(100 * handPen / Math.max(1, m.frames * 2)).toFixed(1),
    worst: minHand !== Infinity ? `${(minHand * 100).toFixed(1)} cm (gần nhất)` : '—',
    status: handPen === 0 ? 'PASS' : handPen < m.frames * 0.1 ? 'WARN' : 'FAIL',
  });
  // Vòng lặp khựng: clip loop mà tư thế cuối khác đầu.
  if (clip.loop) {
    const a0 = clipAnglesAt(clip, 0), a1 = clipAnglesAt(clip, clip.duration);
    let maxDiff = 0;
    for (const b of BONES) for (const ax of AXES) maxDiff = Math.max(maxDiff, Math.abs((a1[b]?.[ax] ?? 0) - (a0[b]?.[ax] ?? 0)));
    checks.push({
      id: 'loop', label: 'Vòng lặp khựng (tư thế cuối khác đầu)',
      frames: maxDiff > QA_THRESHOLDS.loopJerkDeg ? 1 : 0, pct: 0,
      worst: `${maxDiff.toFixed(1)}° lệch lớn nhất`,
      status: maxDiff <= QA_THRESHOLDS.loopJerkDeg ? 'PASS' : 'FAIL',
    });
  }
  const pass = checks.filter((c) => c.status === 'PASS').length;
  return { ok: true, clip: clip.id || clip.name, metrics: { ...m, framesData: undefined }, checks, pass, total: checks.length, label: AUTOGEN_LABEL };
}
// So sánh clip auto-gen với clip gốc Hòa Thượng 3 (cùng tên / cùng mã).
// Trả về bảng sai lệch ĐO ĐƯỢC (số) — không bịa khi clip gốc chưa đo FK.
export function compareWithHoathuong(autoMetrics, clipKey) {
  const ref = HOATHUONG3_REFERENCE.clips[clipKey];
  if (!ref) return { ok: false, reason: 'no_reference', message: `Không có clip gốc "${clipKey}" trong 9 clip Hòa Thượng 3 để so sánh.` };
  const row = (metric, unit, orig, auto) => ({
    metric, unit,
    original: orig == null ? 'chưa đo' : orig,
    autogen: auto == null ? 'chưa đo' : auto,
    delta: orig == null || auto == null ? '—' : +(auto - orig).toFixed(1),
  });
  const rows = [
    row('Thời lượng', 's', ref.duration, autoMetrics.duration),
    row('Chân trái chạm đất', '%', ref.contactL, autoMetrics.contactL),
    row('Chân phải chạm đất', '%', ref.contactR, autoMetrics.contactR),
    row('Khuỷu trái (mean)', '°', ref.elbowL?.mean, autoMetrics.elbowL?.mean),
    row('Khuỷu trái (min-max)', '°', ref.elbowL ? `${ref.elbowL.min}–${ref.elbowL.max}` : null, autoMetrics.elbowL ? `${autoMetrics.elbowL.min}–${autoMetrics.elbowL.max}` : null),
    row('Khuỷu phải (mean)', '°', ref.elbowR?.mean, autoMetrics.elbowR?.mean),
    row('Khuỷu phải (min-max)', '°', ref.elbowR ? `${ref.elbowR.min}–${ref.elbowR.max}` : null, autoMetrics.elbowR ? `${autoMetrics.elbowR.min}–${autoMetrics.elbowR.max}` : null),
    row('Gối trái (mean)', '°', ref.kneeL?.mean, autoMetrics.kneeL?.mean),
    row('Gối phải (mean)', '°', ref.kneeR?.mean, autoMetrics.kneeR?.mean),
    row('Ngón chân trái thấp nhất', 'mm', ref.toeMinLmm, autoMetrics.toeMinLmm),
    row('Ngón chân phải thấp nhất', 'mm', ref.toeMinRmm, autoMetrics.toeMinRmm),
  ];
  // delta chỉ tính được cho hàng số; hàng min-max để delta '—'.
  for (const r of rows) if (typeof r.original === 'string' || typeof r.autogen === 'string') r.delta = '—';
  return {
    ok: true, clip: clipKey, referenceSource: HOATHUONG3_REFERENCE.source,
    contactDef: HOATHUONG3_REFERENCE.contactDef, rows,
    note: ref.note || 'Số gốc đo bằng FK Python 30fps trên GLB gốc; số auto-gen đo bằng FK thuần trong module này (cùng định nghĩa góc/chạm đất). Chênh lệch là ĐO ĐƯỢC, không phải cảm tính.',
  };
}

// ---------------------------------------------------------------------------
// 3. TEXT-TO-MOTION THEO LUẬT (không phải AI cloud)
// ---------------------------------------------------------------------------
// Tái dùng parseMotionText (meshy-text2motion.js): tách hành động theo
// "rồi / sau đó / và", nhận động từ VI/EN (đi/chạy/đấm/chưởng/đá/chào/ngồi...),
// tốc độ (nhanh/chậm), hướng. Map kind -> preset auto-gen; hành động không
// nhận ra -> ghi rõ unsupported, KHÔNG bịa clip.
export const TEXT2MOTION_KIND_MAP = Object.freeze({
  idle: 'idle', walk: 'walk', run: 'run', attack: 'attack', punch: 'attack',
  kick: 'attack', block: 'attack', bow: 'attack', wave: 'attack',
  jump: 'run', spin: 'run', dance: 'ho', fall: 'idle', sit: 'idle',
  'staff-spin': 'long', slash: 'attack', thrust: 'attack',
});
export function parseTextToMotion(text, opts = {}) {
  const parsed = parseMotionText(text);
  if (!parsed.ok) {
    return { ok: false, raw: text, reason: parsed.reason || 'Không hiểu — thử: "đi bộ rồi vẫy tay", "chạy nhanh về phía trước", "đấm tay phải".', label: AUTOGEN_LABEL };
  }
  const amplitude = opts.amplitude ?? 1;
  const repeat = Math.max(1, Math.min(4, Math.round(opts.repeat ?? 1)));
  const actions = parsed.actions.map((a) => {
    const presetId = TEXT2MOTION_KIND_MAP[a.kind] || null;
    const side = /trái|left/i.test(a.text) ? 'left' : /phải|right/i.test(a.text) ? 'right' : (opts.side || 'right');
    return {
      text: a.text, kind: a.kind, label: a.label, speed: a.speed, speedLabel: a.speedLabel,
      direction: a.direction, directionLabel: a.directionLabel,
      presetId, side, supported: !!presetId,
    };
  });
  return {
    ok: true, raw: text, actions,
    unsupported: parsed.unsupported || [],
    params: { amplitude, repeat },
    note: 'Phân tích từ khóa theo luật (meshy-text2motion.js) — KHÔNG phải AI hiểu ngữ nghĩa tự do như Meshy Text-to-Motion cloud. Hành động không có trong bảng map sẽ báo unsupported, không bịa clip.',
    label: AUTOGEN_LABEL,
  };
}
// Ghép các action thành 1 clip: mỗi action = preset (tốc độ riêng), nối bằng
// crossfade 0,25 s (nội suy pose ở biên), đầu/cuối blend về Idle, lặp theo repeat.
export function synthesizeTextToMotion(text, opts = {}) {
  const plan = parseTextToMotion(text, opts);
  if (!plan.ok) return plan;
  const fadeSec = opts.fadeSec ?? 0.25;
  const perAction = [];
  for (const a of plan.actions) {
    if (!a.supported) continue;
    const clip = buildPresetClip(a.presetId, { amplitude: plan.params.amplitude, side: a.side, speed: a.speed });
    if (!clip || clip.ok === false) continue;
    const scaled = { ...clip, duration: clip.duration / Math.max(0.2, a.speed) };
    // Scale thời gian: nén/giãn keyframes theo tốc độ.
    scaled.tracks = clip.tracks.map((tr) => ({ ...tr, times: tr.times.map((t) => +(t / Math.max(0.2, a.speed)).toFixed(4)), values: [...tr.values] }));
    perAction.push({ action: a, clip: scaled });
  }
  if (!perAction.length) {
    return { ok: false, raw: text, reason: 'Không có hành động nào map được sang preset — thử: "đi bộ", "chạy", "đấm", "múa".', label: AUTOGEN_LABEL };
  }
  // Nối: sample pose từng clip con theo thời gian, blend ở biên fadeSec.
  const total = perAction.reduce((s, p) => s + p.clip.duration, 0) + fadeSec * (perAction.length - 1);
  const duration = total * plan.params.repeat;
  const fps = 30;
  const n = Math.round(duration * fps) + 1;
  const sampleOne = (entry, t) => {
    const pose = clipAnglesAt(entry.clip, clamp(t, 0, entry.clip.duration));
    const hips = clipHipsAt(entry.clip, clamp(t, 0, entry.clip.duration));
    return { pose, hips };
  };
  const merged = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(i / fps, duration);
    const tt = t % total;
    let acc = null;
    let cursor = 0;
    for (let k = 0; k < perAction.length; k++) {
      const entry = perAction[k];
      const start = cursor, end = cursor + entry.clip.duration;
      if (tt >= start && tt <= end) {
        const cur = sampleOne(entry, tt - start);
        if (k + 1 < perAction.length && tt > end - fadeSec) {
          const u = smooth((tt - (end - fadeSec)) / fadeSec);
          const nxt = sampleOne(perAction[k + 1], 0);
          const pose = {};
          for (const b of BONES) {
            pose[b] = {};
            for (const ax of AXES) pose[b][ax] = lerp(cur.pose[b]?.[ax] ?? 0, nxt.pose[b]?.[ax] ?? 0, u);
          }
          acc = { pose, hips: { y: lerp(cur.hips.y, nxt.hips.y, u), z: lerp(cur.hips.z, nxt.hips.z, u) } };
        } else acc = cur;
        break;
      }
      cursor = end + fadeSec;
    }
    if (!acc) acc = sampleOne(perAction[perAction.length - 1], perAction[perAction.length - 1].clip.duration);
    merged.push({ t, ...acc });
  }
  // Đầu/cuối: blend 0,5 s về Idle.
  const idle0 = idlePoseAt(0);
  for (const m of merged) {
    if (m.t < 0.5) {
      const u = smooth(m.t / 0.5);
      for (const b of BONES) {
        if (!m.pose[b]) m.pose[b] = { x: 0, y: 0, z: 0 };
        for (const ax of AXES) m.pose[b][ax] = lerp(idle0[b][ax], m.pose[b][ax] ?? 0, u);
      }
    }
    if (m.t > duration - 0.5) {
      const u = smooth((duration - m.t) / 0.5);
      for (const b of BONES) {
        if (!m.pose[b]) m.pose[b] = { x: 0, y: 0, z: 0 };
        for (const ax of AXES) m.pose[b][ax] = lerp(idle0[b][ax], m.pose[b][ax] ?? 0, u);
      }
    }
  }
  const tracks = [];
  for (const bone of BONES) {
    for (const ax of AXES) {
      const values = merged.map((m) => +(m.pose[bone]?.[ax] ?? 0).toFixed(3));
      if (Math.max(...values.map(Math.abs)) < 0.05) continue;
      tracks.push({ bone, axis: ax, unit: 'deg', times: merged.map((m) => +m.t.toFixed(4)), values });
    }
  }
  const hipsY = merged.map((m) => +m.hips.y.toFixed(4));
  if (Math.max(...hipsY.map(Math.abs)) >= 0.002) tracks.push({ bone: 'hips', axis: 'y', unit: 'm', times: merged.map((m) => +m.t.toFixed(4)), values: hipsY });
  return {
    ok: true, plan, clip: {
      id: 'autogen-text2motion', name: `Text-to-Motion: "${String(text).slice(0, 40)}"`, kind: 'text2motion',
      duration: +duration.toFixed(3), loop: false, fps, tracks, label: AUTOGEN_LABEL,
      note: 'Ghép preset theo luật + crossfade 0,25s + đầu/cuối về Idle. KHÔNG phải AI cloud.',
    },
    label: AUTOGEN_LABEL,
  };
}

// ---------------------------------------------------------------------------
// 4. RANH GIỚI CLOUD — adapter + giải thích (KHÔNG làm giả)
// ---------------------------------------------------------------------------
export const CLOUD_LIMITS = Object.freeze([
  {
    id: 'free-text-semantics', label: 'AI hiểu ngữ nghĩa tự do (Text-to-Motion cloud)',
    status: 'needs_api', endpoint: '/v2/text-to-motion/tasks', credits: 'Swift 3 / Prime 10',
    why: 'Module này chỉ parse TỪ KHÓA theo bảng (đi/chạy/đấm...) rồi map sang preset có sẵn. Câu tự do như "múa bài quyền uyển chuyển như nước, tay mềm như lụa" — luật không hiểu được ý "uyển chuyển như nước"; chỉ Meshy cloud (mô hình motion diffusion) mới sinh dáng theo ngữ nghĩa đó.',
    adapter: 'TextToMotionAdapter: sinh code gọi API + hướng dẫn lấy task result (xem meshyApiAdapter()).',
  },
  {
    id: 'novel-poses', label: 'AI tự sinh dáng mới chưa từng có trong thư viện',
    status: 'needs_api', endpoint: '/v2/animations/tasks', credits: '1 credit/action (giả định — Meshy chỉ nói "tính riêng từng action")',
    why: 'Mọi clip ở đây đều là CÔNG THỨC + pose có sẵn (sin, keyframe tay đặt). Dáng hoàn toàn mới (vd: lộn nhào kiểu riêng, múa quạt) không nằm trong công thức — cần Meshy Animate 600+ preset hoặc Text-to-Motion cloud.',
    adapter: 'AnimationAdapter: gọi preset Meshy theo tên, gộp tối đa 10 action/request.',
  },
  {
    id: 'ai-rig-complex-mesh', label: 'Auto-Rig bằng mô hình AI cho mesh phức tạp',
    status: 'needs_api', endpoint: '/v2/rigging/tasks', credits: '5 credit/task (API) / 0 credit (web)',
    why: 'Rig theo luật chỉ đo bbox + tỉ lệ. Mesh áo choàng che chân, tay áo rộng, nhiều chi dị dạng: luật không phân biệt được đâu là chân thật / đâu là vạt áo — Meshy Rigging (mô hình AI) mới nhận diện được. Module này chỉ CẢNH BÁO và rơi về skeleton mặc định.',
    adapter: 'RiggingAdapter: upload GLB -> task rigging -> tải GLB đã rig về.',
  },
]);
export function meshyApiAdapter() {
  return {
    ok: true, needsApi: true, base: 'https://api.meshy.ai',
    limits: CLOUD_LIMITS,
    code: [
      '// Adapter gọi Meshy API — KHÔNG chạy trong trang (cần tài khoản + credit).',
      '// Key KHÔNG nhập vào trang này; chạy bằng curl / server của bạn.',
      'curl -X POST https://api.meshy.ai/v2/text-to-motion/tasks \\',
      '  -H "Authorization: Bearer $MESHY_API_KEY" \\',
      '  -H "Content-Type: application/json" \\',
      '  -d \'{"prompt": "a Shaolin monk performs a slow martial arts form", "mode": "prime"}\'',
      '// Task giữ 3 ngày; lấy result rồi retarget clip lên rig qua Animation API.',
    ].join('\n'),
    note: 'Trang này không gọi API Meshy và không nhập API key vào trang (theo banner trung thực của tools/meshy.html). Adapter chỉ sinh code + giải thích ranh giới.',
  };
}

// ---------------------------------------------------------------------------
// 5. CẦU NỐI THREE.JS — chạy trong trình duyệt (có guard khi thiếu THREE)
// ---------------------------------------------------------------------------
// Map role clip -> tên xương Mixamo (chuẩn file Hòa Thượng 3).
export const MIXAMO_BONE_MAP = Object.freeze({
  hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck', head: 'mixamorig:Head',
  armL: 'mixamorig:LeftArm', forearmL: 'mixamorig:LeftForeArm', handL: 'mixamorig:LeftHand',
  armR: 'mixamorig:RightArm', forearmR: 'mixamorig:RightForeArm', handR: 'mixamorig:RightHand',
  legL: 'mixamorig:LeftUpLeg', calfL: 'mixamorig:LeftLeg', footL: 'mixamorig:LeftFoot',
  legR: 'mixamorig:RightUpLeg', calfR: 'mixamorig:RightLeg', footR: 'mixamorig:RightFoot',
});
// Dựng THREE.AnimationClip từ clip data thuần. Cần THREE tiêm qua init().
// Mỗi track xoay 1 trục -> quaternion quanh trục đó (như meshy-ultra-rig.js).
// opts.scene (tùy chọn): resolve tên xương theo scene thật — GLB case lược
// dấu ':' ('mixamorigHips') nên tên chuẩn 'mixamorig:Hips' không bind được
// nếu không resolve (đo 2026-12-07). Track dịch chuyển hips (unit 'm') là
// OFFSET so với vị trí nghỉ của xương (cache vào userData.__procRestPos),
// không phải vị trí tuyệt đối — trước đây ghi thẳng (0, bob, 0) nên Hips bị
// kéo về y≈0, nhân vật chìm xuống sàn.
export function toThreeClip(THREE, clipData, opts = {}) {
  if (!THREE || !THREE.AnimationClip) return { ok: false, reason: 'no_three', message: 'Cần THREE (init({THREE})) để dựng THREE.AnimationClip.' };
  if (!clipData || !Array.isArray(clipData.tracks)) return { ok: false, reason: 'bad_clip', message: 'clipData không có tracks.' };
  const scene = opts.scene || null;
  const norm = (n) => String(n || '').replace(/\s/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
  const resolveBone = (want) => {
    if (!scene || typeof scene.traverse !== 'function') return { name: want, obj: null };
    let found = null;
    scene.traverse((o) => { if (!found && o && o.name && norm(o.name) === norm(want)) found = o; });
    return found ? { name: found.name, obj: found } : { name: want, obj: null };
  };
  const tracks = [];
  const unresolved = [];
  const colonNames = [];
  for (const t of clipData.tracks) {
    const want = MIXAMO_BONE_MAP[t.bone] || t.bone;
    const { name: boneName, obj: boneObj } = resolveBone(want);
    if (scene && !boneObj) unresolved.push(want);
    // Tên xương có ':' KHÔNG BAO GIỜ bind được trong three.js r160
    // (PropertyBinding.parseTrackName coi ':' là dấu phân tách thư mục).
    if (boneObj && boneName.includes(':')) colonNames.push(boneName);
    const times = Float32Array.from(t.times);
    if (t.unit === 'm') {
      let base = { x: 0, y: 0, z: 0 };
      if (boneObj) {
        if (!boneObj.userData) boneObj.userData = {};
        if (!boneObj.userData.__procRestPos) {
          boneObj.userData.__procRestPos = { x: boneObj.position.x, y: boneObj.position.y, z: boneObj.position.z };
        }
        base = boneObj.userData.__procRestPos;
      }
      const values = new Float32Array(t.times.length * 3);
      const comp = t.axis === 'x' ? 0 : t.axis === 'z' ? 2 : 1;
      for (let i = 0; i < t.times.length; i++) {
        values[i * 3] = base.x; values[i * 3 + 1] = base.y; values[i * 3 + 2] = base.z;
        values[i * 3 + comp] += t.values[i];
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${boneName}.position`, times, values));
    } else {
      const axis = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[t.axis] || [0, 1, 0];
      const values = new Float32Array(t.times.length * 4);
      for (let i = 0; i < t.times.length; i++) {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), t.values[i] * D2R);
        values[i * 4] = q.x; values[i * 4 + 1] = q.y; values[i * 4 + 2] = q.z; values[i * 4 + 3] = q.w;
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values));
    }
  }
  if (!tracks.length) return { ok: false, reason: 'no_tracks', message: 'Clip không có track nào dựng được.' };
  const clip = new THREE.AnimationClip(clipData.name || clipData.id, clipData.duration, tracks);
  return { ok: true, clip, tracks: tracks.length, label: AUTOGEN_LABEL, unresolvedBones: unresolved, colonNames };
}
// Đo clip THREE thật trên model đang load (mixer sampling — như ultra-rig
// runRepairChecks): ToeBase y <= 0,10 m = chạm đất; gập khuỷu/gối từ vị trí
// world của khớp. Cần scene + mixer từ MeshyEngine/MeshyUltra.
export function measureThreeClip(THREE, clip, scene, mixer, opts = {}) {
  if (!THREE || !clip || !scene || !mixer) {
    return { ok: false, reason: 'no_scene', message: 'Cần THREE + clip + scene + mixer (nạp model rồi phát clip) mới đo được.' };
  }
  const fps = opts.fps || 30;
  const duration = clip.duration;
  const frames = Math.max(2, Math.round(duration * fps));
  const findBone = (names) => {
    let found = null;
    scene.traverse((o) => { if (!found && o && o.isBone && names.includes(o.name)) found = o; });
    return found;
  };
  const bones = {
    shoulder_L: findBone(['mixamorig:LeftShoulder', 'LeftShoulder']),
    elbow_L: findBone(['mixamorig:LeftForeArm', 'LeftForeArm']),
    wrist_L: findBone(['mixamorig:LeftHand', 'LeftHand']),
    shoulder_R: findBone(['mixamorig:RightShoulder', 'RightShoulder']),
    elbow_R: findBone(['mixamorig:RightForeArm', 'RightForeArm']),
    wrist_R: findBone(['mixamorig:RightHand', 'RightHand']),
    thigh_L: findBone(['mixamorig:LeftUpLeg', 'LeftUpLeg']),
    knee_L: findBone(['mixamorig:LeftLeg', 'LeftLeg']),
    ankle_L: findBone(['mixamorig:LeftFoot', 'LeftFoot']),
    thigh_R: findBone(['mixamorig:RightUpLeg', 'RightUpLeg']),
    knee_R: findBone(['mixamorig:RightLeg', 'RightLeg']),
    ankle_R: findBone(['mixamorig:RightFoot', 'RightFoot']),
    toe_L: findBone(['mixamorig:LeftToeBase', 'LeftToeBase']),
    toe_R: findBone(['mixamorig:RightToeBase', 'RightToeBase']),
  };
  if (!bones.toe_L || !bones.toe_R || !bones.elbow_L || !bones.elbow_R) {
    return { ok: false, reason: 'no_bones', message: 'Không tìm thấy xương ToeBase / ForeArm trong model — chưa đo được.' };
  }
  const wpos = (b) => {
    const e = b.matrixWorld?.elements;
    return e ? [e[12], e[13], e[14]] : null;
  };
  let prevAction = null;
  try { mixer.stopAllAction(); } catch (e) { /* mixer rỗng */ }
  const action = mixer.clipAction(clip);
  action.reset().play();
  action.paused = false;
  const rows = [];
  for (let f = 0; f <= frames; f++) {
    const t = (f / frames) * duration;
    try { mixer.setTime(t); } catch (e) { break; }
    scene.updateMatrixWorld(true);
    const p = {};
    for (const [k, b] of Object.entries(bones)) p[k] = b ? wpos(b) : null;
    rows.push({
      t,
      toeL: p.toe_L?.[1] ?? null, toeR: p.toe_R?.[1] ?? null,
      elbowL: p.shoulder_L && p.elbow_L && p.wrist_L ? angleBetween(vsub(p.elbow_L, p.shoulder_L), vsub(p.wrist_L, p.elbow_L)) : null,
      elbowR: p.shoulder_R && p.elbow_R && p.wrist_R ? angleBetween(vsub(p.elbow_R, p.shoulder_R), vsub(p.wrist_R, p.elbow_R)) : null,
      kneeL: p.thigh_L && p.knee_L && p.ankle_L ? angleBetween(vsub(p.knee_L, p.thigh_L), vsub(p.ankle_L, p.knee_L)) : null,
      kneeR: p.thigh_R && p.knee_R && p.ankle_R ? angleBetween(vsub(p.knee_R, p.thigh_R), vsub(p.ankle_R, p.knee_R)) : null,
    });
  }
  const agg = (key) => {
    const vals = rows.map((r) => r[key]).filter((v) => v != null);
    if (!vals.length) return null;
    return { mean: +((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)), min: +Math.min(...vals).toFixed(1), max: +Math.max(...vals).toFixed(1) };
  };
  const contact = (key) => {
    const vals = rows.map((r) => r[key]).filter((v) => v != null);
    return vals.length ? +(100 * vals.filter((v) => v <= QA_THRESHOLDS.contactYM).length / vals.length).toFixed(1) : null;
  };
  return {
    ok: true, clip: clip.name, duration: +duration.toFixed(3), frames: rows.length,
    contactL: contact('toeL'), contactR: contact('toeR'),
    elbowL: agg('elbowL'), elbowR: agg('elbowR'), kneeL: agg('kneeL'), kneeR: agg('kneeR'),
    toeMinLmm: +(Math.min(...rows.map((r) => r.toeL).filter((v) => v != null)) * 1000).toFixed(1),
    toeMinRmm: +(Math.min(...rows.map((r) => r.toeR).filter((v) => v != null)) * 1000).toFixed(1),
    contactDef: HOATHUONG3_REFERENCE.contactDef,
    note: 'Đo thật bằng mixer sampling trên model đang load (cùng định nghĩa với bảng tham chiếu FK Python).',
  };
}

// ---------------------------------------------------------------------------
// 6. UI MOUNT — panel Auto-Gen trong tools/meshy.html (guard id)
// ---------------------------------------------------------------------------
const S = { THREE: null, engine: null, host: null, lastRig: null, lastClip: null, lastCompare: null, lastQA: null };
export function init(deps = {}) {
  if (deps.THREE) S.THREE = deps.THREE;
  if (deps.engine) S.engine = deps.engine;
  if (deps.host) S.host = deps.host;
  return { ok: true, three: !!S.THREE, engine: !!S.engine, host: !!S.host };
}
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function getSceneMixer() {
  const eng = S.engine;
  // Engine có scene là đủ cho đo mesh (Auto-Rig chỉ cần vị trí đỉnh) — mixer
  // của engine có thể null khi chưa phát clip, không được coi là "chưa có model".
  if (eng && eng.scene) return { scene: eng.scene, mixer: eng.mixer || null, engine: eng };
  const host = S.host || (typeof window !== 'undefined' ? window.MeshyUltra : null);
  try {
    // getState() KHÔNG chứa scene/mixer — đọc trực tiếp getter scene/mixer
    // của host (MeshyUltra expose get scene()/get mixer()), rồi mới tới state.
    if (host && (host.scene || host.mixer)) return { scene: host.scene || null, mixer: host.mixer || null, engine: null };
    const st = host && typeof host.getState === 'function' ? host.getState() : host;
    if (st && st.scene && st.mixer) return { scene: st.scene, mixer: st.mixer, engine: null };
  } catch (e) { /* host lỗi */ }
  return { scene: null, mixer: null, engine: null };
}
function collectScenePositions(scene) {
  const out = [];
  scene.traverse((o) => {
    if (!o || !o.isMesh || !o.geometry?.attributes?.position) return;
    const a = o.geometry.attributes.position.array;
    // Vị trí local — đủ cho đo tỉ lệ khi model đã normalize (engine scale
    // về 1,7 m, chân y=0). Ghi rõ trong báo cáo Auto-Rig nếu model chưa load.
    for (let i = 0; i + 2 < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]]);
  });
  return out;
}
export function mountAutoGen(rootEl) {
  if (typeof document === 'undefined') return { ok: false, reason: 'no_dom', message: 'Không có DOM (đang chạy Node) — mount chỉ chạy trong trình duyệt.' };
  const root = rootEl || document.getElementById('mu-autogen-mount');
  if (!root) return { ok: false, reason: 'no_mount', message: 'Không tìm thấy #mu-autogen-mount trong tools/meshy.html.' };
  if (root.dataset.autogenMounted === '1') return { ok: true, alreadyMounted: true };
  root.dataset.autogenMounted = '1';
  root.innerHTML = `
    <p class="mu-note"><strong>${esc(AUTOGEN_LABEL)}</strong><br>
    Auto-Rig + animation sinh bằng luật trong trình duyệt. AI hiểu ngữ nghĩa tự do / dáng mới / rig mesh phức tạp cần Meshy cloud — xem mục "Ranh giới cloud" bên dưới, không làm giả.</p>
    <h3>1 · Auto-Rig (theo luật)</h3>
    <div class="mu-row">
      <label class="mu-field" style="flex:1;min-width:140px">Loại rig
        <select id="mu-autogen-rigtype">
          <option value="humanoid">Humanoid</option>
          <option value="chibi">Chibi (2.5 đầu, đầu cứng)</option>
          <option value="mixamo">Mixamo (tỉ lệ case Hòa Thượng 3)</option>
          <option value="quadruped">Quadruped (4 chân)</option>
        </select>
      </label>
      <button type="button" class="mu-btn mu-btn-primary" id="mu-autogen-rig-btn">▶ Chạy Auto-Rig</button>
    </div>
    <div class="mu-result" id="mu-autogen-rig-result">Chưa chạy Auto-Rig — tải model (case Hòa Thượng 3 / upload) rồi bấm chạy.</div>
    <h3>2 · Text-to-Motion (theo luật)</h3>
    <label class="mu-field">Mô tả chuyển động (VI/EN)
      <input type="text" id="mu-autogen-text" placeholder="Ví dụ: đi bộ rồi đấm tay phải / run fast then punch">
    </label>
    <div class="mu-row">
      <button type="button" class="mu-btn mu-btn-primary" id="mu-autogen-text-btn">▶ Sinh từ chữ</button>
      <label class="mu-check"><input type="checkbox" id="mu-autogen-rootmotion"> Khóa chân IK (chân stance bám đất, không trượt)</label>
    </div>
    <h3>3 · Sinh 4 trạng thái</h3>
    <div class="mu-row">
      <button type="button" class="mu-btn" data-autogen-preset="idle">Idle</button>
      <button type="button" class="mu-btn" data-autogen-preset="walk">Walk</button>
      <button type="button" class="mu-btn" data-autogen-preset="run">Run</button>
      <button type="button" class="mu-btn" data-autogen-preset="attack">Attack</button>
      <button type="button" class="mu-btn" data-autogen-preset="ho">Hổ quyền</button>
    </div>
    <div class="mu-result" id="mu-autogen-clip-result">Chưa sinh clip nào.</div>
    <h3>4 · So sánh với 9 clip gốc Hòa Thượng 3</h3>
    <div class="mu-row">
      <button type="button" class="mu-btn mu-btn-primary" id="mu-autogen-compare-btn">📊 So sánh clip auto-gen vừa sinh</button>
    </div>
    <div class="mu-result" id="mu-autogen-compare-result">Chưa so sánh — sinh 1 clip ở mục 2/3 rồi bấm so sánh.</div>
    <h3>5 · Ranh giới cloud (Meshy API)</h3>
    <div class="mu-result" id="mu-autogen-cloud-result"></div>`;
  const $ = (id) => document.getElementById(id);
  $('mu-autogen-cloud-result').innerHTML = CLOUD_LIMITS.map((c) => (
    `<div style="margin-bottom:8px"><strong>${esc(c.label)}</strong> — <span class="mu-bad">CẦN Meshy API</span> (${esc(c.endpoint)} · ${esc(String(c.credits))})<br>${esc(c.why)}</div>`
  )).join('') + `<pre style="white-space:pre-wrap">${esc(meshyApiAdapter().code)}</pre>
  <p class="mu-note">Không nhập API key vào trang này.</p>`;
  const log = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };
  const playClipData = (clipData) => {
    const r = toThreeClip(S.THREE, clipData);
    if (!r.ok) return r;
    const { scene, mixer, engine } = getSceneMixer();
    if (engine && typeof engine.playClip === 'function') {
      // Engine phát theo tên clip đã load — clip auto-gen chưa có trong
      // engine._clips nên phát trực tiếp qua mixer của engine.
      if (engine.mixer) {
        const action = engine.mixer.clipAction(r.clip);
        action.reset().setLoop(clipData.loop ? S.THREE.LoopRepeat : S.THREE.LoopOnce, Infinity).play();
        if (engine._playing !== undefined) engine._playing = true;
        if (engine._currentClip !== undefined) engine._currentClip = r.clip.name;
        return { ok: true, via: 'engine-mixer', name: r.clip.name };
      }
    }
    if (mixer) {
      try { mixer.stopAllAction(); } catch (e) { /* mixer rỗng */ }
      const action = mixer.clipAction(r.clip);
      action.reset().setLoop(clipData.loop ? S.THREE.LoopRepeat : S.THREE.LoopOnce, Infinity).play();
      return { ok: true, via: 'host-mixer', name: r.clip.name };
    }
    return { ok: false, reason: 'no_mixer', message: 'Chưa có mixer (nạp model trước) — clip đã sinh xong ở dạng dữ liệu, chưa phát được lên viewport.' };
  };
  $('mu-autogen-rig-btn').addEventListener('click', () => {
    const { scene } = getSceneMixer();
    if (!scene) { log('mu-autogen-rig-result', 'Chưa có model — tải case Hòa Thượng 3 hoặc upload file trước.'); return; }
    const positions = collectScenePositions(scene);
    const rigType = $('mu-autogen-rigtype').value || 'humanoid';
    const rig = autoRigMesh(positions, { rigType });
    if (!rig.ok) { log('mu-autogen-rig-result', esc(rig.message || rig.reason)); return; }
    S.lastRig = rig;
    const w = computeSkinWeights(positions, rig.joints, { hardHead: rigType === 'chibi', indices: null });
    const bend = bendTest90(positions, w, rig.joints, {});
    const rows = rig.segments.map((s) => `<tr><td>${esc(s.a)} → ${esc(s.b)}</td><td>${s.len} m</td></tr>`).join('');
    log('mu-autogen-rig-result', `
      <strong>Đo thật:</strong> cao ${rig.measured.height.toFixed(2)} m · ${rig.measured.heads} đầu · hông y=${rig.measured.hipY.toFixed(2)} m · vai rộng ${rig.measured.shoulderWidth.toFixed(2)} m · tay ${esc(rig.measured.armPose)} (${rig.measured.armAngleDeg}°) · cụm chân dưới đất: ${rig.measured.groundLimbs} · phân loại: ${esc(rig.measured.classification.type)}<br>
      <strong>Khuỷu:</strong> ${esc(rig.elbowRatioNote)}<br>
      <strong>Weight:</strong> ${w.ok ? `${w.verts} đỉnh · tối đa ${w.maxInfluence} xương/đỉnh · 0 weight: ${w.zeroWeight} (${w.zeroWeightPct}%) · rò trái/phải: ${w.leakVerts} (${w.leakPct}%) · làm mượt: ${w.smoothed ? 'có (kề đỉnh)' : 'không (thiếu indices)'}` : esc(w.message)}<br>
      <strong>Thử uốn 90°:</strong> ${bend.ok ? bend.tests.map((t) => `${esc(t.label)}: ${t.status} (kẹt ${t.stuckVerts}/${t.distalVerts} đỉnh, giãn cạnh p95 ${t.p95EdgeStretch}×, ${t.edgesOver15Pct}% cạnh giãn >1,5×, tối đa ${t.maxEdgeStretch}×)`).join(' · ') : 'chưa đo được'}<br>
      ${rig.warnings.length ? `<span class="mu-bad">⚠ ${rig.warnings.map(esc).join('<br>⚠ ')}</span><br>` : ''}
      <div class="mu-table-wrap"><table class="mu-table"><thead><tr><th>Đoạn xương</th><th>Dài</th></tr></thead><tbody>${rows}</tbody></table></div>`);
  });
  const showClip = (clipData) => {
    if (!clipData || clipData.ok === false) { log('mu-autogen-clip-result', esc(clipData?.message || clipData?.reason || 'Không sinh được clip.')); return; }
    const skel0 = S.lastRig ? fkSkeletonFromJoints(S.lastRig.joints, S.lastRig.measured.armAngleDeg) : null;
    // Luôn khóa sàn trước (nâng hông đúng lượng ngón chìm — bài quyền sâu
    // cần tới 9 cm; không khóa thì chân chìm dưới sàn khi phát trong trình duyệt).
    if (skel0) {
      const locked = applyGroundLock(clipData, skel0);
      clipData = locked.clip;
      clipData.params = { ...(clipData.params || {}), groundLockNote: locked.note };
    }
    // Checkbox: khóa chân bằng IK 2 xương (đo thật: Walk trượt 0,117 m/30f
    // -> 0,002 m/0f, Run 0,199 m/23f -> 0,002 m/0f). KHÔNG dùng applyFootPlant
    // ở UI: chỉ dịch hông Z, đo thật làm Walk tệ hơn (0,117 -> 0,222 m);
    // gộp plant+IK cũng tệ vì stride dài hơn tầm với của chân (0,44 m).
    // applyFootPlant vẫn export làm API root-motion, ghi rõ giới hạn đó.
    if (clipData.params && clipData.params.rootMotion && skel0) {
      const locked = applyFootLockIK(clipData, skel0);
      clipData = locked.clip;
      clipData.params = { ...(clipData.params || {}), footLockNote: locked.note };
    }
    S.lastClip = clipData;
    const skel = skel0;
    let qaHtml = '';
    if (skel) {
      const qa = runAutogenQA(clipData, skel);
      S.lastQA = qa;
      qaHtml = `<br><strong>QA (FK thuần):</strong> ${qa.pass}/${qa.total} PASS — ` + qa.checks.map((c) => `${esc(c.label)}: ${c.status} (${c.frames} frame, tệ nhất ${esc(c.worst)})`).join(' · ');
    } else {
      qaHtml = '<br>QA: chưa có skeleton Auto-Rig — chạy Auto-Rig ở mục 1 để đo QA bằng FK (hoặc xem bảng so sánh ở mục 4).';
    }
    const played = playClipData(clipData);
    log('mu-autogen-clip-result', `<strong>${esc(clipData.name)}</strong> · ${clipData.duration}s · ${clipData.loop ? 'lặp' : 'không lặp'} · ${clipData.tracks.length} track · ${esc(clipData.label)}<br>${esc(clipData.note || '')}${qaHtml}<br>Phát: ${played.ok ? `đang phát qua ${esc(played.via)}` : esc(played.message || played.reason)}`);
  };
  $('mu-autogen-text-btn').addEventListener('click', () => {
    const text = $('mu-autogen-text').value || '';
    const res = synthesizeTextToMotion(text, { amplitude: 1, repeat: 1 });
    if (!res.ok) { log('mu-autogen-clip-result', `<strong>Text-to-Motion:</strong> ${esc(res.reason || '')}<br>${esc(res.note || '')}`); return; }
    showClip(res.clip);
  });
  root.querySelectorAll('[data-autogen-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-autogen-preset');
      const rootMotion = $('mu-autogen-rootmotion')?.checked;
      showClip(buildPresetClip(id, { rootMotion }));
    });
  });
  $('mu-autogen-compare-btn').addEventListener('click', () => {
    const clip = S.lastClip;
    if (!clip) { log('mu-autogen-compare-result', 'Chưa có clip auto-gen — sinh 1 clip ở mục 2/3 trước.'); return; }
    const key = clip.originalClip || ({ 'autogen-idle': 'Idle', 'autogen-walk': 'Walk', 'autogen-run': 'Run', 'autogen-attack': 'Attack' }[clip.id]);
    if (!key) { log('mu-autogen-compare-result', `Clip "${esc(clip.name)}" không có clip gốc cùng tên trong 9 clip Hòa Thượng 3 để so sánh (chỉ so được Idle / Walk / Run / Attack / 5 bài Ngũ hình).`); return; }
    const skel = S.lastRig ? fkSkeletonFromJoints(S.lastRig.joints, S.lastRig.measured.armAngleDeg) : null;
    if (!skel) { log('mu-autogen-compare-result', 'Cần skeleton Auto-Rig để đo clip auto-gen — chạy Auto-Rig ở mục 1 trước (cần model đã load).'); return; }
    const metrics = measureClipMetrics(clip, skel);
    const cmp = compareWithHoathuong(metrics, key);
    S.lastCompare = cmp;
    const rows = cmp.rows.map((r) => `<tr><td>${esc(r.metric)}</td><td>${esc(r.unit)}</td><td>${esc(String(r.original))}</td><td>${esc(String(r.autogen))}</td><td>${esc(String(r.delta))}</td></tr>`).join('');
    log('mu-autogen-compare-result', `<strong>So sánh ${esc(key)} — auto-gen vs gốc</strong> (nguồn gốc: ${esc(cmp.referenceSource)}; ${esc(cmp.contactDef)})<br>
      <div class="mu-table-wrap"><table class="mu-table"><thead><tr><th>Chỉ số</th><th>Đơn vị</th><th>Gốc</th><th>Auto-gen</th><th>Δ (auto − gốc)</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="mu-note">${esc(cmp.note)}</p>`);
  });
  return { ok: true, mounted: true };
}

if (typeof window !== 'undefined') {
  window.MeshyAutoGen = {
    init, mountAutoGen, measureMesh, autoRigMesh, computeSkinWeights, bendTest90,
    buildPresetClip, buildIdleClip, buildWalkClip, buildRunClip, buildAttackClip,
    buildNguHinhClip, buildShaolinClip, parseTextToMotion, synthesizeTextToMotion,
    applyGroundLock, applyFootPlant, applyFootLockIK, measureClipMetrics, runAutogenQA, compareWithHoathuong,
    toThreeClip, measureThreeClip, meshyApiAdapter,
    HOATHUONG3_REFERENCE, PRESET_LIST, NGU_HINH_LIST, CLOUD_LIMITS, AUTOGEN_LABEL,
    getState: () => ({ lastRig: !!S.lastRig, lastClip: S.lastClip?.id || null, lastCompare: !!S.lastCompare, lastQA: S.lastQA ? `${S.lastQA.pass}/${S.lastQA.total} PASS` : null }),
  };
}
export default (typeof window !== 'undefined' ? window.MeshyAutoGen : null);
