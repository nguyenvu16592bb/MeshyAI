// test-meshy-rigfix-items.js — Node tests cho vòng sửa 7 mục tồn
// (2026-12-07): nhân vật mẫu có xương + clip, resolve tên xương theo scene,
// hips rest-offset, BVH cm→m + registerClip, T2M giữ prompt, marker
// Symmetry/Apply, Library/Added/Download Settings, mobile CSS.
// Kiểm hàm pure + file thật trên đĩa, KHÔNG cần browser/DOM.
// Run: node test/test-meshy-rigfix-items.js   (exit 0 khi pass)
// Final summary line: "N PASS / M FAIL" (full-suite runner chỉ đếm dòng này).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import {
  normalizeBoneName, resolveBoneNameInScene, findBoneInSceneByName,
  buildThreeClipFromProcedural, PROC_BONE_MAP,
  LIB_CATEGORIES, libCategoryOf, libFilteredClips, listClips,
  clipLibraryStats,
  applyMarkerSymmetry, markerCenterX,
  applyBoneJointMarkers, snapMarkersToSurface,
  textToAnimation,
} from '../js/meshy-ultra-rig.js';
import { generateProceduralClip, getClip } from '../js/packs.js';
import { importBvhText, bvhToThreeClip, init as initFeatures } from '../js/meshy-engine-features.js';
import { toThreeClip } from '../js/meshy-engine-autogen.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = homedir();
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}

// ---------- Fake THREE (đủ cho builder clip) ----------
class FakeTrack {
  constructor(name, times, values) { this.name = name; this.times = times; this.values = values; }
}
class FakeQuat {
  constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
  setFromAxisAngle(axis, rad) {
    // quaternion quanh trục đơn vị — đủ để test builder (không cần chính xác tuyệt đối)
    const s = Math.sin(rad / 2), c = Math.cos(rad / 2);
    this.x = axis.x * s; this.y = axis.y * s; this.z = axis.z * s; this.w = c;
    return this;
  }
}
const FakeTHREE = {
  AnimationClip: class { constructor(name, duration, tracks) { this.name = name; this.duration = duration; this.tracks = tracks; } },
  QuaternionKeyframeTrack: FakeTrack,
  VectorKeyframeTrack: FakeTrack,
  Quaternion: FakeQuat,
  Vector3: class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } },
  LoopRepeat: 2201, LoopOnce: 2200,
};

// Fake scene: xương GLB đã lược dấu ':' (đúng như file HT3 thật).
function fakeScene(boneSpecs) {
  const bones = boneSpecs.map(([name, x, y, z]) => ({
    name, isBone: true, position: { x, y, z }, userData: {},
  }));
  return {
    traverse(fn) { for (const b of bones) fn(b); },
    _bones: bones,
  };
}

// ---------- 1. Resolve tên xương ----------
check('A1 normalizeBoneName bỏ dấu hai chấm', normalizeBoneName('mixamorig:Hips') === 'mixamorigHips');
check('A2 normalizeBoneName giữ tên đã lược', normalizeBoneName('mixamorigHips') === 'mixamorigHips');
{
  const scene = fakeScene([['mixamorigHips', 0, 0.64, 0], ['mixamorigLeftShoulder', -0.25, 1.38, 0]]);
  check('A3 resolveBoneNameInScene map mixamorig:Hips -> mixamorigHips', resolveBoneNameInScene(scene, 'mixamorig:Hips') === 'mixamorigHips');
  check('A4 resolveBoneNameInScene map mixamorig:LeftShoulder -> mixamorigLeftShoulder', resolveBoneNameInScene(scene, 'mixamorig:LeftShoulder') === 'mixamorigLeftShoulder');
  check('A5 resolveBoneNameInScene giữ tên gốc khi không tìm thấy', resolveBoneNameInScene(scene, 'mixamorig:LeftIndex1') === 'mixamorig:LeftIndex1');
  check('A6 findBoneInSceneByName trả đúng object', findBoneInSceneByName(scene, 'mixamorig:Hips')?.position.y === 0.64);
  check('A7 findBoneInSceneByName null khi không có', findBoneInSceneByName(scene, 'mixamorig:Head') === null);
  check('A8 resolveBoneNameInScene không scene -> giữ tên', resolveBoneNameInScene(null, 'mixamorig:Hips') === 'mixamorig:Hips');
}

