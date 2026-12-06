// meshy-ultra-export.js — Đội D: Export / Retarget / Verify cho trang Meshy mới.
// tools/meshy.html (Đội A) load file này CUỐI CÙNG. Nguồn model/clip/state:
//   window.MeshyUltra (Đội B) và window.MeshyUltraRig (Đội C).
// ES module. Không import 'three' ở top-level: GLTFExporter/GLTFLoader và
// THREE được tiêm vào qua init()/exportGlb() để module import được trong
// Node (test) mà không cần hook resolve. Mọi truy cập DOM đều có guard —
// file chạy được cả khi trang chưa có các nút (Đội A chưa giao meshy.html).
//
// NGUYÊN TẮC TRUNG THỰC (standing rule của repo):
// - Validation round-trip đếm THẬT node/animation/texture rồi so sánh, không
//   bịa tỉ lệ pass.
// - Quality score của retarget CHỈ tính từ số đo thật; chưa có số đo thì
//   score = null + ghi rõ lý do, không bịa điểm.
// - FBX/USDZ KHÔNG xuất được trực tiếp trong trình duyệt (giới hạn thật,
//   như trang cũ) — chỉ GLB/BVH + hướng dẫn mở GLB trong Blender.
// - API Meshy thật cần tài khoản + credit; trang này KHÔNG nhập API key.
//   Mọi submit khi chưa có key đều trả lỗi rõ ràng, không giả vờ chạy.

// ---------- Case study thật: Hòa Thượng 3 ----------
// Nguồn: ~/workspace/hoathuong3-zip-analysis/pkg/BAO_CAO.md +
// rc_hoathuong.json. KHÔNG bịa số — test/test-meshy-ultra.js đối chiếu
// từng số này với 2 file nguồn.
export const HOATHUONG_CASE = Object.freeze({
  id: 'hoathuong3',
  file: 'hoathuong_rig_anim.glb',
  sizeBytes: 1332924, // rc meta.size (BAO_CAO ghi "1,33 MB")
  verts: 4597, // rc meta.verts
  tris: 5492, // rc meta.tris
  bones: 59, // rc meta.joints (57 Mixamo + 2 ShoulderHelper)
  heightM: 1.7, // rc meta.height
  clipCount: 9, // rc meta.animations
  clips: Object.freeze([
    { name: 'Idle', durationSec: 3.2, loop: true },
    { name: 'Walk', durationSec: 1.0, loop: true },
    { name: 'Run', durationSec: 0.7, loop: true },
    { name: 'Attack', durationSec: 1.9, loop: false },
    { name: 'ThieuLam_HoQuyen_Ho', durationSec: 10, loop: false },
    { name: 'ThieuLam_HacQuyen_Hac', durationSec: 10, loop: false },
    { name: 'ThieuLam_BaoQuyen_Bao', durationSec: 10, loop: false },
    { name: 'ThieuLam_XaQuyen_Ran', durationSec: 10, loop: false },
    { name: 'ThieuLam_LongQuyen_Rong', durationSec: 10, loop: false },
  ]),
  // Điểm bộ test: score/fails/warns = 5 nhóm cũ S/G/R/A/P;
  // score_new/fails_all/warns_all = toàn bộ nhóm.
  scoreLegacy: 90,
  scoreNew: 81,
  failsLegacy: 6,
  failsAll: 51,
  warnsLegacy: 35,
  warnsAll: 91,
});

export function getHoathuongCaseStudy() {
  return HOATHUONG_CASE;
}

// 9 file BVH có sẵn của case Hòa Thượng 3. Đường dẫn tương đối tính từ
// tools/meshy.html (../assets/...) — đúng như task giao.
export const HOATHUONG_BVH_BASE = '../assets/meshy-case-hoathuong3/bvh/';
export const HOATHUONG_BVH_FILES = Object.freeze([
  'Idle.bvh',
  'Walk.bvh',
  'Run.bvh',
  'Attack.bvh',
  'ThieuLam_HoQuyen_Ho.bvh',
  'ThieuLam_HacQuyen_Hac.bvh',
  'ThieuLam_BaoQuyen_Bao.bvh',
  'ThieuLam_XaQuyen_Ran.bvh',
  'ThieuLam_LongQuyen_Rong.bvh',
]);

export function getHoathuongBvhFiles() {
  return HOATHUONG_BVH_FILES.map((f) => ({ name: f, url: HOATHUONG_BVH_BASE + f }));
}

// Model hiện tại có phải case Hòa Thượng 3 không (để mở nút BVH).
export function isHoathuongCase(modelInfo) {
  if (!modelInfo) return false;
  const hay = `${modelInfo.id || ''} ${modelInfo.name || ''} ${modelInfo.file || ''}`.toLowerCase();
  return hay.includes('hoathuong3') || hay.includes('hoathuong_3')
    || hay.includes('hoathuong_rig_anim') || hay.includes('hòa thượng 3');
}

export const BVH_UNSUPPORTED_MESSAGE =
  'Chưa hỗ trợ xuất BVH từ clip procedural trong trình duyệt — chỉ case Hòa Thượng 3 '
  + 'mới có sẵn 9 file BVH để tải. Muốn BVH cho model khác: xuất GLB rồi dùng Blender '
  + '(hoặc công cụ BVH ngoài trình duyệt) để chuyển clip sang BVH.';

