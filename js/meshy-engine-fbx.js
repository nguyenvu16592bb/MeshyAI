// meshy-engine-fbx.js — Đội 3 (bổ sung user 16:56): XUẤT FBX GIỐNG MESHY.
// ES module. Three.js KHÔNG có FBXExporter chính thức — module này KHÔNG bịa
// là có sẵn. Đây là PORT SANG ES MODULE của code xuất FBX đã có và đã kiểm
// chứng trong workspace — KHÔNG viết lại exporter từ đầu:
//   Nguồn: ~/workspace/Bvh/glb2fbx/base/src/  (snapshot đã kiểm chứng, xem
//          ~/workspace/Bvh/glb2fbx/BAO-CAO-GLB2FBX.md — Đội 5 kiểm độc lập)
//     • 01_math.js  → toán 3D M (port nguyên vẹn)
//     • 02_skel.js  → khung xương SK (port trừ buildSkeleton/mannequinMesh —
//                     chỉ dùng để sinh ma-nơ-canh, không cần cho xuất FBX)
//     • 03_gltf.js  → GLTF.parse (đọc GLB → Scene; port phần đọc + detectFps
//                     + sampleKey + computeNormals; phần GHI GLB không port —
//                     GLB đã có GLTFExporter của engine)
//     • 05_fbx.js   → FBX nhị phân 7400: parse (đọc lại kiểm chứng) + write
//                     (xương + mesh skin + vật liệu + texture nhúng + nhiều clip)
//     • 63_fbx2.js  → chỉ port detectFormat/isAscii (nhận diện ASCII);
//                     parse ASCII KHÔNG port (quá lớn, writer không bao giờ
//                     ghi ASCII; file ASCII báo lỗi rõ ràng)
//     • 313_glb2fbx.js → convert() GLB → FBX (progress + hủy thật + verify-back
//                     + báo cáo mất mát thành thật), bỏ IMPORT.parseBuffer
//                     (Draco) — xem giới hạn bên dưới.
//   Kiểm chứng gốc (Blender 5.1.2, fixture hoathuong_rig_anim.glb 9 clip):
//     mesh 4.597 verts / 5.492 polys khớp 100%; 59 xương tên trùng 100%;
//     weight sum 1,0 / max 4 influence / 0 đỉnh 0-weight; UV md5 khớp;
//     tọa độ rest lệch tối đa 0,0014 mm; tên clip + frame + thời lượng khớp 9/9;
//     texture baseColor byte-identical. Sai lệch khớp: BVH 0,002 mm / GLB
//     0,0001 mm / FBX 0,001 mm (theo báo cáo Claude Pro được giao).
//
// ĐƯỜNG XUẤT:
//   (1) GLB bytes → convertGlbToFbx() — đúng đường 313 đã kiểm chứng.
//   (2) Scene THREE đang mở → exportSceneToFbx() — xuất GLB bằng GLTFExporter
//       của engine rồi chạy đường (1). Tái dùng đường đã kiểm chứng, không viết
//       converter THREE→Scene riêng (tránh lệch với code đã đo).
//
// GIỚI HẠN (ghi rõ, không giấu):
// - Chỉ giữ texture baseColor (1 ảnh/mesh); normal + metallicRoughness +
//   emissive + occlusion BỊ MẤT (writer v1 chỉ nhúng 1 texture/mesh).
// - Morph target (blendshape), animation scale, skin thứ 2+, primitive không
//   phải tam giác, node phụ (camera/light/empty) BỊ BỎ — liệt kê trong report.dropped.
// - Keyframe DÀY ĐẶC HÓA: writer ghi key mọi frame (an.n frame) nên file FBX to
//   gấp ~3,5× GLB gốc (F2: 1,33 MB → 4,71 MB).
// - Vertex group rỗng (0 đỉnh: xương lá _End, đốt ngón 4...) không được xuất lại
//   — không mất weight (nhóm có đỉnh vẫn đủ).
// - GLB nén Draco/meshopt: parser thuần KHÔNG đọc được → đường (1) báo lỗi rõ;
//   dùng đường (2) (GLTFExporter của engine đã giải nén).
// - FBX ASCII (dạng văn bản): không đọc được — xuất lại FBX nhị phân trong Blender/Maya.
// - Đây là bản xuất theo chuẩn FBX đã kiểm, KHÔNG phải xuất từ Blender:
//   Base Color factor 0,8→1,0 và Roughness 0,5→0,5528 khi nhập bằng Blender
//   (quy ước importer); tên clip có tiền tố "SmartRigArmature|" do Blender importer.
// - Đơn vị mặc định: mét, UnitScaleFactor=100 (đúng cấu hình đã kiểm chứng).
//   Chọn 'cm': mọi tọa độ ×100 + UnitScaleFactor=1 (1 đơn vị = 1 cm).
//
// Không import 'three' ở top-level: GLTFExporter tiêm qua init().
// Kiểm cú pháp: cp js/meshy-engine-fbx.js /tmp/x.check.mjs && node --check /tmp/x.check.mjs

// ===========================================================================
// M — toán 3D (port nguyên vẹn 01_math.js)
// vec3, quaternion [x,y,z,w], mat3 (hàng), mat4 (cột, như glTF)
// ===========================================================================
const M = (() => {
  const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mid = (a, b) => lerp3(a, b, 0.5);
  const dist = (a, b) => len(sub(a, b));
  const m3I = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const m3mul = (a, b) => { const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return r; };
  const m3T = a => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
  const m3v = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  const m3cols = (a, b, c) => [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
  const axisAngle = (ax, ang) => { const a = norm(ax), c = Math.cos(ang), s = Math.sin(ang), t = 1 - c, [x, y, z] = a;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]; };
  const qI = () => [0, 0, 0, 1];
  const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qconj = q => [-q[0], -q[1], -q[2], q[3]];
  const qnorm = q => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
  const qdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const qrot = (q, v) => { const u = [q[0], q[1], q[2]], s = q[3]; const t = scl(cross(u, v), 2);
    return add(add(v, scl(t, s)), cross(u, t)); };
  const qaxis = (ax, ang) => { const a = norm(ax), s = Math.sin(ang / 2); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(ang / 2)]; };
  const qslerp = (a, b, t) => { let d = qdot(a, b); let bb = b; if (d < 0) { d = -d; bb = [-b[0], -b[1], -b[2], -b[3]]; }
    if (d > 0.9995) return qnorm([a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t, a[2] + (bb[2] - a[2]) * t, a[3] + (bb[3] - a[3]) * t]);
    const th = Math.acos(Math.min(1, d)), s = Math.sin(th), w1 = Math.sin((1 - t) * th) / s, w2 = Math.sin(t * th) / s;
    return [a[0] * w1 + bb[0] * w2, a[1] * w1 + bb[1] * w2, a[2] * w1 + bb[2] * w2, a[3] * w1 + bb[3] * w2]; };
  const qangle = (a, b) => { const d = qmul(qconj(a), b); return 2 * Math.atan2(Math.hypot(d[0], d[1], d[2]), Math.abs(d[3])); };
  const q2m3 = q => { const [x, y, z, w] = q;
    return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]; };
  const m32q = m => { const tr = m[0] + m[4] + m[8]; let x, y, z, w;
    if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = 0.25 * s; x = (m[7] - m[5]) / s; y = (m[2] - m[6]) / s; z = (m[3] - m[1]) / s; }
    else if (m[0] > m[4] && m[0] > m[8]) { const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2; w = (m[7] - m[5]) / s; x = 0.25 * s; y = (m[1] + m[3]) / s; z = (m[2] + m[6]) / s; }
    else if (m[4] > m[8]) { const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2; w = (m[2] - m[6]) / s; x = (m[1] + m[3]) / s; y = 0.25 * s; z = (m[5] + m[7]) / s; }
    else { const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2; w = (m[3] - m[1]) / s; x = (m[2] + m[6]) / s; y = (m[5] + m[7]) / s; z = 0.25 * s; }
    return qnorm([x, y, z, w]); };
  const qcont = Q => { for (let i = 1; i < Q.length; i++) if (qdot(Q[i], Q[i - 1]) < 0) Q[i] = Q[i].map(v => -v); return Q; };
  const qbetween = (a, b) => { a = norm(a); b = norm(b); const d = dot(a, b);
    if (d < -0.999999) { let ax = cross([1, 0, 0], a); if (len(ax) < 1e-6) ax = cross([0, 1, 0], a); return qaxis(ax, Math.PI); }
    const c = cross(a, b); return qnorm([c[0], c[1], c[2], 1 + d]); };
  const frame2 = (d, p) => { d = norm(d); let pp = sub(p, scl(d, dot(p, d))); if (len(pp) < 1e-9) pp = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    pp = norm(sub(pp, scl(d, dot(pp, d)))); return m3cols(d, pp, cross(d, pp)); };
  const aim = (d0, p0, d1, p1) => m3mul(frame2(d1, p1), m3T(frame2(d0, p0)));
  const Rx = a => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
  const Ry = a => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
  const Rz = a => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const eulerToM3 = (order, deg) => {
    let m = m3I(); for (let i = 0; i < order.length; i++) { const a = deg[i] * D2R; m = m3mul(m, order[i] === 'X' ? Rx(a) : order[i] === 'Y' ? Ry(a) : Rz(a)); } return m; };
  const m3ToEuler = (m, order) => {
    const g = (r, c) => m[r * 3 + c]; const cl = x => Math.max(-1, Math.min(1, x));
    switch (order) {
      case 'ZXY': { const x = Math.asin(cl(g(2, 1))); let z, y; if (Math.abs(g(2, 1)) < 0.9999999) { z = Math.atan2(-g(0, 1), g(1, 1)); y = Math.atan2(-g(2, 0), g(2, 2)); } else { z = Math.atan2(g(1, 0), g(0, 0)); y = 0; } return [z * R2D, x * R2D, y * R2D]; }
      case 'ZYX': { const y = Math.asin(cl(-g(2, 0))); let z, x; if (Math.abs(g(2, 0)) < 0.9999999) { z = Math.atan2(g(1, 0), g(0, 0)); x = Math.atan2(g(2, 1), g(2, 2)); } else { z = Math.atan2(-g(0, 1), g(1, 1)); x = 0; } return [z * R2D, y * R2D, x * R2D]; }
      case 'XYZ': { const y = Math.asin(cl(g(0, 2))); let x, z; if (Math.abs(g(0, 2)) < 0.9999999) { x = Math.atan2(-g(1, 2), g(2, 2)); z = Math.atan2(-g(0, 1), g(0, 0)); } else { x = Math.atan2(g(2, 1), g(1, 1)); z = 0; } return [x * R2D, y * R2D, z * R2D]; }
      case 'YXZ': { const x = Math.asin(cl(-g(1, 2))); let y, z; if (Math.abs(g(1, 2)) < 0.9999999) { y = Math.atan2(g(0, 2), g(2, 2)); z = Math.atan2(g(1, 0), g(1, 1)); } else { y = Math.atan2(-g(2, 0), g(0, 0)); z = 0; } return [y * R2D, x * R2D, z * R2D]; }
      default: throw new Error('thứ tự Euler chưa hỗ trợ: ' + order);
    }
  };
  const m3ToFbxXYZ = m => { const e = m3ToEuler(m, 'ZYX'); return [e[2], e[1], e[0]]; };
  const fbxXYZToM3 = e => m3mul(m3mul(Rz(e[2] * D2R), Ry(e[1] * D2R)), Rx(e[0] * D2R));
  const unwrapEuler = (prev, e) => e.map((v, i) => { if (!prev) return v; let d = v - prev[i]; while (d > 180) { v -= 360; d -= 360; } while (d < -180) { v += 360; d += 360; } return v; });
  const m4I = () => { const m = new Float64Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };
  const m4mul = (a, b) => { const r = new Float64Array(16);
    for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + rr] * b[c * 4 + k]; r[c * 4 + rr] = s; } return r; };
  const m4trs = (t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]) => { const R = q2m3(q), m = new Float64Array(16);
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] = R[r * 3 + c] * s[c];
    m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1; return m; };
  const m4inv = m => { const inv = new Float64Array(16), a = m;
    inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
    inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
    inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
    inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
    inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
    inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
    inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
    inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
    inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
    inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
    inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
    inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
    inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
    inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
    inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
    inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
    let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12]; if (Math.abs(det) < 1e-20) det = 1e-20; det = 1 / det;
    for (let i = 0; i < 16; i++) inv[i] *= det; return inv; };
  const m4pos = m => [m[12], m[13], m[14]];
  const m4rot3 = m => {
    const c0 = norm([m[0], m[1], m[2]]); let c1 = [m[4], m[5], m[6]]; c1 = norm(sub(c1, scl(c0, dot(c1, c0)))); const c2 = cross(c0, c1);
    return m3cols(c0, c1, c2); };
  const m4pt = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
  const m4dir = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]];
  const m4decompose = m => { const sx = len([m[0], m[1], m[2]]), sy = len([m[4], m[5], m[6]]), sz = len([m[8], m[9], m[10]]);
    const R = [m[0] / sx, m[4] / sy, m[8] / sz, m[1] / sx, m[5] / sy, m[9] / sz, m[2] / sx, m[6] / sy, m[10] / sz];
    return { t: [m[12], m[13], m[14]], q: m32q(R), s: [sx, sy, sz] }; };
  const m4persp = (fovy, asp, n, f) => { const t = 1 / Math.tan(fovy / 2), m = new Float64Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f); return m; };
  const m4look = (eye, tgt, up) => { const z = norm(sub(eye, tgt)), x = norm(cross(up, z)), y = cross(z, x), m = new Float64Array(16);
    m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[2] = z[0]; m[6] = z[1]; m[10] = z[2];
    m[12] = -dot(x, eye); m[13] = -dot(y, eye); m[14] = -dot(z, eye); m[15] = 1; return m; };
  const median = a => { const b = Array.from(a).filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return 0; const h = b.length >> 1; return b.length % 2 ? b[h] : 0.5 * (b[h - 1] + b[h]); };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const smooth01 = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  return { v3, add, sub, scl, dot, cross, len, norm, lerp3, mid, dist, m3I, m3mul, m3T, m3v, m3cols, axisAngle, qI, qmul, qconj, qnorm, qdot, qrot, qaxis,
    qslerp, qangle, q2m3, m32q, qcont, qbetween, frame2, aim, eulerToM3, m3ToEuler, m3ToFbxXYZ, fbxXYZToM3, unwrapEuler, Rx, Ry, Rz, D2R, R2D,
    m4I, m4mul, m4trs, m4inv, m4pos, m4rot3, m4pt, m4dir, m4decompose, m4persp, m4look, median, clamp, smooth01 };
})();

