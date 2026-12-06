// meshy-engine-features.js — Đội 3: tính năng engine Meshy (remesh/rig/animate/export/QA + adapter Meshy API).
// ES module, load SAU js/meshy-ultra.js + js/meshy-ultra-rig.js + js/meshy-ultra-export.js
// (tools/meshy.html đã load 3 file đó). KHÔNG sửa meshy-pipeline.html, KHÔNG đẩy GitHub.
//
// TÁI DÙNG — không nhân đôi (mọi logic nặng đã có sẵn, module này chỉ dàn xếp + đo thật):
//   Remesh/optimize : decimatePositions/remeshToTarget (js/meshy-remesh.js),
//                     checkTriLimit/MESH_LIMITS (js/meshy-limits.js),
//                     giảm key + xoay SHORT: port đúng logic glbopt.py
//                     (~/workspace/hoathuong3-zip-analysis/pkg/glbopt.py) sang JS.
//   Auto-rig        : scanBones/checkWeights/solveTwoBoneIK (js/meshy-ultra-rig.js),
//                     autoPlaceMarkers/validateMarkers (js/meshy-markers.js),
//                     classifyCreature/generateSmartRig (js/meshy-smartrig.js),
//                     buildBoneMap/BONE_NAMES (js/meshy-ultra-export.js).
//   Animate         : clip library + text-to-animation + timeline/graph + state machine
//                     (js/meshy-ultra-rig.js), mergeClips/resampleClipFPS (js/meshy-clips.js),
//                     BVH import parseBVH (js/mocap-bvh.js), BVH export (js/bvh-export.js).
//   Export          : exportGlb/validateExportedGlb/countOriginal (js/meshy-ultra-export.js).
//   QA              : bộ test RigClaude đầy đủ là Python (~/workspace/Blender/scripts/rigclaude.py,
//                     718 luật đóng băng / 43 nhóm) — KHÔNG chạy được trong trình duyệt.
//                     Module này đo BẢN CON trình duyệt trên model/clip đang nạp, ghi rõ
//                     số check đo được và nhóm nào chưa đo; KHÔNG bịa tỉ lệ pass.
//   Meshy API       : createApiManager (js/meshy-ultra-export.js) + CREDIT_PRICES/FREE_PLAN
//                     (js/meshy-cloud.js) + generateApiCode (js/meshy-codegen.js).
//
// TRUNG THỰC:
// - Tính năng local chạy thật trong trình duyệt (đo bằng GLTFExporter round-trip,
//   canvas, mixer sampling). Tính năng cần Meshy API + credit CHỈ làm adapter:
//   nút "Cần Meshy API" rõ ràng, không nhập key ở client, không giả vờ chạy,
//   không tạo kết quả giả. Key (nếu có) chỉ giữ trong bộ nhớ phiên, không lưu trữ.
// - FBX/USDZ: KHÔNG xuất trực tiếp trong trình duyệt ở module này — xem
//   js/meshy-engine-fbx.js (port writer FBX nhị phân 7400 đã kiểm chứng từ
//   ~/workspace/Bvh) cho đường xuất FBX thật.
// - Text-to-Animation là TỔNG HỢP THEO LUẬT (parse từ khóa → clip procedural),
//   không phải AI thật, không phải API Text-to-Motion của Meshy.
// - Không import 'three' ở top-level: THREE/GLTFExporter/GLTFLoader tiêm qua
//   init() để module import được trong Node (test) mà không cần importmap.
//   Kiểm cú pháp: cp js/meshy-engine-features.js /tmp/x.check.mjs && node --check /tmp/x.check.mjs

import { remeshToTarget, decimatePositions, measureSilhouetteRetention, REMESH_LIMITS } from './meshy-remesh.js';
import { MESH_LIMITS, checkTriLimit, validateUpload, checkGroundAndOrigin, detectFacing } from './meshy-limits.js';
import { MARKER_GROUPS, MARKER_TOTAL, autoPlaceMarkers, validateMarkers, mirrorMarkers, recordMarkerAttempt } from './meshy-markers.js';
import { generateSmartRig, classifyCreature, bboxOf } from './meshy-smartrig.js';
import { analyzeUVIslands, uvOverlapHeatmap } from './meshy-texture.js';
import { FPS_OPTIONS, MERGE_MAX_CLIPS, MERGE_MIN_CLIPS, mergeClips, resampleClipFPS, scaleClipToHeight, presetBoneMap, mixamoBoneNameCheck } from './meshy-clips.js';
import { buildBVH, procClipToBVHFrames } from './bvh-export.js';
import { parseBVH, fuzzyBoneToRole, bvhBoneToRole } from './mocap-bvh.js';
import {
  HOATHUONG_CASE, HOATHUONG_BVH_FILES, HOATHUONG_BVH_BASE, FBX_USDZ_NOTE, BVH_UNSUPPORTED_MESSAGE,
  API_STATUS_DEFAULT, MESHY_API_BASE, BONE_NAMES, RETARGET_TARGETS,
  getHoathuongCaseStudy, getHoathuongBvhFiles, isHoathuongCase,
  countOriginal, countGltf, validateGlbRoundTrip, exportGlb, validateExportedGlb,
  downloadBlob, downloadHoathuongBvh, exportBvhForCurrentModel,
  buildBoneMap, computeScaleCompensation, retargetClipTracks, scoreRetarget,
  createApiManager, buildQualityReport, formatBytes,
} from './meshy-ultra-export.js';
import {
  RIG_TYPES, SKELETON_TEMPLATES, MIXAMO_ROLE_NAMES, RIGIFY_ROLE_NAMES, RIG_STATES,
  REPAIR_THRESHOLDS, HOATHUONG3_KNOWN_ISSUES, HOATHUONG3_META,
  scanBones, checkWeights, solveTwoBoneIK, solveLimbIK, setRigType, setTemplate,
  templateBoneMap, analyzeSmartRig,
  clipLibraryStats, listClips, selectClip, textToAnimation, playProceduralClip,
  timelineKeyframes, moveKeyframe, graphCurveData,
  transitionTo, setBlendSec, stateMachineStatus,
  runRepairChecks, applyRepairFix,
} from './meshy-ultra-rig.js';
import { CREDIT_PRICES, FREE_PLAN, calculateCredits } from './meshy-cloud.js';
import { generateApiCode, generateRigCode, generateAnimationCode, generateTextToMotionCode } from './meshy-codegen.js';
import { priceItem, totalCredits, optimizePlan, trackMonthlyUsage } from './meshy-optimizer.js';

// ---------------------------------------------------------------------------
// Bảng tính năng — chạy thật (local) hay cần API. Dùng cho UI + báo cáo.
// ---------------------------------------------------------------------------
export const FEATURE_STATUS = Object.freeze([
  { id: 'remesh', label: 'Remesh / giảm poly', kind: 'local', note: 'Vertex-clustering thật (meshy-remesh.js); mesh có skin KHÔNG remesh geometry (sẽ vỡ skin) — chỉ tối ưu animation + texture.' },
  { id: 'optimize', label: 'Optimize GLB (texture + keyframe)', kind: 'local', note: 'Nén texture bằng canvas thật + giảm key theo đúng logic glbopt.py; đo dung lượng trước/sau bằng GLTFExporter round-trip thật.' },
  { id: 'auto-rig-prep', label: 'Auto-rig: marker + map + validate', kind: 'local', note: 'Đặt marker, map tên xương theo template, kiểm weight — chuẩn bị cho rig. Sinh skeleton mới chỉ Meshy cloud làm được.' },
  { id: 'smart-rig', label: 'Smart Rig (Beta)', kind: 'local', note: 'Phân tích cụm chi từ mesh thật (meshy-smartrig.js). Beta — chỉ xuất GLB, không dùng animation library.' },
  { id: 'ikfk', label: 'IK/FK procedural', kind: 'local', note: 'Two-bone IK giải tích + offset xoay trong trình duyệt — không phải IK solver đầy đủ của Blender.' },
  { id: 'animate-proc', label: 'Animate: 81 clip procedural', kind: 'local', note: 'Thư viện procedural sinh tại chỗ (data/packs.json) — KHÔNG phải 600+ preset Meshy thật.' },
  { id: 'text2anim', label: 'Text-to-Animation (theo luật)', kind: 'local', note: 'Tổng hợp theo luật từ thư viện procedural — KHÔNG phải AI thật, không phải API Text-to-Motion Meshy.' },
  { id: 'hoathuong-clips', label: '9 clip Hòa Thượng 3 thật', kind: 'local', note: 'Clip keyframe + IK tự sinh trong file case (không phải mocap); BVH gốc có sẵn 9 file.' },
  { id: 'bvh-import', label: 'Import BVH', kind: 'local', note: 'Parse BVH thật (mocap-bvh.js) → THREE.AnimationClip, phát lên model đã rig.' },
  { id: 'timeline-graph', label: 'Timeline / Graph editor', kind: 'local', note: 'Keyframe, layer, crossfade, loop, root motion, foot lock — trên clip procedural / clip đã nạp.' },
  { id: 'export-glb', label: 'Export GLB + round-trip validation', kind: 'local', note: 'GLTFExporter xuất rồi GLTFLoader đọc lại, so khớp node/clip/texture/verts thật.' },
  { id: 'export-bvh', label: 'Export BVH', kind: 'local', note: 'BVH text thật từ clip procedural; case Hòa Thượng 3 tải 9 file BVH có sẵn. FBX xem js/meshy-engine-fbx.js.' },
  { id: 'qa-subset', label: 'QA RigClaude (bản con trình duyệt)', kind: 'local', note: 'Đo thật trên model/clip đang nạp; bộ đầy đủ 718 luật chỉ chạy bằng Python (Blender/scripts/rigclaude.py).' },
  { id: 'meshy-text-to-3d', label: 'Meshy Text-to-3D', kind: 'needs_api', credits: 'theo gói Meshy', endpoint: '/v2/text-to-3d/tasks', note: 'Cần tài khoản + credit Meshy. Adapter chỉ sinh code gọi API — không chạy trong trang.' },
  { id: 'meshy-image-to-3d', label: 'Meshy Image-to-3D', kind: 'needs_api', credits: 'theo gói Meshy', endpoint: '/v2/image-to-3d/tasks', note: 'Cần tài khoản + credit Meshy. Adapter chỉ sinh code gọi API — không chạy trong trang.' },
  { id: 'meshy-ai-texturing', label: 'Meshy AI Texturing', kind: 'needs_api', credits: 'theo gói Meshy', endpoint: null, note: 'Endpoint chưa xác minh trong repo — không bịa URL. Xem docs Meshy; adapter báo rõ.' },
  { id: 'meshy-animate', label: 'Meshy Animate (600+ preset)', kind: 'needs_api', credits: '1 credit/action (GIẢ ĐỊNH — Meshy chỉ nói "tính riêng từng action", không công bố số)', endpoint: '/v2/animations/tasks', note: '600+ preset thật chỉ có trên meshy.ai / Animation API. Trang này chỉ có 81 clip procedural.' },
  { id: 'meshy-rig-api', label: 'Meshy Rigging API', kind: 'needs_api', credits: 5, endpoint: '/v2/rigging/tasks', note: 'Rigging API 5 credit/task; rigging trên web Meshy 0 credit. Trang này không gọi API.' },
  { id: 'meshy-text-to-motion', label: 'Meshy Text-to-Motion (API)', kind: 'needs_api', credits: 'Swift 3 / Prime 10', endpoint: '/v2/text-to-motion/tasks', note: 'API thật chỉ biped, task giữ 3 ngày. Trang này chỉ tổng hợp theo luật.' },
]);

export const ENGINE_LIMITS = Object.freeze({
  maxGlbBytes: 50 * 1024 * 1024, // giới hạn convert FBX/GLB trên điện thoại (theo 313_glb2fbx.js)
  maxTrisHard: MESH_LIMITS.MAX_TRIS, // 380.000 — Meshy API trả 400 nếu vượt
  remeshTargetTris: MESH_LIMITS.REMESH_TARGET, // 300.000 (150.000 nếu quad)
  maxClipsPerMerge: MERGE_MAX_CLIPS, // 10 — Meshy Animation API
  note: 'FBX/USDZ không xuất trực tiếp trong trình duyệt ở module này (xem js/meshy-engine-fbx.js cho FBX thật).',
});

// ---------------------------------------------------------------------------
// State + host (window.MeshyUltra / MeshyUltraRig / MeshyUltraExport)
// ---------------------------------------------------------------------------
const S = {
  THREE: null, GLTFExporter: null, GLTFLoader: null,
  host: null, rig: null, exp: null,
  markerAttempts: 0,
  lastOptimize: null, lastAutoRig: null, lastQa: null, lastExport: null,
  layers: [], // animation layers [{id, clipId, name, weight, loop, speed, enabled}]
};