// ---------- 2. buildThreeClipFromProcedural: resolve + hips rest-offset ----------
{
  const walk = generateProceduralClip(listClips().find((c) => c.id === 'basic_walk'));
  const scene = fakeScene([
    ['mixamorigHips', 0, 0.95, 0],
    ['mixamorigSpine', 0, 1.10, 0], ['mixamorigSpine2', 0, 1.26, 0],
    ['mixamorigLeftUpLeg', -0.09, 0.90, 0], ['mixamorigRightUpLeg', 0.09, 0.90, 0],
    ['mixamorigLeftLeg', -0.09, 0.45, 0], ['mixamorigRightLeg', 0.09, 0.45, 0],
    ['mixamorigLeftArm', -0.22, 1.38, 0], ['mixamorigRightArm', 0.22, 1.38, 0],
    ['mixamorigLeftForeArm', -0.39, 1.11, 0], ['mixamorigRightForeArm', 0.39, 1.11, 0],
  ]);
  const built = buildThreeClipFromProcedural(FakeTHREE, walk, scene);
  check('B1 buildThreeClipFromProcedural ok', built.ok === true, built.reason || '');
  check('B2 track xoay dùng tên scene đã resolve (không dấu hai chấm)', built.clip.tracks.every((t) => !t.name.includes(':')), built.clip.tracks.map((t) => t.name).join(' | '));
  const hipsTrack = built.clip.tracks.find((t) => t.name === 'mixamorigHips.position');
  check('B3 có track hips position tên đã resolve', !!hipsTrack);
  if (hipsTrack) {
    const ys = [];
    for (let i = 1; i < hipsTrack.values.length; i += 3) ys.push(hipsTrack.values[i]);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    check('B4 hips y = rest 0,95 + bob (không kéo về 0)', minY > 0.9 && maxY < 1.0, `y ${minY.toFixed(3)}..${maxY.toFixed(3)}`);
    check('B5 hips bob dao động thật (±0,03 m)', (maxY - minY) > 0.02, `biên độ ${(maxY - minY).toFixed(3)} m`);
  } else { check('B4 hips y = rest 0,95 + bob', false); check('B5 hips bob dao động thật', false); }
  check('B6 buildThreeClipFromProcedural unresolved rỗng khi đủ xương', built.unresolved.length === 0, built.unresolved.join(','));
  const builtNoScene = buildThreeClipFromProcedural(FakeTHREE, walk, null);
  check('B7 không scene vẫn dựng được (tên chuẩn)', builtNoScene.ok === true && builtNoScene.clip.tracks.some((t) => t.name.startsWith('mixamorig:Hips')));
  check('B8 buildThreeClipFromProcedural báo lỗi khi clip rỗng', buildThreeClipFromProcedural(FakeTHREE, null, scene).ok === false);
  check('B9 PROC_BONE_MAP đủ 15 vai trò', Object.keys(PROC_BONE_MAP).length === 15);
  // Xương có dấu ':' thì builder phải báo colonNames (track đó không bind
  // được trong three r160 — PropertyBinding coi ':' là dấu phân tách thư mục).
  const colonScene = fakeScene([['mixamorig:Hips', 0, 0.95, 0], ['mixamorig:LeftUpLeg', -0.09, 0.90, 0], ['mixamorig:RightUpLeg', 0.09, 0.90, 0], ['mixamorig:LeftLeg', -0.09, 0.45, 0], ['mixamorig:RightLeg', 0.09, 0.45, 0], ['mixamorig:LeftArm', -0.22, 1.38, 0], ['mixamorig:RightArm', 0.22, 1.38, 0], ['mixamorig:LeftForeArm', -0.39, 1.11, 0], ['mixamorig:RightForeArm', 0.39, 1.11, 0]]);
  const builtColon = buildThreeClipFromProcedural(FakeTHREE, walk, colonScene);
  check('B10 builder báo colonNames khi xương scene có dấu hai chấm', builtColon.ok === true && builtColon.colonNames.length > 0 && builtColon.colonNames.every((n) => n.includes(':')), `colonNames=${JSON.stringify(builtColon.colonNames)}`);
  check('B11 builder không báo colonNames khi tên đã lược', built.colonNames.length === 0);
}

