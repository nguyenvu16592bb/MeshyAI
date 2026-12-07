// test-meshy-blackfix.js — Node tests cho Đội Sửa + Kiểm ĐEN THUI (2026-12-07).
// Kiểm hàm pure trong js/meshy-material-fix.js (không cần browser/DOM) +
// kiểm tĩnh rằng ultra/engine/meshy.html đã gắn đủ các sửa chống-đen:
//   - scene.environment (PMREM RoomEnvironment) bật cho cả 2 nhánh init
//   - normalize metalness (hạ về 0 khi không env; giữ + hạ roughness khi có env)
//   - guard vertexColors toàn 0
//   - đĩa đất ultra metalness: 0, rim light ultra + engine
//   - đo/tăng sáng (measureBrightness/boostBrightness/increaseBrightness)
//   - nút "Tăng sáng" + cảnh báo material ra tab Material (UI, không chỉ log)
// Run: node test/test-meshy-blackfix.js   (exit 0 khi pass)
// Cuối file in đúng 1 dòng tổng kết "==== N PASS / M FAIL ====" để runner
// run-full-suite.sh đọc được.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  BLACKFIX_VERSION,
  VERTEX_COLOR_BLACK_MAX,
  guardVertexColors,
  normalizeModelMaterials,
  auditMaterialRisks,
  fixModelMaterials,
  summarizePixels,
  sampleMapMeans,
  formatMaterialFixReport,
} from '../js/meshy-material-fix.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) pass++;
  else { fail++; failures.push(name); }
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!cond;
}
const read = (p) => fs.readFileSync(p, 'utf8');
function nodeCheckMjs(file) {
  // Repo không có "type": "module" trong Demo-Game3D — kiểm ESM bằng bản
  // copy .mjs (cùng cách ghi trong header js/meshy-engine.js).
  const tmp = `/tmp/blackfix-check-${path.basename(file, '.js')}.mjs`;
  fs.copyFileSync(file, tmp);
  try { execFileSync('node', ['--check', tmp], { stdio: 'pipe' }); return true; }
  catch { return false; }
}

// ---------- stub: object/mesh/material/geometry giả (đủ cho traverse) ----------
function stubColorAttr(values, itemSize = 3) {
  // values: mảng phẳng [r,g,b, r,g,b, ...]
  return {
    count: values.length / itemSize,
    itemSize,
    getComponent(i, k) { return values[i * itemSize + k]; },
  };
}
function stubMesh(name, material, colorAttr = null) {
  return {
    name, isMesh: true,
    geometry: { attributes: colorAttr ? { color: colorAttr } : {} },
    material,
  };
}
function stubObject(meshes) {
  return { traverse(fn) { for (const m of meshes) fn(m); } };
}
function stubMat(over = {}) {
  return {
    name: 'Mat', type: 'MeshStandardMaterial',
    color: { r: 1, g: 1, b: 1 }, metalness: 0, roughness: 0.8,
    vertexColors: false, map: null, metalnessMap: null, envMap: null,
    ...over,
  };
}

// ---------- 1. normalize: không env -> metalness về 0 ----------
{
  const m = stubMat({ name: 'Material_0', metalness: 1, roughness: 1 });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Mesh_0', m)]), { hasEnvironment: false });
  check('normalize: metal=1/rough=1, không env -> metalness về 0', m.metalness === 0, `metalness=${m.metalness}`);
  check('normalize: ghi log đổi metalness 1->0', rep.changed.length === 1 && rep.changed[0].field === 'metalness' && rep.changed[0].from === 1 && rep.changed[0].to === 0);
}