export function resolveEngineHost(hostArg) {
  if (hostArg && typeof hostArg === 'object') return hostArg;
  if (typeof window !== 'undefined' && window.MeshyUltra) return window.MeshyUltra;
  return null;
}
function hostState() {
  const h = S.host;
  if (!h) return null;
  try { if (typeof h.getState === 'function') return h.getState(); } catch (e) { /* host lỗi */ }
  return h;
}
function hostScene() {
  const st = hostState();
  return st?.scene || S.host?.scene || null;
}
function hostMixer() {
  const st = hostState();
  return st?.mixer || S.host?.mixer || null;
}
function hostClips() {
  const st = hostState();
  if (Array.isArray(st?.clips)) return st.clips;
  if (typeof S.host?.getClips === 'function') { try { return S.host.getClips() || []; } catch (e) { return []; } }
  if (Array.isArray(S.rig?.clips)) return S.rig.clips;
  return [];
}
function needScene(action) {
  const scene = hostScene();
  if (!scene) return { ok: false, reason: 'no_scene', message: `Không ${action} được: chưa có model — tải file / mẫu / case Hòa Thượng 3 ở trang chính trước.` };
  return { ok: true, scene };
}
function needExporter(action) {
  if (!S.GLTFExporter) return { ok: false, reason: 'no_exporter', message: `Không ${action} được: GLTFExporter chưa tiêm — gọi MeshyEngineFeatures.init({ THREE, GLTFExporter, GLTFLoader }) khi trang load xong.` };
  return { ok: true };
}
export function init(deps = {}) {
  if (deps.THREE) S.THREE = deps.THREE;
  if (deps.GLTFExporter) S.GLTFExporter = deps.GLTFExporter;
  if (deps.GLTFLoader) S.GLTFLoader = deps.GLTFLoader;
  S.host = resolveEngineHost(deps.host);
  S.rig = (typeof window !== 'undefined' && window.MeshyUltraRig) || deps.rig || null;
  S.exp = (typeof window !== 'undefined' && window.MeshyUltraExport) || deps.exp || null;
  return { ok: true, host: !!S.host, rig: !!S.rig, exp: !!S.exp, exporter: !!S.GLTFExporter, loader: !!S.GLTFLoader };
}
export function getEngineState() {
  return {
    host: !!S.host, rig: !!S.rig, exp: !!S.exp,
    exporter: !!S.GLTFExporter, loader: !!S.GLTFLoader,
    layers: S.layers.length, markerAttempts: S.markerAttempts,
    lastOptimize: !!S.lastOptimize, lastAutoRig: !!S.lastAutoRig, lastQa: !!S.lastQa,
  };
}

// ---------------------------------------------------------------------------
// Đo model thật từ scene (không cần THREE — duck-typing)
// ---------------------------------------------------------------------------
export function measureModel(sceneArg) {
  const scene = sceneArg || hostScene();
  if (!scene || typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'no_scene', message: 'Chưa có scene/model để đo.' };
  }
  let verts = 0, tris = 0, meshes = 0, skinnedMeshes = 0, bones = 0, nodes = 0;
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const textures = new Set();
  const boneNames = [];
  scene.traverse((o) => {
    if (!o) return;
    nodes++;
    if (o.isBone) { bones++; if (o.name) boneNames.push(o.name); }
    if (o.isMesh || o.isSkinnedMesh) {
      meshes++;
      if (o.isSkinnedMesh) skinnedMeshes++;
      const pos = o.geometry?.attributes?.position;
      if (pos) {
        verts += pos.count;
        const idx = o.geometry?.index;
        tris += idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
        if (typeof o.geometry.computeBoundingBox === 'function') {
          o.geometry.computeBoundingBox();
          const bb = o.geometry.boundingBox;
          if (bb) {
            minX = Math.min(minX, bb.min.x); maxX = Math.max(maxX, bb.max.x);
            minY = Math.min(minY, bb.min.y); maxY = Math.max(maxY, bb.max.y);
            minZ = Math.min(minZ, bb.min.z); maxZ = Math.max(maxZ, bb.max.z);
          }
        }
      }
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) for (const v of Object.values(m || {})) if (v && v.isTexture) textures.add(v);
    }
  });
  const height = Number.isFinite(minY) && Number.isFinite(maxY) ? maxY - minY : null;
  return {
    ok: true, verts, tris, meshes, skinnedMeshes, bones, nodes,
    textures: textures.size, boneNames,
    bbox: Number.isFinite(minY) ? { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] } : null,
    height,
    triLimit: checkTriLimit(tris),
  };
}

// Lấy vị trí các đỉnh + index của mesh đầu tiên (cho remesh/marker/smart-rig).
function firstMeshGeometry(scene) {
  let found = null;
  scene.traverse((o) => {
    if (!found && (o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) found = o;
  });
  if (!found) return null;
  const pos = found.geometry.attributes.position.array;
  const idx = found.geometry.index ? found.geometry.index.array : null;
  return { object: found, positions: Array.from(pos), indices: idx ? Array.from(idx) : null, isSkinned: !!found.isSkinnedMesh };
}
function collectPositions(scene) {
  // Chỉ lấy đỉnh của NHÂN VẬT (host model = charGroup), ở tọa độ WORLD —
  // trước đây traverse cả scene nên mặt đất tròn r=2 m (CircleGeometry của
  // ultra) làm bbox rộng 4 m: marker vai bị đặt lệch ±0,64 m, validate luôn
  // FAIL (đo 2026-12-07: vai cách bề mặt 1,351 m). Không có model thì
  // fallback về scene như cũ. World = matrixWorld (không cần import THREE).
  const model = S.host?.model || null;
  const target = model || scene || hostScene();
  if (!target || typeof target.traverse !== 'function') return [];
  try { target.updateMatrixWorld?.(true); } catch (e) { /* noop */ }
  const out = [];
  target.traverse((o) => {
    if (!o || !o.isMesh || !o.geometry?.attributes?.position) return;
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

// ---------------------------------------------------------------------------
// 1. REMESH / OPTIMIZE — port đúng logic glbopt.py (giảm key + xoay SHORT)
// ---------------------------------------------------------------------------
// glbopt.py: qang(a,b) = 2·acos(|dot|) theo độ; slerp(a,b,u) nội suy quaternion.
export function quatAngleDeg(a, b) {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
}
export function slerpQuat(a, b, u) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let d = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (d < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; d = -d; }
  if (d > 0.9995) {
    const q = [a[0] + (bx - a[0]) * u, a[1] + (by - a[1]) * u, a[2] + (bz - a[2]) * u, a[3] + (bw - a[3]) * u];
    const l = Math.hypot(...q) || 1;
    return q.map((v) => v / l);
  }
  const th = Math.acos(Math.min(1, d)), s = Math.sin(th);
  const w1 = Math.sin((1 - u) * th) / s, w2 = Math.sin(u * th) / s;
  return [a[0] * w1 + bx * w2, a[1] * w1 + by * w2, a[2] * w1 + bz * w2, a[3] * w1 + bw * w2];
}

// Port đúng glbopt.reduce_keys: giữ key đầu/cuối + key làm sai số vượt ngưỡng.
// rotation: tol theo độ (mặc định 0.25° như glbopt --rot-tol); translation/scale:
// tol tuyệt đối theo mét (mặc định 0.0005 × chiều cao như glbopt --pos-tol).
export function reduceKeys(times, values, path, tol) {
  const n = times.length;
  if (n < 3) return Array.from({ length: n }, (_, i) => i);
  const nc = path === 'rotation' ? 4 : 3;
  const get = (i) => values.slice(i * nc, i * nc + nc);
  const ok = (a, b) => {
    for (let k = a + 1; k < b; k++) {
      const u = (times[k] - times[a]) / (times[b] - times[a] || 1);
      if (path === 'rotation') {
        if (quatAngleDeg(slerpQuat(get(a), get(b), u), get(k)) > tol) return false;
      } else {
        const va = get(a), vb = get(b), vk = get(k);
        for (let c = 0; c < nc; c++) {
          if (Math.abs(va[c] + (vb[c] - va[c]) * u - vk[c]) > tol) return false;
        }
      }
    }
    return true;
  };
  const keep = [0];
  let a = 0, b = 2;
  while (b < n) {
    if (!ok(a, b)) { keep.push(b - 1); a = b - 1; }
    b++;
  }
  keep.push(n - 1);
  return keep;
}

// Tối ưu 1 clip THREE (tracks [{name, times, values}]) theo đúng glbopt:
// - kênh rotation/translation ĐỨNG YÊN và trùng tư thế nghỉ (rest) → BỎ kênh;
// - kênh đứng yên khác nghỉ → giữ 1 key; - key nằm trên đường nội suy → bỏ key.
// rest: {trackName: [x,y,z(,w)]} — tư thế nghỉ của node (lấy từ scene lúc bind).
// Không có rest cho 1 kênh → không bỏ kênh đó (chỉ giảm key), ghi rõ trong report.
// Xoay SHORT (int16 chuẩn hoá, glTF lõi cho phép): GLTFExporter của trình duyệt
// ghi float32 nên KHÔNG áp được ở đây — chỉ báo số byte TIẾT KIỆM ĐƯỢC nếu dùng
// glbopt.py (Python) xuất lại: mỗi key rotation 16 B → 8 B.
export function optimizeClipTracks(tracks, opts = {}) {
  const rotTol = opts.rotTol != null ? opts.rotTol : 0.25; // độ, như glbopt --rot-tol
  const posTol = opts.posTol != null ? opts.posTol : 0.0005; // × chiều cao, như glbopt --pos-tol
  const height = opts.height > 0 ? opts.height : 1.0;
  const rest = opts.rest || {};
  let keysBefore = 0, keysAfter = 0, channelsDropped = 0;
  const droppedChannels = [];
  const outTracks = [];
  const quantSavingBytes = { rotationKeys: 0 };
  for (const tr of tracks || []) {
    const name = tr.name || '';
    const path = /\.quaternion$/.test(name) ? 'rotation' : /\.position$/.test(name) ? 'translation' : 'other';
    const times = Array.from(tr.times || []);
    const values = Array.from(tr.values || []);
    const nc = path === 'rotation' ? 4 : 3;
    keysBefore += times.length;
    if (path === 'other' || times.length < 2) { outTracks.push({ ...tr, times, values }); keysAfter += times.length; continue; }
    // Chuẩn hoá quaternion + sửa lật dấu (như glbopt: V /= norm; dot<0 → đổi dấu).
    let V = values.slice();
    if (path === 'rotation') {
      for (let k = 0; k < times.length; k++) {
        const q = V.slice(k * 4, k * 4 + 4);
        const l = Math.hypot(...q) || 1;
        for (let c = 0; c < 4; c++) V[k * 4 + c] = q[c] / l;
      }
      for (let k = 1; k < times.length; k++) {
        let d = 0;
        for (let c = 0; c < 4; c++) d += V[k * 4 + c] * V[(k - 1) * 4 + c];
        if (d < 0) for (let c = 0; c < 4; c++) V[k * 4 + c] *= -1;
      }
    }
    const tol = path === 'rotation' ? rotTol : posTol * height;
    const first = V.slice(0, nc);
    let still = true;
    if (path === 'rotation') {
      for (let k = 0; k < times.length; k++) {
        if (quatAngleDeg(first, V.slice(k * 4, k * 4 + 4)) >= 0.02) { still = false; break; }
      }
    } else {
      for (let k = 0; k < times.length; k++) {
        for (let c = 0; c < 3; c++) {
          if (Math.abs(V[k * 3 + c] - first[c]) >= tol * 0.2) { still = false; break; }
        }
        if (!still) break;
      }
    }
    const restVal = rest[name];
    if (still && restVal) {
      let atRest = false;
      if (path === 'rotation') atRest = quatAngleDeg(first, restVal) < 0.02;
      else atRest = Math.max(...[0, 1, 2].map((c) => Math.abs(first[c] - restVal[c]))) < tol * 0.2;
      if (atRest) { channelsDropped++; droppedChannels.push(name); continue; }
    }
    const keep = still ? [0] : reduceKeys(times, V, path, tol);
    const newTimes = keep.map((i) => times[i]);
    const newValues = [];
    for (const i of keep) for (let c = 0; c < nc; c++) newValues.push(V[i * nc + c]);
    if (path === 'rotation') quantSavingBytes.rotationKeys += keep.length;
    keysAfter += keep.length;
    outTracks.push({ ...tr, times: newTimes, values: newValues });
  }
  return {
    tracks: outTracks, keysBefore, keysAfter,
    keysRemoved: keysBefore - keysAfter,
    keysRemovedPct: keysBefore ? +(100 * (keysBefore - keysAfter) / keysBefore).toFixed(1) : 0,
    channelsDropped, droppedChannels,
    // Tiết kiệm NẾU xuất lại bằng glbopt.py (xoay SHORT int16: 16 B → 8 B/key):
    quantSavingBytesIfGlbopt: quantSavingBytes.rotationKeys * 8,
    quantNote: 'GLTFExporter trong trình duyệt ghi rotation float32 — muốn xoay SHORT thì chạy glbopt.py (Python) trên file GLB đã xuất.',
  };
}

// Ước lượng dung lượng GLB thật: xuất bằng GLTFExporter (binary) rồi đo blob.size.
export async function measureGlbBytes(sceneArg, clips = []) {
  const ex = needExporter('đo dung lượng GLB');
  if (!ex.ok) return ex;
  const scene = sceneArg || hostScene();
  if (!scene) return { ok: false, reason: 'no_scene', message: 'Chưa có model để đo dung lượng.' };
  try {
    const res = await exportGlb({ scene, clips, exporter: new S.GLTFExporter() });
    if (!res.ok) return { ok: false, reason: 'export_error', message: res.message };
    return { ok: true, bytes: res.bytes, clipCount: res.clipCount, blob: res.blob };
  } catch (e) {
    return { ok: false, reason: 'export_error', message: `Xuất GLB để đo lỗi: ${e?.message || e}` };
  }
}

// Nén texture thật bằng canvas: resize về maxDim + JPEG (giữ PNG nếu có alpha).
// Trả {textures, beforePx, afterPx, note}. Không có DOM/canvas → bỏ qua, ghi rõ.
export async function compressSceneTextures(sceneArg, opts = {}) {
  const scene = sceneArg || hostScene();
  if (!scene) return { ok: false, reason: 'no_scene', message: 'Chưa có model để nén texture.' };
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') {
    return { ok: false, reason: 'no_dom', message: 'Không có DOM/canvas (đang chạy Node) — nén texture chỉ chạy trong trình duyệt.', skipped: true };
  }
  const maxBase = opts.maxBase || 1024, maxMR = opts.maxMR || 512, quality = opts.quality || 0.85;
  const seen = new Set();
  const rows = [];
  let processed = 0;
  scene.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh)) return;
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      for (const [slot, tex] of Object.entries(m || {})) {
        if (!tex || !tex.isTexture || seen.has(tex)) continue;
        seen.add(tex);
        const img = tex.image;
        if (!img || !img.width || !img.height) { rows.push({ slot, status: 'skip', reason: 'texture không có ảnh đọc được (image rỗng / KTX2 / video)' }); continue; }
        const isMR = /roughness|metalness|metal/i.test(slot);
        const maxDim = isMR ? maxMR : maxBase;
        const sc = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        if (!ctx) { rows.push({ slot, status: 'skip', reason: 'không lấy được 2d context' }); continue; }
        ctx.drawImage(img, 0, 0, w, h);
        // Có alpha thật không (đọc 1 điểm mẫu)? Có alpha → giữ PNG, không JPEG.
        let hasAlpha = false;
        try {
          const px = ctx.getImageData(0, 0, Math.min(w, 8), Math.min(h, 8)).data;
          for (let i = 3; i < px.length; i += 4) if (px[i] < 250) { hasAlpha = true; break; }
        } catch (e) { /* canvas tainted (ảnh cross-origin) → giữ nguyên, không nén */ rows.push({ slot, status: 'skip', reason: 'canvas bị tainted (ảnh cross-origin không CORS) — không đọc/nén được' }); continue; }
        tex.image = cv;
        tex.needsUpdate = true;
        processed++;
        rows.push({ slot, status: 'compressed', before: `${img.width}×${img.height}`, after: `${w}×${h}`, format: hasAlpha ? 'PNG (giữ alpha)' : 'JPEG', quality });
      }
    }
  });
  return { ok: true, processed, rows, note: 'Texture đã thay bằng canvas đã resize — dung lượng thật đo lại bằng GLB round-trip sau bước này (xem optimizeModel).' };
}