// ---------- 3. toThreeClip (autogen) resolve + rest-offset ----------
{
  const walk = generateProceduralClip(listClips().find((c) => c.id === 'basic_walk'));
  const scene = fakeScene([
    ['mixamorigHips', 0, 0.64, 0], ['mixamorigSpine', 0, 0.75, 0], ['mixamorigSpine2', 0, 0.90, 0],
    ['mixamorigLeftUpLeg', -0.09, 0.60, 0], ['mixamorigRightUpLeg', 0.09, 0.60, 0],
    ['mixamorigLeftLeg', -0.09, 0.30, 0], ['mixamorigRightLeg', 0.09, 0.30, 0],
    ['mixamorigLeftArm', -0.22, 0.90, 0], ['mixamorigRightArm', 0.22, 0.90, 0],
    ['mixamorigLeftForeArm', -0.39, 0.70, 0], ['mixamorigRightForeArm', 0.39, 0.70, 0],
  ]);
  const built = toThreeClip(FakeTHREE, walk, { scene });
  check('C1 toThreeClip ok với scene', built.ok === true);
  check('C2 toThreeClip resolve tên xương', built.clip.tracks.every((t) => !t.name.includes(':')));
  const hipsTrack = built.clip.tracks.find((t) => t.name === 'mixamorigHips.position');
  if (hipsTrack) {
    const ys = [];
    for (let i = 1; i < hipsTrack.values.length; i += 3) ys.push(hipsTrack.values[i]);
    check('C3 toThreeClip hips y = rest 0,64 + bob', Math.min(...ys) > 0.6 && Math.max(...ys) < 0.68, `y ${Math.min(...ys).toFixed(3)}..${Math.max(...ys).toFixed(3)}`);
  } else check('C3 toThreeClip hips y = rest 0,64 + bob', false);
  const builtNoScene = toThreeClip(FakeTHREE, walk);
  check('C4 toThreeClip không scene vẫn chạy (tương thích cũ)', builtNoScene.ok === true);
  const builtColon = toThreeClip(FakeTHREE, walk, { scene: fakeScene([['mixamorig:Hips', 0, 0.64, 0], ['mixamorig:LeftUpLeg', -0.09, 0.60, 0], ['mixamorig:RightUpLeg', 0.09, 0.60, 0]]) });
  check('C5 toThreeClip báo colonNames khi xương scene có dấu hai chấm', builtColon.ok === true && builtColon.colonNames.length > 0, `colonNames=${JSON.stringify(builtColon.colonNames)}`);
}