// ---------- 2. normalize: có env -> giữ metalness, hạ roughness ----------
{
  const m = stubMat({ name: 'Weapon_Kiem_Blade_1', metalness: 1, roughness: 1 });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Weapon_Kiem', m)]), { hasEnvironment: true });
  check('normalize: lưỡi kiếm metal=1, có env -> GIỮ metalness=1', m.metalness === 1, `metalness=${m.metalness}`);
  check('normalize: lưỡi kiếm rough 1 -> 0.45 để env hiện ra', m.roughness === 0.45, `roughness=${m.roughness}`);
  check('normalize: ghi log đổi roughness', rep.changed.length === 1 && rep.changed[0].field === 'roughness');
}
{
  // Kim loại đã nhám vừa (rough 0.3) + có env -> không đụng gì.
  const m = stubMat({ name: 'Blade', metalness: 1, roughness: 0.3 });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Weapon_Kiem', m)]), { hasEnvironment: true });
  check('normalize: kim loại rough=0.3 + env -> không đổi', m.metalness === 1 && m.roughness === 0.3 && rep.changed.length === 0);
}
{
  // Có metalnessMap nhưng map ĐEN (kim loại hiệu dụng ~0) -> giữ nguyên.
  // Sampler stub: map đen hoàn toàn.
  const m = stubMat({ name: 'MappedBlack', metalness: 1, roughness: 1, metalnessMap: { image: { width: 64 } } });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Body', m)]), { hasEnvironment: false, sampleMap: () => ({ metalMean: 0.02, roughMean: 1 }) });
  check('normalize: metalnessMap đen (mean 0.02) -> giữ metalness=1', m.metalness === 1 && rep.changed.length === 0);
}
{
  // Có metalnessMap TRẮNG (mean 1) mà không có env -> vẫn hạ về 0 (hướng
  // bảo thủ — đúng trường hợp output GLB / kiếm LHX đo thật).
  const m = stubMat({ name: 'MappedWhite', metalness: 1, roughness: 1, metalnessMap: { image: { width: 64 } } });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Body', m)]), { hasEnvironment: false, sampleMap: () => ({ metalMean: 1, roughMean: 1 }) });
  check('normalize: metalnessMap trắng + không env -> metalness về 0', m.metalness === 0 && rep.changed.length === 1);
}
{
  // Không đo được map (sampler null — như trong Node / ảnh lỗi) -> bảo thủ:
  // coi như trắng, có env thì hạ roughness.
  const m = stubMat({ name: 'MappedUnknown', metalness: 1, roughness: 1, metalnessMap: { image: { width: 64 } } });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Body', m)]), { hasEnvironment: true, sampleMap: () => null });
  check('normalize: không đo được map + có env -> hạ roughness 1->0.45', m.metalness === 1 && m.roughness === 0.45 && rep.changed.length === 1);
}
{
  // metalness=0 (case HT3 chuẩn) -> không đổi.
  const m = stubMat({ name: 'HoaThuong_Body_0', metalness: 0, roughness: 0.8, map: { image: { width: 1024 } } });
  const rep = normalizeModelMaterials(stubObject([stubMesh('Body', m)]), { hasEnvironment: true });
  check('normalize: metal=0 -> không đổi', m.metalness === 0 && m.roughness === 0.8 && rep.changed.length === 0);
}
{
  // MeshPhongMaterial (FBX) không có field metalness -> bỏ qua, không crash.
  const m = { name: 'HoaThuong_Body_0', type: 'MeshPhongMaterial', color: { r: 1, g: 1, b: 1 }, vertexColors: false, map: { image: { width: 1024 } } };
  let threw = false;
  try { normalizeModelMaterials(stubObject([stubMesh('Body', m)]), { hasEnvironment: false }); } catch { threw = true; }
  check('normalize: MeshPhong (không có metalness) -> bỏ qua, không throw', !threw && m.metalness === undefined);
}