// ===========================================================================
// SK — vai trò xương + Scene (port 02_skel.js, TRỪ buildSkeleton/mannequinMesh/
// CANON/PRESETS — chỉ dùng để sinh ma-nơ-canh dựng sẵn, không cần cho xuất FBX;
// nhân vật mẫu của engine đã có trong js/meshy-ultra.js).
// ===========================================================================
const SK = (() => {
  const ROLE_PATTERNS = [
    ['toe', /toe|ball/], ['foot', /foot|ankle/],
    ['upperleg', /upleg|thigh|upperleg|upper_leg|hip(?!s)/],
    ['lowerleg', /calf|shin|lowerleg|lower_leg|knee|(?<!up)leg/],
    ['hand', /hand|wrist|palm/], ['lowerarm', /forearm|lowerarm|lower_arm|elbow/],
    ['upperarm', /upperarm|upper_arm|(?<!fore)arm/], ['shoulder', /shoulder|clavicle|collar/],
    ['hips', /hips|pelvis|^hip$|^root$/], ['head', /head/], ['neck', /neck/],
    ['chest', /chest|upperchest|spine0?[23]|spine_0?[23]|ribcage|torso/], ['spine', /spine|abdomen|waist|lowerback/],
  ];
  const sideOf = name => {
    const t = name.split(/[._\-:\s]+/).filter(Boolean), low = name.toLowerCase().replace('mixamorig:', '').replace('mixamorig_', '');
    if (t.some(x => ['L', 'l', 'Left', 'left', 'LEFT'].includes(x)) || low.startsWith('left') || /(^|[^a-z])l_/.test(low) || /_l$/.test(low)) return 'L';
    if (t.some(x => ['R', 'r', 'Right', 'right', 'RIGHT'].includes(x)) || low.startsWith('right') || /(^|[^a-z])r_/.test(low) || /_r$/.test(low)) return 'R';
    return '';
  };
  const roleOf = name => {
    let n = name.toLowerCase();
    if (/index|middle|ring|pinky|thumb|finger|_end$|end$|top|twist|helper|roll|nub|ik/.test(n)) return null;
    for (const pre of ['mixamorig:', 'mixamorig_', 'def-', 'def_', 'bip01 ', 'bip001 ', 'cc_base_', 'j_bip_c_', 'j_bip_l_', 'j_bip_r_']) n = n.replace(pre, '');
    n = n.replace(/(^|[._\-\s])(l|r|left|right)([._\-\s]|$)/g, ' ').replace(/^(left|right)/, '').replace(/\s/g, '').replace(/(left|right)$/, '').replace(/_(l|r)$/, '');
    for (const [role, pat] of ROLE_PATTERNS) if (pat.test(n)) return role;
    return null;
  };
  const mapRoles = names => {
    const roles = {};
    names.forEach((nm, k) => { const r = roleOf(nm); if (!r) return; const key = r + (sideOf(nm) ? '_' + sideOf(nm) : '');
      if (r === 'hips' && key in roles) { if (/hips|pelvis/i.test(nm) && !/hips|pelvis/i.test(names[roles[key]])) roles[key] = k; return; }
      if (['spine', 'neck'].includes(r) && key in roles) return; if (!(key in roles) || r === 'chest') roles[key] = (r === 'chest' && key in roles) ? roles[key] : k; });
    return roles;
  };
  const isEnd = n => /_End$|End$/.test(n);
  const newScene = name => ({ name, source: 'builtin', nodes: [], joints: [], ibm: [], meshes: [], anims: [], extra: {} });
  const worldRest = (sc) => { const W = new Array(sc.nodes.length);
    const f = i => { if (W[i]) return W[i]; const n = sc.nodes[i]; const L = localMat(n); W[i] = n.parent == null ? L : M.m4mul(f(n.parent), L); return W[i]; };
    sc.nodes.forEach((_, i) => f(i)); return W; };
  const localMat = (n, rOverride, tOverride) => {
    let L = M.m4trs(tOverride || n.t, rOverride || n.r, n.s);
    if (n.preRot) {
      const Rp = M.m4trs([0, 0, 0], M.m32q(n.preRot)); const T = M.m4trs(tOverride || n.t); const RS = M.m4trs([0, 0, 0], rOverride || n.r, n.s);
      L = M.m4mul(M.m4mul(T, Rp), RS); }
    return L; };
  const worldAt = (sc, anim, k) => { const W = new Array(sc.nodes.length);
    const f = i => { if (W[i]) return W[i]; const n = sc.nodes[i]; let r = null, t = null;
      if (anim) { const tr = anim.tracks.get(i); if (tr) { if (tr.r) r = Array.from(tr.r.subarray(k * 4, k * 4 + 4)); if (tr.t) t = Array.from(tr.t.subarray(k * 3, k * 3 + 3)); } }
      const L = localMat(n, r, t); W[i] = n.parent == null ? L : M.m4mul(f(n.parent), L); return W[i]; };
    sc.nodes.forEach((_, i) => f(i)); return W; };
  const jointNames = sc => sc.joints.map(j => sc.nodes[j].name);
  const roles = sc => { const out = rolesAuto(sc); if (sc.roleMap) for (const k in sc.roleMap) { const v = sc.roleMap[k]; if (v == null || v < 0) delete out[k]; else if (sc.nodes[v]) out[k] = v; } return out; };
  const rolesAuto = sc => { const r = mapRoles(jointNames(sc)); const out = {}; for (const k in r) out[k] = sc.joints[r[k]];
    const js = new Set(sc.joints); const par = j => { const p = sc.nodes[j].parent; return p != null && js.has(p) ? p : null; };
    const kid = j => sc.nodes[j].children.find(c => js.has(c));
    for (const s of ['L', 'R']) {
      for (const [up, lo, end, clav] of [['upperarm', 'lowerarm', 'hand', 'shoulder'], ['upperleg', 'lowerleg', 'foot', null]]) {
        const U = up + '_' + s, Lo = lo + '_' + s, E = end + '_' + s;
        if (out[Lo] != null && (out[U] == null || out[U] === out[Lo])) { const p = par(out[Lo]); if (p != null) { out[U] = p; if (clav && out[clav + '_' + s] === p) { const pp = par(p); if (pp != null && pp !== out.hips) out[clav + '_' + s] = pp; else delete out[clav + '_' + s]; } } }
        if (out[Lo] != null && out[E] == null) { const c = kid(out[Lo]); if (c != null) out[E] = c; }
        if (out[U] != null && out[Lo] == null) { const c = kid(out[U]); if (c != null) out[Lo] = c; }
      } }
    if (out.hips == null && sc.joints.length) out.hips = sc.joints.find(j => par(j) == null);
    return out; };
  const order = sc => { const out = [], seen = new Set(); const v = i => { if (seen.has(i)) return; const p = sc.nodes[i].parent; if (p != null) v(p); seen.add(i); out.push(i); };
    sc.nodes.forEach((_, i) => v(i)); return out; };
  const height = sc => { const W = worldRest(sc); let lo = 1e9, hi = -1e9;
    if (sc.meshes.length) { for (const m of sc.meshes) { const Pk = skinPositions(sc, m, W); for (let i = 1; i < Pk.length; i += 3) { lo = Math.min(lo, Pk[i]); hi = Math.max(hi, Pk[i]); } } }
    else for (const j of sc.joints) { const y = W[j][13]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
    return { lo, hi, h: hi - lo }; };
  const skinPositions = (sc, m, W) => { const n = m.pos.length / 3, out = new Float32Array(n * 3);
    if (!sc.joints.length) return Float32Array.from(m.pos);
    const S = sc.joints.map((j, k) => M.m4mul(W[j], sc.ibm[k]));
    for (let v = 0; v < n; v++) { let x = 0, y = 0, z = 0; const p = [m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]];
      for (let c = 0; c < 4; c++) { const w = m.wgt[v * 4 + c]; if (w <= 0) continue; const Sk = S[m.jnt[v * 4 + c]]; if (!Sk) continue; const q = M.m4pt(Sk, p); x += w * q[0]; y += w * q[1]; z += w * q[2]; }
      out[v * 3] = x; out[v * 3 + 1] = y; out[v * 3 + 2] = z; } return out; };
  return { ROLE_PATTERNS, sideOf, roleOf, mapRoles, isEnd, newScene, worldRest, worldAt, localMat, jointNames, roles, rolesAuto, order, height, skinPositions };
})();