// Remesh geometry KHÔNG skin (vertex clustering thật). Mesh CÓ SKIN thì KHÔNG
// remesh — decimate đổi index/đỉnh sẽ vỡ skinIndex/skinWeight; ghi rõ trong report.
export function remeshSceneGeometry(sceneArg, opts = {}) {
  const scene = sceneArg || hostScene();
  if (!scene) return { ok: false, reason: 'no_scene', message: 'Chưa có model để remesh.' };
  const targetTris = opts.targetTris || MESH_LIMITS.REMESH_TARGET;
  const quad = !!opts.quadTopology;
  const THREE = S.THREE;
  const rows = [];
  let trisBefore = 0, trisAfter = 0;
  scene.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh)) return;
    const geo = o.geometry;
    if (!geo?.attributes?.position || !geo.index) { rows.push({ mesh: o.name || '(không tên)', status: 'skip', reason: 'không có index (geometry non-indexed) — decimatePositions cần index' }); return; }
    const triCount = Math.floor(geo.index.count / 3);
    trisBefore += triCount;
    if (o.isSkinnedMesh) {
      trisAfter += triCount;
      rows.push({ mesh: o.name || '(không tên)', status: 'skip', reason: `mesh CÓ SKIN (${triCount.toLocaleString('vi-VN')} tris) — KHÔNG remesh geometry để không vỡ skin (dùng glbopt.py/Python nếu cần giảm mesh có skin)` });
      return;
    }
    const positions = Array.from(geo.attributes.position.array);
    const indices = Array.from(geo.index.array);
    const res = remeshToTarget(positions, indices, targetTris, quad);
    trisAfter += res.trisAfter;
    if (!res.reduced) { rows.push({ mesh: o.name || '(không tên)', status: 'unchanged', trisBefore: triCount, trisAfter: res.trisAfter, reason: 'đã dưới target — không cần giảm' }); return; }
    if (!THREE) {
      rows.push({ mesh: o.name || '(không tên)', status: 'skip', reason: `cần giảm ${triCount} → ${res.trisAfter} tris nhưng THREE chưa tiêm (init({THREE})) — chưa áp vào geometry` });
      trisAfter = trisAfter - res.trisAfter + triCount;
      return;
    }
    // Áp vào geometry: remap mọi attribute theo đỉnh mới (giữ UV/normal/skin qua remap).
    const remap = buildVertexRemap(positions, res.positions);
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(res.positions), 3));
    geo.setIndex(res.indices);
    remapAttribute(geo, 'normal', remap, 3, THREE);
    remapAttribute(geo, 'uv', remap, 2, THREE);
    geo.computeVertexNormals();
    rows.push({ mesh: o.name || '(không tên)', status: 'remeshed', trisBefore: triCount, trisAfter: res.trisAfter, retentionPct: +res.retentionPct.toFixed(1), hausdorff: +res.hausdorff.toFixed(4) });
  });
  return {
    ok: true, rows, trisBefore, trisAfter,
    trisRemoved: trisBefore - trisAfter,
    trisRemovedPct: trisBefore ? +(100 * (trisBefore - trisAfter) / trisBefore).toFixed(1) : 0,
    targetTris, cap: quad ? REMESH_LIMITS.maxTrisQuad : REMESH_LIMITS.maxTris,
    note: 'Giới hạn Meshy: ≤ 300.000 tris (≤ 150.000 nếu topology quad); vượt 380.000 thì API trả lỗi 400.',
  };
}
// Map đỉnh mới → đỉnh cũ gần nhất (để remap attribute khi áp decimate).
function buildVertexRemap(oldPositions, newPositions) {
  const remap = new Int32Array(newPositions.length / 3);
  for (let j = 0; j < newPositions.length / 3; j++) {
    const x = newPositions[j * 3], y = newPositions[j * 3 + 1], z = newPositions[j * 3 + 2];
    let best = -1, bestD = Infinity;
    for (let i = 0; i < oldPositions.length / 3; i++) {
      const dx = oldPositions[i * 3] - x, dy = oldPositions[i * 3 + 1] - y, dz = oldPositions[i * 3 + 2] - z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    remap[j] = best;
  }
  return remap;
}
function remapAttribute(geo, name, remap, itemSize, THREE) {
  const attr = geo.attributes?.[name];
  if (!attr) return;
  const src = attr.array;
  const out = new Float32Array(remap.length * itemSize);
  for (let j = 0; j < remap.length; j++) {
    const s = remap[j];
    for (let c = 0; c < itemSize; c++) out[j * itemSize + c] = src[s * itemSize + c] ?? 0;
  }
  geo.setAttribute(name, new THREE.BufferAttribute(out, itemSize));
}

// Orchestrator optimize: đo trước → nén texture → remesh (không skin) → giảm key
// clip → đo sau bằng GLB round-trip thật. Backup trước qua host (nếu có).
export async function optimizeModel(opts = {}) {
  const sc = needScene('tối ưu');
  if (!sc.ok) return sc;
  const scene = sc.scene;
  const clips = opts.clips || hostClips();
  const host = S.host;
  let backupVia = 'none';
  try {
    if (host && typeof host.backup === 'function') { const r = host.backup('optimizeModel'); backupVia = r ? 'host' : 'none'; }
  } catch (e) { backupVia = 'error'; }
  const before = measureModel(scene);
  const beforeBytes = await measureGlbBytes(scene, clips);
  const steps = [];
  // 1. Texture.
  const tex = await compressSceneTextures(scene, opts.texture || {});
  steps.push({ step: 'texture', ...tex });
  // 2. Remesh (không skin).
  const rem = remeshSceneGeometry(scene, opts.remesh || {});
  steps.push({ step: 'remesh', ...rem });
  // 3. Keyframe (trên dữ liệu clip THREE — rebuild clip mới nếu có THREE).
  let keyReport = { ok: false, reason: 'no_three_or_no_clips', message: 'Chưa giảm keyframe: cần THREE + clip (init({THREE}) rồi chọn clip).' };
  if (S.THREE && clips.length) {
    const height = before.height || 1;
    let kb = 0, ka = 0, dropped = [];
    const newClips = [];
    for (const clip of clips) {
      const tracks = (clip.tracks || []).map((t) => ({ name: t.name, times: Array.from(t.times), values: Array.from(t.values) }));
      const r = optimizeClipTracks(tracks, { height, rotTol: opts.rotTol, posTol: opts.posTol, rest: opts.rest || {} });
      kb += r.keysBefore; ka += r.keysAfter; dropped.push(...r.droppedChannels);
      const threeTracks = r.tracks.map((t) => {
        if (/\.quaternion$/.test(t.name)) return new S.THREE.QuaternionKeyframeTrack(t.name, t.times, t.values);
        if (/\.position$/.test(t.name)) return new S.THREE.VectorKeyframeTrack(t.name, t.times, t.values);
        return new S.THREE.VectorKeyframeTrack(t.name, t.times, t.values);
      });
      newClips.push(new S.THREE.AnimationClip(clip.name, clip.duration, threeTracks));
    }
    keyReport = { ok: true, keysBefore: kb, keysAfter: ka, keysRemoved: kb - ka, keysRemovedPct: kb ? +(100 * (kb - ka) / kb).toFixed(1) : 0, channelsDropped: dropped.length, droppedChannels: dropped, newClips };
    steps.push({ step: 'keyframes', ...keyReport, clipsOptimized: newClips.length });
  } else {
    steps.push({ step: 'keyframes', ...keyReport });
  }
  const after = measureModel(scene);
  const afterBytes = await measureGlbBytes(scene, keyReport.newClips || clips);
  const report = {
    ok: true, backupVia, before, after, steps,
    bytesBefore: beforeBytes.ok ? beforeBytes.bytes : null,
    bytesAfter: afterBytes.ok ? afterBytes.bytes : null,
    bytesSaved: beforeBytes.ok && afterBytes.ok ? beforeBytes.bytes - afterBytes.bytes : null,
    bytesSavedPct: beforeBytes.ok && afterBytes.ok && beforeBytes.bytes
      ? +(100 * (beforeBytes.bytes - afterBytes.bytes) / beforeBytes.bytes).toFixed(1) : null,
    limits: {
      texture: 'baseColor JPEG ≤1024 q85, normal JPEG ≤1024 q92 (hoặc PNG nếu có alpha), MR JPEG ≤512 — theo glbopt.py; texture đã nén bằng canvas trong trình duyệt.',
      keyframe: 'bỏ kênh đứng yên trùng nghỉ; key nội suy sai số xoay < 0.25° / dịch < 0.0005×chiều cao; xoay SHORT int16 chỉ khi xuất lại bằng glbopt.py.',
      remesh: 'chỉ mesh KHÔNG skin; mesh có skin không remesh geometry (sẽ vỡ skin).',
    },
  };
  S.lastOptimize = report;
  return report;
}

// ---------------------------------------------------------------------------
// 2. AUTO-RIG — marker + classify + map template + weight + IK/FK.
//    GHI RÕ: engine local KHÔNG sinh skeleton mới (chỉ Meshy Rigging cloud làm
//    được — web 0 credit / API 5 credit). Module này đặt marker, phân loại,
//    map tên, kiểm weight — tức chuẩn bị + kiểm tra rig, không bịa xương mới.
// ---------------------------------------------------------------------------
export const MARKER_NAMES_VI = Object.freeze({
  chin: 'Cằm', shoulders: 'Vai', elbows: 'Khuỷu tay', wrists: 'Cổ tay',
  groin: 'Háng', knees: 'Đầu gối', ankles: 'Cổ chân',
});

export function autoRig(opts = {}) {
  const sc = needScene('auto-rig');
  if (!sc.ok) return sc;
  const scene = sc.scene;
  const rigType = opts.rigType || 'humanoid';
  const template = opts.template || 'mixamo';
  if (!RIG_TYPES.some((t) => t.id === rigType)) return { ok: false, reason: 'bad_rig_type', message: `Loại rig không có: ${rigType} (humanoid / chibi / quadruped / smart).` };
  if (!SKELETON_TEMPLATES.some((t) => t.id === template)) return { ok: false, reason: 'bad_template', message: `Template không có: ${template} (mixamo / ue5 / unity / rigify).` };
  const measured = measureModel(scene);
  const positions = collectPositions(scene);
  const bbox = measured.bbox ? { min: measured.bbox.min, max: measured.bbox.max } : bboxOf(positions);
  const height = measured.height || (bbox.max[1] - bbox.min[1]) || 1;
  // Bbox RIÊNG cho marker = bbox của đỉnh nhân vật (world) — measured.bbox
  // lấy từ geometry local của cả scene nên vẫn chứa mặt đất r=2 m (rộng
  // 4 m); dùng nó đặt marker thì vai lệch ±0,64 m (xem collectPositions).
  // 1. Giới hạn Meshy trước khi rig.
  const uploadCheck = validateUpload({ name: (hostState()?.fileName || 'model.glb'), sizeBytes: null, tris: measured.tris });
  // 2. Phân loại sinh vật từ mesh thật → đối chiếu loại rig user chọn.
  const classification = classifyCreature(positions, bbox, height);
  const typeMismatch = (rigType === 'quadruped' && classification.type !== 'quadruped')
    || ((rigType === 'humanoid' || rigType === 'chibi') && classification.type === 'quadruped');
  // 3. Marker: marker do user kéo (opts.markers) được dùng nguyên vẹn sau
  // khi validate; không có thì tự đặt theo tỉ lệ + snap về đỉnh gần nhất.
  // Bbox marker lấy từ đỉnh nhân vật (markerBbox), không dùng measured.bbox.
  const markerBbox = positions.length ? bboxOf(positions) : bbox;
  const markers = (opts.markers && typeof opts.markers === 'object' && Object.keys(opts.markers).length)
    ? opts.markers
    : autoPlaceMarkers(markerBbox, height, positions);
  const markerSource = (opts.markers && typeof opts.markers === 'object' && Object.keys(opts.markers).length) ? 'user' : 'auto';
  const markerCheck = validateMarkers(markers, positions);
  const attempt = recordMarkerAttempt(S.markerAttempts, markerCheck.ok);
  S.markerAttempts = attempt.attempts;
  // 4. Xương thật + map template + kiểm tên Mixamo.
  const bones = scanBones();
  const mapping = templateBoneMap();
  const nameCheck = mixamoBoneNameCheck(measured.boneNames);
  // 5. Weight thật.
  const weights = checkWeights();
  // 6. Smart Rig (Beta) nếu chọn.
  let smartRig = null;
  if (rigType === 'smart') smartRig = analyzeSmartRig();
  const report = {
    ok: true, rigType, template, height: +height.toFixed(3),
    measured: { verts: measured.verts, tris: measured.tris, bones: measured.bones, meshes: measured.meshes, skinnedMeshes: measured.skinnedMeshes },
    triLimit: measured.triLimit,
    uploadCheck: { ok: uploadCheck.ok, fatal: uploadCheck.fatal, checks: uploadCheck.checks },
    classification,
    typeMismatch: typeMismatch ? `Loại rig chọn (${rigType}) khác phân loại đo được (${classification.type}: ${classification.reason}) — kiểm tra lại trước khi rig.` : null,
    markers: { total: MARKER_TOTAL, source: markerSource, groups: MARKER_GROUPS.map((g) => ({ id: g.id, label: MARKER_NAMES_VI[g.id] || g.label, color: g.color, guide: g.guide })), placed: markers, valid: markerCheck.ok, errors: markerCheck.errors, attempt },
    bones: { count: bones.count, reason: bones.reason || null },
    mapping: { mapped: Object.keys(mapping.map || {}).length - (mapping.unmapped || []).length, total: Object.keys(mapping.map || {}).length, unmapped: mapping.unmapped || [] },
    mixamoNameCheck: nameCheck,
    weights,
    smartRig,
    ikfk: {
      note: 'IK/FK là điều khiển procedural trong trình duyệt (two-bone IK giải tích + offset xoay), không phải IK solver đầy đủ của Blender.',
      solveTwoBoneIK: (lenA, lenB, dist, poleDeg) => solveTwoBoneIK(lenA, lenB, dist, poleDeg),
      solveLimbIK: (root, mid, end, target, poleDeg) => solveLimbIK(root, mid, end, target, poleDeg),
    },
    honesty: 'Đây là CHUẨN BỊ + KIỂM TRA rig (marker/map/weight/limits). Sinh skeleton mới + skin tự động chỉ Meshy Rigging làm được (web 0 credit, API 5 credit/task) — xem adapter Meshy API ở mục 6.',
  };
  S.lastAutoRig = report;
  return report;
}

// ---------------------------------------------------------------------------
// 3. ANIMATE — thư viện procedural + Text-to-Animation (luật) + 9 clip thật
//    Hòa Thượng 3 + import BVH + timeline/layer/crossfade/loop/root motion/foot lock
// ---------------------------------------------------------------------------
export function getClipLibrary() {
  const stats = clipLibraryStats();
  return { ...stats, note: '81 clip PROCEDURAL (sinh tại chỗ từ data/packs.json) — KHÔNG phải 600+ preset Meshy thật, KHÔNG phải file FBX gốc của Meshy.' };
}
export function getHoathuongClips() {
  const loaded = hostClips();
  const expected = HOATHUONG_CASE.clips.map((c) => ({ ...c, source: 'expected' }));
  if (loaded.length) {
    return {
      ok: true, source: 'loaded',
      clips: loaded.map((c) => ({ name: c.name, duration: +c.duration.toFixed(3), source: 'loaded' })),
      expected,
      note: 'Clip là keyframe + IK tự sinh, KHÔNG phải mocap (không thu từ võ sư).',
    };
  }
  return { ok: true, source: 'expected-not-loaded', clips: expected, note: 'Chưa nạp case — đây là bảng kỳ vọng từ rc_hoathuong.json. Nạp case Hòa Thượng 3 ở trang chính để phát clip thật.' };
}
export async function loadHoathuongCase() {
  const h = S.host;
  if (h && typeof h.loadCase === 'function') return h.loadCase();
  return { ok: false, reason: 'no_host', message: 'Host MeshyUltra chưa có loadCase — nạp case ở trang chính (nút case Hòa Thượng).' };
}
// Text-to-Animation: uỷ quyền cho meshy-ultra-rig.js (parse từ khóa → clip procedural).
export function textToAnimationRule(text, opts = {}) {
  const plan = textToAnimation(text, opts);
  return { ...plan, honesty: 'Tổng hợp theo luật từ thư viện 81 clip PROCEDURAL — không phải API Text-to-Motion của Meshy, không phải AI thật.' };
}
export function getTimeline() { return timelineKeyframes(); }
export function moveClipKeyframe(bone, axis, index, newTime) { return moveKeyframe(bone, axis, index, newTime); }
export function getGraphCurve(bone, axis) { return graphCurveData(bone, axis); }
export function transitionState(stateId, opts = {}) { return transitionTo(stateId, opts); }
export function getStateMachine() { return stateMachineStatus(); }

// --- Layers: nhiều clip chồng nhau với weight/loop/speed; crossfade giữa 2 clip.
export function createLayer(clipId, opts = {}) {
  const clip = listClips().find((c) => c.id === clipId);
  if (!clip) return { ok: false, reason: 'clip_not_found', message: `Không có clip procedural "${clipId}" trong thư viện 81 clip.` };
  const layer = {
    id: `layer_${Date.now()}_${S.layers.length + 1}`,
    clipId: clip.id, name: clip.name, kind: clip.kind, duration: clip.duration,
    weight: opts.weight != null ? Math.max(0, Math.min(1, opts.weight)) : 1,
    loop: opts.loop !== false, speed: opts.speed || 1,
    crossfadeSec: opts.crossfadeSec != null ? opts.crossfadeSec : 0.25,
    enabled: opts.enabled !== false,
  };
  S.layers.push(layer);
  return { ok: true, layer, layers: S.layers.length };
}
export function listLayers() {
  return S.layers.map((l) => ({ ...l }));
}
export function setLayerWeight(layerId, weight) {
  const l = S.layers.find((x) => x.id === layerId);
  if (!l) return { ok: false, reason: 'layer_not_found', message: `Không có layer ${layerId}.` };
  l.weight = Math.max(0, Math.min(1, Number(weight) || 0));
  return { ok: true, layer: { ...l } };
}
export function removeLayer(layerId) {
  const i = S.layers.findIndex((x) => x.id === layerId);
  if (i < 0) return { ok: false, reason: 'layer_not_found', message: `Không có layer ${layerId}.` };
  S.layers.splice(i, 1);
  return { ok: true, layers: S.layers.length };
}
// Phát các layer đã bật lên mixer của host (mỗi layer 1 action, weight riêng).
export async function playLayers(opts = {}) {
  const mixer = hostMixer();
  if (!mixer) return { ok: false, reason: 'no_mixer', message: 'Chưa có mixer từ MeshyUltra — nạp model rồi phát clip trước.' };
  const active = S.layers.filter((l) => l.enabled);
  if (!active.length) return { ok: false, reason: 'no_layers', message: 'Chưa có layer nào bật — tạo layer từ clip trong thư viện trước.' };
  const results = [];
  for (const l of active) {
    const sel = selectClip(l.clipId);
    if (!sel.ok) { results.push({ layer: l.id, ok: false, reason: sel.reason }); continue; }
    // Weight layer áp THẬT qua action.setEffectiveWeight (playProceduralClip
    // đã set weight từ 2026-12-07) + crossfade theo crossfadeSec của layer.
    const r = await playProceduralClip(sel.clip, { speed: l.speed, loop: l.loop, weight: l.weight, blendSec: l.crossfadeSec });
    results.push({ layer: l.id, clip: l.clipId, ...r, weight: l.weight, weightApplied: r.ok === true && typeof r.weight === 'number' ? r.weight : null, note: r.ok ? `Weight ${l.weight} đã áp qua action.setEffectiveWeight; crossfade ${r.blendSec}s.` : (r.reason || '') });
  }
  return { ok: results.some((r) => r.ok), results, note: 'Crossfade giữa 2 clip: dùng transitionTo(state, {blendSec}) của state machine (fade 0.25s mặc định) hoặc crossfadeClips() bên dưới.' };
}
// Crossfade thật giữa 2 clip THREE trên mixer (fadeOut/fadeIn theo blendSec).
export function crossfadeClips(mixerArg, fromAction, toAction, blendSec = 0.25) {
  if (!fromAction || !toAction) return { ok: false, reason: 'missing_action', message: 'Cần cả 2 action (from/to) để crossfade.' };
  const b = Math.max(0, Math.min(2, Number(blendSec) || 0.25));
  try {
    fromAction.fadeOut(b);
    toAction.reset().fadeIn(b).play();
    return { ok: true, blendSec: b, note: `Crossfade ${b}s: action cũ fadeOut, action mới fadeIn rồi play.` };
  } catch (e) {
    return { ok: false, reason: 'crossfade_error', message: `Crossfade lỗi: ${e?.message || e}` };
  }
}
// Root motion: clip có di chuyển root thật không? Đo từ track hips position.
export function analyzeRootMotion(clip) {
  if (!clip || !Array.isArray(clip.tracks)) return { ok: false, reason: 'no_clip', message: 'Cần 1 clip (THREE.AnimationClip hoặc procedural) để đo root motion.' };
  const hipsPos = clip.tracks.find((t) => /hips\.position$/i.test(t.name || '') || (t.bone === 'hips' && t.unit === 'm'));
  if (!hipsPos) {
    return { ok: true, hasRootMotion: false, note: 'Clip không có track hips position — phát tại chỗ (in-place), nhân vật không di chuyển. Muốn di chuyển thật thì cần clip có track hips dịch chuyển.' };
  }
  const vals = Array.from(hipsPos.values || []);
  const xs = [], ys = [], zs = [];
  for (let i = 0; i + 2 < vals.length; i += 3) { xs.push(vals[i]); ys.push(vals[i + 1]); zs.push(vals[i + 2]); }
  const range = (a) => (a.length ? Math.max(...a) - Math.min(...a) : 0);
  const dx = range(xs), dy = range(ys), dz = range(zs);
  return {
    ok: true, hasRootMotion: dx > 0.01 || dz > 0.01,
    moveX: +dx.toFixed(3), moveY: +dy.toFixed(3), moveZ: +dz.toFixed(3),
    note: dx > 0.01 || dz > 0.01
      ? `Clip có root motion thật: hips dịch chuyển ngang ${(Math.max(dx, dz)).toFixed(2)} m trong clip.`
      : 'Hips chỉ nhún dọc (bob) — clip phát tại chỗ, không di chuyển ngang.',
  };
}

// Foot lock: khoá chân đang tiếp đất — đo trượt thật bằng mixer sampling rồi
// chỉnh track hips position để triệt trượt. Trả clip THREE mới + số đo trước/sau.
export async function applyFootLock(clipArg, opts = {}) {
  const THREE = S.THREE;
  const mixer = hostMixer();
  const scene = hostScene();
  if (!THREE) return { ok: false, reason: 'no_three', message: 'Cần THREE (init({THREE})) để dựng clip mới sau foot lock.' };
  if (!mixer || !scene) return { ok: false, reason: 'no_mixer', message: 'Cần scene + mixer từ MeshyUltra (nạp model, phát clip) để đo chân.' };
  const clip = clipArg || (hostClips()[0] || null);
  if (!clip) return { ok: false, reason: 'no_clip', message: 'Chưa có clip nào để foot lock.' };
  const fps = opts.fps || 30;
  const contactY = opts.contactY != null ? opts.contactY : 0.03; // chân tiếp đất khi y < 3 cm
  const frames = Math.max(2, Math.round(clip.duration * fps));
  // Tìm xương bàn chân + hips trong scene. Tên xương trong scene đã bị
  // GLTFLoader lược dấu ':' (vd 'mixamorig:LeftFoot' -> 'mixamorigLeftFoot')
  // nên so sánh sau chuẩn hóa normalizeBvhBoneName, không so tên thô.
  const findBone = (names) => {
    let found = null;
    const want = new Set((names || []).map((n) => normalizeBvhBoneName(n)));
    scene.traverse((o) => { if (!found && o && o.isBone && want.has(normalizeBvhBoneName(o.name))) found = o; });
    return found;
  };
  const footL = findBone(['mixamorig:LeftFoot', 'LeftFoot']);
  const footR = findBone(['mixamorig:RightFoot', 'RightFoot']);
  const hips = findBone(['mixamorig:Hips', 'Hips']);
  if (!footL || !footR || !hips) {
    return { ok: false, reason: 'no_bones', message: 'Không tìm thấy xương bàn chân / hips (LeftFoot/RightFoot/Hips) trong model — chưa foot lock được.' };
  }
  const worldPos = (bone) => {
    const e = bone.matrixWorld?.elements;
    return e ? [e[12], e[13], e[14]] : null;
  };
  // Dừng action hiện tại, phát clip cần đo rồi sample từng frame.
  let prevAction = null;
  try { mixer.stopAllAction(); } catch (e) { /* mixer rỗng */ }
  const action = mixer.clipAction(clip);
  action.reset().play();
  action.paused = false;
  const samples = []; // {t, footL:[x,y,z], footR, hips:[x,y,z]}
  for (let f = 0; f <= frames; f++) {
    const t = (f / frames) * clip.duration;
    try { mixer.setTime(t); } catch (e) { break; }
    scene.updateMatrixWorld(true);
    samples.push({ t, footL: worldPos(footL), footR: worldPos(footR), hips: worldPos(hips) });
  }
  // Đo trượt trước khi sửa: chân tiếp đất mà dịch ngang giữa 2 frame.
  let maxSlideBefore = 0, slideFrames = 0;
  for (let i = 1; i < samples.length; i++) {
    for (const key of ['footL', 'footR']) {
      const a = samples[i - 1][key], b = samples[i][key];
      if (!a || !b) continue;
      if (a[1] < contactY && b[1] < contactY) {
        const s = Math.hypot(b[0] - a[0], b[2] - a[2]);
        if (s > maxSlideBefore) maxSlideBefore = s;
        if (s > REPAIR_THRESHOLDS.slidePerFrameM) slideFrames++;
      }
    }
  }
  // Khoá: với mỗi frame, nếu 1 chân tiếp đất thì giữ chân đó cố định bằng cách
  // dịch ngược hips (x/z) theo độ trượt của chân đó so với frame tiếp đất gần nhất.
  const hipsTrack = (clip.tracks || []).find((t) => /hips\.position$/i.test(t.name || ''));
  const offsets = []; // {t, dx, dz} áp vào hips
  const anchor = { footL: null, footR: null }; // vị trí chân lúc bắt đầu tiếp đất
  const locked = { footL: 0, footR: 0 };
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    let dx = 0, dz = 0, used = null;
    for (const key of ['footL', 'footR']) {
      const p = s[key];
      if (!p) continue;
      if (p[1] < contactY) {
        if (!anchor[key]) anchor[key] = [p[0], p[2]];
        else { dx = anchor[key][0] - p[0]; dz = anchor[key][1] - p[2]; used = key; locked[key]++; }
      } else anchor[key] = null;
    }
    offsets.push({ t: s.t, dx, dz, used });
  }
  // Dựng clip mới: copy track cũ, cộng offset vào track hips position (hoặc
  // tạo track hips position mới nếu clip chưa có).
  const newTracks = [];
  for (const t of clip.tracks || []) {
    if (/\.quaternion$/.test(t.name)) newTracks.push(new THREE.QuaternionKeyframeTrack(t.name, Array.from(t.times), Array.from(t.values)));
    else if (/\.position$/.test(t.name)) newTracks.push(new THREE.VectorKeyframeTrack(t.name, Array.from(t.times), Array.from(t.values)));
    else if (/\.scale$/.test(t.name)) newTracks.push(new THREE.VectorKeyframeTrack(t.name, Array.from(t.times), Array.from(t.values)));
  }
  let hipsTrackNew = newTracks.find((t) => /hips\.position$/i.test(t.name));
  if (!hipsTrackNew) {
    // Không có track hips: tạo track đứng yên tại vị trí hips lúc nghỉ.
    const rest = hips.position ? [hips.position.x, hips.position.y, hips.position.z] : [0, 0, 0];
    const times = samples.map((s) => s.t);
    const values = [];
    for (const o of offsets) values.push(rest[0] + o.dx, rest[1], rest[2] + o.dz);
    hipsTrackNew = new THREE.VectorKeyframeTrack('mixamorig:Hips.position', times, values);
    newTracks.push(hipsTrackNew);
  } else {
    // Cộng offset vào từng key của track hips (nội suy offset theo thời gian).
    const times = Array.from(hipsTrackNew.times);
    const values = Array.from(hipsTrackNew.values);
    const sampleOffset = (t) => {
      if (t <= offsets[0].t) return offsets[0];
      if (t >= offsets[offsets.length - 1].t) return offsets[offsets.length - 1];
      let i = 0;
      while (i < offsets.length - 2 && offsets[i + 1].t < t) i++;
      const a = offsets[i], b = offsets[i + 1];
      const u = (t - a.t) / (b.t - a.t || 1);
      return { dx: a.dx + (b.dx - a.dx) * u, dz: a.dz + (b.dz - a.dz) * u };
    };
    for (let k = 0; k < times.length; k++) {
      const o = sampleOffset(times[k]);
      values[k * 3] += o.dx;
      values[k * 3 + 2] += o.dz;
    }
    hipsTrackNew.values = new Float32Array(values);
  }
  const newClip = new THREE.AnimationClip(`${clip.name}_footlock`, clip.duration, newTracks);
  // Đo lại sau khi sửa: phát clip mới, sample lại, tính trượt còn lại.
  try { mixer.stopAllAction(); } catch (e) { /* noop */ }
  const action2 = mixer.clipAction(newClip);
  action2.reset().play();
  let maxSlideAfter = 0;
  let prev = null;
  for (let f = 0; f <= frames; f++) {
    const t = (f / frames) * clip.duration;
    try { mixer.setTime(t); } catch (e) { break; }
    scene.updateMatrixWorld(true);
    const cur = { footL: worldPos(footL), footR: worldPos(footR) };
    if (prev) {
      for (const key of ['footL', 'footR']) {
        const a = prev[key], b = cur[key];
        if (!a || !b) continue;
        if (a[1] < contactY && b[1] < contactY) {
          const s = Math.hypot(b[0] - a[0], b[2] - a[2]);
          if (s > maxSlideAfter) maxSlideAfter = s;
        }
      }
    }
    prev = cur;
  }
  try { mixer.stopAllAction(); } catch (e) { /* noop */ }
  return {
    ok: true, clip: newClip, clipName: newClip.name,
    frames: frames + 1, fps, contactY,
    framesLocked: locked,
    maxSlideBeforeM: +maxSlideBefore.toFixed(4),
    slideFramesBefore: slideFrames,
    maxSlideAfterM: +maxSlideAfter.toFixed(4),
    slideReducedPct: maxSlideBefore > 0 ? +((100 * (maxSlideBefore - maxSlideAfter) / maxSlideBefore).toFixed(1)) : 0,
    note: hipsTrack
      ? 'Đã chỉnh track hips position có sẵn để triệt trượt chân tiếp đất.'
      : 'Clip gốc không có track hips position — đã tạo track mới từ vị trí hips lúc nghỉ + offset foot lock.',
  };
}