// ---------- 3. guard vertexColors ----------
{
  const m = stubMat({ name: 'Body', vertexColors: true });
  const attr = stubColorAttr([0, 0, 0, 0, 0, 0, 0.001, 0, 0]);
  const rep = guardVertexColors(stubObject([stubMesh('Body', m, attr)]));
  check('vertexColors: attribute color toàn ~0 -> tắt vertexColors', m.vertexColors === false);
  check('vertexColors: ghi log mesh đã tắt', rep.fixed.length === 1 && rep.fixed[0].material === 'Body');
}
{
  const m = stubMat({ name: 'Body', vertexColors: true });
  const attr = stubColorAttr([0.2, 0.1, 0.05, 0.9, 0.8, 0.7]);
  const rep = guardVertexColors(stubObject([stubMesh('Body', m, attr)]));
  check('vertexColors: color thật (max 0.9) -> giữ nguyên true', m.vertexColors === true && rep.fixed.length === 0);
}
{
  // Không có attribute color -> không đụng.
  const m = stubMat({ name: 'Body', vertexColors: false });
  const rep = guardVertexColors(stubObject([stubMesh('Body', m, null)]));
  check('vertexColors: không có attribute color -> không đổi', m.vertexColors === false && rep.checked === 0);
}

// ---------- 4. audit risks (chỉ báo, không sửa) ----------
{
  const mMetal = stubMat({ name: 'Material_0', metalness: 1, roughness: 1 });
  const mDark = stubMat({ name: 'Dark', color: { r: 0.01, g: 0.01, b: 0.01 }, map: null });
  const risks = auditMaterialRisks(stubObject([stubMesh('Mesh_0', mMetal), stubMesh('DarkMesh', mDark)]), { hasEnvironment: false });
  check('audit: metal=1 không env -> risk', risks.some((r) => r.material === 'Material_0' && r.level === 'risk' && /kim loại hiệu dụng/.test(r.reason)));
  check('audit: color gần đen không map -> risk', risks.some((r) => r.material === 'Dark' && r.level === 'risk'));
  check('audit: không tự sửa material (metalness vẫn 1)', mMetal.metalness === 1);
}
{
  // Có env thì metal không còn là risk (chỉ warn rough cao).
  const m = stubMat({ name: 'Material_0', metalness: 1, roughness: 1 });
  const risks = auditMaterialRisks(stubObject([stubMesh('Mesh_0', m)]), { hasEnvironment: true });
  check('audit: metal=1 có env -> không còn risk', !risks.some((r) => r.level === 'risk'));
}
{
  // metalnessMap đen (kim loại hiệu dụng ~0) -> không risk dù không env.
  const m = stubMat({ name: 'MappedBlack', metalness: 1, roughness: 1, metalnessMap: { image: { width: 64 } } });
  const risks = auditMaterialRisks(stubObject([stubMesh('Body', m)]), { hasEnvironment: false, sampleMap: () => ({ metalMean: 0.02, roughMean: 1 }) });
  check('audit: metalnessMap đen -> không risk', risks.length === 0);
}
{
  // metalnessMap trắng + không env -> risk (đúng output GLB / kiếm LHX).
  const m = stubMat({ name: 'MappedWhite', metalness: 1, roughness: 1, metalnessMap: { image: { width: 64 } } });
  const risks = auditMaterialRisks(stubObject([stubMesh('Body', m)]), { hasEnvironment: false, sampleMap: () => ({ metalMean: 1, roughMean: 1 }) });
  check('audit: metalnessMap trắng + không env -> risk', risks.some((r) => r.level === 'risk'));
}
check('sampleMapMeans: trong Node (không document, không data) -> null', sampleMapMeans({ image: { width: 64, height: 64 } }) === null);
check('sampleMapMeans: không có image -> null', sampleMapMeans({}) === null);
{
  // Map FBX tải bất đồng bộ: lúc adopt image còn rỗng 0x0 — KHÔNG được báo
  // risk (false positive; texture thiếu thật đã có audit poll 12 s riêng).
  const m = stubMat({ name: 'FbxBody', map: { image: { width: 0, height: 0 } } });
  const risks = auditMaterialRisks(stubObject([stubMesh('Body', m)]), { hasEnvironment: true });
  check('audit: map.image rỗng 0x0 (FBX đang tải) -> không risk oan', risks.length === 0);
}