// ===========================================================================
// GLTF — đọc GLB (port phần đọc của 03_gltf.js: parse + detectFps + sampleKey
// + computeNormals). Phần GHI GLB (write/writeAnims/packGLB/writeAppend) KHÔNG
// port — engine đã xuất GLB bằng GLTFExporter.
// Giới hạn parser thuần: KHÔNG đọc GLB nén Draco/meshopt (accessor nén) —
// gặp extension đó thì báo lỗi rõ, dùng đường scene (GLTFExporter đã giải nén).
// ===========================================================================
const GLTF = (() => {
  const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
  const td = new TextDecoder();

  function parse(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('Không phải GLB (thiếu chữ ký glTF)');
    let o = 12, json = null, bin = null;
    while (o < u8.byteLength) { const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
      if (type === 0x4E4F534A) json = JSON.parse(td.decode(new Uint8Array(u8.buffer, u8.byteOffset + o + 8, len)));
      else if (type === 0x004E4942) bin = new Uint8Array(u8.buffer, u8.byteOffset + o + 8, len);
      o += 8 + len; }
    if (!json) throw new Error('GLB thiếu khối JSON');
    const g = json;
    if (!bin) throw new Error('GLB thiếu khối BIN (chỉ có JSON, không có dữ liệu mesh/animation).');
    if (g.extensionsUsed && (g.extensionsUsed.includes('KHR_draco_mesh_compression') || g.extensionsUsed.includes('EXT_meshopt_compression'))) {
      throw new Error('GLB dùng nén Draco/meshopt — parser thuần không đọc được. Dùng đường scene: nạp model vào trang (GLTFLoader của engine đã giải nén) rồi xuất FBX từ scene.');
    }
    const acc = (i, asFloat = true) => { const a = g.accessors[i], bv = g.bufferViews[a.bufferView], C = CT[a.componentType], nc = NC[a.type];
      const stride = bv.byteStride || nc * C.BYTES_PER_ELEMENT, off = (bv.byteOffset || 0) + (a.byteOffset || 0);
      const out = new (asFloat ? Float32Array : C)(a.count * nc);
      const src = new DataView(bin.buffer, bin.byteOffset + off);
      const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
      for (let k = 0; k < a.count; k++) for (let c = 0; c < nc; c++) { let v = src[get](k * stride + c * C.BYTES_PER_ELEMENT, true);
        if (asFloat && a.normalized && NORM[a.componentType]) v = Math.max(v / NORM[a.componentType], -1); out[k * nc + c] = v; }
      return out; };
    const sc = SK.newScene('glb'); sc.source = 'glb';
    (g.nodes || []).forEach((n, i) => { let t = n.translation || [0, 0, 0], r = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
      if (n.matrix) { const d = M.m4decompose(Float64Array.from(n.matrix)); t = d.t; r = d.q; s = d.s; }
      sc.nodes.push({ name: n.name || ('node' + i), parent: null, children: (n.children || []).slice(), t: t.slice(), r: r.slice(), s: s.slice() }); });
    sc.nodes.forEach((n, i) => n.children.forEach(c => sc.nodes[c].parent = i));
    const skins = g.skins || [];
    let si = -1, best = -1; skins.forEach((s, i) => { if (s.joints.length > best) { best = s.joints.length; si = i; } });
    if (si >= 0) { const s = skins[si]; sc.joints = s.joints.slice();
      if (s.inverseBindMatrices != null) { const I = acc(s.inverseBindMatrices); sc.ibm = sc.joints.map((_, k) => Float64Array.from(I.subarray(k * 16, k * 16 + 16))); }
      else { const W = SK.worldRest(sc); sc.ibm = sc.joints.map(j => M.m4inv(W[j])); } }
    const images = (g.images || []).map(im => { if (im.bufferView == null) return null; const bv = g.bufferViews[im.bufferView];
      return { bytes: bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength), mime: im.mimeType || 'image/png' }; });
    const matOf = mi => { const m = (g.materials || [])[mi] || {}; const p = m.pbrMetallicRoughness || {};
      const tex = p.baseColorTexture ? (g.textures || [])[p.baseColorTexture.index] : null;
      return { color: (p.baseColorFactor || [1, 1, 1, 1]).slice(), image: tex && tex.source != null ? images[tex.source] : null, name: m.name || '' }; };
    const Wr = SK.worldRest(sc); const jset = new Set(sc.joints);
    (g.nodes || []).forEach((n, ni) => {
      if (n.mesh == null) return;
      let rigid = -1, xf = null;
      if (n.skin == null || n.skin !== si) {
        let p = sc.nodes[ni].parent; while (p != null && !jset.has(p)) p = sc.nodes[p].parent;
        if (p == null && sc.joints.length) return; rigid = p == null ? -1 : sc.joints.indexOf(p); xf = Wr[ni]; }
      for (const pr of g.meshes[n.mesh].primitives) {
        if ((pr.mode ?? 4) !== 4 || pr.attributes.POSITION == null) continue;
        let P = acc(pr.attributes.POSITION), N = pr.attributes.NORMAL != null ? acc(pr.attributes.NORMAL) : null;
        const UV = pr.attributes.TEXCOORD_0 != null ? acc(pr.attributes.TEXCOORD_0) : null, nv = P.length / 3;
        let J, Wt;
        if (rigid >= 0 || !sc.joints.length) { J = new Uint16Array(nv * 4); Wt = new Float32Array(nv * 4);
          for (let v = 0; v < nv; v++) { J[v * 4] = Math.max(rigid, 0); Wt[v * 4] = 1; }
          if (xf) { const R3 = xf; for (let v = 0; v < nv; v++) { const q = M.m4pt(R3, [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]); P[v * 3] = q[0]; P[v * 3 + 1] = q[1]; P[v * 3 + 2] = q[2];
            if (N) { const d = M.norm(M.m4dir(R3, [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]])); N[v * 3] = d[0]; N[v * 3 + 1] = d[1]; N[v * 3 + 2] = d[2]; } } } }
        else { J = Uint16Array.from(acc(pr.attributes.JOINTS_0, false)); Wt = acc(pr.attributes.WEIGHTS_0);
          for (let v = 0; v < nv; v++) { let s = Wt[v * 4] + Wt[v * 4 + 1] + Wt[v * 4 + 2] + Wt[v * 4 + 3]; if (s > 0) for (let c = 0; c < 4; c++) Wt[v * 4 + c] /= s; } }
        const I = pr.indices != null ? Uint32Array.from(acc(pr.indices, false)) : Uint32Array.from({ length: nv }, (_, i) => i);
        if (!N) N = computeNormals(P, I);
        const mat = matOf(pr.material);
        sc.meshes.push({ name: (g.meshes[n.mesh].name || 'mesh') + (rigid >= 0 ? '_prop' : ''), pos: P, nrm: N, uv: UV, jnt: J, wgt: Wt, idx: I, color: mat.color, image: mat.image, rigidTo: rigid });
      }
    });
    sc.anims = (g.animations || []).map((an, ai) => {
      const chans = an.channels.filter(c => c.target.node != null && ['rotation', 'translation', 'scale'].includes(c.target.path));
      let t1 = 0; const samp = an.samplers.map(s => { const T = acc(s.input), V = acc(s.output); t1 = Math.max(t1, T[T.length - 1] || 0); return { T, V, interp: s.interpolation || 'LINEAR' }; });
      const { fps, fpsSource, fpsGrid } = detectFps(samp);
      const n = Math.max(2, Math.round(t1 * fps) + 1), tracks = new Map();
      for (const c of chans) { if (c.target.path === 'scale') continue; const s = samp[c.sampler], nc = c.target.path === 'rotation' ? 4 : 3;
        const out = new Float32Array(n * nc);
        for (let k = 0; k < n; k++) { const v = sampleKey(s, k / fps, nc); out.set(v, k * nc); }
        if (nc === 4) { for (let k = 1; k < n; k++) { let d = 0; for (let c2 = 0; c2 < 4; c2++) d += out[k * 4 + c2] * out[(k - 1) * 4 + c2]; if (d < 0) for (let c2 = 0; c2 < 4; c2++) out[k * 4 + c2] *= -1; } }
        const tr = tracks.get(c.target.node) || {}; tr[nc === 4 ? 'r' : 't'] = out; tracks.set(c.target.node, tr); }
      return { name: an.name || ('Anim' + ai), fps, n, tracks, fpsSource, fpsGrid };
    });
    sc.extra.gltf = { json: g, bin, skinIndex: si };
    sc.name = (g.asset && g.asset.extras && g.asset.extras.title) || 'model';
    return sc;
  }
  const FPS_STANDARD = [12, 24, 25, 30, 60, 120];
  function detectFps(samp) {
    let grid = Infinity;
    for (const s of samp) { const T = s && s.T; if (!T || T.length < 2) continue;
      for (let k = 1; k < T.length; k++) { const dt = T[k] - T[k - 1]; if (dt >= 0.004 && dt < grid) grid = dt; } }
    if (!isFinite(grid) || grid <= 0) return { fps: 30, fpsSource: 'fallback-30', fpsGrid: null };
    const raw = 1 / grid;
    let best = FPS_STANDARD[0], bd = Infinity;
    for (const f of FPS_STANDARD) { const d = Math.abs(raw - f) / f; if (d < bd) { bd = d; best = f; } }
    const fps = bd <= 0.12 ? best : Math.min(240, Math.max(1, Math.round(raw)));
    return { fps, fpsSource: 'sampler-grid', fpsGrid: +grid.toFixed(6) };
  }
  function sampleKey(s, t, nc) {
    const T = s.T, V = s.V, cub = s.interp === 'CUBICSPLINE', st = cub ? 3 : 1;
    const val = i => Array.from(V.subarray((i * st + (cub ? 1 : 0)) * nc, (i * st + (cub ? 1 : 0)) * nc + nc));
    if (t <= T[0]) return val(0); if (t >= T[T.length - 1]) return val(T.length - 1);
    let i = 0, j = T.length - 1; while (j - i > 1) { const m = (i + j) >> 1; if (T[m] <= t) i = m; else j = m; }
    if (s.interp === 'STEP') return val(i);
    const u = (t - T[i]) / (T[j] - T[i] || 1), a = val(i), b = val(j);
    if (nc === 4) return M.qslerp(a, b, u); return a.map((x, c) => x + (b[c] - x) * u); }
  function computeNormals(P, I) { const N = new Float32Array(P.length);
    for (let f = 0; f < I.length; f += 3) { const a = I[f] * 3, b = I[f + 1] * 3, c = I[f + 2] * 3;
      const n = M.cross(M.sub([P[b], P[b + 1], P[b + 2]], [P[a], P[a + 1], P[a + 2]]), M.sub([P[c], P[c + 1], P[c + 2]], [P[a], P[a + 1], P[a + 2]]));
      for (const v of [a, b, c]) { N[v] += n[0]; N[v + 1] += n[1]; N[v + 2] += n[2]; } }
    for (let v = 0; v < N.length; v += 3) { const n = M.norm([N[v], N[v + 1], N[v + 2]]); N[v] = n[0]; N[v + 1] = n[1]; N[v + 2] = n[2]; } return N; }
  return { parse, computeNormals, sampleKey, detectFps };
})();

// Nhận diện định dạng FBX (port detectFormat/isAscii của 63_fbx2.js).
// Parse ASCII KHÔNG port — file ASCII báo lỗi rõ ràng, không giả vờ đọc được.
const FBX_TD = new TextDecoder();
export function detectFbxFormat(buf) {
  if (typeof buf === 'string') {
    if (buf.startsWith('Kaydara FBX Binary')) return 'binary';
    return buf.includes('FBXHeaderExtension') ? 'ascii' : 'unknown';
  }
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (FBX_TD.decode(u8.subarray(0, 23)).startsWith('Kaydara FBX Binary')) return 'binary';
  if (FBX_TD.decode(u8.subarray(0, Math.min(u8.length, 65536))).includes('FBXHeaderExtension')) return 'ascii';
  return 'unknown';
}
export const isFbxAscii = (buf) => detectFbxFormat(buf) === 'ascii';