// --- Import BVH: parse text thật → THREE.AnimationClip phát lên model đã rig.
// --- Import BVH: parse text thật → THREE.AnimationClip phát lên model đã rig.
// Chuẩn hóa tên xương theo scene thật: BVH dùng tên 'mixamorig:Hips'
// (có dấu ':') trong khi GLB case lược dấu thành 'mixamorigHips' — không
// resolve thì track không bind, clip "phát" mà nhân vật đứng yên
// (đo 2026-12-07). Đổi đơn vị cm→m cho track position khi phát hiện BVH
// dùng cm (Hips y ~60 cm): không đổi thì nhân vật bay lên y≈60 m.
function normalizeBvhBoneName(name) {
  return String(name || '').replace(/\s/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
}
function resolveBvhBoneName(scene, name) {
  if (!scene || typeof scene.traverse !== 'function') return name;
  const norm = normalizeBvhBoneName(name);
  let found = null;
  scene.traverse((o) => {
    if (!found && o && o.name && normalizeBvhBoneName(o.name) === norm) found = o.name;
  });
  return found || name;
}
export function importBvhText(text, fileName = 'motion.bvh') {
  const { parsed, fuzzy, notes } = parseBVH(text, fileName);
  const anim = parsed.animations[0];
  return {
    ok: true, fileName: parsed.fileName, name: anim.name, duration: +anim.duration.toFixed(3),
    tracks: anim.tracks.length, sourceBones: parsed.sourceBones,
    fuzzy, notes,
    parsed,
    note: 'BVH không có mesh — clip phát trên nhân vật đã rig sẵn trong trang. Tên xương BVH map sang vai trò qua fuzzyBoneToRole (exact trước, fuzzy sau).',
  };
}
export function bvhToThreeClip(parsed, opts = {}) {
  const THREE = S.THREE;
  if (!THREE) return { ok: false, reason: 'no_three', message: 'Cần THREE (init({THREE})) để dựng THREE.AnimationClip từ BVH.' };
  const anim = parsed?.animations?.[0];
  if (!anim) return { ok: false, reason: 'no_anim', message: 'Dữ liệu BVH đã parse không có animation nào.' };
  const nameMap = opts.nameMap || null; // {bvhBoneName: threeBoneName}
  const scene = opts.scene || hostScene();
  // Phát hiện đơn vị cm: track position của root (Hips) có |y| lớn nhất
  // > 5 m thì chắc chắn là cm (người thật Hips y < 2 m) → ×0,01.
  let posScale = 1;
  let posUnit = 'm';
  const rootPosTrack = (anim.tracks || []).find((t) => t.name.endsWith('.position'));
  if (rootPosTrack && Array.isArray(rootPosTrack.values)) {
    let maxAbsY = 0;
    for (let i = 1; i < rootPosTrack.values.length; i += 3) {
      const a = Math.abs(rootPosTrack.values[i]);
      if (a > maxAbsY) maxAbsY = a;
    }
    if (maxAbsY > 5) { posScale = 0.01; posUnit = 'cm'; }
  }
  const tracks = [];
  const unresolved = [];
  const colonNames = [];
  for (const t of anim.tracks) {
    const dot = t.name.lastIndexOf('.');
    const bone = t.name.slice(0, dot), prop = t.name.slice(dot + 1);
    const mapped = nameMap?.[bone] || resolveBvhBoneName(scene, bone);
    // Chỉ báo unresolved / colon khi xương CÓ trong scene để đối chiếu:
    // xương BVH không có trong scene giả/thật thì giữ tên gốc (unresolved),
    // không tính là colon (vì chưa resolve được vào xương nào).
    let foundInScene = false;
    if (scene) scene.traverse((o) => { if (o && o.name === mapped) foundInScene = true; });
    if (scene && !foundInScene) unresolved.push(bone);
    // Tên xương có ':' KHÔNG BAO GIỜ bind được trong three.js r160
    // (PropertyBinding.parseTrackName coi ':' là dấu phân tách thư mục).
    if (foundInScene && mapped.includes(':')) colonNames.push(mapped);
    const trackName = `${mapped}.${prop}`;
    if (prop === 'quaternion') tracks.push(new THREE.QuaternionKeyframeTrack(trackName, t.times, t.values));
    else if (prop === 'position') {
      const values = posScale === 1 ? t.values : Float32Array.from(t.values, (v) => v * posScale);
      tracks.push(new THREE.VectorKeyframeTrack(trackName, t.times, values));
    }
  }
  if (!tracks.length) return { ok: false, reason: 'no_tracks', message: 'BVH không có track nào dựng được.' };
  const clip = new THREE.AnimationClip(anim.name, anim.duration, tracks);
  return { ok: true, clip, tracks: tracks.length, duration: anim.duration, posUnit, posScale, unresolvedBones: unresolved, colonNames: [...new Set(colonNames)] };
}
export async function importHoathuongBvh(clipName) {
  const file = HOATHUONG_BVH_FILES.find((f) => f.replace(/\.bvh$/i, '') === clipName) || `${clipName}.bvh`;
  const url = HOATHUONG_BVH_BASE + file;
  if (typeof fetch === 'undefined') return { ok: false, reason: 'no_fetch', message: 'Không có fetch — mở trang trong trình duyệt để tải BVH case.' };
  try {
    const res = await fetch(url);
    if (!res.ok) return { ok: false, reason: 'fetch_error', message: `Không tải được ${url} (HTTP ${res.status}).` };
    const text = await res.text();
    return { ...importBvhText(text, file), url };
  } catch (e) {
    return { ok: false, reason: 'fetch_error', message: `Không tải được ${url}: ${e?.message || e}` };
  }
}
export async function playBvhClip(parsed, opts = {}) {
  const built = bvhToThreeClip(parsed, opts);
  if (!built.ok) return built;
  const mixer = hostMixer();
  if (!mixer) return { ok: false, reason: 'no_mixer', message: 'Chưa có mixer — nạp model rồi phát clip.' };
  const action = mixer.clipAction(built.clip);
  action.reset().play();
  return { ok: true, clip: built.clip.name, duration: built.duration, tracks: built.tracks };
}

// ---------------------------------------------------------------------------
// 4. EXPORT — GLB round-trip validation thật (đếm node/clip/texture/verts),
//    BVH thật; FBX/USDZ ghi rõ KHÔNG xuất trực tiếp (xem meshy-engine-fbx.js).
// ---------------------------------------------------------------------------
export async function exportGlbValidated(opts = {}) {
  const sc = needScene('xuất GLB');
  if (!sc.ok) return sc;
  const ex = needExporter('xuất GLB');
  if (!ex.ok) return ex;
  const scene = sc.scene;
  const clips = opts.clips || hostClips();
  const filename = opts.filename || 'meshy-ultra-character.glb';
  const original = countOriginal({ scene, clips });
  // Đếm verts gốc để so sau round-trip.
  let vertsBefore = 0;
  scene.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) vertsBefore += o.geometry.attributes.position.count;
  });
  const res = await exportGlb({ scene, clips, exporter: new S.GLTFExporter(), filename });
  if (!res.ok) return res;
  if (!S.GLTFLoader) {
    return { ...res, validated: false, validationNote: 'GLTFLoader chưa tiêm (init({GLTFLoader})) — đã xuất GLB nhưng CHƯA kiểm round-trip, không bịa kết quả PASS.' };
  }
  const rt = await validateExportedGlb({ blob: res.blob, originalCounts: original, loader: new S.GLTFLoader() });
  if (!rt.ok) return { ...res, validated: false, validationNote: rt.message };
  // So thêm verts + thời lượng từng clip sau khi parse lại.
  let vertsAfter = 0, clipDurationsAfter = [];
  try {
    const buf = await res.blob.arrayBuffer();
    const gltf = await new S.GLTFLoader().parseAsync(buf, '');
    gltf.scene.traverse((o) => {
      if ((o.isMesh || o.isSkinnedMesh) && o.geometry?.attributes?.position) vertsAfter += o.geometry.attributes.position.count;
    });
    clipDurationsAfter = (gltf.animations || []).map((c) => ({ name: c.name, duration: +c.duration.toFixed(3) }));
  } catch (e) { /* đếm verts sau lỗi — báo trong validation */ }
  const clipDurationsBefore = clips.map((c) => ({ name: c.name, duration: +c.duration.toFixed(3) }));
  const durationDiffs = clipDurationsBefore.map((b) => {
    const a = clipDurationsAfter.find((x) => x.name === b.name);
    return { name: b.name, before: b.duration, after: a ? a.duration : null, diff: a ? +(a.duration - b.duration).toFixed(3) : null };
  });
  const pass = rt.pass && vertsBefore === vertsAfter && durationDiffs.every((d) => d.diff === 0 || (d.diff != null && Math.abs(d.diff) < 0.001));
  const out = {
    ...res, validated: true, pass, validation: rt.validation,
    original: rt.original, reparsed: rt.reparsed,
    vertsBefore, vertsAfter, vertsMatch: vertsBefore === vertsAfter,
    clipDurationsBefore, clipDurationsAfter, durationDiffs,
    fbxUsdzNote: FBX_USDZ_NOTE,
  };
  S.lastExport = out;
  return out;
}
export function exportBvhClip(procClip, roleBoneMap, joints, opts = {}) {
  try {
    const sampled = procClipToBVHFrames(procClip, roleBoneMap, joints);
    const bvh = buildBVH(joints, sampled, opts);
    return { ok: true, ...bvh, note: 'BVH text thật (Zrotation Xrotation Yrotation, Euler ZXY đã convert từ XYZ — xem js/bvh-export.js). Đơn vị mặc định mét; opts.unit="cm" nhân ×100.' };
  } catch (e) {
    return { ok: false, reason: 'bvh_error', message: `Xuất BVH lỗi: ${e?.message || e}` };
  }
}
export async function exportHoathuongBvhFiles(opts = {}) {
  return downloadHoathuongBvh(opts);
}
export function fbxUsdzInfo() {
  return {
    fbx: false, usdz: false,
    note: FBX_USDZ_NOTE,
    fbxRealModule: 'js/meshy-engine-fbx.js — port writer FBX nhị phân 7400 đã kiểm chứng (~/workspace/Bvh): xuất FBX thật trong trình duyệt, có verify-back.',
    bvhNote: BVH_UNSUPPORTED_MESSAGE,
  };
}