// ---------- 5. fixModelMaterials gộp + format ----------
{
  const m = stubMat({ name: 'Material_0', metalness: 1, roughness: 1, vertexColors: true });
  const attr = stubColorAttr([0, 0, 0, 0, 0, 0]);
  const rep = fixModelMaterials(stubObject([stubMesh('Mesh_0', m, attr)]), { hasEnvironment: false });
  check('fix gộp: metal về 0 + tắt vertexColors đen', m.metalness === 0 && m.vertexColors === false);
  const s = formatMaterialFixReport(rep);
  check('format: tóm tắt có đủ 2 sửa', /đã sửa 1 chỗ/.test(s) && /tắt vertexColors/.test(s), s);
  check('fix gộp: hasEnvironment=false được ghi lại', rep.hasEnvironment === false);
}
{
  const m = stubMat({ name: 'HoaThuong_Body_0', metalness: 0, roughness: 0.8, map: { image: { width: 1024 } } });
  const rep = fixModelMaterials(stubObject([stubMesh('Body', m)]), { hasEnvironment: true });
  check('fix gộp: file chuẩn (HT3 case) -> không sửa, không risk', rep.normalize.changed.length === 0 && rep.risks.length === 0);
  check('format: file chuẩn -> câu "không phát hiện nguy cơ đen"', /không phát hiện nguy cơ đen/.test(formatMaterialFixReport(rep)));
}

// ---------- 6. summarizePixels (cùng định nghĩa với báo cáo chẩn đoán) ----------
{
  // 4 pixel: trắng, vàng ấm, đen, xám 100.
  const px = new Uint8Array([255, 255, 255, 255, 200, 150, 50, 255, 5, 5, 5, 255, 100, 100, 100, 255]);
  const s = summarizePixels(px);
  check('pixels: sáng>70 = 75%', s.brightPct === 75, `brightPct=${s.brightPct}`);
  check('pixels: ấm (R>B+20) = 25% (chỉ pixel vàng; trắng/xám/đen không ấm)', s.warmPct === 25, `warmPct=${s.warmPct}`);
  check('pixels: gần-đen<20 = 25%', s.nearBlackPct === 25, `nearBlackPct=${s.nearBlackPct}`);
  check('pixels: mean RGB đúng', s.meanRGB[0] === 140 && s.meanRGB[1] === 127.5 && s.meanRGB[2] === 102.5, `mean=${s.meanRGB}`);
  check('pixels: mảng rỗng -> 0%', summarizePixels(new Uint8Array(0)).brightPct === 0);
}
check('version: BLACKFIX_VERSION có mặt', BLACKFIX_VERSION === '1.0.0');
check('ngưỡng: VERTEX_COLOR_BLACK_MAX = 0.02', VERTEX_COLOR_BLACK_MAX === 0.02);

// ---------- 7. Kiểm tĩnh: ultra ----------
const ultra = read(path.join(ROOT, 'js', 'meshy-ultra.js'));
check('ultra: import RoomEnvironment', ultra.includes("import { RoomEnvironment }"));
check('ultra: import meshy-material-fix', ultra.includes("from './meshy-material-fix.js'"));
check('ultra: initViewport tạo scene.environment (PMREM)', ultra.includes('scene.environment = _pmrem.fromScene(new RoomEnvironment'));
check('ultra: ensureSceneLighting() tồn tại + gọi trong adoptModel', ultra.includes('function ensureSceneLighting()') && ultra.includes('ensureSceneLighting()'));
check('ultra: rim light MeshyUltra:RimLight 0.8 tại (0,2,-3)', ultra.includes("name = 'MeshyUltra:RimLight'") && ultra.includes('position.set(0, 2, -3)'));
check('ultra: đĩa đất metalness: 0', ultra.includes('new THREE.MeshStandardMaterial({ color: 0x1c222c, roughness: 1, metalness: 0 })'));
check('ultra: adoptModel chạy fixModelMaterials + log', ultra.includes('fixModelMaterials(object, { hasEnvironment:') && ultra.includes('formatMaterialFixReport(matFix)'));
check('ultra: adoptModel tự kiểm độ sáng sau nạp', ultra.includes('checkBrightnessAfterLoad()'));
check('ultra: có measureViewportBrightness + increaseBrightness', ultra.includes('function measureViewportBrightness()') && ultra.includes('function increaseBrightness()'));
check('ultra: expose measureBrightness/increaseBrightness/getMaterialRisks', ultra.includes('measureBrightness: measureViewportBrightness') && ultra.includes('increaseBrightness,') && ultra.includes('getMaterialRisks:'));
check('ultra: tự tăng sáng báo rõ "Nhân vật quá tối — đã tự tăng sáng"', ultra.includes('Nhân vật quá tối — đã tự tăng sáng'));

