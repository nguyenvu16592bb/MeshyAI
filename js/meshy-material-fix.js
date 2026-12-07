// meshy-material-fix.js — Sửa + kiểm material chống "nhân vật đen thui"
// (Đội Sửa + Kiểm 2026-12-07, sau báo cáo BAO-CAO-DEN-THUI.md).
//
// Bối cảnh: lỗi đen KHÔNG tái hiện trên headless (SwiftShader) — mọi file
// đều có màu. Nhưng soát code thấy các đường có thể gây đen trên GPU thật
// (Mali-G52): (1) scene.environment = null trên live (engine chỉ tạo
// PMREM RoomEnvironment khi KHÔNG nhận nuôi scene ultra — mà live luôn nhận
// nuôi); vật liệu kim loại không có env để phản xạ -> đen. (2) material
// metalness=1/roughness=1 do file thiếu hệ số (glTF mặc định). (3) vertexColors
// toàn 0 thì map x đen = đen. Module này sửa cả 3, KHÔNG import three nên
// chạy được cả trong Node (test-meshy-blackfix.js import trực tiếp).
//
// Quy tắc normalizeModelMaterials(object, { hasEnvironment }):
//  - Xét kim loại HIỆU DỤNG = hệ số file x trung bình kênh B của
//    metalnessMap (G cho roughness) — map có mà toàn trắng vẫn là kim loại
//    (đo thật: output GLB + kiếm LHX đều có metalnessMap=true nhưng
//    metalness=1/roughness=1). Không đo được map thì dùng hướng bảo thủ
//    (coi map như trắng).
//  - kim loại hiệu dụng > 0, không envMap:
//      + không có scene.environment -> hạ metalness -> 0 (an toàn nhất:
//        kim loại không env là đường đen chắc chắn nhất trên GPU thật).
//      + có scene.environment -> GIỮ metalness, nhưng nếu kim loại hiệu dụng
//        >= 0.95 và nhám hiệu dụng >= 0.9 thì hạ roughness -> 0.45 để phản
//        xạ env thấy được (lưỡi kiếm LHX, output GLB).
//  - MeshPhongMaterial không có metalness -> bỏ qua.
//  - Không đụng: color, map, emissive, side, opacity.
// Guard guardVertexColors(object):
//  - geometry có attribute color mà max component < 0.02 (toàn ~0) thì
//    set material.vertexColors = false (loader đã bật true vì có attribute).
// auditMaterialRisks(object, { hasEnvironment }):
//  - liệt kê nguy cơ đen còn lại để hiện ra UI (tab Material + #mu-log),
//    không tự sửa: metal cao + không env, vertexColors đen, color gần đen
//    mà không có map, map thiếu (map.image rỗng).
// Mọi hàm đều pure trên object có .traverse (THREE.Object3D thật hoặc stub
// trong test), không throw khi gặp field thiếu — ghi vào report thay vì crash.

export const BLACKFIX_VERSION = '1.0.0';
// Ngưỡng "gần 0" cho attribute color (0..1). Toàn < ngưỡng = đen.
export const VERTEX_COLOR_BLACK_MAX = 0.02;
// Ngưỡng "color gần đen" cho material.color (0..1 từng kênh).
export const MATERIAL_COLOR_BLACK_MAX = 0.05;
// Kim loại gần như gương + nhám tối đa thì hạ roughness về mức này khi có env.
export const METAL_ROUGHNESS_SAFE = 0.45;

function eachMaterial(object, fn) {
  if (!object || typeof object.traverse !== 'function') return;
  object.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m, i) => { if (m) fn(o, m, i); });
  });
}

function colorOf(m) {
  // THREE.Color có r/g/b; stub trong test dùng object { r, g, b } tương tự.
  const c = m && m.color;
  if (!c || !Number.isFinite(c.r) || !Number.isFinite(c.g) || !Number.isFinite(c.b)) return null;
  return { r: c.r, g: c.g, b: c.b };
}