// ===========================================================================
// FBX — đọc + ghi FBX nhị phân 7.4 (port nguyên vẹn 05_fbx.js).
// Quy ước (đã kiểm chứng): giá trị ghi bằng mét, UnitScaleFactor = 100
// (1 đơn vị = 100 cm = 1 m); trục Y lên, Z trước; Lcl Rotation Euler XYZ (độ),
// R = Rz·Ry·Rx; KTime 46.186.158.000 tick/giây.
// Đổi đơn vị: opts.unitScaleFactor (mặc định 100 = mét). Muốn 'cm': nhân mọi
// tọa độ ×100 TRƯỚC khi ghi (xem scaleSceneUnits) + unitScaleFactor = 1.
// ===========================================================================
const FBX = (() => {
  const TICKS = 46186158000n, td = new TextDecoder(), te = new TextEncoder();
  const MAGIC = 'Kaydara FBX Binary  \x00';
  const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
  const FOOT_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];

  async function parseTree(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const head = td.decode(u8.subarray(0, 20));
    if (head !== MAGIC.slice(0, 20)) {
      if (td.decode(u8.subarray(0, 200)).includes('FBXHeaderExtension')) throw new Error('FBX dạng văn bản (ASCII) chưa hỗ trợ — xuất lại FBX nhị phân (Binary) trong Blender/Maya');
      throw new Error('Không phải FBX nhị phân');
    }
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const ver = dv.getUint32(23, true), big = ver >= 7500;
    const inflate = async raw => { const ds = new DecompressionStream('deflate'); const out = new Response(new Blob([raw]).stream().pipeThrough(ds)); return new Uint8Array(await out.arrayBuffer()); };
    const pend = [];
    const prop = o => { const t = String.fromCharCode(u8[o]); o++;
      switch (t) {
        case 'Y': return [dv.getInt16(o, true), o + 2]; case 'C': return [!!u8[o], o + 1]; case 'I': return [dv.getInt32(o, true), o + 4];
        case 'F': return [dv.getFloat32(o, true), o + 4]; case 'D': return [dv.getFloat64(o, true), o + 8]; case 'L': return [dv.getBigInt64(o, true), o + 8];
        case 'S': case 'R': { const n = dv.getUint32(o, true); const b = u8.slice(o + 4, o + 4 + n); return [t === 'S' ? td.decode(b) : b, o + 4 + n]; }
        case 'f': case 'd': case 'l': case 'i': case 'b': { const n = dv.getUint32(o, true), enc = dv.getUint32(o + 4, true), cl = dv.getUint32(o + 8, true); o += 12;
          const raw = u8.slice(o, o + cl); const holder = { t, n, v: null };
          const conv = bytes => { const b = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            return t === 'f' ? new Float32Array(b) : t === 'd' ? new Float64Array(b) : t === 'l' ? new BigInt64Array(b) : t === 'i' ? new Int32Array(b) : new Uint8Array(b); };
          if (enc === 1) pend.push(inflate(raw).then(d => { holder.v = conv(d); })); else holder.v = conv(raw);
          return [holder, o + cl]; }
        default: throw new Error(`FBX: kiểu thuộc tính lạ "${t}" tại byte ${o - 1}`); } };
    const node = o => { let end, np, nl;
      if (big) { end = Number(dv.getBigUint64(o, true)); np = Number(dv.getBigUint64(o + 8, true)); o += 24; } else { end = dv.getUint32(o, true); np = dv.getUint32(o + 4, true); o += 12; }
      if (end === 0) return [null, o]; nl = u8[o]; const name = td.decode(u8.subarray(o + 1, o + 1 + nl)); o += 1 + nl;
      const props = []; for (let k = 0; k < np; k++) { const [v, o2] = prop(o); props.push(v); o = o2; }
      const kids = []; while (o < end) { const [k, o2] = node(o); o = o2; if (!k) break; kids.push(k); }
      return [{ name, props, kids }, end]; };
    let o = 27; const top = []; while (o < u8.length - 13) { const [n, o2] = node(o); o = o2; if (!n) break; top.push(n); }
    await Promise.all(pend);
    const fix = n => { n.props = n.props.map(p => (p && p.t && 'v' in p) ? p.v : p); n.kids.forEach(fix); }; top.forEach(fix);
    return { version: ver, top };
  }
  const child = (n, name) => n && n.kids.find(k => k.name === name);
  const childs = (n, name) => n ? n.kids.filter(k => k.name === name) : [];
  const props70 = n => { const out = {}; const p = child(n, 'Properties70'); if (p) for (const k of p.kids) if (k.name === 'P') out[k.props[0]] = k.props.slice(4); return out; };
  const objName = s => String(s).split('\x00\x01')[0].split('::').pop();

  async function parse(buf) {
    if (isFbxAscii(buf)) throw new Error('FBX dạng văn bản (ASCII) chưa hỗ trợ — xuất lại FBX nhị phân (Binary) trong Blender/Maya (parse ASCII nằm trong 63_fbx2.js, chưa port sang module này).');
    const { version, top } = await parseTree(buf); const T = Object.fromEntries(top.map(n => [n.name, n]));
    const gs = props70(child(T.GlobalSettings, 'Properties70') ? T.GlobalSettings : null);
    const usf = (gs.UnitScaleFactor && gs.UnitScaleFactor[0]) || 1, toM = usf / 100;
    const up = gs.UpAxis ? gs.UpAxis[0] : 1, upSign = gs.UpAxisSign ? gs.UpAxisSign[0] : 1;
    const objs = new Map(); for (const o of (T.Objects ? T.Objects.kids : [])) objs.set(Number(o.props[0]), o);
    const conns = (T.Connections ? T.Connections.kids : []).map(c => ({ type: c.props[0], src: Number(c.props[1]), dst: Number(c.props[2]), prop: c.props[3] }));
    const parentOf = new Map(), kidsOf = new Map();
    for (const c of conns) { if (c.type !== 'OO') continue; const s = objs.get(c.src), d = objs.get(c.dst);
      if (s && s.name === 'Model' && (c.dst === 0 || (d && d.name === 'Model'))) { parentOf.set(c.src, c.dst); } (kidsOf.get(c.dst) || kidsOf.set(c.dst, []).get(c.dst)).push(c.src); }
    const tmpl = {};
    for (const ot of childs(T.Definitions, 'ObjectType')) for (const pt of childs(ot, 'PropertyTemplate')) if (pt.props[0] === 'FbxNode') Object.assign(tmpl, props70(pt));
    const sc = SK.newScene('fbx'); sc.source = 'fbx'; const idOf = new Map();
    const models = [...objs.values()].filter(o => o.name === 'Model');
    for (const m of models) { const P = Object.assign({}, tmpl, props70(m)); const g = k => P[k] || null;
      const t = (g('Lcl Translation') || [0, 0, 0]).map(x => x * toM), e = g('Lcl Rotation') || [0, 0, 0], s = g('Lcl Scaling') || [1, 1, 1];
      const pre = g('PreRotation'), post = g('PostRotation'), ro = g('RotationOrder');
      const node = { name: objName(m.props[1]), type: m.props[2], parent: null, children: [], t, r: M.m32q(M.fbxXYZToM3(e)), s: s.slice(), fbxId: Number(m.props[0]) };
      if (ro && ro[0]) node.warn = 'RotationOrder ≠ XYZ';
      if (pre && pre.some(x => Math.abs(x) > 1e-9)) node.preRot = M.fbxXYZToM3(pre);
      if (post && post.some(x => Math.abs(x) > 1e-9)) node.postWarn = true;
      idOf.set(node.fbxId, sc.nodes.length); sc.nodes.push(node); }
    sc.nodes.forEach((n, i) => { const p = parentOf.get(n.fbxId); if (p && idOf.has(p)) { n.parent = idOf.get(p); sc.nodes[n.parent].children.push(i); } });
    const Wf = SK.worldRest(sc);
    const jointSet = new Set(); const ibmOf = new Map();
    const geoms = [...objs.values()].filter(o => o.name === 'Geometry' && o.props[2] === 'Mesh');
    const clustersOfSkin = skinId => (kidsOf.get(skinId) || []).map(id => objs.get(id)).filter(o => o && o.name === 'Deformer' && o.props[2] === 'Cluster');
    const boneOfCluster = cl => { const k = (kidsOf.get(Number(cl.props[0])) || []).find(id => idOf.has(id)); return k == null ? null : idOf.get(k); };
    sc.nodes.forEach((n, i) => { if (n.type === 'LimbNode' || n.type === 'Root') jointSet.add(i); });
    const meshInfos = [];
    for (const geo of geoms) {
      const gid = Number(geo.props[0]); const owner = conns.find(c => c.type === 'OO' && c.src === gid && idOf.has(c.dst)); const meshNode = owner ? idOf.get(owner.dst) : null;
      const skin = (kidsOf.get(gid) || []).map(id => objs.get(id)).find(o => o && o.name === 'Deformer' && o.props[2] === 'Skin');
      const cls = skin ? clustersOfSkin(Number(skin.props[0])) : [];
      for (const cl of cls) { const b = boneOfCluster(cl); if (b == null) continue; jointSet.add(b);
        const Tm = child(cl, 'Transform'); if (Tm) { const m = Float64Array.from(Tm.props[0]); m[12] *= toM; m[13] *= toM; m[14] *= toM; ibmOf.set(b, m); } }
      meshInfos.push({ geo, meshNode, cls });
    }
    sc.joints = SK.order(sc).filter(i => jointSet.has(i));
    const detectUp = () => {
      let meshAxis = -1;
      let best = null; for (const mi of meshInfos) { const Vc = child(mi.geo, 'Vertices'); const n = Vc ? Vc.props[0].length / 3 : 0; if (n > 0 && (!best || n > best.n)) best = { ...mi, n }; }
      if (best) { const V = child(best.geo, 'Vertices').props[0]; const Wm = best.meshNode != null ? Wf[best.meshNode] : M.m4I();
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (let v = 0; v < V.length; v += 3) { const p = M.m4pt(Wm, [V[v] * toM, V[v + 1] * toM, V[v + 2] * toM]);
          for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c]); hi[c] = Math.max(hi[c], p[c]); } }
        const ext = hi.map((x, c) => x - lo[c]); meshAxis = ext.indexOf(Math.max(...ext)); if (Math.max(...ext) < 1e-6) meshAxis = -1; }
      let skelAxis = -1, skelSign = 1, skelDom = 0;
      try { const R = SK.roles(sc); if (R.head != null && R.hips != null) { const d = M.sub(M.m4pos(Wf[R.head]), M.m4pos(Wf[R.hips])); const L = M.len(d);
          if (L > 1e-6) { skelAxis = [0, 1, 2].reduce((a, c) => Math.abs(d[c]) > Math.abs(d[a]) ? c : a, 0); skelDom = Math.abs(d[skelAxis]) / L; skelSign = d[skelAxis] >= 0 ? 1 : -1; } } } catch (e) { /* không có vai trò đầu/hông: dùng bbox mesh */ }
      if (meshAxis < 0) return skelAxis >= 0 ? { axis: skelAxis, sign: skelSign } : null;
      if (skelAxis >= 0 && skelDom >= 0.6) return { axis: skelAxis, sign: skelSign };
      return { axis: meshAxis, sign: skelAxis === meshAxis ? skelSign : 1 };
    };
    const upDet = detectUp();
    const upAxis = upDet ? upDet.axis : up, upSignEff = upDet ? upDet.sign : upSign;
    const upCorrected = !!upDet && (upDet.axis !== up || upDet.sign !== upSign);
    const upLabel = (upSignEff < 0 ? '-' : '+') + ['X', 'Y', 'Z'][upAxis];
    if (upAxis !== 1 || upSignEff !== 1) {
      const q = upAxis === 1 ? M.qaxis([1, 0, 0], Math.PI) : upAxis === 2 ? M.qaxis([1, 0, 0], -Math.PI / 2 * upSignEff) : M.qaxis([0, 0, 1], Math.PI / 2 * upSignEff);
      const rootIdx = sc.nodes.length; sc.nodes.push({ name: 'FBX_Up_to_YUp', parent: null, children: [], t: [0, 0, 0], r: q, s: [1, 1, 1] });
      sc.nodes.forEach((n, i) => { if (i !== rootIdx && n.parent == null) { n.parent = rootIdx; sc.nodes[rootIdx].children.push(i); } });
    }
    const W = SK.worldRest(sc);
    const jIndex = new Map(sc.joints.map((j, k) => [j, k]));
    sc.ibm = sc.joints.map(j => { if (ibmOf.has(j)) { const m = ibmOf.get(j); return m; } return M.m4inv(Wf[j]); });
    const matOfModel = mid => { const mats = []; for (const c of conns) if (c.dst === mid) { const o = objs.get(c.src); if (o && o.name === 'Material') mats.push(o); } return mats; };
    const texOf = matId => { for (const c of conns) if (c.dst === matId && c.type === 'OP' && /Diffuse|BaseColor/i.test(c.prop || '')) { const tx = objs.get(c.src); if (!tx) continue;
        for (const c2 of conns) if (c2.dst === Number(tx.props[0])) { const v = objs.get(c2.src); if (v && v.name === 'Video') { const ct = child(v, 'Content'); if (ct && ct.props[0] && ct.props[0].length) { const b = ct.props[0];
              const mime = b[0] === 0x89 ? 'image/png' : 'image/jpeg'; return { bytes: b, mime }; } } } } return null; };
    for (const { geo, meshNode, cls } of meshInfos) {
      const V = child(geo, 'Vertices').props[0], PVI = child(geo, 'PolygonVertexIndex').props[0];
      const nL = child(geo, 'LayerElementNormal'), uL = child(geo, 'LayerElementUV');
      const getLayer = (L, key, idxKey, nc) => { if (!L) return null; const map = child(L, 'MappingInformationType').props[0], ref = child(L, 'ReferenceInformationType').props[0];
        const data = child(L, key).props[0], ix = child(L, idxKey) ? child(L, idxKey).props[0] : null;
        return (pvIdx, cp) => { let i = /Vert/.test(map) && !/Polygon/.test(map) ? cp : pvIdx; if (/AllSame/.test(map)) i = 0; if (ref === 'IndexToDirect' && ix) i = ix[i]; return Array.from(data.subarray(i * nc, i * nc + nc)); }; };
      const gN = getLayer(nL, 'Normals', 'NormalsIndex', 3), gU = getLayer(uL, 'UV', 'UVIndex', 2);
      const ncp = V.length / 3, wl = Array.from({ length: ncp }, () => []);
      for (const cl of cls) { const b = (() => { const k = (kidsOf.get(Number(cl.props[0])) || []).find(id => idOf.has(id)); return k == null ? null : idOf.get(k); })(); if (b == null) continue;
        const I = child(cl, 'Indexes'), Wt = child(cl, 'Weights'); if (!I || !Wt) continue; const jk = jIndex.get(b);
        I.props[0].forEach((cp, q) => wl[cp].push([jk, Wt.props[0][q]])); }
      const key = new Map(), P = [], N = [], UV = [], J = [], WW = [], IDX = []; let poly = [];
      const meshW = meshNode != null ? W[meshNode] : M.m4I();
      const rigidJoint = (() => { let p = meshNode; while (p != null && !jIndex.has(p)) p = sc.nodes[p].parent; return p == null ? -1 : jIndex.get(p); })();
      for (let pv = 0; pv < PVI.length; pv++) { let cp = PVI[pv]; const endp = cp < 0; if (endp) cp = ~cp;
        const n = gN ? gN(pv, cp) : null, uv = gU ? gU(pv, cp) : null; const k = cp + '|' + (n ? n.map(x => x.toFixed(4)).join(',') : '') + '|' + (uv ? uv.map(x => x.toFixed(5)).join(',') : '');
        let vi = key.get(k);
        if (vi == null) { vi = P.length / 3; key.set(k, vi); let p = [V[cp * 3] * toM, V[cp * 3 + 1] * toM, V[cp * 3 + 2] * toM]; let nn = n || [0, 1, 0];
          if (!cls.length) { p = M.m4pt(meshW, p); nn = M.norm(M.m4dir(meshW, nn)); }
          P.push(...p); N.push(...nn); if (gU) UV.push(uv[0], 1 - uv[1]);
          let ws = wl[cp].slice().sort((a, b) => b[1] - a[1]).slice(0, 4); if (!ws.length) ws = [[Math.max(rigidJoint, 0), 1]];
          const s = ws.reduce((a, b) => a + b[1], 0) || 1; for (let c = 0; c < 4; c++) { J.push(ws[c] ? ws[c][0] : 0); WW.push(ws[c] ? ws[c][1] / s : 0); } }
        poly.push(vi); if (endp) { for (let q = 1; q + 1 < poly.length; q++) IDX.push(poly[0], poly[q], poly[q + 1]); poly = []; } }
      const mats = meshNode != null ? matOfModel(sc.nodes[meshNode].fbxId) : []; const mp = mats[0] ? props70(mats[0]) : {};
      const col = (mp.DiffuseColor || mp.BaseColor || [0.8, 0.8, 0.8]).slice(0, 3);
      sc.meshes.push({ name: objName(geo.props[1]), pos: new Float32Array(P), nrm: gN ? new Float32Array(N) : GLTF.computeNormals(new Float32Array(P), new Uint32Array(IDX)),
        uv: gU ? new Float32Array(UV) : null, jnt: new Uint16Array(J), wgt: new Float32Array(WW), idx: new Uint32Array(IDX), color: [...col, 1], image: mats[0] ? texOf(Number(mats[0].props[0])) : null });
    }
    const stacks = [...objs.values()].filter(o => o.name === 'AnimationStack');
    for (const st of stacks) {
      const sid = Number(st.props[0]); const layers = (kidsOf.get(sid) || []).filter(id => objs.get(id) && objs.get(id).name === 'AnimationLayer');
      const curvesByNode = new Map(); let tEnd = 0;
      for (const L of layers) for (const cnId of (kidsOf.get(L) || [])) { const cn = objs.get(cnId); if (!cn || cn.name !== 'AnimationCurveNode') continue;
        const tgt = conns.find(c => c.src === cnId && c.type === 'OP' && idOf.has(c.dst)); if (!tgt) continue;
        const node = idOf.get(tgt.dst), what = tgt.prop; const def = props70(cn); const ent = curvesByNode.get(node) || {}; const comp = { X: [def['d|X'] ? def['d|X'][0] : 0], Y: [def['d|Y'] ? def['d|Y'][0] : 0], Z: [def['d|Z'] ? def['d|Z'][0] : 0] };
        for (const c of conns) if (c.dst === cnId && c.type === 'OP') { const cv = objs.get(c.src); if (!cv || cv.name !== 'AnimationCurve') continue;
          const kt = child(cv, 'KeyTime').props[0], kv = child(cv, 'KeyValueFloat').props[0]; const ts = Array.from(kt, x => Number(x) / Number(TICKS));
          tEnd = Math.max(tEnd, ts[ts.length - 1] || 0); comp[c.prop.slice(-1)] = { ts, vs: Array.from(kv) }; }
        if (/Rotation/.test(what)) ent.r = comp; else if (/Translation/.test(what)) ent.t = comp; curvesByNode.set(node, ent); }
      const dts = [];
      for (const ent of curvesByNode.values()) for (const kk of ['r', 't']) { const comp = ent[kk]; if (!comp) continue;
        for (const ax of ['X', 'Y', 'Z']) { const c = comp[ax]; if (!c || !c.ts || c.ts.length < 2) continue;
          for (let i = 1; i < c.ts.length; i++) { const dt = c.ts[i] - c.ts[i - 1]; if (dt > 0) dts.push(dt); } } }
      const customRate = gs.CustomFrameRate ? gs.CustomFrameRate[0] : null;
      const { fps, source: fpsSource } = detectFpsFromKeys(dts, customRate);
      const n = Math.max(2, Math.round(tEnd * fps) + 1), tracks = new Map();
      const ev = (c, t) => { if (Array.isArray(c)) return c[0]; const { ts, vs } = c; if (t <= ts[0]) return vs[0]; if (t >= ts[ts.length - 1]) return vs[vs.length - 1];
        let i = 0, j = ts.length - 1; while (j - i > 1) { const m = (i + j) >> 1; if (ts[m] <= t) i = m; else j = m; } const u = (t - ts[i]) / (ts[j] - ts[i] || 1); return vs[i] + (vs[j] - vs[i]) * u; };
      for (const [node, ent] of curvesByNode) { const tr = {};
        if (ent.r) { const R = new Float32Array(n * 4); for (let k = 0; k < n; k++) { const t = k / fps; const e = [ev(ent.r.X, t), ev(ent.r.Y, t), ev(ent.r.Z, t)]; R.set(M.m32q(M.fbxXYZToM3(e)), k * 4); }
          for (let k = 1; k < n; k++) { let d = 0; for (let c = 0; c < 4; c++) d += R[k * 4 + c] * R[(k - 1) * 4 + c]; if (d < 0) for (let c = 0; c < 4; c++) R[k * 4 + c] *= -1; } tr.r = R; }
        if (ent.t) { const Tt = new Float32Array(n * 3); for (let k = 0; k < n; k++) { const t = k / fps; Tt.set([ev(ent.t.X, t) * toM, ev(ent.t.Y, t) * toM, ev(ent.t.Z, t) * toM], k * 3); } tr.t = Tt; }
        tracks.set(node, tr); }
      sc.anims.push({ name: objName(st.props[1]).replace(/^.*\|/, ''), fps, n, tracks, fpsSource });
    }
    sc.extra.fbx = { version, unit: usf, up, upDetected: upLabel, upCorrected };
    return sc;
  }

  const FPS_STANDARD_FBX = [12, 24, 25, 30, 60, 120];
  function detectFpsFromKeys(dts, customRate) {
    let grid = Infinity;
    for (const dt of dts) if (dt >= 0.004 && dt < grid) grid = dt;
    if (isFinite(grid) && grid > 0) {
      const raw = 1 / grid;
      let best = FPS_STANDARD_FBX[0], bd = Infinity;
      for (const f of FPS_STANDARD_FBX) { const d = Math.abs(raw - f) / f; if (d < bd) { bd = d; best = f; } }
      if (bd <= 0.12) return { fps: best, source: 'keytime-grid' };
      return { fps: Math.min(240, Math.max(1, Math.round(raw))), source: 'keytime-grid' };
    }
    if (customRate && customRate > 0 && customRate <= 240) return { fps: customRate, source: 'custom-frame-rate' };
    return { fps: 30, source: 'fallback-30' };
  }

  class W {
    constructor() { this.chunks = []; this.len = 0; }
    u8(a) { this.chunks.push(a); this.len += a.length; }
    u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); this.u8(b); }
    bytes() { const o = new Uint8Array(this.len); let p = 0; for (const c of this.chunks) { o.set(c, p); p += c.length; } return o; }
  }
  const I = v => ({ t: 'I', v }), D = v => ({ t: 'D', v }), L = v => ({ t: 'L', v: BigInt(v) }), S = v => ({ t: 'S', v: String(v) }), C = v => ({ t: 'C', v }),
    Rb = v => ({ t: 'R', v }), dA = v => ({ t: 'd', v }), fA = v => ({ t: 'f', v }), iA = v => ({ t: 'i', v }), lA = v => ({ t: 'l', v }), F = v => ({ t: 'F', v });
  const enc = p => { const t = p.t;
    if (t === 'S' || t === 'R') { const b = t === 'S' ? strBytes(p.v) : p.v; const o = new Uint8Array(5 + b.length); o[0] = t.charCodeAt(0); new DataView(o.buffer).setUint32(1, b.length, true); o.set(b, 5); return o; }
    if ('dfilb'.includes(t)) { const arr = t === 'd' ? Float64Array.from(p.v) : t === 'f' ? Float32Array.from(p.v) : t === 'i' ? Int32Array.from(p.v) : t === 'l' ? BigInt64Array.from(p.v, x => BigInt(x)) : Uint8Array.from(p.v);
      const b = new Uint8Array(arr.buffer); const o = new Uint8Array(13 + b.length); const dv = new DataView(o.buffer); o[0] = t.charCodeAt(0);
      dv.setUint32(1, arr.length, true); dv.setUint32(5, 0, true); dv.setUint32(9, b.length, true); o.set(b, 13); return o; }
    const sz = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 }[t]; const o = new Uint8Array(1 + sz); const dv = new DataView(o.buffer); o[0] = t.charCodeAt(0);
    if (t === 'Y') dv.setInt16(1, p.v, true); else if (t === 'C') o[1] = p.v ? 1 : 0; else if (t === 'I') dv.setInt32(1, p.v, true); else if (t === 'F') dv.setFloat32(1, p.v, true);
    else if (t === 'D') dv.setFloat64(1, p.v, true); else dv.setBigInt64(1, p.v, true); return o; };
  const strBytes = s => te.encode(s);
  const N = (name, props = [], kids = null) => ({ name, props, kids });
  function writeNode(w, n, base) {
    const pb = n.props.map(enc); const plen = pb.reduce((s, b) => s + b.length, 0); const nb = te.encode(n.name);
    const startLen = w.len; const hdr = new Uint8Array(13 + nb.length); const dv = new DataView(hdr.buffer);
    dv.setUint32(4, n.props.length, true); dv.setUint32(8, plen, true); hdr[12] = nb.length; hdr.set(nb, 13); w.u8(hdr); pb.forEach(b => w.u8(b));
    if (n.kids) { for (const k of n.kids) writeNode(w, k, base); w.u8(new Uint8Array(13)); }
    dv.setUint32(0, base + w.len, true);
    return startLen; }
  function serialize(topNodes) {
    const w = new W(); const hdr = new Uint8Array(27); hdr.set(te.encode(MAGIC)); hdr[21] = 0x1a; hdr[22] = 0; new DataView(hdr.buffer).setUint32(23, 7400, true); w.u8(hdr);
    for (const n of topNodes) writeNode(w, n, 0);
    w.u8(new Uint8Array(13));
    w.u8(Uint8Array.from(FOOT_ID)); const ofs = w.len; let pad = ((ofs + 15) & ~15) - ofs; if (pad === 0) pad = 16; w.u8(new Uint8Array(pad));
    w.u32(7400); w.u8(new Uint8Array(120)); w.u8(Uint8Array.from(FOOT_MAGIC));
    return w.bytes(); }
  const P = (name, type, label, flags, ...vals) => N('P', [S(name), S(type), S(label), S(flags), ...vals]);
  const P70 = (...ps) => N('Properties70', [], ps);

  // Scene + danh sách clip → FBX nhị phân.
  // opts: {name, withMesh, nameOf, unitScaleFactor} — unitScaleFactor mặc định
  // 100 (mét, đúng cấu hình đã kiểm chứng). Muốn cm: scale scene ×100 trước
  // (scaleSceneUnits) + unitScaleFactor = 1.
  function write(sc, anims, opts = {}) {
    const USF = opts.unitScaleFactor != null ? opts.unitScaleFactor : 100;
    let nextId = 100000000 + Math.floor(Math.random() * 1000) * 1000000; const id = () => nextId++;
    const objs = [], cons = []; const nameOf = opts.nameOf || (n => n.name);
    const now = new Date();
    const jset = new Set(sc.joints); const keep = new Set();
    for (const j of sc.joints) { let p = j; while (p != null) { keep.add(p); p = sc.nodes[p].parent; } }
    const W0 = SK.worldRest(sc); const modelId = new Map();
    const nodeIdx = SK.order(sc).filter(i => keep.has(i));
    for (const i of nodeIdx) { const n = sc.nodes[i], mid = id(); modelId.set(i, mid); const isJ = jset.has(i);
      let r = n.r; if (n.preRot) r = M.qmul(M.m32q(n.preRot), n.r);
      const e = M.m3ToFbxXYZ(M.q2m3(r)); const nm = nameOf(n);
      if (isJ) { const aid = id(); objs.push(N('NodeAttribute', [L(aid), S(nm + '\x00\x01NodeAttribute'), S('LimbNode')], [N('TypeFlags', [S('Skeleton')]), P70(P('Size', 'double', 'Number', '', D(3.3)))]));
        cons.push(['OO', aid, mid]); }
      else { const aid = id(); objs.push(N('NodeAttribute', [L(aid), S(nm + '\x00\x01NodeAttribute'), S('Null')], [N('TypeFlags', [S('Null')]), P70(P('Size', 'double', 'Number', '', D(100)), P('Look', 'enum', '', '', I(1)))])); cons.push(['OO', aid, mid]); }
      objs.push(N('Model', [L(mid), S(nm + '\x00\x01Model'), S(isJ ? 'LimbNode' : 'Null')], [N('Version', [I(232)]),
        P70(P('Lcl Translation', 'Lcl Translation', '', 'A', D(n.t[0]), D(n.t[1]), D(n.t[2])), P('Lcl Rotation', 'Lcl Rotation', '', 'A', D(e[0]), D(e[1]), D(e[2])),
          P('Lcl Scaling', 'Lcl Scaling', '', 'A', D(n.s[0]), D(n.s[1]), D(n.s[2])), P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1))),
        N('MultiLayer', [I(0)]), N('MultiTake', [I(0)]), N('Shading', [C(true)]), N('Culling', [S('CullingOff')])]));
      cons.push(['OO', mid, n.parent != null && modelId.has(n.parent) ? modelId.get(n.parent) : 0]); }
    const poseNodes = []; let nGeo = 0, nMat = 0, nTex = 0, nDef = 0;
    if (opts.withMesh !== false) sc.meshes.forEach((m, mi) => {
      const gid = id(), mmid = id(), nm = (m.name || 'Mesh') + '_' + mi; nGeo++;
      const nv = m.pos.length / 3, poly = new Int32Array(m.idx.length); for (let f = 0; f < m.idx.length; f += 3) { poly[f] = m.idx[f]; poly[f + 1] = m.idx[f + 1]; poly[f + 2] = ~m.idx[f + 2]; }
      const nrmPV = new Float64Array(m.idx.length * 3); for (let k = 0; k < m.idx.length; k++) { const v = m.idx[k]; nrmPV[k * 3] = m.nrm[v * 3]; nrmPV[k * 3 + 1] = m.nrm[v * 3 + 1]; nrmPV[k * 3 + 2] = m.nrm[v * 3 + 2]; }
      const kids = [P70(), N('GeometryVersion', [I(124)]), N('Vertices', [dA(m.pos)]), N('PolygonVertexIndex', [iA(poly)]),
        N('LayerElementNormal', [I(0)], [N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('ByPolygonVertex')]), N('ReferenceInformationType', [S('Direct')]), N('Normals', [dA(nrmPV)])])];
      const layer = [N('Version', [I(100)]), N('LayerElement', [], [N('Type', [S('LayerElementNormal')]), N('TypedIndex', [I(0)])])];
      if (m.uv) { const uv = new Float64Array(nv * 2); for (let v = 0; v < nv; v++) { uv[v * 2] = m.uv[v * 2]; uv[v * 2 + 1] = 1 - m.uv[v * 2 + 1]; }
        kids.push(N('LayerElementUV', [I(0)], [N('Version', [I(101)]), N('Name', [S('UVMap')]), N('MappingInformationType', [S('ByPolygonVertex')]), N('ReferenceInformationType', [S('IndexToDirect')]), N('UV', [dA(uv)]), N('UVIndex', [iA(m.idx)])]));
        layer.push(N('LayerElement', [], [N('Type', [S('LayerElementUV')]), N('TypedIndex', [I(0)])])); }
      kids.push(N('LayerElementMaterial', [I(0)], [N('Version', [I(101)]), N('Name', [S('')]), N('MappingInformationType', [S('AllSame')]), N('ReferenceInformationType', [S('IndexToDirect')]), N('Materials', [iA([0])])]));
      layer.push(N('LayerElement', [], [N('Type', [S('LayerElementMaterial')]), N('TypedIndex', [I(0)])]));
      kids.push(N('Layer', [I(0)], layer));
      objs.push(N('Geometry', [L(gid), S(nm + '\x00\x01Geometry'), S('Mesh')], kids));
      objs.push(N('Model', [L(mmid), S(nm + '\x00\x01Model'), S('Mesh')], [N('Version', [I(232)]), P70(P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1))),
        N('MultiLayer', [I(0)]), N('MultiTake', [I(0)]), N('Shading', [C(true)]), N('Culling', [S('CullingOff')])]));
      cons.push(['OO', mmid, 0], ['OO', gid, mmid]); poseNodes.push([mmid, M.m4I()]);
      const matId = id(); nMat++; const c = m.color || [0.8, 0.8, 0.8, 1];
      objs.push(N('Material', [L(matId), S(nm + '_mat\x00\x01Material'), S('')], [N('Version', [I(102)]), N('ShadingModel', [S('Phong')]), N('MultiLayer', [I(0)]),
        P70(P('DiffuseColor', 'Color', '', 'A', D(c[0]), D(c[1]), D(c[2])), P('DiffuseFactor', 'Number', '', 'A', D(1)), P('SpecularFactor', 'Number', '', 'A', D(0.1)), P('Opacity', 'Number', '', 'A', D(c[3] ?? 1)))]));
      cons.push(['OO', matId, mmid]);
      if (m.image && m.image.bytes && m.uv) { const tid = id(), vid = id(), fn = `${nm}_basecolor.${/png/.test(m.image.mime) ? 'png' : 'jpg'}`; nTex++;
        objs.push(N('Video', [L(vid), S(fn + '\x00\x01Video'), S('Clip')], [N('Type', [S('Clip')]), P70(P('Path', 'KString', 'Url', '', S(fn))), N('UseMipMap', [I(0)]), N('Filename', [S(fn)]), N('RelativeFilename', [S(fn)]), N('Content', [Rb(m.image.bytes)])]));
        objs.push(N('Texture', [L(tid), S('base_color\x00\x01Texture'), S('')], [N('Type', [S('TextureVideoClip')]), N('Version', [I(202)]), N('TextureName', [S('base_color\x00\x01Texture')]),
          N('Media', [S(fn + '\x00\x01Video')]), N('FileName', [S(fn)]), N('RelativeFilename', [S(fn)]), P70(P('UseMaterial', 'bool', '', '', I(1)))]));
        cons.push(['OO', vid, tid], ['OP', tid, matId, 'DiffuseColor']); }
      if (sc.joints.length) {
        const skid = id(); nDef++; objs.push(N('Deformer', [L(skid), S('Armature\x00\x01Deformer'), S('Skin')], [N('Version', [I(101)]), N('Link_DeformAcuracy', [D(50)])])); cons.push(['OO', skid, gid]);
        const per = sc.joints.map(() => ({ i: [], w: [] }));
        for (let v = 0; v < nv; v++) for (let c2 = 0; c2 < 4; c2++) { const w = m.wgt[v * 4 + c2]; if (w > 1e-5) { per[m.jnt[v * 4 + c2]].i.push(v); per[m.jnt[v * 4 + c2]].w.push(w); } }
        sc.joints.forEach((j, k) => { if (!per[k].i.length) return; const cid = id(); nDef++; const ibm = sc.ibm[k], link = M.m4inv(ibm);
          objs.push(N('Deformer', [L(cid), S(nameOf(sc.nodes[j]) + '\x00\x01SubDeformer'), S('Cluster')], [N('Version', [I(100)]), N('UserData', [S(''), S('')]),
            N('Indexes', [iA(per[k].i)]), N('Weights', [dA(per[k].w)]), N('Transform', [dA(ibm)]), N('TransformLink', [dA(link)]), N('TransformAssociateModel', [dA(M.m4I())])]));
          cons.push(['OO', cid, skid], ['OO', modelId.get(j), cid]); });
      }
    });
    if (poseNodes.length) { for (const j of sc.joints) poseNodes.push([modelId.get(j), M.m4inv(sc.ibm[sc.joints.indexOf(j)])]);
      const pid = id(); objs.push(N('Pose', [L(pid), S('BindPose\x00\x01Pose'), S('BindPose')], [N('Type', [S('BindPose')]), N('Version', [I(100)]), N('NbPoseNodes', [I(poseNodes.length)]),
        ...poseNodes.map(([nid, m]) => N('PoseNode', [], [N('Node', [L(nid)]), N('Matrix', [dA(m)])]))])); }
    const takes = []; let nStack = 0, nLayer = 0, nCN = 0, nCurve = 0; let tMax = 0;
    for (const an of anims) {
      const stId = id(), lyId = id(), dur = (an.n - 1) / an.fps; tMax = Math.max(tMax, dur); nStack++; nLayer++;
      const stop = BigInt(Math.round(dur * 1e6)) * TICKS / 1000000n;
      objs.push(N('AnimationStack', [L(stId), S(an.name + '\x00\x01AnimStack'), S('')], [P70(P('LocalStop', 'KTime', 'Time', '', L(stop)), P('ReferenceStop', 'KTime', 'Time', '', L(stop)))]));
      objs.push(N('AnimationLayer', [L(lyId), S(an.name + '\x00\x01AnimLayer'), S('')], []));
      cons.push(['OO', lyId, stId]);
      const kt = Array.from({ length: an.n }, (_, k) => BigInt(Math.round(k / an.fps * 1e6)) * TICKS / 1000000n);
      const curve = (vals, cnId, comp) => { const cid = id(); nCurve++;
        objs.push(N('AnimationCurve', [L(cid), S('\x00\x01AnimCurve'), S('')], [N('Default', [D(vals[0])]), N('KeyVer', [I(4008)]), N('KeyTime', [lA(kt)]), N('KeyValueFloat', [fA(vals)]),
          N('KeyAttrFlags', [iA([24836])]), N('KeyAttrDataFloat', [fA([0, 0, 0, 0])]), N('KeyAttrRefCount', [iA([an.n])])]));
        cons.push(['OP', cid, cnId, 'd|' + comp]); };
      for (const [node, tr] of an.tracks) { if (!modelId.has(node)) continue; const n = sc.nodes[node];
        if (tr.r) { const cnId = id(); nCN++; const X = [], Y = [], Z = []; let prev = null;
          for (let k = 0; k < an.n; k++) { let q = Array.from(tr.r.subarray(k * 4, k * 4 + 4)); if (n.preRot) q = M.qmul(M.m32q(n.preRot), q);
            let e = M.m3ToFbxXYZ(M.q2m3(q)); e = M.unwrapEuler(prev, e); prev = e; X.push(e[0]); Y.push(e[1]); Z.push(e[2]); }
          objs.push(N('AnimationCurveNode', [L(cnId), S('R\x00\x01AnimCurveNode'), S('')], [P70(P('d|X', 'Number', '', 'A', D(X[0])), P('d|Y', 'Number', '', 'A', D(Y[0])), P('d|Z', 'Number', '', 'A', D(Z[0])))]));
          cons.push(['OO', cnId, lyId], ['OP', cnId, modelId.get(node), 'Lcl Rotation']); curve(X, cnId, 'X'); curve(Y, cnId, 'Y'); curve(Z, cnId, 'Z'); }
        if (tr.t) { const cnId = id(); nCN++; const X = [], Y = [], Z = []; for (let k = 0; k < an.n; k++) { X.push(tr.t[k * 3]); Y.push(tr.t[k * 3 + 1]); Z.push(tr.t[k * 3 + 2]); }
          objs.push(N('AnimationCurveNode', [L(cnId), S('T\x00\x01AnimCurveNode'), S('')], [P70(P('d|X', 'Number', '', 'A', D(X[0])), P('d|Y', 'Number', '', 'A', D(Y[0])), P('d|Z', 'Number', '', 'A', D(Z[0])))]));
          cons.push(['OO', cnId, lyId], ['OP', cnId, modelId.get(node), 'Lcl Translation']); curve(X, cnId, 'X'); curve(Y, cnId, 'Y'); curve(Z, cnId, 'Z'); }
      }
      takes.push(N('Take', [S(an.name)], [N('FileName', [S(an.name + '.tak')]), N('LocalTime', [L(0), L(stop)]), N('ReferenceTime', [L(0), L(stop)])]));
    }
    const nModels = modelId.size + nGeo; const tStop = BigInt(Math.round(tMax * 1e6)) * TICKS / 1000000n;
    const ts = N('CreationTimeStamp', [], [N('Version', [I(1000)]), N('Year', [I(now.getFullYear())]), N('Month', [I(now.getMonth() + 1)]), N('Day', [I(now.getDate())]),
      N('Hour', [I(now.getHours())]), N('Minute', [I(now.getMinutes())]), N('Second', [I(now.getSeconds())]), N('Millisecond', [I(now.getMilliseconds())])]);
    const creator = 'meshy-engine-fbx (FBX 7.4 binary, port 05_fbx.js)';
    const tmplNode = N('PropertyTemplate', [S('FbxNode')], [P70(P('Lcl Translation', 'Lcl Translation', '', 'A', D(0), D(0), D(0)), P('Lcl Rotation', 'Lcl Rotation', '', 'A', D(0), D(0), D(0)),
      P('Lcl Scaling', 'Lcl Scaling', '', 'A', D(1), D(1), D(1)), P('RotationOrder', 'enum', '', '', I(0)), P('InheritType', 'enum', '', '', I(0)), P('PreRotation', 'Vector3D', 'Vector', '', D(0), D(0), D(0)),
      P('PostRotation', 'Vector3D', 'Vector', '', D(0), D(0), D(0)), P('RotationActive', 'bool', '', '', I(0)), P('Visibility', 'Visibility', '', 'A', D(1)))]);
    const defs = [['GlobalSettings', 1], ['NodeAttribute', modelId.size], ['Geometry', nGeo], ['Model', nModels], ['Pose', poseNodes.length ? 1 : 0], ['Deformer', nDef], ['Material', nMat],
      ['Texture', nTex], ['Video', nTex], ['AnimationStack', nStack], ['AnimationLayer', nLayer], ['AnimationCurveNode', nCN], ['AnimationCurve', nCurve]].filter(x => x[1] > 0);
    const top = [
      N('FBXHeaderExtension', [], [N('FBXHeaderVersion', [I(1003)]), N('FBXVersion', [I(7400)]), N('EncryptionType', [I(0)]), ts, N('Creator', [S(creator)]),
        N('SceneInfo', [S('GlobalInfo\x00\x01SceneInfo'), S('UserData')], [N('Type', [S('UserData')]), N('Version', [I(100)]),
          N('MetaData', [], [N('Version', [I(100)]), N('Title', [S(opts.name || '')]), N('Subject', [S('')]), N('Author', [S('')]), N('Keywords', [S('mocap')]), N('Revision', [S('')]), N('Comment', [S('')])]),
          P70(P('DocumentUrl', 'KString', 'Url', '', S('/export.fbx')), P('SrcDocumentUrl', 'KString', 'Url', '', S('/export.fbx')), P('Original', 'Compound', '', ''),
            P('Original|ApplicationVendor', 'KString', '', '', S('meshy-engine-fbx')), P('Original|ApplicationName', 'KString', '', '', S('meshy-engine-fbx')), P('Original|ApplicationVersion', 'KString', '', '', S('1.0')))])]),
      N('FileId', [Rb(Uint8Array.from([0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1]))]),
      N('CreationTime', [S('1970-01-01 10:00:00:000')]), N('Creator', [S(creator)]),
      N('GlobalSettings', [], [N('Version', [I(1000)]), P70(P('UpAxis', 'int', 'Integer', '', I(1)), P('UpAxisSign', 'int', 'Integer', '', I(1)), P('FrontAxis', 'int', 'Integer', '', I(2)),
        P('FrontAxisSign', 'int', 'Integer', '', I(1)), P('CoordAxis', 'int', 'Integer', '', I(0)), P('CoordAxisSign', 'int', 'Integer', '', I(1)), P('OriginalUpAxis', 'int', 'Integer', '', I(1)),
        P('OriginalUpAxisSign', 'int', 'Integer', '', I(1)), P('UnitScaleFactor', 'double', 'Number', '', D(USF)), P('OriginalUnitScaleFactor', 'double', 'Number', '', D(USF)),
        P('AmbientColor', 'ColorRGB', 'Color', '', D(0), D(0), D(0)), P('DefaultCamera', 'KString', '', '', S('Producer Perspective')), P('TimeMode', 'enum', '', '', I(6)),
        P('TimeSpanStart', 'KTime', 'Time', '', L(0)), P('TimeSpanStop', 'KTime', 'Time', '', L(tStop)), P('CustomFrameRate', 'double', 'Number', '', D(anims[0] ? anims[0].fps : 30)))]),
      N('Documents', [], [N('Count', [I(1)]), N('Document', [L(id()), S('Scene'), S('Scene')], [P70(P('SourceObject', 'object', '', ''), P('ActiveAnimStackName', 'KString', '', '', S(anims[0] ? anims[0].name : ''))), N('RootNode', [L(0)])])]),
      N('References', [], []),
      N('Definitions', [], [N('Version', [I(100)]), N('Count', [I(defs.reduce((s, x) => s + x[1], 0))]), ...defs.map(([t, n]) => N('ObjectType', [S(t)], t === 'Model' ? [N('Count', [I(n)]), tmplNode] : [N('Count', [I(n)])]))]),
      N('Objects', [], objs),
      N('Connections', [], cons.map(c => N('C', [S(c[0]), L(c[1]), L(c[2]), ...(c[3] ? [S(c[3])] : [])]))),
      N('Takes', [], [N('Current', [S(anims[0] ? anims[0].name : '')]), ...takes]),
    ];
    return serialize(top);
  }
  return { parse, parseTree, write, TICKS, child, childs, props70 };
})();