// ---------- FBX / USDZ: giới hạn thật ----------
// Cập nhật 2026-12-06 (Đội 2): FBX ĐÃ xuất được trong trình duyệt qua panel
// "Xuất FBX — binary 7.4" (js/meshy-fbx-export.js, tự kiểm bằng FBXLoader).
// Chỉ còn USDZ là chưa xuất được trực tiếp — vẫn cần qua Blender.
export const FBX_USDZ_NOTE =
  'FBX xuất được trong trình duyệt — dùng panel "Xuất FBX (binary 7.4)" bên dưới '
  + '(giữ skin + skeleton, clip hiện tại / tất cả clip, tự kiểm bằng FBXLoader). '
  + 'USDZ vẫn chưa xuất trực tiếp được: từ Blender xuất USD (File → Export → USD) '
  + 'rồi đổi sang USDZ bằng công cụ của Apple, hoặc xuất USDZ trực tiếp từ Blender 4.x.';

// ---------- GLB export + validation round-trip ----------
// Đếm thật từ glTF đã parse (GLTFLoader.parse trả { scene, animations, ... }
// + gltf.parser.json). Không bịa tỉ lệ: chỉ đếm và so sánh.
export function countGltf(gltf) {
  const json = (gltf && gltf.parser && gltf.parser.json) || {};
  // Ưu tiên số node trong JSON (khớp đúng số exporter đã ghi): GLTFLoader
  // đặt các node dưới 1 Scene root mới nên đếm bằng traverse(scene) sẽ
  // thừa đúng 1 (chính Scene root đó) so với số đã xuất.
  let nodes = 0;
  if (Array.isArray(json.nodes)) {
    nodes = json.nodes.length;
  } else if (gltf && gltf.scene) {
    gltf.scene.traverse((o) => { nodes++; });
  }
  return {
    nodes,
    animations: Array.isArray(gltf?.animations) ? gltf.animations.length
      : (Array.isArray(json.animations) ? json.animations.length : 0),
    textures: Array.isArray(json.textures) ? json.textures.length : 0,
    images: Array.isArray(json.images) ? json.images.length : 0,
    meshes: Array.isArray(json.meshes) ? json.meshes.length : 0,
    skins: Array.isArray(json.skins) ? json.skins.length : 0,
  };
}

// So sánh số đếm gốc vs số đếm sau round-trip. PASS khi mọi số đếm khớp;
// bất kỳ lệch nào cũng là FAIL + liệt kê rõ từng mục lệch.
export function validateGlbRoundTrip(originalCounts, reparsedCounts) {
  const checks = [];
  for (const key of ['nodes', 'animations', 'textures', 'meshes', 'skins']) {
    const expected = originalCounts?.[key];
    const actual = reparsedCounts?.[key];
    const pass = typeof expected === 'number' && typeof actual === 'number' && expected === actual;
    checks.push({ label: key, expected: expected ?? null, actual: actual ?? null, pass });
  }
  const pass = checks.every((c) => c.pass);
  return { pass, checks };
}

// Đếm gốc từ scene + clip trước khi xuất (đếm thật, không ước lượng).
// nodes = số node GLTFExporter sẽ ghi vào JSON: exporter KHÔNG ghi chính
// Scene root làm node (chỉ ghi các con của nó — xem GLTFExporter r160
// processScene/processInput), nên trừ 1 khi export root là Scene; Group
// (vd charGroup của ultra, _modelObject của engine) thì ghi nguyên vẹn.
export function countOriginal({ scene, clips, textures = null } = {}) {
  let nodes = 0;
  if (scene && typeof scene.traverse === 'function') scene.traverse(() => { nodes++; });
  if (scene && scene.isScene && nodes > 0) nodes -= 1; // Scene root không thành node JSON
  return {
    nodes,
    animations: Array.isArray(clips) ? clips.length : 0,
    textures: textures != null ? textures
      : countSceneTextures(scene),
    meshes: countSceneMeshes(scene),
    skins: countSceneSkins(scene),
  };
}

function countSceneTextures(scene) {
  if (!scene || typeof scene.traverse !== 'function') return 0;
  const seen = new Set();
  scene.traverse((o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      for (const v of Object.values(m || {})) {
        if (v && v.isTexture) seen.add(v);
      }
    }
  });
  return seen.size;
}

function countSceneMeshes(scene) {
  if (!scene || typeof scene.traverse !== 'function') return 0;
  let n = 0;
  scene.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) n++; });
  return n;
}

function countSceneSkins(scene) {
  if (!scene || typeof scene.traverse !== 'function') return 0;
  let n = 0;
  scene.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) n++; });
  return n;
}