// ---------- 4. BVH: cm→m + resolve tên + parse file HT3 thật ----------
initFeatures({ THREE: FakeTHREE });
{
  const bvhPath = path.join(HOME, 'workspace/hoathuong3-zip-analysis/pkg/bvh/Walk.bvh');
  if (fs.existsSync(bvhPath)) {
    const text = fs.readFileSync(bvhPath, 'utf8');
    const r = importBvhText(text, 'Walk.bvh');
    check('D1 importBvhText Walk HT3 ok', r.ok === true && r.tracks > 0, `${r.tracks} tracks`);
    const scene = fakeScene([
      ['mixamorigHips', 0, 0.64, 0], ['mixamorigSpine', 0, 0.75, 0],
      ['mixamorigLeftUpLeg', -0.09, 0.60, 0], ['mixamorigRightUpLeg', 0.09, 0.60, 0],
      ['mixamorigLeftLeg', -0.09, 0.30, 0], ['mixamorigRightLeg', 0.09, 0.30, 0],
    ]);
    const built = bvhToThreeClip(r.parsed, { scene });
    check('D2 bvhToThreeClip ok', built.ok === true, built.reason || '');
    check('D3 bvhToThreeClip phát hiện đơn vị cm', built.posUnit === 'cm' && built.posScale === 0.01, `unit=${built.posUnit} scale=${built.posScale}`);
    const hipsPos = built.clip.tracks.find((t) => t.name === 'mixamorigHips.position');
    // Chỉ xương có trong scene giả mới resolve được — scene giả chỉ có 6
    // xương nên các track BVH khác giữ tên gốc (và nằm trong unresolved).
    const sceneNorms = new Set(scene._bones.map((b) => normalizeBoneName(b.name)));
    const resolvedOk = built.clip.tracks.every((t) => {
      const bone = t.name.slice(0, t.name.lastIndexOf('.'));
      return !sceneNorms.has(normalizeBoneName(bone)) || !t.name.includes(':');
    });
    check('D4 track BVH resolve tên khi xương có trong scene', resolvedOk);
    if (hipsPos) {
      const ys = [];
      for (let i = 1; i < hipsPos.values.length; i += 3) ys.push(hipsPos.values[i]);
      check('D5 Hips BVH sau đổi đơn vị y ~0,6 m (không bay 60 m)', Math.min(...ys) > 0.3 && Math.max(...ys) < 1.2, `y ${Math.min(...ys).toFixed(2)}..${Math.max(...ys).toFixed(2)} m`);
    } else check('D5 Hips BVH sau đổi đơn vị y ~0,6 m', false);
    check('D6 bvhToThreeClip liệt kê xương không khớp (không giấu)', Array.isArray(built.unresolvedBones));
    check('D6b bvhToThreeClip báo colonNames rỗng khi scene tên đã lược', Array.isArray(built.colonNames) && built.colonNames.length === 0, `colonNames=${JSON.stringify(built.colonNames)}`);
  } else {
    check('D1 importBvhText Walk HT3 ok', false, 'không có file ' + bvhPath);
    check('D2 bvhToThreeClip ok', false, 'thiếu file BVH');
    check('D3 bvhToThreeClip phát hiện đơn vị cm', false, 'thiếu file BVH');
    check('D4 track BVH resolve tên', false, 'thiếu file BVH');
    check('D5 Hips BVH sau đổi đơn vị', false, 'thiếu file BVH');
    check('D6 bvhToThreeClip liệt kê xương không khớp', false, 'thiếu file BVH');
  }
  // BVH đã ở đơn vị m thì không đổi.
  const mBvh = `HIERARCHY\nROOT Hips\n{\n OFFSET 0.00 0.90 0.00\n CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation\n JOINT Spine\n {\n  OFFSET 0.00 0.15 0.00\n  CHANNELS 3 Zrotation Xrotation Yrotation\n  End Site\n  {\n   OFFSET 0.00 0.15 0.00\n  }\n }\n}\nMOTION\nFrames: 2\nFrame Time: 0.033333\n0.00 0.90 0.00 0 0 0 0 0 0\n0.01 0.91 0.00 0 5 0 0 3 0\n`;
  const rm = importBvhText(mBvh, 'meter.bvh');
  const builtM = bvhToThreeClip(rm.parsed, {});
  check('D7 BVH đơn vị m không bị đổi (scale 1)', builtM.ok === true && builtM.posUnit === 'm' && builtM.posScale === 1, `unit=${builtM.posUnit}`);
  if (builtM.ok) {
    const hp = builtM.clip.tracks.find((t) => t.name.endsWith('.position'));
    check('D8 BVH m giữ y ~0,90', !!hp && Math.abs(hp.values[1] - 0.90) < 0.001, hp ? `y=${hp.values[1]}` : 'không có track position');
  } else check('D8 BVH m giữ y ~0,90', false);
}