// ---------------------------------------------------------------------------
// 5. QA — bản con RigClaude trong trình duyệt (đo thật, không bịa tỉ lệ pass).
//    Bộ đầy đủ: Python ~/workspace/Blender/scripts/rigclaude.py — 718 luật đóng
//    băng / 43 nhóm (Studio64: 730 luật). Bản con đo được 1 tập check trên
//    model/clip đang nạp, map vào 5 nhóm legacy S/G/R/A/P (+ P weight) và tính
//    điểm legacy theo đúng trọng số rc_hoathuong.json (S .09 / G .09 / R .09 /
//    A .10 / P .04 — chuẩn hoá lại trên 5 nhóm). Điểm "đầy đủ" ở đây = điểm
//    trên các check ĐO ĐƯỢC, ghi rõ coverage; KHÔNG claim bằng điểm 718 luật.
// ---------------------------------------------------------------------------
export const QA_GROUPS = Object.freeze({
  S: { label: 'Structure (cấu trúc xương)', weight: 0.09 },
  G: { label: 'Geometry (lưới)', weight: 0.09 },
  R: { label: 'Rest pose (tư thế nghỉ)', weight: 0.09 },
  A: { label: 'Animation (chuyển động)', weight: 0.10 },
  P: { label: 'Physics/Weights (skin weight)', weight: 0.04 },
});
export const QA_FULL_RULES = 718; // bộ đóng băng (RigClaude); Studio64: 730 luật
export const QA_FULL_GROUPS = 43;