// Xuất GLB bằng GLTFExporter (tiêm vào — trang truyền từ importmap three).
// clips: THREE.AnimationClip[] (clip đang chọn, hoặc tất cả clip).
// Trả { ok, blob, bytes, clipCount, ms } hoặc { ok:false, reason, message }.
export async function exportGlb({ scene, clips = [], exporter, filename } = {}) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  if (!scene) return { ok: false, reason: 'no_scene', message: 'Chưa có model — nhập model trước khi xuất GLB.' };
  if (!exporter || typeof exporter.parseAsync !== 'function') {
    return { ok: false, reason: 'no_exporter', message: 'GLTFExporter chưa sẵn (trang chưa load three/addons).' };
  }
  // Guard P0 (2026-12-06): scene phải là Object3D/Scene thật (có traverse).
  // Trước đây currentModel() trả về object số liệu getState() (không có
  // .scene) rồi rơi xuống đây — GLTFExporter vẫn "xuất" được 148 B rỗng
  // (JSON gần như trống, 0 animation) mà không báo lỗi. Từ chối rõ ràng
  // thay vì cho ra file rỗng.
  if (typeof scene.traverse !== 'function') {
    return { ok: false, reason: 'no_scene', message: 'Không xuất được GLB: model lấy được không phải scene/object 3D (thiếu traverse) — tải lại model rồi thử lại.' };
  }
  try {
    const result = await exporter.parseAsync(scene, { binary: true, animations: clips });
    const blob = result instanceof Blob ? result
      : new Blob([result], { type: 'model/gltf-binary' });
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return {
      ok: true, blob, bytes: blob.size,
      clipCount: clips.length,
      clipNames: clips.map((c) => c.name || '(unnamed)'),
      filename: filename || 'meshy-ultra-character.glb',
      ms: Math.round(now - t0),
    };
  } catch (err) {
    return { ok: false, reason: 'export_error', message: `Xuất GLB lỗi: ${err?.message || err}` };
  }
}

// Round-trip: parse lại GLB vừa xuất bằng GLTFLoader (tiêm vào), đếm thật
// và so với số đếm gốc. Trả { ok, pass, original, reparsed, validation, ms }.
export async function validateExportedGlb({ blob, originalCounts, loader } = {}) {
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  if (!blob) return { ok: false, reason: 'no_blob', message: 'Chưa có GLB để kiểm — xuất GLB trước.' };
  if (!loader || typeof loader.parseAsync !== 'function') {
    return { ok: false, reason: 'no_loader', message: 'GLTFLoader chưa sẵn (trang chưa load three/addons) — không kiểm round-trip được, không bịa kết quả.' };
  }
  try {
    const buf = await blob.arrayBuffer();
    const gltf = await loader.parseAsync(buf, '');
    const reparsed = countGltf(gltf);
    const validation = validateGlbRoundTrip(originalCounts, reparsed);
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return { ok: true, pass: validation.pass, original: originalCounts, reparsed, validation, ms: Math.round(now - t0) };
  } catch (err) {
    return { ok: false, reason: 'parse_error', message: `Parse lại GLB lỗi: ${err?.message || err}` };
  }
}

// Tải 1 Blob xuống (browser). Node: trả lỗi rõ ràng thay vì giả vờ tải.
export function downloadBlob(blob, filename) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return { ok: false, reason: 'no_dom', message: 'Không có DOM — không tải file được ở Node, chỉ chạy trong trình duyệt.' };
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { ok: true, filename, bytes: blob.size };
}

// ---------- BVH export ----------
export async function downloadHoathuongBvh({ fetchFn, downloadFn } = {}) {
  const fetchImpl = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchImpl) return { ok: false, reason: 'no_fetch', message: 'Không có fetch — mở trang trong trình duyệt để tải BVH.' };
  const dl = downloadFn || ((blob, name) => downloadBlob(blob, name));
  const results = [];
  for (const f of getHoathuongBvhFiles()) {
    try {
      const res = await fetchImpl(f.url);
      if (!res.ok) { results.push({ ...f, ok: false, reason: `HTTP ${res.status}` }); continue; }
      const blob = await res.blob();
      const r = dl(blob, f.name);
      results.push({ ...f, ok: !!r.ok, bytes: blob.size });
    } catch (err) {
      results.push({ ...f, ok: false, reason: err?.message || String(err) });
    }
  }
  const okCount = results.filter((r) => r.ok).length;
  return { ok: okCount === results.length, okCount, total: results.length, results };
}

// Entry cho nút #mu-export-bvh-btn: case Hòa Thượng 3 → tải 9 file BVH có
// sẵn; model khác → thông báo rõ "chưa hỗ trợ", không bịa file.
export async function exportBvhForCurrentModel(modelInfo, opts = {}) {
  if (!isHoathuongCase(modelInfo)) {
    return { ok: false, reason: 'unsupported_model', message: BVH_UNSUPPORTED_MESSAGE };
  }
  return downloadHoathuongBvh(opts);
}