// ---------- 5. Nhân vật mẫu: code có xương + clip (đọc file dạng text) ----------
{
  const ultra = fs.readFileSync(path.join(ROOT, 'js/meshy-ultra.js'), 'utf8');
  check('E1 buildSampleGroup tạo THREE.Bone tên Mixamo lược dấu hai chấm', ultra.includes("new THREE.Bone()") && ultra.includes("'mixamorigHips'"));
  check('E2 mẫu có đủ 22 xương (Hips/Spine/Spine2/Neck/Head + 2 bên × 8, tên lược)', ultra.includes('mixamorigHeadTop_End') && ultra.includes('mixamorig${L}ToeBase') && ultra.includes('mixamorig${L}Shoulder'));
  check('E2b mẫu KHÔNG dùng tên có dấu hai chấm (three r160 không bind được)', !/bone\('mixamorig:/.test(ultra) && !/bone\(`mixamorig:\$\{L\}/.test(ultra));
  check('E3 mẫu parent mesh vào xương (addTo)', ultra.includes('function buildSampleGroup') && ultra.includes('addTo(head,') && ultra.includes('addTo(arm,'));
  check('E4 loadSample dựng 4 clip Idle/Walk/Run/Attack', ultra.includes("SAMPLE_CLIP_IDS") && ultra.includes("'basic_walk'") && ultra.includes("'basic_attack'"));
  check('E5 loadSample dùng buildThreeClipFromProcedural', ultra.includes('buildThreeClipFromProcedural(THREE, proc, g)'));
  check('E6 registerClip có mặt + thay thế trùng tên', ultra.includes('function registerClip(clip)') && ultra.includes('S.clips[idx] = clip'));
  check('E7 MeshyUltra expose registerClip', ultra.includes('registerClip, // đăng ký clip ngoài'));
  check('E8 loadSample báo đúng số xương/clip (không còn "0 xương · 0 clip")', ultra.includes('${st.boneCount} xương · ${st.clipNames.length} clip') && !ultra.includes('0 xương · 0 clip'));
}

// ---------- 6. T2M giữ prompt ----------
{
  // (Không gọi textToAnimation trực tiếp ở Node: nó gọi renderT2M cần DOM.
  // Kiểm tra bằng đọc code + test headless trình duyệt thật.)
  const rigSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-ultra-rig.js'), 'utf8');
  check('F1 textToAnimation lưu S.t2mPrompt', rigSrc.includes('S.t2mPrompt = text || '));
  check('F2 renderT2M khôi phục inp.value từ S.t2mPrompt', rigSrc.includes("inp.value = S.t2mPrompt || ''"));
  check('F3 nút Thử nhanh điền ô + lưu prompt trước khi chạy', rigSrc.includes("S.t2mPrompt = s; inp.value = s; goBtn.onclick();"));
}

// ---------- 7. Marker: Symmetry + Apply + drag overlay (đọc code) ----------
{
  const rigSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-ultra-rig.js'), 'utf8');
  check('G1 renderMarkers có checkbox Symmetry (mu-marker-symmetry)', rigSrc.includes("id = 'mu-marker-symmetry'") || rigSrc.includes("'mu-marker-symmetry'"));
  check('G2 renderMarkers có nút Áp dụng marker vào Auto-Rig', rigSrc.includes('mu-marker-apply-rig') && rigSrc.includes('Áp dụng marker vào Auto-Rig'));
  check('G3 applyMarkersToRig gọi autoRig với markers user', rigSrc.includes('autoRig({ markers: S.markers.markers'));
  check('G4 overlay kéo-thả marker trên #mu-viewport', rigSrc.includes('mu-marker-overlay') && rigSrc.includes('markerDragStart'));
  check('G5 drag dùng raycast lên mặt phẳng qua marker', rigSrc.includes('intersectPlane(plane, hit)'));
  check('G6 setMarker áp Symmetry khi sửa bằng số', rigSrc.includes('if (S.markerSymmetry !== false) applyMarkerSymmetry(groupId, side);'));
  const featSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-engine-features.js'), 'utf8');
  check('G7 autoRig nhận opts.markers (nguồn user)', featSrc.includes('opts.markers') && featSrc.includes("markerSource"));
  check('G8 applyMarkerSymmetry đối xứng x qua trục giữa', rigSrc.includes('2 * cx - m[side][0]'));
  const sym = applyMarkerSymmetry('shoulders', 'L');
  check('G9 applyMarkerSymmetry báo lỗi rõ khi chưa đặt marker', sym.ok === false);
}

// ---------- 8. Library / Added / Download Settings ----------
{
  const rigSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-ultra-rig.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'tools/meshy.html'), 'utf8');
  check('H1 LIB_CATEGORIES đủ 5 nhóm Meshy', LIB_CATEGORIES.length === 5 && LIB_CATEGORIES.map((c) => c.id).join(',') === 'walk-run,daily,dancing,fighting,body');
  check('H2 map kind: walk->Walk & Run, daily->Daily, attack->Fighting, jump->Body', libCategoryOf({ kind: 'walk' }) === 'walk-run' && libCategoryOf({ kind: 'daily' }) === 'daily' && libCategoryOf({ kind: 'attack' }) === 'fighting' && libCategoryOf({ kind: 'jump' }) === 'body');
  check('H3 Dancing trống đúng (không có clip dance trong 81 clip)', libFilteredClips().length >= 0 && listClips().filter((c) => c.kind === 'dance').length === 0);
  const stats = clipLibraryStats();
  const counts = {};
  for (const c of listClips()) counts[libCategoryOf(c)] = (counts[libCategoryOf(c)] || 0) + 1;
  check('H4 tổng 5 category = 81 clip', Object.values(counts).reduce((a, b) => a + b, 0) === 81 && stats.total === 81, JSON.stringify(counts));
  check('H5 renderAnimLibrary có Search + tab Added + Download Settings', rigSrc.includes('mu-lib-search') && rigSrc.includes('mu-lib-tab-added') && rigSrc.includes('Download Settings'));
  check('H6 thẻ motion có nút Add', rigSrc.includes("'Add'") && rigSrc.includes('addMotionToLibrary(c.id)'));
  check('H7 Download Settings có Format FBX/GLB/USBZ + Animation Current/All Added + Skeleton Mixamo mặc định', rigSrc.includes("'fbx', 'FBX'") && rigSrc.includes("'usbz', 'USBZ'") && rigSrc.includes('All Added') && rigSrc.includes("(t.id === 'mixamo' ? ' (mặc định)' : '')"));
  check('H8 USBZ ghi rõ không xuất trực tiếp trong trình duyệt', rigSrc.includes('usdz_unsupported') && rigSrc.includes('USDZ KHÔNG xuất trực tiếp'));
  check('H9 mount #mu-anim-library có trong tab Library', html.includes('id="mu-anim-library"'));
  check('H10 renderAnimLibrary gọi từ init', rigSrc.includes('renderAnimLibrary(); // Library/Added/Download Settings'));
  check('H11 Text to Motion ở đầu tab Library', rigSrc.includes('mu-lib-t2m-input') && rigSrc.includes('Text to Motion — VD:'));
  check('H12 ghi rõ giới hạn 81 clip / không phải 779 preset', rigSrc.includes('81 clip PROCEDURAL sinh tại chỗ (không phải 779 preset Meshy thật)'));
}