// ---------------------------------------------------------------- sampler map kim loại
// glTF metallicRoughnessTexture: kênh B = metalness, kênh G = roughness
// (three cũng đọc đúng 2 kênh này cho metalnessMap / roughnessMap).
// sampleMapMeans(map) đo trung bình 2 kênh từ ảnh texture thật (32x32 mẫu).
// Trả null khi không đo được (chưa có ảnh, ảnh lỗi, canvas bị taint, hoặc
// chạy trong Node không có document) — lúc đó normalize dùng hướng bảo thủ
// (coi map như trắng, tức kim loại giữ nguyên hệ số).
export function sampleMapMeans(map) {
  try {
    if (!map || !map.image) return null;
    const img = map.image;
    const w = img.width, h = img.height;
    if (!w || !h) return null;
    let data = null;
    if (img.data && (img.data.length >= w * h * 4 || img.data.length >= w * h)) {
      data = img.data; // DataTexture: { data, width, height }
    } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const cv = document.createElement('canvas');
      cv.width = 32; cv.height = 32;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, 32, 32);
      data = ctx.getImageData(0, 0, 32, 32).data;
    } else {
      return null;
    }
    const px = img.data && img.data.length < w * h * 4 ? 1 : 4; // data 1 kênh?
    const n = Math.floor(data.length / px);
    if (n <= 0) return null;
    let sG = 0, sB = 0;
    for (let i = 0; i < n; i++) {
      if (px === 4) { sG += data[i * 4 + 1]; sB += data[i * 4 + 2]; }
      else { sG += data[i]; sB += data[i]; }
    }
    return { metalMean: +(sB / n / 255).toFixed(3), roughMean: +(sG / n / 255).toFixed(3) };
  } catch (e) {
    return null; // tainted canvas / ảnh lỗi — gọi phía trên dùng hướng bảo thủ
  }
}

// Hệ số kim loại/nhám HIỆU DỤNG của 1 material: hệ số file x trung bình map.
// Map có mà toàn trắng (mean ~1) thì vẫn kim loại như thường — KHÔNG được
// coi "có map" là an toàn (lỗi cũ: output GLB + lưỡi kiếm LHX đều có
// metalnessMap=true nhưng metalness=1/roughness=1 vẫn đen khi không env).
function effectiveMetalRough(m, opts = {}) {
  const sampler = opts.sampleMap || sampleMapMeans;
  let metalMean = null, roughMean = null;
  if ((m.metalnessMap || m.roughnessMap) && typeof sampler === 'function') {
    try {
      const s = sampler(m.metalnessMap || m.roughnessMap);
      if (s && Number.isFinite(s.metalMean)) metalMean = s.metalMean;
      if (s && Number.isFinite(s.roughMean)) roughMean = s.roughMean;
    } catch (e) { /* sampler lỗi — dùng hướng bảo thủ */ }
  }
  const effMetal = (Number.isFinite(m.metalness) ? m.metalness : 0) * (m.metalnessMap ? (metalMean ?? 1) : 1);
  const effRough = (Number.isFinite(m.roughness) ? m.roughness : 1) * (m.roughnessMap ? (roughMean ?? 1) : 1);
  return { effMetal: +effMetal.toFixed(3), effRough: +effRough.toFixed(3), metalMean, roughMean };
}

function maxColorComponent(geometry) {
  const attr = geometry && geometry.attributes && geometry.attributes.color;
  if (!attr || typeof attr.getComponent !== 'function') return null;
  const count = attr.count || 0;
  if (count <= 0) return null;
  let max = 0;
  // Quét tối đa 4096 đỉnh mẫu (đủ đại diện; attribute toàn 0 thì mẫu nào cũng 0).
  const step = Math.max(1, Math.floor(count / 4096));
  for (let i = 0; i < count; i += step) {
    const comps = attr.itemSize || 3;
    for (let k = 0; k < comps; k++) {
      const v = attr.getComponent(i, k);
      if (Number.isFinite(v) && v > max) max = v;
    }
    if (max > VERTEX_COLOR_BLACK_MAX) return max; // đã đủ sáng — dừng sớm
  }
  return max;
}

/**
 * Guard vertexColors: attribute color toàn ~0 -> tắt vertexColors.
 * @returns {{ checked: number, fixed: Array<{mesh, material, maxComponent}> }}
 */
export function guardVertexColors(object) {
  const report = { checked: 0, fixed: [] };
  if (!object || typeof object.traverse !== 'function') return report;
  object.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh)) return;
    const max = maxColorComponent(o.geometry);
    if (max === null) return; // không có attribute color
    report.checked++;
    if (max > VERTEX_COLOR_BLACK_MAX) return; // color thật — giữ nguyên
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (m && m.vertexColors) {
        m.vertexColors = false;
        if (m.needsUpdate !== undefined) m.needsUpdate = true;
        report.fixed.push({
          mesh: o.name || '(không tên)',
          material: m.name || '(không tên)',
          maxComponent: +max.toFixed(4),
        });
      }
    });
  });
  return report;
}

/**
 * Chuẩn hóa metalness/roughness chống đen.
 * @param {Object} object — Object3D chứa model.
 * @param {Object} [opts]
 * @param {boolean} [opts.hasEnvironment=false] — scene.environment đã bật chưa.
 * @returns {{ changed: Array, keptMetal: Array, checked: number }}
 *   changed: { mesh, material, field, from, to, reason }
 *   keptMetal: material kim loại được GIỮ vì đã có env (để log rõ).
 */