// ---------- Retarget: bone mapping + scale/limb compensation ----------
// Tên xương chuẩn theo từng hệ. Mixamo dùng prefix mixamorig: (như rc roles).
export const BONE_NAMES = Object.freeze({
  mixamo: Object.freeze({
    hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine2',
    neck: 'mixamorig:Neck', head: 'mixamorig:Head',
    shoulderL: 'mixamorig:LeftShoulder', upperArmL: 'mixamorig:LeftArm',
    lowerArmL: 'mixamorig:LeftForeArm', handL: 'mixamorig:LeftHand',
    shoulderR: 'mixamorig:RightShoulder', upperArmR: 'mixamorig:RightArm',
    lowerArmR: 'mixamorig:RightForeArm', handR: 'mixamorig:RightHand',
    upperLegL: 'mixamorig:LeftUpLeg', lowerLegL: 'mixamorig:LeftLeg',
    footL: 'mixamorig:LeftFoot', toeL: 'mixamorig:LeftToeBase',
    upperLegR: 'mixamorig:RightUpLeg', lowerLegR: 'mixamorig:RightLeg',
    footR: 'mixamorig:RightFoot', toeR: 'mixamorig:RightToeBase',
  }),
  ue5: Object.freeze({
    hips: 'pelvis', spine: 'spine_01', chest: 'spine_02',
    neck: 'neck_01', head: 'head',
    shoulderL: 'clavicle_l', upperArmL: 'upperarm_l',
    lowerArmL: 'lowerarm_l', handL: 'hand_l',
    shoulderR: 'clavicle_r', upperArmR: 'upperarm_r',
    lowerArmR: 'lowerarm_r', handR: 'hand_r',
    upperLegL: 'thigh_l', lowerLegL: 'calf_l',
    footL: 'foot_l', toeL: 'ball_l',
    upperLegR: 'thigh_r', lowerLegR: 'calf_r',
    footR: 'foot_r', toeR: 'ball_r',
  }),
  unity: Object.freeze({
    hips: 'Hips', spine: 'Spine', chest: 'Chest',
    neck: 'Neck', head: 'Head',
    shoulderL: 'LeftShoulder', upperArmL: 'LeftUpperArm',
    lowerArmL: 'LeftForearm', handL: 'LeftHand',
    shoulderR: 'RightShoulder', upperArmR: 'RightUpperArm',
    lowerArmR: 'RightForearm', handR: 'RightHand',
    upperLegL: 'LeftUpperLeg', lowerLegL: 'LeftLowerLeg',
    footL: 'LeftFoot', toeL: 'LeftToes',
    upperLegR: 'RightUpperLeg', lowerLegR: 'RightLowerLeg',
    footR: 'RightFoot', toeR: 'RightToes',
  }),
  rigify: Object.freeze({
    hips: 'hips', spine: 'spine', chest: 'chest',
    neck: 'neck', head: 'head',
    shoulderL: 'shoulder.L', upperArmL: 'upper_arm.L',
    lowerArmL: 'forearm.L', handL: 'hand.L',
    shoulderR: 'shoulder.R', upperArmR: 'upper_arm.R',
    lowerArmR: 'forearm.R', handR: 'hand.R',
    upperLegL: 'thigh.L', lowerLegL: 'shin.L',
    footL: 'foot.L', toeL: 'toe.L',
    upperLegR: 'thigh.R', lowerLegR: 'shin.R',
    footR: 'foot.R', toeR: 'toe.R',
  }),
});

export const RETARGET_TARGETS = Object.freeze(['mixamo', 'ue5', 'unity', 'rigify']);

// Map tên xương theo role giữa 2 hệ. Trả { map, unmapped } — role nào thiếu
// ở 1 bên thì vào unmapped, không đoán tên.
export function buildBoneMap(source, target) {
  const s = BONE_NAMES[source];
  const t = BONE_NAMES[target];
  if (!s || !t) {
    return { ok: false, map: {}, unmapped: [], message: `Hệ không hỗ trợ: ${source} → ${target} (chỉ có: ${RETARGET_TARGETS.join(', ')}).` };
  }
  const map = {};
  const unmapped = [];
  for (const role of Object.keys(s)) {
    if (t[role]) map[s[role]] = t[role];
    else unmapped.push(role);
  }
  return { ok: true, map, unmapped, source, target, mappedCount: Object.keys(map).length };
}

// Bù scale + chiều dài chi (đơn giản, tuyến tính): tỉ lệ chiều cao toàn thân
// + tỉ lệ từng đoạn chi nếu có số đo thật 2 bên. Thiếu số đo chi thì chỉ bù
// chiều cao và ghi rõ.
export function computeScaleCompensation({ sourceHeight, targetHeight, sourceLimbs, targetLimbs } = {}) {
  if (!(sourceHeight > 0) || !(targetHeight > 0)) {
    return { ok: false, scale: null, message: 'Thiếu chiều cao nguồn/đích (> 0) — không tính được bù scale.' };
  }
  const scale = targetHeight / sourceHeight;
  const limbs = {};
  let limbsMeasured = false;
  if (sourceLimbs && targetLimbs) {
    for (const seg of ['upperLeg', 'lowerLeg', 'upperArm', 'lowerArm']) {
      const s = sourceLimbs[seg], t = targetLimbs[seg];
      if (s > 0 && t > 0) { limbs[seg] = t / s; limbsMeasured = true; }
    }
  }
  return {
    ok: true, scale,
    limbs: limbsMeasured ? limbs : null,
    note: limbsMeasured
      ? `Bù scale toàn thân ×${scale.toFixed(3)} + bù từng đoạn chi (tỉ lệ thật từng đoạn).`
      : `Chỉ bù scale toàn thân ×${scale.toFixed(3)} — chưa có số đo chiều dài chi 2 bên nên chưa bù từng đoạn.`,
  };
}