// ===========================================================================
// GLB → FBX — convert (port 313_glb2fbx.js, bỏ IMPORT.parseBuffer/Draco).
// API: convertGlbToFbx(arrayBuffer, opts) → Promise<{bytes, filename, report}>
//   opts = { filename, unit ('m'|'cm'), onProgress(pct, stepLabel, etaMs),
//            isCancelled(), signal }
//   report = { source: {verts, polys, bones, clips, textures, skins},
//              result:  {verts, polys, bones, clips, textures, bytes, skins},
//              dropped: [...], warnings: [...] }
// Hủy thật: isCancelled() kiểm tra giữa các bước nặng; hủy ném lỗi code
// 'CANCELLED', không tạo file dở.
// ===========================================================================
import { exportGlb, downloadBlob, formatBytes } from './meshy-ultra-export.js';

export const FBX_VERSION = 7400;
export const FBX_MAX_BYTES = 50 * 1024 * 1024; // giới hạn trên điện thoại (như 313)
export const FBX_HONESTY_NOTE =
  'FBX nhị phân 7400, xuất theo chuẩn đã kiểm chứng (port 05_fbx.js) — KHÔNG phải xuất từ Blender. '
  + 'Chỉ giữ texture baseColor (1 ảnh/mesh); normal + metallicRoughness + emissive + occlusion bị mất; '
  + 'morph target, animation scale, skin thứ 2+, primitive không-tam-giác, node phụ bị bỏ; '
  + 'keyframe dày đặc hóa (key mọi frame) nên file to gấp ~3,5× GLB gốc; '
  + 'vertex group rỗng (0 đỉnh) không xuất lại; Base Color/Roughness có thể lệch nhẹ khi nhập bằng Blender (quy ước importer).';