export function normalizeModelMaterials(object, opts = {}) {
  const hasEnvironment = !!opts.hasEnvironment;
  const report = { changed: [], keptMetal: [], checked: 0 };
  eachMaterial(object, (o, m) => {
    report.checked++;
    if (!Number.isFinite(m.metalness)) return; // MeshPhongMaterial...: không có metalness
    // Hệ số HIỆU DỤNG (đã nhân trung bình map): map trắng vẫn là kim loại.
    const { effMetal, effRough, metalMean } = effectiveMetalRough(m, opts);
    // Kim loại hiệu dụng < 0.05 (vd map gần như đen) coi như điện môi — giữ nguyên.
    if (!(effMetal >= 0.05)) {
      if (m.metalness > 0) report.keptMetal.push({ mesh: o.name || '(không tên)', material: m.name || '(không tên)', reason: `metalnessMap tối (kim loại hiệu dụng ${effMetal}) — coi như không kim loại` });
      return;
    }
    if (m.envMap) {
      report.keptMetal.push({ mesh: o.name || '(không tên)', material: m.name || '(không tên)', reason: 'có envMap riêng' });
      return;
    }
    if (!hasEnvironment) {
      const from = m.metalness;
      m.metalness = 0;
      if (m.needsUpdate !== undefined) m.needsUpdate = true;
      report.changed.push({
        mesh: o.name || '(không tên)',
        material: m.name || '(không tên)',
        field: 'metalness',
        from: +from.toFixed(3),
        to: 0,
        reason: `không có scene.environment — kim loại hiệu dụng ${effMetal} không env sẽ đen trên GPU thật`,
      });
      return;
    }
    // Có env: giữ metalness, nhưng kim loại rough hiệu dụng ~1 gần như không
    // phản xạ được gì thấy rõ -> hạ roughness để env hiện ra (đặc biệt lưỡi
    // kiếm LHX và output GLB — cả 2 đều có metalnessMap nhưng map trắng).
    if (effMetal >= 0.95 && Number.isFinite(m.roughness) && effRough >= 0.9) {
      const from = m.roughness;
      m.roughness = METAL_ROUGHNESS_SAFE;
      if (m.needsUpdate !== undefined) m.needsUpdate = true;
      report.changed.push({
        mesh: o.name || '(không tên)',
        material: m.name || '(không tên)',
        field: 'roughness',
        from: +from.toFixed(3),
        to: METAL_ROUGHNESS_SAFE,
        reason: `giữ metalness (đã có env) nhưng hạ roughness để phản xạ env thấy được (kim loại hiệu dụng ${effMetal}, nhám hiệu dụng ${effRough})`,
      });
    }
    report.keptMetal.push({ mesh: o.name || '(không tên)', material: m.name || '(không tên)', reason: 'có scene.environment' });
  });
  return report;
}

/**
 * Kiểm nguy cơ đen còn lại — chỉ báo, không sửa.
 * @returns {Array<{mesh, material, level, reason}>} level: 'risk' | 'warn'
 */
export function auditMaterialRisks(object, opts = {}) {
  const hasEnvironment = !!opts.hasEnvironment;
  const risks = [];
  if (!object || typeof object.traverse !== 'function') return risks;
  object.traverse((o) => {
    if (!o || (!o.isMesh && !o.isSkinnedMesh)) return;
    const meshName = o.name || '(không tên)';
    // vertexColors đen (kiểm trước cả khi material đã bị guard tắt — nếu
    // guard đã tắt thì không còn nguy cơ nên chỉ báo khi vertexColors còn bật).
    const max = maxColorComponent(o.geometry);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m) return;
      const matName = m.name || '(không tên)';
      if (max !== null && max <= VERTEX_COLOR_BLACK_MAX && m.vertexColors) {
        risks.push({ mesh: meshName, material: matName, level: 'risk', reason: `vertexColors bật nhưng attribute color toàn ~0 (max ${max.toFixed(3)}) — map x đen = đen` });
      }
      // Kim loại: xét hệ số HIỆU DỤNG (đã nhân trung bình map) — map trắng
      // vẫn là kim loại (output GLB + kiếm LHX đều có metalnessMap=true).
      const { effMetal, effRough } = effectiveMetalRough(m, opts);
      if (Number.isFinite(m.metalness) && effMetal >= 0.3 && !m.envMap && !hasEnvironment) {
        risks.push({ mesh: meshName, material: matName, level: 'risk', reason: `kim loại hiệu dụng ${effMetal} mà không có environment/envMap — kim loại không env sẽ đen` });
      }
      if (Number.isFinite(m.metalness) && effMetal >= 0.95 && Number.isFinite(m.roughness) && effRough >= 0.9 && hasEnvironment) {
        risks.push({ mesh: meshName, material: matName, level: 'warn', reason: `kim loại hiệu dụng ${effMetal}, nhám hiệu dụng ${effRough} — dù có env vẫn có thể tối, đã hạ roughness về ${METAL_ROUGHNESS_SAFE} nếu qua bước normalize` });
      }
      const c = colorOf(m);
      if (c && c.r <= MATERIAL_COLOR_BLACK_MAX && c.g <= MATERIAL_COLOR_BLACK_MAX && c.b <= MATERIAL_COLOR_BLACK_MAX && !m.map) {
        risks.push({ mesh: meshName, material: matName, level: 'risk', reason: `color gần đen (#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}) mà không có map — mặt này sẽ đen` });
      }
      // KHÔNG báo "map chưa tải xong" ở đây: texture FBX tải bất đồng bộ
      // (TextureLoader) nên lúc adopt map.image còn là ảnh rỗng 0x0 rồi mới
      // đầy dần — báo lúc này là false positive (đo thật: shipped FBX bị
      // cảnh báo oan trong khi texture audit 12 s sau báo đủ 2/2). Texture
      // thiếu thật đã có reportTexturesAsync/_auditTexturesAsync poll 12 s
      // báo riêng, không cần check này.
    });
  });
  return risks;
}