// ---------- 9. Mobile CSS + BVH handler registerClip ----------
{
  const html = fs.readFileSync(path.join(ROOT, 'tools/meshy.html'), 'utf8');
  check('I1 mobile ≤1023px: timeline về static (không đè nút dưới)', html.includes('@media (max-width: 1023px)') && html.includes('.mu-timeline-zone { position: static; z-index: auto; }'));
  check('I2 mobile: nút rig + layer đủ 44px', html.includes('#mu-rig-mount .mu-rig button { min-height: 44px; }') && html.includes('#mu-layer-add, #mu-layer-play { min-height: 44px; }'));
  check('I3 mobile: sidebar/inspector không sticky', html.includes('.mu-sidebar, .mu-inspector { position: static; max-height: none; overflow-y: visible; }'));
  check('I4 BVH handler gọi bvhToThreeClip + registerClip', html.includes('F.bvhToThreeClip(r.parsed)') && html.includes('window.MeshyUltra.registerClip(built.clip)'));
  check('I5 BVH handler báo đơn vị cm + xương không khớp', html.includes('Đơn vị BVH: cm → đã đổi sang m.') && html.includes('Xương BVH không khớp scene:'));
}

// ---------- 10. AT-01/02/15 (sẽ sửa sau headless — kiểm tra placeholder) ----------
{
  const mapSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-chatgpt-map.js'), 'utf8');
  check('J1 DATA có AT-01/02/15 (để đồng bộ sau headless)', mapSrc.includes('AT-01') && mapSrc.includes('AT-02') && mapSrc.includes('AT-15'));
  const at01 = mapSrc.match(/id: 'AT-01'[^}]*evidence: '([^']*)'/);
  const at02 = mapSrc.match(/id: 'AT-02'[^}]*evidence: '([^']*)'/);
  const at15 = mapSrc.match(/id: 'AT-15'[^}]*evidence: '([^']*)'/);
  check('J2 AT-01/02/15 ghi rõ đo local có đủ asset, không phải bản Pages', [at01?.[1], at02?.[1], at15?.[1]].every((e) => e && e.includes('môi trường local có đủ asset, KHÔNG phải bản Pages') && e.includes('2026-12-07')));
  const html = fs.readFileSync(path.join(ROOT, 'tools/meshy.html'), 'utf8');
  check('J3 HTML đã sinh lại section AT từ DATA (AT-01 mới + tổng 14 headless)', html.includes('Nhân vật mẫu: 22 xương / 4 clip') && html.includes('14 đã kiểm trong headless'));
}