export const FBX_LIMITS = Object.freeze({
  version: FBX_VERSION, maxBytes: FBX_MAX_BYTES,
  unitDefault: 'm', unitScaleFactorM: 100, unitScaleFactorCm: 1,
  upAxis: 'Y (UpAxis 1, FrontAxis 2)',
  rotation: 'Euler XYZ (độ), R = Rz·Ry·Rx',
  keeps: ['mesh (verts/polys/UV)', 'skeleton (tên xương Mixamo)', 'skin weight (sum 1,0, max 4 influence)', 'texture baseColor (byte-identical)', 'tên clip + frame + thời lượng + fps gốc'],
  drops: ['texture normal / metallicRoughness / emissive / occlusion', 'morph target (blendshape)', 'animation scale tracks', 'skin thứ 2 trở đi', 'primitive không phải tam giác', 'node phụ (camera/light/empty)', 'vertex group rỗng 0 đỉnh'],
});

const S = { GLTFExporter: null, host: null, getClips: null, getGlbBytes: null };
export function initFbx(deps = {}) {
  if (deps.GLTFExporter) S.GLTFExporter = deps.GLTFExporter;
  if (deps.host) S.host = deps.host;
  else if (typeof window !== 'undefined' && window.MeshyUltra) S.host = window.MeshyUltra;
  if (typeof deps.getClips === 'function') S.getClips = deps.getClips;
  if (typeof deps.getGlbBytes === 'function') S.getGlbBytes = deps.getGlbBytes;
  return { ok: true, exporter: !!S.GLTFExporter, host: !!S.host, getClips: !!S.getClips };
}