/** Chạy đủ 3 bước cho 1 model vừa nạp; trả về report gộp để log + hiện UI. */
export function fixModelMaterials(object, opts = {}) {
  const vc = guardVertexColors(object);
  const norm = normalizeModelMaterials(object, opts);
  const risks = auditMaterialRisks(object, opts);
  return { vertexColors: vc, normalize: norm, risks, hasEnvironment: !!opts.hasEnvironment };
}

/** Thống kê pixel RGBA (Uint8Array) vùng nhân vật — cùng định nghĩa với báo
 * cáo chẩn đoán: sáng = kênh max > 70; ấm = R > B + 20; gần-đen = max < 20.
 * Pure — dùng được cả trong Node test và trong trình duyệt sau readPixels. */
export function summarizePixels(pixels) {
  const n = Math.floor((pixels ? pixels.length : 0) / 4);
  if (n <= 0) return { brightPct: 0, warmPct: 0, nearBlackPct: 0, meanRGB: [0, 0, 0] };
  let bright = 0, warm = 0, nearBlack = 0, sr = 0, sg = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    const r = pixels[i * 4], g = pixels[i * 4 + 1], b = pixels[i * 4 + 2];
    const mx = Math.max(r, g, b);
    if (mx > 70) bright++;
    if (r > b + 20) warm++;
    if (mx < 20) nearBlack++;
    sr += r; sg += g; sb += b;
  }
  const pct = (v) => +(100 * v / n).toFixed(1);
  return {
    brightPct: pct(bright),
    warmPct: pct(warm),
    nearBlackPct: pct(nearBlack),
    meanRGB: [+(sr / n).toFixed(1), +(sg / n).toFixed(1), +(sb / n).toFixed(1)],
  };
}

/** Tóm tắt 1 dòng tiếng Việt cho #mu-log / status. */
export function formatMaterialFixReport(rep) {
  const parts = [];
  const n = rep.normalize.changed.length;
  const v = rep.vertexColors.fixed.length;
  const r = rep.risks.length;
  if (n === 0 && v === 0 && r === 0) return 'Material: không phát hiện nguy cơ đen (metalness/env/vertexColors đều ổn).';
  if (n) parts.push(`đã sửa ${n} chỗ (${rep.normalize.changed.map((c) => `${c.material}: ${c.field} ${c.from}→${c.to}`).join('; ')})`);
  if (v) parts.push(`đã tắt vertexColors đen ở ${v} mesh (${rep.vertexColors.fixed.map((f) => f.material).join(', ')})`);
  if (r) parts.push(`còn ${r} cảnh báo nguy cơ đen — xem tab Material`);
  else parts.push('không còn cảnh báo nguy cơ đen');
  return `Material chống-đen: ${parts.join(' · ')}.`;
}

export default {
  BLACKFIX_VERSION,
  VERTEX_COLOR_BLACK_MAX,
  MATERIAL_COLOR_BLACK_MAX,
  METAL_ROUGHNESS_SAFE,
  guardVertexColors,
  normalizeModelMaterials,
  auditMaterialRisks,
  fixModelMaterials,
  summarizePixels,
  sampleMapMeans,
  formatMaterialFixReport,
};