// ---------- 11. Marker: chỉ lấy đỉnh nhân vật, không lấy mặt đất ----------
{
  const rigSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-ultra-rig.js'), 'utf8');
  const featSrc = fs.readFileSync(path.join(ROOT, 'js/meshy-engine-features.js'), 'utf8');
  check('K1 collectScenePositions lấy đỉnh từ hostModel (không traverse cả scene)', rigSrc.includes('const model = hostModel();') && rigSrc.includes('const target = model || scene || hostScene();'));
  check('K2 collectScenePositions đổi sang tọa độ world (matrixWorld)', rigSrc.includes('e[0] * x + e[4] * y + e[8] * z + e[12]'));
  check('K3 features collectPositions cũng chỉ lấy đỉnh nhân vật (world)', featSrc.includes('const model = S.host?.model || null;') && featSrc.includes('const target = model || scene || hostScene();'));
  check('K4 autoRig đặt marker theo markerBbox (đỉnh nhân vật), không dùng measured.bbox', featSrc.includes('const markerBbox = positions.length ? bboxOf(positions) : bbox;') && featSrc.includes('autoPlaceMarkers(markerBbox, height, positions)'));
  check('K5 hostModel expose cho module khác', rigSrc.includes('export function hostModel()'));
  check('K6 placeMarkers ghi đè marker bằng vị trí khớp xương thật', rigSrc.includes('applyBoneJointMarkers(markers, scene)') && rigSrc.includes('MARKER_BONE_MAP'));
  check('K7 snap marker ra bề mặt bán kính 0,25 m (khớp sâu háng/cằm)', rigSrc.includes('snapMarkersToSurface(markers, positions, 0.25)'));
}