function qaCheck(id, group, label, status, value, detail) {
  return { id, group, label, status, value: value ?? null, detail: detail || '' }; // status: PASS | WARN | FAIL | SKIP
}
function angleBetween(a, b, c) {
  // Góc tại b giữa 2 đoạn ba–bc (độ). a,b,c: [x,y,z].
  const v1 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const v2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const l1 = Math.hypot(...v1), l2 = Math.hypot(...v2);
  if (l1 < 1e-9 || l2 < 1e-9) return null;
  const cos = Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]) / (l1 * l2)));
  return Math.acos(cos) * 180 / Math.PI;
}

export async function runQaSubset(opts = {}) {
  const sc = needScene('chạy QA');
  if (!sc.ok) return sc;
  const scene = sc.scene;
  const mixer = hostMixer();
  const clips = opts.clips || hostClips();
  const clipName = opts.clipName || (clips[0]?.name ?? null);
  const fps = opts.fps || 30;
  const measured = measureModel(scene);
  const checks = [];
  const boneByName = {};
  scene.traverse((o) => { if (o && o.isBone && o.name) boneByName[o.name] = o; });
  const boneWorld = (name) => {
    const b = boneByName[name];
    if (!b?.matrixWorld?.elements) return null;
    const e = b.matrixWorld.elements;
    return [e[12], e[13], e[14]];
  };
  scene.updateMatrixWorld(true);

  // ---- S: Structure ----
  checks.push(qaCheck('S-bones-present', 'S', 'Có xương trong model', measured.bones > 0 ? 'PASS' : 'FAIL', measured.bones, `${measured.bones} xương đo được.`));
  const requiredRoles = Object.values(MIXAMO_ROLE_NAMES);
  const missingRoles = requiredRoles.filter((n) => !boneByName[n]);
  checks.push(qaCheck('S-mixamo-roles', 'S', 'Đủ 21 vai trò Mixamo', missingRoles.length === 0 ? 'PASS' : (missingRoles.length <= 4 ? 'WARN' : 'FAIL'), `${requiredRoles.length - missingRoles.length}/${requiredRoles.length}`, missingRoles.length ? `Thiếu: ${missingRoles.join(', ')}` : 'Đủ 21 vai trò (Hips/Spine/Chest/Neck/Head + tay/chân 2 bên).'));
  const nameCounts = {};
  for (const n of measured.boneNames) nameCounts[n] = (nameCounts[n] || 0) + 1;
  const dupes = Object.entries(nameCounts).filter(([, c]) => c > 1).map(([n]) => n);
  checks.push(qaCheck('S-dup-names', 'S', 'Tên xương không trùng', dupes.length === 0 ? 'PASS' : 'FAIL', dupes.length, dupes.length ? `Trùng: ${dupes.join(', ')}` : 'Không có tên trùng.'));
  let maxDepth = 0;
  scene.traverse((o) => {
    if (!o || !o.isBone) return;
    let d = 0, p = o.parent;
    while (p && !p.isScene) { d++; p = p.parent; if (d > 64) break; }
    if (d > maxDepth) maxDepth = d;
  });
  checks.push(qaCheck('S-depth', 'S', 'Độ sâu hierarchy xương ≤ 12', maxDepth <= 12 ? 'PASS' : 'WARN', maxDepth, `Sâu nhất ${maxDepth} cấp (tính từ root scene).`));

  // ---- G: Geometry ----
  checks.push(qaCheck('G-verts', 'G', 'Có đỉnh lưới', measured.verts > 0 ? 'PASS' : 'FAIL', measured.verts, `${measured.verts.toLocaleString('vi-VN')} đỉnh.`));
  checks.push(qaCheck('G-tris-limit', 'G', `Tris ≤ giới hạn cứng Meshy (${MESH_LIMITS.MAX_TRIS.toLocaleString('vi-VN')})`, measured.tris <= MESH_LIMITS.MAX_TRIS ? 'PASS' : 'FAIL', measured.tris, measured.triLimit.message));
  // Tam giác suy biến (diện tích ≈ 0) — đo thật trên index.
  let degTris = 0, trisChecked = 0;
  scene.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh) || !o.geometry?.attributes?.position) return;
    const pos = o.geometry.attributes.position.array;
    const idx = o.geometry.index ? o.geometry.index.array : null;
    const nTri = idx ? Math.floor(idx.length / 3) : Math.floor(pos.length / 9);
    for (let t = 0; t < nTri; t++) {
      const ia = idx ? idx[t * 3] : t * 3, ib = idx ? idx[t * 3 + 1] : t * 3 + 1, ic = idx ? idx[t * 3 + 2] : t * 3 + 2;
      const ax = pos[ia * 3], ay = pos[ia * 3 + 1], az = pos[ia * 3 + 2];
      const bx = pos[ib * 3], by = pos[ib * 3 + 1], bz = pos[ib * 3 + 2];
      const cx = pos[ic * 3], cy = pos[ic * 3 + 1], cz = pos[ic * 3 + 2];
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      const crx = uy * vz - uz * vy, cry = uz * vx - ux * vz, crz = ux * vy - uy * vx;
      const area2 = Math.hypot(crx, cry, crz);
      trisChecked++;
      if (area2 < 1e-12) degTris++;
    }
  });
  checks.push(qaCheck('G-degenerate', 'G', 'Tam giác suy biến (diện tích ≈ 0)', degTris === 0 ? 'PASS' : (degTris <= 10 ? 'WARN' : 'FAIL'), degTris, `${degTris} / ${trisChecked.toLocaleString('vi-VN')} tam giác suy biến.`));
  // UV + normal có mặt?
  let hasUV = false, hasNormal = false, meshCount = 0;
  scene.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh) || !o.geometry) return;
    meshCount++;
    if (o.geometry.attributes?.uv) hasUV = true;
    if (o.geometry.attributes?.normal) hasNormal = true;
  });
  checks.push(qaCheck('G-uv', 'G', 'Có UV (TEXCOORD_0)', hasUV ? 'PASS' : 'WARN', meshCount, hasUV ? 'Mesh có UV.' : 'Mesh không có UV — texture sẽ không hiển thị đúng.'));
  checks.push(qaCheck('G-normal', 'G', 'Có normal', hasNormal ? 'PASS' : 'WARN', meshCount, hasNormal ? 'Mesh có normal.' : 'Mesh không có normal — shading sẽ sai.'));
  // UV overlap — chỉ đo khi tris ≤ 50.000 (raster 256×256 trên toàn bộ tris nặng máy yếu).
  if (measured.tris <= 50000) {
    const g = firstMeshGeometry(scene);
    if (g && g.object.geometry.attributes?.uv && g.indices) {
      const uvs = Array.from(g.object.geometry.attributes.uv.array);
      const overlap = uvOverlapHeatmap(uvs, g.indices, 128, g.positions);
      checks.push(qaCheck('G-uv-overlap', 'G', 'UV overlap (theo diện tích)', overlap.overlapPct < 5 ? 'PASS' : (overlap.overlapPct < 20 ? 'WARN' : 'FAIL'), +overlap.overlapPct.toFixed(2), `Overlap ${overlap.overlapPct.toFixed(2)}% diện tích UV (${overlap.method}); mirrored parts chia sẻ UV theo thiết kế vẫn tính là overlap — xem ghi chú meshy-texture.js.`));
    } else {
      checks.push(qaCheck('G-uv-overlap', 'G', 'UV overlap', 'SKIP', null, 'Mesh đầu tiên không có UV/index để đo.'));
    }
  } else {
    checks.push(qaCheck('G-uv-overlap', 'G', 'UV overlap', 'SKIP', null, `Tris ${measured.tris.toLocaleString('vi-VN')} > 50.000 — bỏ qua để không nặng máy yếu (chạy RigClaude Python để đo đủ).`));
  }

  // ---- R: Rest pose (đo ở frame 0 — dừng action, setTime(0)) ----
  let restMeasured = false;
  if (mixer && clips.length) {
    try { mixer.stopAllAction(); mixer.setTime(0); } catch (e) { /* mixer lỗi — đo ở tư thế hiện tại */ }
    scene.updateMatrixWorld(true);
    restMeasured = true;
  }
  const hipsP = boneWorld('mixamorig:Hips'), headP = boneWorld('mixamorig:Head');
  const chestP = boneWorld('mixamorig:Spine2') || boneWorld('mixamorig:Spine');
  const footLP = boneWorld('mixamorig:LeftFoot'), footRP = boneWorld('mixamorig:RightFoot');
  const kneeLP = boneWorld('mixamorig:LeftLeg'), thighLP = boneWorld('mixamorig:LeftUpLeg');
  const kneeRP = boneWorld('mixamorig:RightLeg'), thighRP = boneWorld('mixamorig:RightUpLeg');
  const elbLP = boneWorld('mixamorig:LeftForeArm'), shLP = boneWorld('mixamorig:LeftArm');
  if (footLP && footRP) {
    const minFootY = Math.min(footLP[1], footRP[1]);
    checks.push(qaCheck('R-feet-ground', 'R', 'Bàn chân chạm đất (y ≈ 0, ±5 mm)', minFootY >= -0.005 && minFootY <= 0.05 ? 'PASS' : 'FAIL', +minFootY.toFixed(4), `Bàn chân thấp nhất y = ${minFootY.toFixed(4)} m (âm = chìm dưới đất).`));
  } else {
    checks.push(qaCheck('R-feet-ground', 'R', 'Bàn chân chạm đất', 'SKIP', null, 'Không tìm thấy xương bàn chân Mixamo.'));
  }
  if (hipsP) {
    checks.push(qaCheck('R-centered', 'R', 'Nhân vật đứng giữa gốc (|x| ≤ 2 cm)', Math.abs(hipsP[0]) <= 0.02 ? 'PASS' : 'WARN', +hipsP[0].toFixed(4), `Hips x = ${hipsP[0].toFixed(4)} m.`));
  }
  if (thighLP && kneeLP && footLP) {
    const kneeAngle = angleBetween(thighLP, kneeLP, footLP); // 180° = chân thẳng
    const bend = kneeAngle != null ? 180 - kneeAngle : null;
    checks.push(qaCheck('R-knee-rest', 'R', 'Gối lúc nghỉ gần thẳng (gập < 10°)', bend != null && bend < 10 ? 'PASS' : (bend != null && bend < 30 ? 'WARN' : 'FAIL'), bend != null ? +bend.toFixed(1) : null, bend != null ? `Gối trái gập sẵn ${bend.toFixed(1)}° (Hòa Thượng 3: 24–27° — lỗi đã biết, phải sửa trong Blender).` : 'Không đo được góc gối.'));
  }
  if (shLP && elbLP && boneWorld('mixamorig:LeftHand')) {
    const elbAngle = angleBetween(shLP, elbLP, boneWorld('mixamorig:LeftHand'));
    const bend = elbAngle != null ? 180 - elbAngle : null;
    checks.push(qaCheck('R-elbow-rest', 'R', 'Khuỷu lúc nghỉ (gập < 15°)', bend != null && bend < 15 ? 'PASS' : (bend != null && bend < 30 ? 'WARN' : 'FAIL'), bend != null ? +bend.toFixed(1) : null, bend != null ? `Khuỷu trái gập ${bend.toFixed(1)}° lúc nghỉ.` : 'Không đo được góc khuỷu.'));
  }
  if (headP && chestP && hipsP) {
    // Đầu chibi ăn vào ngực? Khoảng cách đầu → đoạn thân (hips→chest).
    const a = hipsP, b = chestP;
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ab2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
    const u = Math.min(1, Math.max(0, ((headP[0] - a[0]) * ab[0] + (headP[1] - a[1]) * ab[1] + (headP[2] - a[2]) * ab[2]) / ab2));
    const q = [a[0] + ab[0] * u, a[1] + ab[1] * u, a[2] + ab[2] * u];
    const d = Math.hypot(headP[0] - q[0], headP[1] - q[1], headP[2] - q[2]);
    checks.push(qaCheck('R-head-chest', 'R', 'Đầu không ăn vào ngực (cách trục thân > 8 cm)', d > 0.08 ? 'PASS' : 'WARN', +d.toFixed(3), `Đầu cách trục thân ${d.toFixed(3)} m (Hòa Thượng 3: đầu chibi ăn vào ngực lúc nghỉ — lỗi đã biết).`));
  }
  if (!restMeasured) {
    checks.push(qaCheck('R-note', 'R', 'Ghi chú tư thế nghỉ', 'SKIP', null, 'Không có mixer/clip để đưa về frame 0 — các số R đo ở tư thế hiện tại của model.'));
  }

  // ---- A: Animation (dùng runRepairChecks của Đội C — đo thật bằng mixer sampling) ----
  let repair = null;
  if (mixer && clipName) {
    try { repair = await runRepairChecks({ fps }); } catch (e) { repair = { ok: false, measured: false, reason: `Chạy repair check lỗi: ${e?.message || e}` }; }
  }
  if (repair?.measured) {
    for (const s of repair.summary) {
      const key = s.check.includes('sliding') ? 'A-slide' : s.check.includes('Ground') ? 'A-ground' : s.check.includes('Hand') ? 'A-hand-body' : 'A-jitter';
      checks.push(qaCheck(key, 'A', s.check, s.status, s.frames, `${s.frames} frame lỗi / ${repair.frames} frame (${s.pct}%) — tệ nhất ${s.worst}.`));
    }
    // Loop closure: frame đầu vs cuối (chỉ clip loop).
    const clip = clips.find((c) => c.name === clipName);
    if (clip && mixer) {
      try {
        mixer.stopAllAction();
        const action = mixer.clipAction(clip);
        action.reset().play();
        mixer.setTime(0); scene.updateMatrixWorld(true);
        const p0 = { footL: boneWorld('mixamorig:LeftFoot'), footR: boneWorld('mixamorig:RightFoot'), hips: boneWorld('mixamorig:Hips') };
        mixer.setTime(clip.duration); scene.updateMatrixWorld(true);
        const p1 = { footL: boneWorld('mixamorig:LeftFoot'), footR: boneWorld('mixamorig:RightFoot'), hips: boneWorld('mixamorig:Hips') };
        let maxD = 0;
        for (const k of ['footL', 'footR', 'hips']) {
          if (p0[k] && p1[k]) maxD = Math.max(maxD, Math.hypot(p1[k][0] - p0[k][0], p1[k][1] - p0[k][1], p1[k][2] - p0[k][2]));
        }
        checks.push(qaCheck('A-loop', 'A', 'Loop kín (đầu ≈ cuối, < 5 cm)', maxD < 0.05 ? 'PASS' : 'WARN', +maxD.toFixed(3), `Lệch lớn nhất đầu–cuối clip "${clipName}": ${maxD.toFixed(3)} m.`));
        mixer.stopAllAction();
      } catch (e) {
        checks.push(qaCheck('A-loop', 'A', 'Loop kín', 'SKIP', null, `Không đo được loop: ${e?.message || e}`));
      }
    }
  } else {
    checks.push(qaCheck('A-repair', 'A', 'Đo animation (slide/ground/hand/jitter)', 'SKIP', null, repair?.reason || 'Chưa có mixer/clip để đo animation — phát 1 clip rồi chạy lại QA.'));
  }

  // ---- P: Weights ----
  const w = checkWeights();
  if (w.ok) {
    checks.push(qaCheck('P-zero-weight', 'P', 'Đỉnh 0-weight = 0', w.zeroWeight === 0 ? 'PASS' : (w.zeroWeightPct < 1 ? 'WARN' : 'FAIL'), w.zeroWeight, `${w.zeroWeight} / ${w.totalVerts} đỉnh 0-weight (${w.zeroWeightPct.toFixed(2)}%).`));
    checks.push(qaCheck('P-max-influence', 'P', 'Influence tối đa / đỉnh ≤ 4', w.maxInfluence <= 4 ? 'PASS' : 'FAIL', w.maxInfluence, `Tối đa ${w.maxInfluence} influence/đỉnh (GLB chỉ lưu tối đa 4).`));
    // Tổng weight ≈ 1: đo mẫu 200 đỉnh đầu tiên của SkinnedMesh đầu tiên.
    let sumBad = 0, sumChecked = 0;
    scene.traverse((o) => {
      if (sumChecked >= 200 || !o?.isSkinnedMesh) return;
      const sw = o.geometry?.attributes?.skinWeight?.array;
      if (!sw) return;
      for (let v = 0; v < Math.min(sw.length / 4, 200 - sumChecked); v++) {
        const s = sw[v * 4] + sw[v * 4 + 1] + sw[v * 4 + 2] + sw[v * 4 + 3];
        sumChecked++;
        if (Math.abs(s - 1) > 0.01 && s > 0) sumBad++;
      }
    });
    checks.push(qaCheck('P-weight-sum', 'P', 'Tổng weight ≈ 1 (mẫu 200 đỉnh)', sumChecked === 0 ? 'SKIP' : (sumBad === 0 ? 'PASS' : 'WARN'), sumBad, sumChecked ? `${sumBad}/${sumChecked} đỉnh mẫu có tổng weight lệch > 0.01.` : 'Không đọc được skinWeight để đo.'));
  } else {
    checks.push(qaCheck('P-weights', 'P', 'Kiểm weight', 'SKIP', null, w.reason));
  }

  // ---- Tính điểm ----
  const scoreGroups = {};
  for (const g of Object.keys(QA_GROUPS)) {
    const cs = checks.filter((c) => c.group === g && c.status !== 'SKIP');
    const pts = cs.reduce((s, c) => s + (c.status === 'PASS' ? 1 : c.status === 'WARN' ? 0.5 : 0), 0);
    scoreGroups[g] = {
      ...QA_GROUPS[g],
      checks: cs.length,
      pass: cs.filter((c) => c.status === 'PASS').length,
      warn: cs.filter((c) => c.status === 'WARN').length,
      fail: cs.filter((c) => c.status === 'FAIL').length,
      score: cs.length ? +(100 * pts / cs.length).toFixed(1) : null,
    };
  }
  // Tính điểm legacy có trọng số đúng (chuẩn hoá trên nhóm đo được).
  let legacyNum = 0, legacyDen = 0;
  for (const g of Object.keys(QA_GROUPS)) {
    if (scoreGroups[g].score != null) { legacyNum += scoreGroups[g].score * QA_GROUPS[g].weight; legacyDen += QA_GROUPS[g].weight; }
  }
  const scoreLegacy = legacyDen ? +(legacyNum / legacyDen).toFixed(1) : null;
  const measuredCount = checks.filter((c) => c.status !== 'SKIP').length;
  const passCount = checks.filter((c) => c.status === 'PASS').length;
  const failCount = checks.filter((c) => c.status === 'FAIL').length;
  const warnCount = checks.filter((c) => c.status === 'WARN').length;
  const report = {
    ok: true, clip: clipName, fps,
    checks,
    counts: { total: checks.length, measured: measuredCount, pass: passCount, warn: warnCount, fail: failCount, skipped: checks.length - measuredCount },
    groupScores: scoreGroups,
    scoreLegacy,
    scoreFullSubset: scoreLegacy, // bản con chỉ đo 5 nhóm legacy → điểm "đầy đủ" = điểm legacy trên check đo được
    coverage: {
      measuredChecks: measuredCount, fullRules: QA_FULL_RULES, fullGroups: QA_FULL_GROUPS,
      note: `Bản con trình duyệt đo ${measuredCount}/${checks.length} check tự định nghĩa (map 5 nhóm legacy S/G/R/A/P). Bộ đầy đủ RigClaude có ${QA_FULL_RULES} luật / ${QA_FULL_GROUPS} nhóm — chỉ chạy bằng Python (~/workspace/Blender/scripts/rigclaude.py). Điểm trên KHÔNG thay thế điểm 718 luật.`,
    },
    recordedCase: {
      file: HOATHUONG_CASE.file, scoreLegacy: HOATHUONG_CASE.scoreLegacy, scoreNew: HOATHUONG_CASE.scoreNew,
      failsLegacy: HOATHUONG_CASE.failsLegacy, failsAll: HOATHUONG_CASE.failsAll,
      note: 'Điểm ghi lại từ rc_hoathuong.json (đo bằng Python trên file case) — dữ liệu lịch sử, KHÔNG phải đo lại trong phiên này.',
    },
    knownIssues: HOATHUONG3_KNOWN_ISSUES,
  };
  S.lastQa = report;
  return report;
}

