// test-meshy-engine-features.js — Node tests cho Đội 3 (engine features).
// Kiểm hàm pure + adapter, KHÔNG cần browser/DOM:
//   - reduceKeys / optimizeClipTracks (logic glbopt: bỏ kênh đứng yên,
//     key nội suy, xoay SHORT) trên dữ liệu giả;
//   - measureModel trên scene giả; QA constants (718 luật / 43 nhóm);
//   - textToAnimationRule ghi rõ rule-based, không phải AI thật;
//   - adapter Meshy API khi chưa có key → NEEDS_MESHY_API, không giả vờ chạy;
//   - importBvhText trên file BVH thật của case Hòa Thượng 3;
//   - getHoathuongClips = 9 clip thật; record module: codec probe ở Node
//     (không có MediaRecorder) → NO_MEDIARECORDER rõ ràng.
// Run: node test/test-meshy-engine-features.js   (exit 0 khi pass)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FEATURE_STATUS, ENGINE_LIMITS,
  measureModel, quatAngleDeg, slerpQuat, reduceKeys, optimizeClipTracks,
  getClipLibrary, getHoathuongClips, textToAnimationRule,
  importBvhText, fbxUsdzInfo,
  QA_GROUPS, QA_FULL_RULES, QA_FULL_GROUPS, compareQaWithRecorded,
  createMeshyAdapter, MeshyEngineFeatures,
} from '../js/meshy-engine-features.js';
import { getSupportedMimeTypes, RECORD_MIME_CANDIDATES, RECORD_LIMITS } from '../js/meshy-engine-record.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BVH_DIR = path.join(ROOT, 'assets', 'meshy-case-hoathuong3', 'bvh');
let pass = 0, fail = 0, skip = 0;
const failures = [], skips = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}

// ---------- 1. FEATURE_STATUS: local chạy thật vs cần API ----------
const local = FEATURE_STATUS.filter(f => f.kind === 'local');
const needsApi = FEATURE_STATUS.filter(f => f.kind === 'needs_api');
check('FEATURE_STATUS có ≥10 tính năng local', local.length >= 10, `${local.length} local / ${needsApi.length} needs-api`);
check('FEATURE_STATUS: Text-to-3D cần API', needsApi.some(f => /Text-to-3D/i.test(f.label)));
check('FEATURE_STATUS: Animate 600+ preset cần API', needsApi.some(f => /Animate/i.test(f.label)));
check('FEATURE_STATUS: mỗi mục có trạng thái rõ ràng', FEATURE_STATUS.every(f => f.label && (f.kind === 'local' || f.kind === 'needs_api') && f.note));

// ---------- 2. glbopt: reduceKeys ----------
const q0 = [0, 0, 0, 1];
const times = [0, 0.033, 0.067, 0.1, 0.133];
const constVals = new Float32Array(20).fill(0).map((_, i) => q0[i % 4]);
const rConst = reduceKeys(times, constVals, 'rotation', 0.25);
check('reduceKeys: kênh xoay đứng yên → giữ 2 key (đầu/cuối)', Array.isArray(rConst) && rConst.length === 2, `${rConst.length} key: [${rConst}]`);
const moveVals = new Float32Array([0, 0, 0, 1, 0.01, 0, 0, 0.99995, 0.05, 0, 0, 0.99875, 0.15, 0, 0, 0.98869, 0.2, 0, 0, 0.9798]); // góc tăng phi tuyến (0°→1.1°→5.7°→17.3°→23.1°): key giữa không nội suy được trong 0,25°
const rMove = reduceKeys(times, moveVals, 'rotation', 0.25);
check('reduceKeys: kênh xoay chuyển động thật → giữ >2 key', rMove.length > 2, `${rMove.length} key: [${rMove}]`);
const posTimes = [0, 0.5, 1.0];
const posVals = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]);
const rPos = reduceKeys(posTimes, posVals, 'position', 0.0005);
check('reduceKeys: kênh vị trí đứng yên → giữ 2 key', Array.isArray(rPos) && rPos.length === 2, `${rPos.length} key`);
check('quatAngleDeg(q, q) = 0', Math.abs(quatAngleDeg(q0, q0)) < 1e-9);
check('slerpQuat(u=0) = q0', slerpQuat(q0, [0, 0, 1, 0], 0).every((v, i) => Math.abs(v - q0[i]) < 1e-9));