// ---------- 12. Marker khớp xương (pure, fake scene) ----------
{
  if (typeof applyBoneJointMarkers === 'function') {
    const mkBone = (name, x, y, z) => ({
      name, isBone: true,
      matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1] },
    });
    const fakeScene = {
      updateMatrixWorld() {},
      traverse(fn) {
        for (const b of [
          mkBone('mixamorigLeftShoulder', -0.25, 1.0, 0), mkBone('mixamorigRightShoulder', 0.25, 1.0, 0),
          mkBone('mixamorigLeftForeArm', -0.39, 0.75, 0), mkBone('mixamorigRightForeArm', 0.39, 0.75, 0),
          mkBone('mixamorigLeftHand', -0.5, 0.5, 0), mkBone('mixamorigRightHand', 0.5, 0.5, 0),
          mkBone('mixamorigHips', 0, 0.64, 0), mkBone('mixamorigHead', 0, 1.35, 0),
          mkBone('mixamorigLeftLeg', -0.09, 0.45, 0), mkBone('mixamorigRightLeg', 0.09, 0.45, 0),
          mkBone('mixamorigLeftFoot', -0.09, 0.05, 0), mkBone('mixamorigRightFoot', 0.09, 0.05, 0),
        ]) fn(b);
      },
    };
    const markers = {
      shoulders: { L: [0, 0, 0], R: [0, 0, 0] },
      elbows: { L: [0, 0, 0], R: [0, 0, 0] },
      wrists: { L: [0, 0, 0], R: [0, 0, 0] },
      groin: { C: [0, 0, 0] }, chin: { C: [0, 0, 0] },
      knees: { L: [0, 0, 0], R: [0, 0, 0] },
      ankles: { L: [0, 0, 0], R: [0, 0, 0] },
    };
    const r = applyBoneJointMarkers(markers, fakeScene);
    check('L1 applyBoneJointMarkers ghi đè đủ 12 marker từ xương', r.applied === 12, `applied=${r.applied}`);
    check('L2 marker vai trái = vị trí xương vai trái', markers.shoulders.L[0] === -0.25 && markers.shoulders.L[1] === 1.0);
    check('L3 marker háng = vị trí xương Hips', markers.groin.C[1] === 0.64);
    check('L4 marker cằm = vị trí xương Head', markers.chin.C[1] === 1.35);
    // Snap: marker háng sâu trong thân (0, 0.64, 0), đỉnh gần nhất cách 0,16 m.
    const verts = [[0, 0.64, 0.16], [0.5, 0.5, 0.5]];
    const s = snapMarkersToSurface({ groin: { C: [0, 0.64, 0] } }, verts, 0.25);
    check('L5 snapMarkersToSurface kéo marker ra bề mặt (≤0,25 m)', s.snapped === 1, `snapped=${s.snapped}`);
    const s2 = snapMarkersToSurface({ groin: { C: [0, 0.64, 0] } }, [[5, 5, 5]], 0.25);
    check('L6 snap không kéo khi đỉnh gần nhất xa hơn bán kính', s2.snapped === 0);
    // Marker giữa giữ nguyên x (trục giữa), chỉ lấy y/z của đỉnh gần nhất 3D.
    const mCenter = { chin: { C: [0, 1.35, 0] } };
    snapMarkersToSurface(mCenter, [[0.054, 1.20, -0.087], [0.003, 1.21, -0.104]], 0.25);
    check('L7 snap marker giữa giữ x=0, lấy y/z đỉnh gần nhất 3D', mCenter.chin.C[0] === 0 && mCenter.chin.C[1] === 1.21 && mCenter.chin.C[2] === -0.104, JSON.stringify(mCenter.chin.C));
  } else {
    check('L1 applyBoneJointMarkers ghi đè đủ 12 marker từ xương', false, 'không import được hàm');
    check('L2 marker vai trái = vị trí xương vai trái', false);
    check('L3 marker háng = vị trí xương Hips', false);
    check('L4 marker cằm = vị trí xương Head', false);
    check('L5 snapMarkersToSurface kéo marker ra bề mặt (≤0,25 m)', false);
    check('L6 snap không kéo khi đỉnh gần nhất xa hơn bán kính', false);
    check('L7 snap marker giữa giữ x=0, lấy y/z đỉnh gần nhất 3D', false);
  }
}

console.log(`\n${pass} PASS / ${fail} FAIL`);
if (failures.length) console.log('FAILURES: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