// So điểm QA bản con với điểm ghi lại của case (nhóm S/G/R/A/P).
export function compareQaWithRecorded(qaReport) {
  const rc = HOATHUONG_CASE;
  const rows = Object.keys(QA_GROUPS).map((g) => ({
    group: g, label: QA_GROUPS[g].label,
    subset: qaReport?.groupScores?.[g]?.score ?? null,
    recorded: null, // rc_hoathuong.json chỉ lưu điểm TỔNG theo nhóm 43 nhóm, không tách S/G/R/A/P riêng — không bịa
  }));
  return {
    rows,
    note: 'rc_hoathuong.json có group_scores cho 43 nhóm (S=100, G=93, R=95, A=85, P=100) nhưng đó là điểm của bộ Python đầy đủ trên file case — không so trực tiếp với điểm bản con (tập check khác nhau). Chỉ đối chiếu được điểm legacy tổng: case 90 vs bản con ' + (qaReport?.scoreLegacy ?? 'chưa đo') + '.',
    recordedLegacy: rc.scoreLegacy, recordedNew: rc.scoreNew,
    subsetLegacy: qaReport?.scoreLegacy ?? null,
  };
}

// ---------------------------------------------------------------------------
// 6. ADAPTER MESHY API — chỉ adapter, không gọi API thật trong trang.
//    Key KHÔNG nhập ở client, KHÔNG lưu localStorage, chỉ giữ trong bộ nhớ
//    phiên khi caller tiêm bằng code (xem createApiManager). Mọi tính năng
//    cần API trả lỗi NEEDS_MESHY_API + code mẫu để chạy ngoài trình duyệt.
// ---------------------------------------------------------------------------
export function createMeshyAdapter(opts = {}) {
  const mgr = createApiManager('meshy', { apiKey: opts.apiKey || null });
  const featureStatus = (featureId) => {
    const f = FEATURE_STATUS.find((x) => x.id === featureId);
    if (!f) return { ok: false, reason: 'unknown_feature', message: `Không có tính năng "${featureId}".` };
    if (f.kind === 'local') return { ok: true, available: true, needsApi: false, feature: f, message: `${f.label} chạy local trong trình duyệt — không cần API.` };
    return {
      ok: false, available: false, needsApi: true, needsCredits: true, feature: f,
      error: 'NEEDS_MESHY_API',
      message: `${f.label} CẦN Meshy API: ${API_STATUS_DEFAULT}. Trang này không nhập API key — dùng code sinh sẵn bên dưới để chạy trên máy của bạn với key trong biến môi trường.`,
    };
  };
  const requestFeature = async (featureId, input = {}) => {
    const st = featureStatus(featureId);
    if (st.available) return { ...st, note: 'Tính năng local — gọi hàm engine tương ứng (xem FEATURE_STATUS + MeshyEngineFeatures).' };
    if (!st.feature) return st;
    // Sinh code gọi API thật (curl/Python/JS) để user chạy ngoài trình duyệt.
    let codegen = null;
    try {
      const kindMap = {
        'meshy-text-to-3d': { kind: 'text-to-3d', prompt: input.prompt || '<prompt>' },
        'meshy-image-to-3d': { kind: 'image-to-3d', imageUrl: input.imageUrl || '<image-url>' },
        'meshy-rig-api': { kind: 'rigging', modelUrl: input.modelUrl || '<glb-url>' },
        'meshy-text-to-motion': { kind: 'text-to-motion', prompt: input.prompt || '<mô tả động tác>' },
        'meshy-animate': { kind: 'animation', rigTaskId: input.rigTaskId || '<rig-task-id>' },
      };
      const cfg = kindMap[featureId];
      if (cfg) codegen = generateApiCode(cfg, input.lang || 'curl');
    } catch (e) { codegen = null; }
    const submit = await mgr.submitTask({ kind: st.feature.endpoint ? st.feature.endpoint.split('/')[2] : 'text-to-3d', ...input }).catch(() => ({ ok: false }));
    return { ...st, codegen, submitAttempt: submit, credits: st.feature.credits ?? null };
  };
  return {
    manager: mgr,
    featureStatus,
    requestFeature,
    estimateCredits: (sel) => calculateCredits(sel),
    optimizeCreditPlan: (workload, monthlyUsed) => optimizePlan(workload, monthlyUsed),
    trackMonthlyUsage: (used, extra) => trackMonthlyUsage(used, extra),
    priceItem, totalCredits,
    apiBase: MESHY_API_BASE,
    statusText: API_STATUS_DEFAULT,
    features: FEATURE_STATUS,
  };
}