const yieldUI = () => new Promise(r => setTimeout(r, 0));
const isCancelled = opts => {
  if (opts && typeof opts.isCancelled === 'function') { try { return !!opts.isCancelled(); } catch (e) { return false; } }
  if (opts && opts.signal && opts.signal.aborted) return true;
  return false;
};
const cancelErr = () => { const e = new Error('Đã hủy chuyển đổi — không có file FBX dở nào được tạo.'); e.code = 'CANCELLED'; return e; };
const checkCancelled = opts => { if (isCancelled(opts)) throw cancelErr(); };

function toArrayBuffer(input) {
  if (input instanceof ArrayBuffer) return input;
  if (ArrayBuffer.isView(input)) return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  throw new Error('convertGlbToFbx() cần ArrayBuffer hoặc Uint8Array của file .glb.');
}
function baseName(filename) { return String(filename || 'model.glb').replace(/\.[^.]+$/, '') || 'model'; }

function summarizeScene(sc) {
  const verts = sc.meshes.reduce((s, m) => s + m.pos.length / 3, 0);
  const polys = sc.meshes.reduce((s, m) => s + m.idx.length / 3, 0);
  const tex = sc.meshes.filter(m => m.image && m.image.bytes).length;
  return { verts, polys, bones: sc.joints.length,
    clips: (sc.anims || []).map(a => ({ name: a.name, frames: a.n, fps: a.fps })),
    textures: tex, skins: sc.joints.length ? 1 : 0 };
}
function summarizeSceneList(sc) {
  return sc.meshes.filter(m => m.image && m.image.bytes).map((m, i) => {
    const sz = imageSize(m.image.bytes) || { w: null, h: null };
    const ext = /png/i.test(m.image.mime || '') ? 'png' : 'jpg';
    return { name: (m.name || 'mesh') + '_basecolor.' + ext, w: sz.w, h: sz.h, kind: 'baseColor' };
  });
}
export function imageSize(bytes) {
  try {
    if (!bytes || bytes.length < 24) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { w: dv.getUint32(16), h: dv.getUint32(20) };
    }
    if (bytes[0] === 0xFF && bytes[1] === 0xD8) {
      let o = 2;
      while (o + 9 < bytes.length) {
        if (bytes[o] !== 0xFF) { o++; continue; }
        const marker = bytes[o + 1];
        if (marker === 0xD9 || marker === 0xDA) break;
        const len = (bytes[o + 2] << 8) | bytes[o + 3];
        if (marker >= 0xC0 && marker <= 0xC2 && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
          const h = (bytes[o + 5] << 8) | bytes[o + 6], w = (bytes[o + 7] << 8) | bytes[o + 8];
          return { w, h };
        }
        o += 2 + len;
      }
    }
  } catch (e) { /* không đọc được header → null */ }
  return null;
}

function inspectGltf(sc) {
  const g = sc.extra && sc.extra.gltf && sc.extra.gltf.json;
  const dropped = [], warnings = [];
  const textures = [];
  if (!g) { warnings.push('Không còn JSON glTF gốc trong scene (sc.extra.gltf thiếu) — không liệt kê được texture phụ / morph / skin đã bỏ.'); return { dropped, warnings, textures }; }
  const images = g.images || [], materials = g.materials || [], texDefs = g.textures || [];
  const useOf = {};
  const noteUse = (texRef, kind) => { if (texRef && texRef.index != null) { const t = texDefs[texRef.index]; if (t && t.source != null) (useOf[t.source] = useOf[t.source] || []).push(kind); } };
  materials.forEach(m => {
    const p = m.pbrMetallicRoughness || {};
    noteUse(p.baseColorTexture, 'baseColor'); noteUse(p.metallicRoughnessTexture, 'metallicRoughness');
    noteUse(m.normalTexture, 'normal'); noteUse(m.emissiveTexture, 'emissive'); noteUse(m.occlusionTexture, 'occlusion');
  });
  images.forEach((im, i) => {
    const kinds = useOf[i] || [];
    const kind = kinds.includes('baseColor') ? 'baseColor' : (kinds[0] || 'unused');
    let w = null, h = null;
    if (im.bufferView != null) {
      const bv = (g.bufferViews || [])[im.bufferView];
      const bytes = sc.extra.gltf.bin ? sc.extra.gltf.bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength) : null;
      const sz = bytes ? imageSize(bytes) : null; if (sz) { w = sz.w; h = sz.h; }
    }
    textures.push({ name: im.name || ('Image_' + i), w, h, kind });
    if (im.bufferView == null) dropped.push('Ảnh "' + (im.name || ('Image_' + i)) + '" tham chiếu file ngoài (URI) — không nhúng được, đã bỏ.');
    if (kinds.length && kind !== 'baseColor') dropped.push('Texture ' + kinds.join('+') + ' "' + (im.name || ('Image_' + i)) + '"' + (w ? ' (' + w + '×' + h + ')' : '') + ' không giữ — FBX writer v1 chỉ nhúng 1 texture baseColor/mesh.');
    if (!kinds.length) dropped.push('Ảnh "' + (im.name || ('Image_' + i)) + '"' + (w ? ' (' + w + '×' + h + ')' : '') + ' không được material nào dùng — không xuất sang FBX.');
  });
  const skins = g.skins || [];
  if (skins.length > 1) dropped.push('Bỏ ' + (skins.length - 1) + ' skin phụ (' + skins.length + ' skin trong GLB) — parser chỉ giữ skin có nhiều joints nhất.');
  (g.meshes || []).forEach(m => (m.primitives || []).forEach(p => {
    if (p.targets && p.targets.length) dropped.push('Morph target (blendshape) của mesh "' + (m.name || 'mesh') + '": ' + p.targets.length + ' target — parser chưa đọc, mất biểu cảm mặt/cười/nháy.');
  }));
  let scaleCh = 0;
  (g.animations || []).forEach(a => (a.channels || []).forEach(c => { if (c.target && c.target.path === 'scale') scaleCh++; }));
  if (scaleCh) dropped.push('Animation scale: ' + scaleCh + ' channel bị bỏ — parser chỉ giữ rotation/translation.');
  let totalPrims = 0, nonTri = 0;
  (g.meshes || []).forEach(m => (m.primitives || []).forEach(p => {
    totalPrims++;
    if ((p.mode == null ? 4 : p.mode) !== 4 || p.attributes.POSITION == null) nonTri++;
  }));
  const keptPrims = sc.meshes.length, droppedPrims = totalPrims - keptPrims;
  if (nonTri) dropped.push('Bỏ ' + nonTri + ' primitive (không phải tam giác TRIANGLES hoặc thiếu POSITION).');
  if (droppedPrims > nonTri) dropped.push('Bỏ thêm ' + (droppedPrims - nonTri) + ' primitive/mesh (mesh không skin mà không có xương tổ tiên).');
  const jset = new Set(sc.joints);
  const keep = new Set();
  for (const j of sc.joints) { let p = j; while (p != null) { keep.add(p); p = sc.nodes[p] ? sc.nodes[p].parent : null; } }
  let droppedNodes = 0;
  (g.nodes || []).forEach((n, i) => { if (!jset.has(i) && !keep.has(i) && n.mesh == null) droppedNodes++; });
  if (droppedNodes) dropped.push('Bỏ ' + droppedNodes + ' node phụ (không phải xương/tổ tiên xương: camera/light/empty...) khi ghi FBX.');
  (sc.anims || []).forEach(a => {
    if (a.fpsSource === 'fallback-30') warnings.push('Clip "' + a.name + '": không có sampler times để tính fps (chỉ 1 key) — dùng fps mặc định 30.');
    else if (a.fpsSource) warnings.push('Clip "' + a.name + '": fps ' + a.fps + ' tính từ lưới sampler times (' + a.fpsSource + (a.fpsGrid != null ? ', bước ' + a.fpsGrid + ' s' : '') + ').');
  });
  const fpsSet = [...new Set((sc.anims || []).map(a => a.fps))];
  if (fpsSet.length > 1) warnings.push('Các clip có fps khác nhau (' + fpsSet.join(', ') + ') — CustomFrameRate toàn cục trong FBX chỉ ghi fps clip đầu; thời lượng từng clip vẫn đúng nhờ KeyTime riêng.');
  if (!(sc.anims || []).length) warnings.push('File gốc không có clip animation nào — FBX xuất ra chỉ có mesh/rig/texture (không có AnimationStack).');
  if (!sc.joints.length) warnings.push('File không có xương — chỉ xuất mesh tĩnh (không có skin).');
  return { dropped, warnings, textures, skins: skins.length };
}

// Đổi đơn vị: nhân mọi tọa độ (node t, mesh pos, IBM, track translation) với
// factor; trả scene MỚI (không sửa scene gốc). Dùng cho unit 'cm' (×100).
export function scaleSceneUnits(sc, factor) {
  if (!factor || factor === 1) return sc;
  const out = { ...sc, nodes: [], meshes: [], anims: [], ibm: [], extra: sc.extra };
  out.nodes = sc.nodes.map((n) => ({ ...n, t: n.t.map((v) => v * factor), children: n.children ? n.children.slice() : [] }));
  out.ibm = sc.ibm.map((m) => { const c = Float64Array.from(m); c[12] *= factor; c[13] *= factor; c[14] *= factor; return c; });
  out.meshes = sc.meshes.map((m) => ({ ...m, pos: Float32Array.from(m.pos, (v) => v * factor) }));
  out.anims = (sc.anims || []).map((an) => {
    const tracks = new Map();
    for (const [node, tr] of an.tracks) {
      const nt = { ...tr };
      if (tr.t) nt.t = Float32Array.from(tr.t, (v) => v * factor);
      tracks.set(node, nt);
    }
    return { ...an, tracks };
  });
  return out;
}

// Verify-back: đọc lại FBX bằng FBX.parse, đếm thật verts/polys/xương/clip/texture.
export async function verifyBack(bytes) {
  let ab;
  try { ab = toArrayBuffer(bytes); } catch (e) { return { verts: 0, polys: 0, bones: 0, clips: [], textures: 0, ok: false, error: e.message }; }
  try {
    const sc = await FBX.parse(ab);
    const s = summarizeScene(sc);
    return { verts: s.verts, polys: s.polys, bones: s.bones,
      clips: s.clips.map(c => ({ name: c.name, frames: c.frames, fps: c.fps })),
      textures: s.textures, ok: true, unit: sc.extra?.fbx?.unit ?? null };
  } catch (e) {
    return { verts: 0, polys: 0, bones: 0, clips: [], textures: 0, ok: false, error: e.message || String(e) };
  }
}