// Đổi tên track của 1 clip theo bone map (pure, theo tên). Track nào không
// map được thì bỏ và liệt kê ở dropped — không đoán xương.
export function retargetClipTracks(clip, boneMap) {
  const map = boneMap?.map || {};
  const tracks = [];
  const dropped = [];
  for (const tr of clip?.tracks || []) {
    const node = typeof tr === 'string' ? tr.split('.')[0] : (tr.node || tr.name || '').split('.')[0];
    if (map[node]) tracks.push({ ...tr, node: map[node], from: node });
    else dropped.push(node);
  }
  return { tracks, dropped: [...new Set(dropped)], mappedCount: tracks.length };
}

// Quality score của retarget — CHỈ từ số đo thật.
// measurements: { jointAlignmentMm, footContactMm, footSlidePct?, ... }.
// Chưa có số đo → score null + lý do. Không bịa điểm.
export function scoreRetarget(measurements) {
  if (!measurements || typeof measurements !== 'object') {
    return { score: null, details: [], reason: 'Chưa có số đo thật (joint alignment, foot contact) — chưa chấm điểm retarget.' };
  }
  const details = [];
  let score = 100;
  let used = 0;
  if (typeof measurements.jointAlignmentMm === 'number') {
    used++;
    // Lệch khớp: 0 mm = 100, ≥ 50 mm = 0 (tuyến tính). Ngưỡng ghi rõ.
    const s = Math.max(0, 100 - (measurements.jointAlignmentMm / 50) * 100);
    details.push({ metric: 'jointAlignmentMm', value: measurements.jointAlignmentMm, score: +s.toFixed(1), note: 'lệch khớp trung bình (mm); 0 mm = 100, ≥50 mm = 0' });
    score = Math.min(score, s);
  }
  if (typeof measurements.footContactMm === 'number') {
    used++;
    // Chân chạm đất: 0 mm = 100, ≥ 30 mm = 0 (chìm/nổi khỏi sàn).
    const s = Math.max(0, 100 - (Math.abs(measurements.footContactMm) / 30) * 100);
    details.push({ metric: 'footContactMm', value: measurements.footContactMm, score: +s.toFixed(1), note: 'chân lệch khỏi mặt đất (mm, âm = chìm, dương = nổi); 0 mm = 100, ≥30 mm = 0' });
    score = Math.min(score, s);
  }
  if (typeof measurements.footSlidePct === 'number') {
    used++;
    const s = Math.max(0, 100 - measurements.footSlidePct * 2);
    details.push({ metric: 'footSlidePct', value: measurements.footSlidePct, score: +s.toFixed(1), note: 'trượt chân (% thời gian chạm đất); 0% = 100' });
    score = Math.min(score, s);
  }
  if (!used) {
    return { score: null, details, reason: 'Số đo đưa vào không có metric nào nhận diện được (cần jointAlignmentMm và/hoặc footContactMm).' };
  }
  return { score: +score.toFixed(1), details, reason: null };
}

// ---------- API Manager: provider adapter ----------
// Meshy API thật: base https://api.meshy.ai (xem js/meshy-codegen.js).
// Trang này KHÔNG nhập API key: adapter mặc định không có key, mọi submit
// trả lỗi rõ ràng. Key (nếu có) chỉ giữ trong bộ nhớ của adapter, không
// ghi localStorage, không render ra DOM, không gửi kèm log.
export const API_STATUS_DEFAULT =
  'Chưa kết nối — Text-to-3D/Image-to-3D Meshy thật cần tài khoản + credit, KHÔNG nhập API key vào trang này';
export const MESHY_API_BASE = 'https://api.meshy.ai';

const PROVIDER_CAPS = Object.freeze({
  meshy: Object.freeze({
    provider: 'meshy',
    baseUrl: MESHY_API_BASE,
    textTo3D: true, imageTo3D: true, rigging: true, animation: true, textToMotion: true,
    needsApiKey: true, needsCredits: true,
    endpoints: Object.freeze({
      textTo3D: '/v2/text-to-3d/tasks',
      imageTo3D: '/v2/image-to-3d/tasks',
      rigging: '/v2/rigging/tasks',
      animation: '/v2/animations/tasks',
      textToMotion: '/v2/text-to-motion/tasks',
    }),
  }),
});