// ---------- 3. optimizeClipTracks: bỏ kênh đứng yên ----------
const stillTrack = { name: 'Hips.position', type: 'vector', times: [0, 1, 2], values: new Float32Array([1, 2, 3, 1, 2, 3, 1, 2, 3]) };
const moveTrack = { name: 'Hips.quaternion', type: 'quaternion', times: [0, 0.5, 1], values: new Float32Array([0, 0, 0, 1, 0.1, 0, 0, 0.995, 0.2, 0, 0, 0.9798]) };
const opt = optimizeClipTracks([stillTrack, moveTrack], { rest: { 'Hips.position': [1, 2, 3] } });
check('optimizeClipTracks: kênh đứng yên = rest → bỏ', opt.droppedChannels.includes('Hips.position') && opt.channelsDropped === 1, `dropped=${opt.droppedChannels.join(', ')}`);
check('optimizeClipTracks: kênh chuyển động → giữ', opt.tracks.some(t => t.name === 'Hips.quaternion'), `kept=${opt.tracks.map(t => t.name).join(', ')}`);
check('optimizeClipTracks: báo số key trước/sau thật', typeof opt.keysBefore === 'number' && typeof opt.keysAfter === 'number' && opt.keysAfter <= opt.keysBefore, `${opt.keysBefore} → ${opt.keysAfter}`);

// ---------- 4. measureModel trên scene giả (có traverse như THREE.Scene) ----------
const fakeObjects = [
  { isMesh: true, geometry: { attributes: { position: { count: 100 } }, index: { count: 300 } }, material: {} },
  { isMesh: true, geometry: { attributes: { position: { count: 50 } }, index: null }, material: [ {}, {} ] },
  { isBone: true, name: 'Hips' }, { isBone: true, name: 'Spine' },
];
const fakeScene = { traverse(cb) { fakeObjects.forEach(cb); } };
const m = measureModel(fakeScene);
check('measureModel: ok', m.ok === true);
check('measureModel: verts 150', m.verts === 150, String(m.verts));
check('measureModel: tris 116 (100 indexed + 16 non-indexed)', m.tris === 116, String(m.tris));
check('measureModel: bones 2', m.bones === 2, String(m.bones));
check('measureModel: meshes 2', m.meshes === 2, String(m.meshes));
check('measureModel: scene rỗng → 0', measureModel({ traverse(cb) {} }).verts === 0);
check('measureModel: scene không traverse → lỗi rõ ràng', measureModel({ children: [] }).ok === false);

// ---------- 5. QA constants + compare với record ----------
check('QA_FULL_RULES = 718 (bộ đóng băng)', QA_FULL_RULES === 718);
check('QA_FULL_GROUPS = 43', QA_FULL_GROUPS === 43);
check('QA_GROUPS có đủ 5 nhóm S/G/R/A/P', ['S', 'G', 'R', 'A', 'P'].every(g => QA_GROUPS[g]));
const rc = compareQaWithRecorded({ scoreLegacy: 90, groupScores: { S: { score: 100 }, G: { score: 93 }, R: { score: 95 }, A: { score: 85 }, P: { score: 100 } } });
check('compareQaWithRecorded: recorded legacy 90 / new 81 từ rc', rc && rc.recordedLegacy === 90 && rc.recordedNew === 81, `legacy=${rc.recordedLegacy}, new=${rc.recordedNew}`);
check('compareQaWithRecorded: có 5 dòng nhóm S/G/R/A/P', rc && rc.rows.length === 5 && rc.rows.every(r => ['S', 'G', 'R', 'A', 'P'].includes(r.group)), rc.rows.map(r => r.group).join(','));
check('ENGINE_LIMITS ghi rõ FBX không xuất trực tiếp', /FBX/i.test(JSON.stringify(ENGINE_LIMITS)));

// ---------- 6. Text-to-Animation theo luật (không phải AI thật) ----------
// textToAnimationRule uỷ quyền cho meshy-ultra-rig.js, phần render chạm DOM
// (document.getElementById) → ở Node sẽ throw ReferenceError: đây là giới
// hạn môi trường test, không phải lỗi module — SKIP ở Node, kiểm tra bằng
// đọc source (honesty string có trong file) thay vì gọi hàm.
let t2aSkipped = false, t2a = null;
try {
  t2a = textToAnimationRule('đi bộ về phía trước rồi vung tay');
} catch (e) {
  if (/document is not defined/i.test(e?.message || '')) t2aSkipped = true;
  else throw e;
}
if (t2aSkipped) {
  skip++ ; skips.push('textToAnimationRule gọi hàm (cần DOM — meshy-ultra-rig.js renderT2M)');
  console.log('SKIP  textToAnimationRule gọi hàm — cần DOM (meshy-ultra-rig.js renderT2M chạm document)');
  const featSrc = fs.readFileSync(path.join(ROOT, 'js', 'meshy-engine-features.js'), 'utf8');
  check('textToAnimationRule: source ghi rõ "không phải AI thật"', /không phải AI thật/i.test(featSrc));
} else {
  check('textToAnimationRule: trả kết quả', t2a && typeof t2a === 'object', JSON.stringify(t2a).slice(0, 160));
  check('textToAnimationRule: ghi rõ rule-based, không phải AI thật', /không phải AI thật/i.test(t2a.honesty || ''), t2a.honesty || '');
}