export async function convertGlbToFbx(arrayBuffer, opts = {}) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const now = () => (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const filename = opts.filename || 'model.glb';
  if (!/\.glb$/i.test(filename)) throw new Error('convertGlbToFbx() chỉ nhận file .glb — tên file "' + filename + '" có đuôi không hỗ trợ.');
  const outName = baseName(filename) + '.fbx';
  const unit = opts.unit === 'cm' ? 'cm' : 'm';
  const unitScaleFactor = unit === 'cm' ? FBX_LIMITS.unitScaleFactorCm : FBX_LIMITS.unitScaleFactorM;
  const reportProgress = (pct, label) => {
    if (typeof opts.onProgress !== 'function') return;
    const el = now() - t0, eta = pct > 2 ? el * (100 - pct) / pct : null;
    try { opts.onProgress(Math.round(pct), label, eta == null ? null : Math.round(eta)); } catch (e) { /* UI lỗi: không giết convert */ }
  };
  let buf;
  try { buf = toArrayBuffer(arrayBuffer); } catch (e) { throw new Error('Không đọc được file "' + filename + '": ' + e.message); }
  if (!buf.byteLength) throw new Error('File "' + filename + '" rỗng (0 byte).');
  if (buf.byteLength > FBX_MAX_BYTES) throw new Error('File nặng ' + (buf.byteLength / 1048576).toFixed(1) + ' MB, vượt giới hạn ' + (FBX_MAX_BYTES / 1048576) + ' MB trên điện thoại.');
  checkCancelled(opts);
  reportProgress(2, 'Kiểm tra file');
  await yieldUI(); checkCancelled(opts);

  // 1. Parse GLB bằng GLTF.parse thuần (KHÔNG Draco — xem giới hạn).
  reportProgress(5, 'Phân tích file GLB');
  let sc;
  try {
    sc = GLTF.parse(buf);
  } catch (e) {
    throw new Error('Không parse được GLB: ' + (e?.message || e));
  }
  await yieldUI(); checkCancelled(opts);
  reportProgress(56, 'Phân tích dữ liệu đã bỏ');

  // 2. Báo cáo nguồn + những gì đã bỏ.
  const srcCounts = summarizeScene(sc);
  const insp = inspectGltf(sc);
  const source = { verts: srcCounts.verts, polys: srcCounts.polys, bones: srcCounts.bones,
    clips: srcCounts.clips, textures: insp.textures, skins: insp.skins };
  const warnings = [...insp.warnings];
  await yieldUI(); checkCancelled(opts);

  // 3. Đổi đơn vị nếu chọn cm (×100 tọa độ, UnitScaleFactor=1).
  const scOut = unit === 'cm' ? scaleSceneUnits(sc, 100) : sc;
  if (unit === 'cm') warnings.push('Đơn vị cm: mọi tọa độ đã ×100, UnitScaleFactor=1 (1 đơn vị = 1 cm). Mặc định mét (UnitScaleFactor=100) là cấu hình đã kiểm chứng với Blender.');

  // 4. Ghi FBX nhị phân 7400 (anims = sc.anims, kể cả [] — file 0 clip vẫn chuyển được).
  reportProgress(62, 'Ghi FBX');
  const bytes = FBX.write(scOut, scOut.anims || [], { withMesh: true, name: baseName(filename), unitScaleFactor });
  await yieldUI(); checkCancelled(opts);

  // 5. Đọc lại kiểm chứng bằng FBX.parse.
  reportProgress(84, 'Đọc lại kiểm chứng');
  const back = await verifyBack(bytes);
  await yieldUI(); checkCancelled(opts);
  if (!back.ok) throw new Error('Ghi FBX xong nhưng đọc lại thất bại: ' + (back.error || 'lỗi không rõ') + ' — file FBX có thể lỗi, không giao cho người dùng.');
  const result = { verts: back.verts, polys: back.polys, bones: back.bones,
    clips: back.clips, textures: summarizeSceneList(sc), bytes: bytes.byteLength,
    skins: srcCounts.skins, unit };
  if (back.verts !== source.verts || back.polys !== source.polys || back.bones !== source.bones)
    warnings.push('Đọc lại FBX thấy khác nguồn: verts ' + source.verts + ' → ' + back.verts + ', polys ' + source.polys + ' → ' + back.polys + ', bones ' + source.bones + ' → ' + back.bones + ' — xem Đội 4 đo lại bằng Blender.');
  const srcClipNames = (source.clips || []).map(c => c.name).join('|');
  const backClipNames = (back.clips || []).map(c => c.name).join('|');
  if (srcClipNames !== backClipNames) warnings.push('Tên clip đọc lại khác nguồn ("' + srcClipNames + '" → "' + backClipNames + '").');
  (back.clips || []).forEach((c, i) => {
    const s = (source.clips || [])[i];
    if (s && (c.frames !== s.frames || c.fps !== s.fps)) warnings.push('Clip "' + c.name + '": frames/fps đọc lại khác nguồn (' + s.frames + 'f @' + s.fps + ' → ' + c.frames + 'f @' + c.fps + ').');
  });
  reportProgress(100, 'Xong');
  return { bytes, filename: outName, report: { source, result, dropped: insp.dropped, warnings, honesty: FBX_HONESTY_NOTE } };
}

// ---------------------------------------------------------------------------
// Đường scene: scene THREE đang mở → GLB (GLTFExporter) → convertGlbToFbx.
// Tái dùng đường đã kiểm chứng, không viết converter THREE→Scene riêng.
// opts: { scene, clips ('all' | 'current' | THREE.AnimationClip[]), filename,
//         unit ('m'|'cm'), onProgress, isCancelled, signal }
// clips: MeshyUltra không expose clip objects qua getState() nên trang phải
// truyền clips (hoặc getClips) vào initFbx()/opts — không truyền thì xuất
// mesh/rig không clip + ghi rõ trong report.
// ---------------------------------------------------------------------------
export async function exportSceneToFbx(opts = {}) {
  const host = opts.host || S.host;
  const scene = opts.scene || host?.scene || null;
  if (!scene) return { ok: false, reason: 'no_scene', message: 'Chưa có model — tải file / mẫu / case Hòa Thượng 3 ở trang chính trước khi xuất FBX.' };
  if (!S.GLTFExporter && !opts.exporter) {
    return { ok: false, reason: 'no_exporter', message: 'GLTFExporter chưa tiêm — gọi initFbx({ GLTFExporter }) khi trang load xong (đường scene cần xuất GLB trung gian).' };
  }
  const ExporterClass = opts.exporter || S.GLTFExporter;
  let clips = [];
  if (Array.isArray(opts.clips)) clips = opts.clips;
  else if (opts.clips === 'current' || opts.clips === undefined) {
    const all = (typeof S.getClips === 'function' ? S.getClips() : null) || (typeof opts.getClips === 'function' ? opts.getClips() : null) || [];
    if (opts.clips === 'current') {
      const cur = host?.getState?.()?.currentClip || host?.currentClip || null;
      clips = cur ? all.filter((c) => c.name === cur) : [];
      if (!clips.length && all.length) clips = [all[0]];
    } else clips = all;
  }
  const filename = opts.filename || ((host?.getState?.()?.fileName || 'model.glb').replace(/\.[^.]+$/, '') + '.glb');
  const onProgress = opts.onProgress;
  try {
    if (onProgress) onProgress(2, 'Xuất GLB trung gian', null);
    const glb = await exportGlb({ scene, clips, exporter: new ExporterClass() });
    if (!glb.ok) return { ok: false, reason: 'export_error', message: glb.message };
    const glbBytes = await glb.blob.arrayBuffer();
    const res = await convertGlbToFbx(glbBytes, {
      filename,
      unit: opts.unit || 'm',
      onProgress: (pct, label, eta) => { if (onProgress) onProgress(10 + Math.round(pct * 0.9), label, eta); },
      isCancelled: opts.isCancelled, signal: opts.signal,
    });
    return { ok: true, ...res, glbBytes: glbBytes.byteLength, clipsExported: clips.map((c) => c.name), clipSelection: opts.clips === 'current' ? 'current' : 'all' };
  } catch (e) {
    if (e?.code === 'CANCELLED') return { ok: false, reason: 'cancelled', message: e.message };
    return { ok: false, reason: 'fbx_error', message: `Xuất FBX lỗi: ${e?.message || e}` };
  }
}

// Tải Blob FBX xuống (browser). Node: trả lỗi rõ ràng.
export function downloadFbx(bytes, filename) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'application/octet-stream' });
  return downloadBlob(blob, filename || 'model.fbx');
}

// ---------------------------------------------------------------------------
// UI panel (tùy chọn) + public API
// ---------------------------------------------------------------------------
const PANEL_CSS = `
.mu-fbx{font:14px/1.5 system-ui,sans-serif;color:#e5e7eb;background:#111827;border:1px solid #374151;border-radius:10px;padding:14px;margin:12px 0;max-width:1100px}
.mu-fbx h2{font-size:18px;margin:0 0 4px}.mu-fbx h3{font-size:15px;margin:16px 0 6px;color:#fbbf24}
.mu-fbx .mu-note{font-size:12px;color:#9ca3af}.mu-fbx .mu-warn{font-size:12px;color:#fbbf24}.mu-fbx .mu-bad{color:#f87171}.mu-fbx .mu-ok{color:#4ade80}
.mu-fbx button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 12px;margin:4px 4px 4px 0;cursor:pointer}
.mu-fbx button:disabled{opacity:.45;cursor:default}.mu-fbx button.mu-ghost{background:#374151}
.mu-fbx select,.mu-fbx input[type=file]{background:#1f2937;color:#e5e7eb;border:1px solid #4b5563;border-radius:6px;padding:6px 8px;max-width:100%}
.mu-fbx pre{background:#0f1216;border:1px solid #2a313c;border-radius:8px;padding:10px;overflow:auto;font-size:12px;white-space:pre-wrap}
.mu-fbx .mu-progress-track{height:14px;background:#0f1216;border:1px solid #2a313c;border-radius:999px;overflow:hidden}
.mu-fbx .mu-progress-fill{height:100%;width:0%;background:#2563eb;transition:width .2s}
`;
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}
export function initFbxPanel(mount, deps = {}) {
  if (deps.GLTFExporter || deps.getClips) initFbx(deps);
  if (typeof document === 'undefined') return { ok: false, reason: 'no_dom', message: 'Không có DOM — panel chỉ chạy trong trình duyệt.' };
  const root = typeof mount === 'string' ? document.querySelector(mount) : mount;
  if (!root) return { ok: false, reason: 'no_mount', message: 'Không tìm thấy mount point cho panel FBX.' };
  root.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = PANEL_CSS;
  root.appendChild(style);
  root.appendChild(el('h2', null, 'Xuất FBX giống Meshy (FBX nhị phân 7400)'));
  root.appendChild(el('p', 'mu-note', 'Port writer FBX đã kiểm chứng (~/workspace/Bvh). Three.js KHÔNG có FBXExporter chính thức. ' + FBX_HONESTY_NOTE));
  let cancelled = false;
  let lastBytes = null, lastName = 'model.fbx';
  const out = el('pre'); out.textContent = 'Chọn file .glb để chuyển, hoặc xuất FBX từ model đang mở trong trang.';
  const bar = el('div', 'mu-progress-track'); const fill = el('div', 'mu-progress-fill'); bar.appendChild(fill);
  const status = el('p', 'mu-note', 'Chưa chạy.');
  const showReport = (r) => {
    out.textContent = JSON.stringify(r, (k, v) => (v instanceof Uint8Array ? `[Uint8Array ${v.byteLength} B]` : v), 2);
  };
  // Chọn file GLB.
  const fileInput = el('input'); fileInput.type = 'file'; fileInput.accept = '.glb';
  root.appendChild(el('label', null, 'File .glb để chuyển: ')); root.appendChild(fileInput);
  const unitSel = el('select');
  for (const [v, l] of [['m', 'Đơn vị: mét (mặc định, đã kiểm chứng)'], ['cm', 'Đơn vị: cm (tọa độ ×100, UnitScaleFactor=1)']]) {
    const o = el('option', null, l); o.value = v; unitSel.appendChild(o);
  }
  root.appendChild(unitSel);
  const clipSel = el('select');
  for (const [v, l] of [['all', 'Clip: tất cả clip'], ['current', 'Clip: chỉ clip đang phát']]) {
    const o = el('option', null, l); o.value = v; clipSel.appendChild(o);
  }
  root.appendChild(clipSel);
  root.appendChild(el('br'));
  const onProgress = (pct, label, eta) => {
    fill.style.width = pct + '%';
    status.textContent = `${pct}% — ${label}${eta != null ? ` · còn ~${Math.round(eta / 1000)} giây` : ''}`;
  };
  const goBtn = el('button', null, 'Chuyển GLB → FBX');
  goBtn.onclick = async () => {
    const f = fileInput.files?.[0];
    if (!f) { status.textContent = 'Chưa chọn file .glb nào.'; return; }
    cancelled = false; goBtn.disabled = true;
    try {
      const buf = await f.arrayBuffer();
      const res = await convertGlbToFbx(buf, { filename: f.name, unit: unitSel.value, onProgress, isCancelled: () => cancelled });
      lastBytes = res.bytes; lastName = res.filename;
      status.textContent = `Xong: ${res.filename} (${formatBytes(res.bytes.byteLength)}) — verts ${res.report.source.verts}→${res.report.result.verts}, xương ${res.report.source.bones}→${res.report.result.bones}, clip ${res.report.source.clips.length}→${res.report.result.clips.length}, texture ${res.report.source.textures.length}→${res.report.result.textures.length} (đã bỏ: ${res.report.dropped.length} mục).`;
      showReport(res.report);
    } catch (e) {
      status.textContent = e?.code === 'CANCELLED' ? 'Đã hủy — không tạo file dở.' : `Lỗi: ${e?.message || e}`;
    }
    goBtn.disabled = false;
  };
  root.appendChild(goBtn);
  const sceneBtn = el('button', null, 'Xuất FBX từ model đang mở');
  sceneBtn.onclick = async () => {
    cancelled = false; sceneBtn.disabled = true;
    try {
      const res = await exportSceneToFbx({ clips: clipSel.value, unit: unitSel.value, onProgress, isCancelled: () => cancelled });
      if (!res.ok) { status.textContent = res.message; showReport(res); return; }
      lastBytes = res.bytes; lastName = res.filename;
      status.textContent = `Xong: ${res.filename} (${formatBytes(res.bytes.byteLength)}) — clip đã xuất: ${res.clipsExported.join(', ') || '(không có clip)'} — GLB trung gian ${formatBytes(res.glbBytes)}.`;
      showReport(res.report);
    } catch (e) {
      status.textContent = e?.code === 'CANCELLED' ? 'Đã hủy — không tạo file dở.' : `Lỗi: ${e?.message || e}`;
    }
    sceneBtn.disabled = false;
  };
  root.appendChild(sceneBtn);
  const cancelBtn = el('button', 'mu-ghost', 'Hủy');
  cancelBtn.onclick = () => { cancelled = true; status.textContent = 'Đã yêu cầu hủy — dừng sau bước hiện tại…'; };
  root.appendChild(cancelBtn);
  const dlBtn = el('button', 'mu-ghost', 'Tải file .fbx vừa xuất');
  dlBtn.onclick = () => {
    if (!lastBytes) { status.textContent = 'Chưa có file FBX nào để tải — chuyển/xuất trước.'; return; }
    downloadFbx(lastBytes, lastName);
    status.textContent = `Đã tải ${lastName}.`;
  };
  root.appendChild(dlBtn);
  root.appendChild(bar);
  root.appendChild(status);
  root.appendChild(el('h3', null, 'Báo cáo (nguồn → kết quả · đã bỏ · cảnh báo)'));
  root.appendChild(out);
  return { ok: true };
}

export { FBX, GLTF, M, SK };

export const MeshyEngineFbx = {
  initFbx, initFbxPanel, convertGlbToFbx, exportSceneToFbx, verifyBack, downloadFbx,
  scaleSceneUnits, imageSize, detectFbxFormat, isFbxAscii,
  FBX, GLTF, M, SK,
  FBX_VERSION, FBX_MAX_BYTES, FBX_HONESTY_NOTE, FBX_LIMITS,
};

if (typeof window !== 'undefined') window.MeshyEngineFbx = MeshyEngineFbx;
export default MeshyEngineFbx;