export function createApiManager(provider = 'meshy', { apiKey = null } = {}) {
  const caps = PROVIDER_CAPS[provider];
  if (!caps) {
    throw new Error(`Provider không hỗ trợ: ${provider} (chỉ có: ${Object.keys(PROVIDER_CAPS).join(', ')}).`);
  }
  let key = apiKey || null; // chỉ trong bộ nhớ, không lưu trữ, không render
  const tasks = new Map();
  const noKeyError = (action) => ({
    ok: false, error: 'NO_API_KEY',
    message: `Không ${action} được: ${API_STATUS_DEFAULT}. Muốn dùng Meshy thật, chạy code sinh từ trang (curl/Python/JS) trên máy của bạn với key trong biến môi trường — không dán key vào trang này.`,
  });

  return {
    provider,
    getCapabilities() {
      return { ...caps, connected: !!key, status: key ? 'Đã có key (chỉ trong bộ nhớ phiên này)' : API_STATUS_DEFAULT };
    },
    validateInput(input) {
      if (!input || typeof input !== 'object') return { ok: false, error: 'BAD_INPUT', message: 'Input phải là object { kind, ... }.' };
      if (!['text-to-3d', 'image-to-3d', 'rigging', 'animation', 'text-to-motion'].includes(input.kind)) {
        return { ok: false, error: 'BAD_KIND', message: `kind không hỗ trợ: ${input.kind}.` };
      }
      if (input.kind === 'text-to-3d' && !input.prompt) return { ok: false, error: 'MISSING_PROMPT', message: 'Text-to-3D cần prompt.' };
      if (input.kind === 'image-to-3d' && !input.imageUrl) return { ok: false, error: 'MISSING_IMAGE', message: 'Image-to-3D cần imageUrl.' };
      if (input.kind === 'rigging' && !input.modelUrl) return { ok: false, error: 'MISSING_MODEL', message: 'Rigging cần modelUrl (GLB).' };
      if (input.kind === 'animation' && !input.rigTaskId) return { ok: false, error: 'MISSING_RIG_TASK', message: 'Animation cần rig_task_id.' };
      return { ok: true };
    },
    async submitTask(input) {
      const v = this.validateInput(input);
      if (!v.ok) return v;
      if (!key) return noKeyError('gửi task');
      // Có key (chỉ khi caller tiêm vào bằng code, không qua UI trang):
      // ghi nhận task local, KHÔNG gọi mạng thật ở đây — task thật chạy qua
      // code sinh sẵn (js/meshy-codegen.js). Trả rõ trạng thái thay vì giả vờ.
      const id = `local_${Date.now()}`;
      tasks.set(id, { id, kind: input.kind, status: 'not_submitted', detail: 'Chưa gửi lên Meshy — dùng code sinh sẵn (curl/Python/JS) để gửi task thật.' });
      return { ok: false, error: 'NOT_SUBMITTED', taskId: id, message: 'Key đã có trong bộ nhớ nhưng trang này không gọi API Meshy trực tiếp (tránh lộ key ở client). Dùng code sinh sẵn để gửi task thật.' };
    },
    async getTaskStatus(taskId) {
      if (!taskId) return { ok: false, error: 'MISSING_TASK_ID', message: 'Thiếu taskId.' };
      if (!key) return noKeyError('kiểm tra trạng thái task');
      const t = tasks.get(taskId);
      if (!t) return { ok: false, error: 'UNKNOWN_TASK', message: `Không có task ${taskId} trong phiên này.` };
      return { ok: true, taskId, status: t.status, detail: t.detail };
    },
    async getTaskResult(taskId) {
      const st = await this.getTaskStatus(taskId);
      if (!st.ok) return st;
      return { ok: false, error: 'NO_RESULT', taskId, message: 'Task chưa gửi lên Meshy nên chưa có kết quả thật.' };
    },
    async cancelTask(taskId) {
      if (!taskId) return { ok: false, error: 'MISSING_TASK_ID', message: 'Thiếu taskId.' };
      if (!key) return noKeyError('hủy task');
      if (!tasks.has(taskId)) return { ok: false, error: 'UNKNOWN_TASK', message: `Không có task ${taskId} trong phiên này.` };
      tasks.delete(taskId);
      return { ok: true, taskId, status: 'cancelled' };
    },
    async downloadAssets(taskId) {
      const r = await this.getTaskResult(taskId);
      if (!r.ok) return r;
      return { ok: false, error: 'NO_ASSETS', taskId, message: 'Chưa có asset thật để tải.' };
    },
    validateOutput(output) {
      if (!output || typeof output !== 'object') return { ok: false, error: 'BAD_OUTPUT', message: 'Output phải là object.' };
      const checks = [];
      if (output.modelUrl) checks.push({ label: 'modelUrl', pass: /^https?:\/\//.test(output.modelUrl) });
      if (output.glbBytes != null) checks.push({ label: 'glbBytes>0', pass: output.glbBytes > 0, value: output.glbBytes });
      if (output.taskStatus) checks.push({ label: 'taskStatus', pass: ['SUCCEEDED', 'FAILED', 'PENDING', 'IN_PROGRESS'].includes(output.taskStatus), value: output.taskStatus });
      return { ok: checks.length > 0 && checks.every((c) => c.pass), checks, note: checks.length ? undefined : 'Output không có trường nào kiểm được (modelUrl/glbBytes/taskStatus) — không kết luận.' };
    },
    // Chỉ dùng bằng code (không có UI nhập key trên trang). Key không lưu đâu cả.
    setApiKey(k) { key = k || null; return { ok: !!key, note: 'Key chỉ giữ trong bộ nhớ phiên này, không lưu trữ, không hiển thị.' }; },
    clearApiKey() { key = null; return { ok: true }; },
    hasApiKey() { return !!key; },
  };
}

// ---------- Quality report ----------
// Tổng hợp điểm test THẬT: số case study (rc_hoathuong.json) + các check của
// Đội C (đưa vào dạng [{id, status}] — đếm thật, không bịa tỉ lệ pass).
export function buildQualityReport({ caseStudy = HOATHUONG_CASE, teamCChecks = null } = {}) {
  const cs = {
    file: caseStudy.file,
    sizeBytes: caseStudy.sizeBytes,
    verts: caseStudy.verts,
    bones: caseStudy.bones,
    clipCount: caseStudy.clipCount,
    scoreLegacy: caseStudy.scoreLegacy,
    scoreNew: caseStudy.scoreNew,
    failsLegacy: caseStudy.failsLegacy,
    failsAll: caseStudy.failsAll,
    warnsLegacy: caseStudy.warnsLegacy,
    warnsAll: caseStudy.warnsAll,
    note: 'score/fails/warns = 5 nhóm cũ S/G/R/A/P; score_new/fails_all/warns_all = toàn bộ nhóm (theo rc_hoathuong.json).',
  };
  let teamC = null;
  if (Array.isArray(teamCChecks)) {
    const pass = teamCChecks.filter((c) => c.status === 'PASS').length;
    const fail = teamCChecks.filter((c) => c.status === 'FAIL').length;
    const warn = teamCChecks.filter((c) => c.status === 'WARN').length;
    teamC = { total: teamCChecks.length, pass, fail, warn, checks: teamCChecks };
  } else {
    teamC = { total: 0, pass: 0, fail: 0, warn: 0, note: 'Chưa có check của Đội C trong phiên này — chưa cộng vào báo cáo.' };
  }
  return { caseStudy: cs, teamC };
}

export function formatBytes(n) {
  if (!(n >= 0)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// ---------- Browser wiring (Đội A: tools/meshy.html) ----------
// Mọi getElementById đều có guard: trang chưa có nút thì bỏ qua, không crash.
export function initMeshyUltraExport({ THREE, GLTFExporter, GLTFLoader, getModel, getClips, getTeamCChecks } = {}) {
  const $ = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
  const api = createApiManager('meshy');

  const statusEl = $('mu-api-status');
  if (statusEl) statusEl.textContent = API_STATUS_DEFAULT;
  const fbxEl = $('mu-fbx-note');
  if (fbxEl) fbxEl.textContent = FBX_USDZ_NOTE;

  const reportEl = $('mu-export-report');
  const setReport = (html) => { if (reportEl) reportEl.innerHTML = html; };

  // P0-1 (sửa 2026-12-06): lấy OBJECT 3D THẬT đang giữ model, không lấy
  // object số liệu. Trước đây: `getState()` trả {loaded, fileName,
  // clipNames, boneCount, vertexCount, ...} (xem js/meshy-ultra.js
  // measureState) — KHÔNG có .scene/.model — rồi `s?.model || s` trả
  // chính object số liệu đó; nút GLB truyền nó cho GLTFExporter.parseAsync
  // và nhận về GLB rỗng 148 B (nodes gốc 0, animations 9 → 0).
  // Thứ tự: engine đang giữ model thì lấy model object của engine
  // (getModel/modelObject — CHỈ model, không lấy cả engine scene vì scene
  // chứa grid/ground/đèn, xuất GLB sẽ thừa node); không thì charGroup
  // của ultra (MeshyUltra.model); cuối cùng mới là ultra.scene.
  const currentModel = () => {
    try {
      if (typeof getModel === 'function') {
        const m = getModel();
        if (m) return m;
      }
      if (typeof window !== 'undefined') {
        const eng = window.MeshyEngine;
        if (eng) {
          if (typeof eng.getModel === 'function') {
            const m = eng.getModel();
            if (m) return m;
          }
          if (eng.modelObject) return eng.modelObject;
          if (eng.model) return eng.model;
        }
        const ultra = window.MeshyUltra;
        if (ultra) {
          if (ultra.model) return ultra.model;
          if (ultra.scene) return ultra.scene;
        }
      }
    } catch (e) { /* model chưa sẵn — các nút sẽ báo rõ */ }
    return null;
  };
  // Clip THREE thật để GLTFExporter ghi animations: engine đang giữ model
  // thì lấy clip của engine, không thì clip của ultra (getClips) / rig.
  const currentClips = () => {
    try {
      if (typeof getClips === 'function') {
        const c = getClips();
        if (c && c.length) return c;
      }
      if (typeof window !== 'undefined') {
        const eng = window.MeshyEngine;
        if (eng && eng.loaded && typeof eng.getClips === 'function') {
          const c = eng.getClips();
          if (c && c.length) return c;
        }
        if (typeof window !== 'undefined' && window.MeshyUltra && typeof window.MeshyUltra.getClips === 'function') {
          const c = window.MeshyUltra.getClips();
          if (c && c.length) return c;
        }
      }
      if (typeof window !== 'undefined' && window.MeshyUltraRig && typeof window.MeshyUltraRig.getClips === 'function') return window.MeshyUltraRig.getClips();
      if (typeof window !== 'undefined' && window.MeshyUltra && typeof window.MeshyUltra.getClips === 'function') return window.MeshyUltra.getClips();
    } catch (e) { /* clip chưa sẵn */ }
    return [];
  };

  const glbBtn = $('mu-export-glb-btn');
  if (glbBtn) glbBtn.addEventListener('click', async () => {
    const model = currentModel();
    const scene = model?.scene || model?.object || model || null;
    const clips = currentClips();
    const original = countOriginal({ scene, clips });
    const res = await exportGlb({ scene, clips, exporter: GLTFExporter ? new GLTFExporter() : null });
    if (!res.ok) { setReport(`❌ ${res.message}`); return; }
    const rt = await validateExportedGlb({ blob: res.blob, originalCounts: original, loader: GLTFLoader ? new GLTFLoader() : null });
    downloadBlob(res.blob, res.filename);
    if (!rt.ok) {
      setReport(`Đã xuất GLB: ${res.clipCount} clip, ${formatBytes(res.bytes)} — nhưng ${rt.message}`);
      return;
    }
    const rows = rt.validation.checks.map((c) =>
      `${c.pass ? '✓' : '✗'} ${c.label}: gốc ${c.expected} → parse lại ${c.actual}`).join('<br>');
    setReport(`<b class="${rt.pass ? 'mu-ok' : 'mu-bad'}">GLB round-trip: ${rt.pass ? 'PASS' : 'FAIL'}</b> — ${res.clipCount} clip, ${formatBytes(res.bytes)}, ${rt.ms} ms<br>${rows}`);
  });

  const bvhBtn = $('mu-export-bvh-btn');
  if (bvhBtn) bvhBtn.addEventListener('click', async () => {
    // isHoathuongCase cần info {id/name/file} — KHÔNG truyền object 3D
    // (Group không có tên file). Lấy tên file từ getState()/engine stats.
    let info = null;
    try {
      if (typeof window !== 'undefined' && window.MeshyUltra && typeof window.MeshyUltra.getState === 'function') {
        const st = window.MeshyUltra.getState();
        if (st && st.fileName) info = { id: st.fileName, name: st.fileName, file: st.fileName };
      }
    } catch (e) { /* chưa sẵn */ }
    if (!info) {
      try {
        if (typeof window !== 'undefined' && window.MeshyEngine && typeof window.MeshyEngine.getStats === 'function') {
          const fn = window.MeshyEngine.getStats()?.model?.fileName;
          if (fn) info = { id: fn, name: fn, file: fn };
        }
      } catch (e) { /* chưa sẵn */ }
    }
    const res = await exportBvhForCurrentModel(info);
    if (!res.ok) { setReport(`❌ ${res.message}`); return; }
    setReport(`Đã tải BVH case Hòa Thượng 3: ${res.okCount}/${res.total} file.` +
      (res.ok ? '' : `<br>Chưa tải được: ${res.results.filter((r) => !r.ok).map((r) => `${r.name} (${r.reason || '?'})`).join(', ')}`));
  });

  const qualityBtn = $('mu-quality-btn');
  if (qualityBtn) qualityBtn.addEventListener('click', () => {
    let teamC = null;
    try { teamC = typeof getTeamCChecks === 'function' ? getTeamCChecks() : null; } catch (e) { teamC = null; }
    const rep = buildQualityReport({ teamCChecks: teamC });
    const cs = rep.caseStudy;
    setReport(
      `<b>Case Hòa Thượng 3</b> (${cs.file}, ${formatBytes(cs.sizeBytes)}, ${cs.verts} verts, ${cs.bones} xương, ${cs.clipCount} clip)<br>` +
      `Điểm: legacy <b>${cs.scoreLegacy}</b> / mới <b>${cs.scoreNew}</b> · FAIL ${cs.failsLegacy} (legacy) / ${cs.failsAll} (toàn bộ) · WARN ${cs.warnsLegacy} / ${cs.warnsAll}<br>` +
      `<span class="mu-muted">${cs.note}</span><br>` +
      (rep.teamC.total
        ? `Check Đội C: ${rep.teamC.pass} PASS / ${rep.teamC.fail} FAIL / ${rep.teamC.warn} WARN trên ${rep.teamC.total} check.`
        : rep.teamC.note || ''));
  });

  return { api, exportGlb, validateExportedGlb, exportBvhForCurrentModel, buildBoneMap, computeScaleCompensation, scoreRetarget, buildQualityReport };
}

// Gắn window.MeshyUltraExport khi chạy trong trình duyệt; trang (Đội A) gọi
// initMeshyUltraExport({ THREE, GLTFExporter, GLTFLoader }) sau khi load xong.
// Không tự init ở top-level: Đội A truyền THREE từ importmap của trang.
if (typeof window !== 'undefined') {
  window.MeshyUltraExport = {
    HOATHUONG_CASE, HOATHUONG_BVH_FILES, HOATHUONG_BVH_BASE,
    API_STATUS_DEFAULT, FBX_USDZ_NOTE, BVH_UNSUPPORTED_MESSAGE, MESHY_API_BASE,
    BONE_NAMES, RETARGET_TARGETS,
    getHoathuongCaseStudy, getHoathuongBvhFiles, isHoathuongCase,
    countGltf, countOriginal, validateGlbRoundTrip,
    exportGlb, validateExportedGlb, downloadBlob,
    downloadHoathuongBvh, exportBvhForCurrentModel,
    buildBoneMap, computeScaleCompensation, retargetClipTracks, scoreRetarget,
    createApiManager, buildQualityReport, formatBytes,
    initMeshyUltraExport,
  };
}