// ---------------------------------------------------------------------------
// UI panel (tùy chọn, mount khi trang gọi initFeaturesPanel) + public API
// ---------------------------------------------------------------------------
const PANEL_CSS = `
.mu-feat{font:14px/1.5 system-ui,sans-serif;color:#e5e7eb;background:#111827;border:1px solid #374151;border-radius:10px;padding:14px;margin:12px 0;max-width:1100px}
.mu-feat h2{font-size:18px;margin:0 0 4px}.mu-feat h3{font-size:15px;margin:16px 0 6px;color:#fbbf24}
.mu-feat .mu-note{font-size:12px;color:#9ca3af}.mu-feat .mu-warn{font-size:12px;color:#fbbf24}.mu-feat .mu-bad{color:#f87171}.mu-feat .mu-ok{color:#4ade80}
.mu-feat button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 12px;margin:4px 4px 4px 0;cursor:pointer}
.mu-feat button:disabled{opacity:.45;cursor:default}.mu-feat button.mu-ghost{background:#374151}
.mu-feat table{border-collapse:collapse;width:100%;font-size:12.5px;margin:6px 0}
.mu-feat th,.mu-feat td{border:1px solid #374151;padding:4px 6px;text-align:left;vertical-align:top}
.mu-feat th{background:#1f2937;color:#fbbf24}
.mu-feat pre{background:#0f1216;border:1px solid #2a313c;border-radius:8px;padding:10px;overflow:auto;font-size:12px;white-space:pre-wrap}
`;
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}
export function initFeaturesPanel(mount) {
  if (typeof document === 'undefined') return { ok: false, reason: 'no_dom', message: 'Không có DOM — panel chỉ chạy trong trình duyệt.' };
  const root = typeof mount === 'string' ? document.querySelector(mount) : mount;
  if (!root) return { ok: false, reason: 'no_mount', message: 'Không tìm thấy mount point cho panel tính năng.' };
  root.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = PANEL_CSS;
  root.appendChild(style);
  root.appendChild(el('h2', null, 'Tính năng engine Meshy (Đội 3)'));
  root.appendChild(el('p', 'mu-note', 'Local chạy thật trong trình duyệt. Tính năng cần Meshy API + credit CHỈ làm adapter — nút ghi rõ "Cần Meshy API", không nhập key ở client, không giả vờ chạy. FBX thật: xem js/meshy-engine-fbx.js.'));
  const out = el('pre'); out.id = 'mu-feat-out'; out.textContent = 'Bấm 1 nút bên dưới để chạy tính năng — kết quả JSON hiện ở đây.';
  const mkBtn = (label, fn) => {
    const b = el('button', null, label);
    b.onclick = async () => {
      b.disabled = true; out.textContent = 'Đang chạy…';
      try { const r = await fn(); out.textContent = JSON.stringify(r, (k, v) => (v instanceof Blob ? `[Blob ${v.size} B]` : v), 2); }
      catch (e) { out.textContent = `Lỗi: ${e?.message || e}`; }
      b.disabled = false;
    };
    root.appendChild(b);
  };
  mkBtn('1. Optimize model (đo dung lượng trước/sau thật)', () => optimizeModel());
  mkBtn('2. Auto-rig: marker + map + weight', () => Promise.resolve(autoRig({})));
  mkBtn('3. QA RigClaude (bản con, đo thật)', () => runQaSubset({}));
  mkBtn('4. Export GLB + round-trip validation', () => exportGlbValidated({}));
  mkBtn('5. Thư viện clip (81 procedural)', () => Promise.resolve(getClipLibrary()));
  mkBtn('6. 9 clip Hòa Thượng 3', () => Promise.resolve(getHoathuongClips()));
  mkBtn('7. Foot lock IK (đo trượt chân trước/sau thật)', () => applyFootLock(null, {}));
  const apiBtn = el('button', 'mu-ghost', 'Meshy API: trạng thái tính năng (adapter — không gọi API)');
  apiBtn.onclick = () => {
    const ad = createMeshyAdapter();
    out.textContent = FEATURE_STATUS.map((f) => `${f.kind === 'local' ? 'LOCAL ' : 'API   '} ${f.label} — ${f.note}`).join('\n') + `\n\n${ad.statusText}`;
  };
  root.appendChild(apiBtn);
  root.appendChild(el('h3', null, 'Kết quả'));
  root.appendChild(out);
  return { ok: true };
}

export const MeshyEngineFeatures = {
  init, getEngineState, resolveEngineHost,
  FEATURE_STATUS, ENGINE_LIMITS,
  measureModel, measureGlbBytes, compressSceneTextures, remeshSceneGeometry,
  quatAngleDeg, slerpQuat, reduceKeys, optimizeClipTracks, optimizeModel,
  autoRig, MARKER_NAMES_VI,
  getClipLibrary, getHoathuongClips, loadHoathuongCase, textToAnimationRule,
  getTimeline, moveClipKeyframe, getGraphCurve, transitionState, getStateMachine,
  createLayer, listLayers, setLayerWeight, removeLayer, playLayers, crossfadeClips,
  analyzeRootMotion, applyFootLock,
  importBvhText, bvhToThreeClip, importHoathuongBvh, playBvhClip,
  exportGlbValidated, exportBvhClip, exportHoathuongBvhFiles, fbxUsdzInfo,
  QA_GROUPS, QA_FULL_RULES, QA_FULL_GROUPS, runQaSubset, compareQaWithRecorded,
  createMeshyAdapter, initFeaturesPanel,
  // Re-export (dùng lại, không nhân đôi) — gọi trực tiếp khi cần:
  remeshToTarget, decimatePositions, measureSilhouetteRetention,
  checkTriLimit, validateUpload, checkGroundAndOrigin, detectFacing,
  autoPlaceMarkers, validateMarkers, mirrorMarkers,
  generateSmartRig, classifyCreature, bboxOf,
  analyzeUVIslands, uvOverlapHeatmap,
  mergeClips, resampleClipFPS, scaleClipToHeight, presetBoneMap, mixamoBoneNameCheck,
  buildBVH, procClipToBVHFrames, parseBVH, fuzzyBoneToRole, bvhBoneToRole,
  HOATHUONG_CASE, HOATHUONG_BVH_FILES, FBX_USDZ_NOTE, BVH_UNSUPPORTED_MESSAGE,
  countOriginal, countGltf, validateGlbRoundTrip, exportGlb, validateExportedGlb,
  downloadBlob, buildBoneMap, computeScaleCompensation, retargetClipTracks, scoreRetarget,
  createApiManager, buildQualityReport, formatBytes,
  scanBones, checkWeights, solveTwoBoneIK, solveLimbIK, setRigType, setTemplate,
  templateBoneMap, analyzeSmartRig, clipLibraryStats, listClips, selectClip,
  textToAnimation, playProceduralClip, timelineKeyframes, moveKeyframe,
  graphCurveData, transitionTo, setBlendSec, stateMachineStatus,
  runRepairChecks, applyRepairFix,
  CREDIT_PRICES, FREE_PLAN, calculateCredits, generateApiCode,
  generateRigCode, generateAnimationCode, generateTextToMotionCode,
  priceItem, totalCredits, optimizePlan, trackMonthlyUsage,
  RIG_TYPES, SKELETON_TEMPLATES, RIG_STATES, REPAIR_THRESHOLDS,
  HOATHUONG3_KNOWN_ISSUES, HOATHUONG3_META,
};

if (typeof window !== 'undefined') window.MeshyEngineFeatures = MeshyEngineFeatures;
export default MeshyEngineFeatures;