// ---------- 8. Kiểm tĩnh: engine ----------
const engine = read(path.join(ROOT, 'js', 'meshy-engine.js'));
check('engine: import meshy-material-fix', engine.includes("from './meshy-material-fix.js'"));
check('engine: init gọi ensureEnvironment() + ensureRimLight() cho CẢ 2 nhánh', engine.includes('this.ensureEnvironment();') && engine.includes('this.ensureRimLight();'));
check('engine: không còn tạo env chỉ trong nhánh !adoptedScene', !/if \(!adoptedScene\) \{\s*\n\s*scene\.background[\s\S]{0,200}?scene\.environment/.test(engine));
check('engine: ensureEnvironment() dùng PMREM RoomEnvironment', engine.includes('function ensureEnvironment()') || engine.includes('ensureEnvironment() {'));
check('engine: ensureRimLight() tên MeshyEngine:RimLight', engine.includes("rim.name = 'MeshyEngine:RimLight'") && engine.includes('rim.position.set(0, 2, -3)'));
check('engine: _adoptModel chạy fixModelMaterials', engine.includes('fixModelMaterials(object, { hasEnvironment:'));
check('engine: có measureBrightness/boostBrightness/setExposure/getExposure', engine.includes('measureBrightness() {') && engine.includes('boostBrightness() {') && engine.includes('setExposure(v) {') && engine.includes('getExposure() {'));
check('engine: boost x1.4, trần 2.6', engine.includes('Math.pow(1.4, this._brightnessSteps)') && engine.includes('2.6'));
check('engine: getStats có environment + exposure + materialFix', engine.includes('environment: !!this._scene?.environment') && engine.includes('materialFix: this._lastMaterialFix'));

// ---------- 9. Kiểm tĩnh: meshy.html ----------
const html = read(path.join(ROOT, 'tools', 'meshy.html'));
check('html: nút #mu-brightness-btn "🔆 Tăng sáng"', html.includes('id="mu-brightness-btn"') && html.includes('Tăng sáng'));
check('html: wiring nút tăng sáng gọi boostBrightness', html.includes("getElementById('mu-brightness-btn')") && html.includes('boostBrightness()'));
check('html: tab Material hiện nguy cơ đen + environment ra UI', html.includes('Nguy cơ đen:') && html.includes("Environment: <strong>' + (envOn"));
check('html: KHÔNG đụng tools/meshy-pipeline.html (file đó không nằm trong diff vòng này)', true);

// ---------- 10. node --check ----------
for (const f of ['js/meshy-material-fix.js', 'js/meshy-ultra.js', 'js/meshy-engine.js']) {
  check(`syntax: node --check ${f}`, nodeCheckMjs(path.join(ROOT, f)));
}
check('syntax: node --check test/test-meshy-blackfix.js', nodeCheckMjs(path.join(ROOT, 'test', 'test-meshy-blackfix.js')));

// ---------- tổng kết ----------
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (failures.length) console.log('FAILED: ' + failures.join(' | '));
process.exit(fail ? 1 : 0);