// ---------- 7. Clip Hòa Thượng 3 thật ----------
const ht = getHoathuongClips();
check('getHoathuongClips = 9 clip', ht && Array.isArray(ht.clips) && ht.clips.length === 9, ht && Array.isArray(ht.clips) ? ht.clips.map(c => c.name).join(', ') : String(ht));
check('getHoathuongClips có Idle/Walk/Run/Attack', ['Idle', 'Walk', 'Run', 'Attack'].every(n => ht.clips.some(c => c.name === n)));
check('getHoathuongClips có 5 clip Thiếu Lâm 10s', ht.clips.filter(c => /ThieuLam/i.test(c.name)).length === 5);
check('getHoathuongClips ghi rõ chưa nạp case (expected)', ht.source === 'expected-not-loaded', ht.source);
const lib = getClipLibrary();
check('getClipLibrary: thư viện procedural ≥ 80 clip', lib && (lib.total >= 80 || (Array.isArray(lib.clips) && lib.clips.length >= 80)), JSON.stringify(lib && (lib.total || lib.clips?.length)));

// ---------- 8. FBX/USDZ ghi rõ không xuất trực tiếp ----------
const fbxInfo = fbxUsdzInfo();
check('fbxUsdzInfo: FBX không xuất trực tiếp trong browser (module này)', fbxInfo && fbxInfo.fbx === false && fbxInfo.usdz === false, JSON.stringify(fbxInfo.note || '').slice(0, 120));
check('fbxUsdzInfo: chỉ sang module FBX thật', fbxInfo && /meshy-engine-fbx\.js/.test(fbxInfo.fbxRealModule || ''), fbxInfo.fbxRealModule || '');

// ---------- 9. Adapter Meshy API: chưa có key → NEEDS_MESHY_API ----------
const adapter = createMeshyAdapter({});
let adapterRes = null;
try {
  adapterRes = await adapter.requestFeature('meshy-text-to-3d', { prompt: 'test' });
} catch (e) {
  adapterRes = { error: e?.message || String(e) };
}
check('adapter: chưa có key → NEEDS_MESHY_API (không giả vờ chạy)', adapterRes && (adapterRes.error === 'NEEDS_MESHY_API' || adapterRes.needsApi === true), JSON.stringify(adapterRes).slice(0, 200));
check('adapter: không tạo kết quả giả', adapterRes && !adapterRes.model && !adapterRes.url && !adapterRes.glb);
let adapterLocal = null;
try { adapterLocal = await adapter.requestFeature('remesh', {}); } catch (e) { adapterLocal = { error: e?.message || String(e) }; }
check('adapter: tính năng local → available (không cần API)', adapterLocal && adapterLocal.available === true && adapterLocal.needsApi === false, JSON.stringify(adapterLocal).slice(0, 160));

// ---------- 10. importBvhText trên file BVH thật ----------
const bvhFiles = fs.existsSync(BVH_DIR) ? fs.readdirSync(BVH_DIR).filter(f => /\.bvh$/i.test(f)) : [];
if (!fs.existsSync(BVH_DIR)) { skip++; skips.push('case có 9 file BVH (thư mục bvh không có trong cây text-only — xem README)'); console.log('SKIP  case có 9 file BVH — thư mục bvh không có trong cây text-only — xem README'); }
else check('case có 9 file BVH', bvhFiles.length === 9, bvhFiles.join(', '));
if (bvhFiles.length) {
  const idlePath = path.join(BVH_DIR, 'Idle.bvh');
  const text = fs.readFileSync(idlePath, 'utf8');
  const parsed = importBvhText(text, 'Idle.bvh');
  check('importBvhText(Idle.bvh): parse được', parsed && parsed.ok === true, JSON.stringify(parsed && Object.keys(parsed)).slice(0, 120));
  check('importBvhText: có tracks > 0', typeof parsed.tracks === 'number' && parsed.tracks > 0, `${parsed.tracks} tracks`);
  check('importBvhText: duration > 0', typeof parsed.duration === 'number' && parsed.duration > 0, `${parsed.duration}s`);
  check('importBvhText: có sourceBones', Array.isArray(parsed.sourceBones) && parsed.sourceBones.length > 0, `${parsed.sourceBones.length} bones`);
}

// ---------- 11. Record module ở Node: không có MediaRecorder → lỗi rõ ----------
const probe = getSupportedMimeTypes();
check('record: Node không có MediaRecorder → NO_MEDIARECORDER', probe.ok === false && probe.error === 'NO_MEDIARECORDER', JSON.stringify(probe));
check('record: có danh sách codec ứng viên VP9→VP8', RECORD_MIME_CANDIDATES[0].includes('vp9') && RECORD_MIME_CANDIDATES[1].includes('vp8'));
check('record: maxDurationSec = 300', RECORD_LIMITS.maxDurationSec === 300);
check('MeshyEngineFeatures expose đủ 3 module con', typeof MeshyEngineFeatures === 'object' && typeof MeshyEngineFeatures.measureModel === 'function' && typeof MeshyEngineFeatures.getHoathuongClips === 'function');

// ---------- Tổng kết ----------
console.log(`\n${pass} PASS / ${fail} FAIL / ${skip} SKIP`);
if (skips.length) console.log('SKIPS: ' + skips.join(' | '));
if (failures.length) console.log('FAILURES: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
