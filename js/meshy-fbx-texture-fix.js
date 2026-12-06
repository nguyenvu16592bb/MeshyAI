// meshy-fbx-texture-fix.js — Đội MÀU (2026-12-07).
// Sửa triệt để lỗi FBX nạp lên trang tools/meshy.html bị MẤT MÀU (tím/xanh).
//
// NGUYÊN NHÂN GỐC (đo thật trên file hoathuong3-shipped.fbx, FBX 7400):
// file có 2 Video nhúng cùng tên "HoaThuong_Body_0.png":
//   Video 1000115 — Content 1.692.621 B, PNG 1024 — texture Diffuse (màu thật,
//     trung bình (181,131,89), 0% xanh-tím), nối vào Material qua DiffuseColor.
//   Video 1000117 — Content 1.962.810 B, PNG 1024 — texture Normal (trung bình
//     (126,128,247), 99,9% xanh-tím), nối vào Material qua NormalMap.
// FBXLoader r160 (parseImages) gom ảnh nhúng vào dict `blobs` KHÓA BẰNG TÊN
// FILE (blobs[RelativeFilename || Filename] = image) nên video thứ 2 ghi đè
// video thứ nhất: cả 2 texture đều trỏ cùng 1 blob URL = ảnh NORMAL MAP.
// Kết quả đo headless trước sửa: material.map và material.normalMap có trung
// bình pixel Y HỆT nhau (124,126,246), 99,8% pixel xanh-tím — toàn bộ nhân
// vật render bằng normal map thay cho texture màu. Material DiffuseColor
// (1,1,1), colorSpace map = srgb đều ĐÚNG nên không phải lỗi gamma/material.
//
// CÁCH SỬA: trước khi gọi FBXLoader.parse, đổi tên các Video nhúng TRÙNG TÊN
// thành tên riêng (giữ nguyên độ dài byte để không phá cấu trúc file nhị
// phân — vd "HoaThuong_Body_0.png" -> "HoaThuong_Body_1.png"), áp cho cả
// FileName + RelativeFilename của Video đó. FBXLoader sau đó tạo 2 blob URL
// khác nhau, map = diffuse thật, normalMap = normal thật. File gốc không bị
// động vào (hàm làm việc trên bản sao bytes); parse lỗi thì trả bytes gốc.
//
// Kèm auditModelTextures(): kiểm sau nạp xem texture nào giữ được/mất (vd
// FBX trỏ file ngoài không kèm theo, texture TGA/DDS/PSD mà FBXLoader không
// hỗ trợ) để trang báo rõ tên texture + lý do thay vì hiện màu sai im lặng.
// Module thuần (không DOM/window), dùng được cả trong Node để unit-test.
const FBX_MAGIC = 'Kaydara FBX Binary';

// Đổi 1 ký tự (giữ nguyên độ dài) trong tên file để hết trùng, ưu tiên đổi
// ký tự cuối của phần tên (trước dấu chấm mở rộng). Trả null nếu không đổi được.
function makeUniqueName(name, used) {
  const dot = name.lastIndexOf('.');
  const stemEnd = dot > 0 ? dot : name.length;
  const nextChar = (c) => {
    if (c >= '0' && c < '9') return String.fromCharCode(c.charCodeAt(0) + 1);
    if (c === '9') return '8';
    if (c >= 'a' && c < 'z') return String.fromCharCode(c.charCodeAt(0) + 1);
    if (c === 'z') return 'y';
    if (c >= 'A' && c < 'Z') return String.fromCharCode(c.charCodeAt(0) + 1);
    if (c === 'Z') return 'Y';
    return null;
  };
  for (let i = stemEnd - 1; i >= 0; i--) {
    const rep = nextChar(name[i]);
    if (!rep) continue;
    const cand = name.slice(0, i) + rep + name.slice(i + 1);
    if (!used.has(cand)) return cand;
  }
  return null;
}

// ---- FBX nhị phân: đọc cây node, trả vị trí (offset) của chuỗi FileName /
// RelativeFilename trong từng node Video. Chỉ đọc đủ để tìm Video, không
// parse toàn bộ nội dung (Content ảnh lớn được bỏ qua bằng endOffset).
function collectVideoNameSpansBinary(u8) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const version = view.getUint32(23, true);
  const is64 = version >= 7500;
  const uSize = is64 ? 8 : 4;
  const nullSize = is64 ? 25 : 13;
  const readUInt = (off) => (is64
    ? Number(view.getBigUint64(off, true))
    : view.getUint32(off, true));
  // Đọc 1 node tại off. Trả { name, end, propsEnd, props, children }.
  // props: [{ type, valueOff, valueLen, value }] — chỉ giữ chuỗi (S) và số.
  function readNode(off) {
    const end = readUInt(off);
    if (end === 0) return null;
    const numProps = readUInt(off + uSize);
    const propListLen = readUInt(off + 2 * uSize);
    const nameLen = u8[off + 3 * uSize];
    const nameOff = off + 3 * uSize + 1;
    let name = '';
    for (let i = 0; i < nameLen; i++) name += String.fromCharCode(u8[nameOff + i]);
    let p = nameOff + nameLen;
    const props = [];
    for (let n = 0; n < numProps; n++) {
      const type = String.fromCharCode(u8[p]);
      p += 1;
      if (type === 'S' || type === 'R') {
        const len = view.getUint32(p, true);
        p += 4;
        let value = null;
        if (type === 'S') {
          value = '';
          for (let i = 0; i < len; i++) value += String.fromCharCode(u8[p + i]);
        }
        props.push({ type, valueOff: p, valueLen: len, value });
        p += len;
      } else if (type === 'Y') { props.push({ type, value: view.getInt16(p, true) }); p += 2; }
      else if (type === 'C') { props.push({ type, value: u8[p] }); p += 1; }
      else if (type === 'I') { props.push({ type, value: view.getInt32(p, true) }); p += 4; }
      else if (type === 'F') { props.push({ type, value: view.getFloat32(p, true) }); p += 4; }
      else if (type === 'D') { props.push({ type, value: view.getFloat64(p, true) }); p += 8; }
      else if (type === 'L') { props.push({ type, value: Number(view.getBigInt64(p, true)) }); p += 8; }
      else if (type === 'f' || type === 'd' || type === 'l' || type === 'i' || type === 'b' || type === 'c') {
        const arrLen = view.getUint32(p, true);
        const encoding = view.getUint32(p + 4, true);
        const compLen = view.getUint32(p + 8, true);
        void arrLen; void encoding;
        p += 12 + compLen;
        props.push({ type, value: null });
      } else {
        throw new Error(`FBX: kiểu property lạ "${type}" tại offset ${p - 1}`);
      }
    }
    void propListLen;
    const children = [];
    let cp = p;
    while (cp + nullSize <= end) {
      let allZero = true;
      for (let i = 0; i < nullSize; i++) { if (u8[cp + i] !== 0) { allZero = false; break; } }
      if (allZero) break;
      const child = readNode(cp);
      if (!child) break;
      children.push(child);
      cp = child.end;
    }
    return { name, end, props, children };
  }
  const videos = [];
  const walk = (node) => {
    if (node.name === 'Video') videos.push(node);
    for (const c of node.children) walk(c);
  };
  let off = 27;
  while (off + nullSize <= u8.length) {
    let allZero = true;
    for (let i = 0; i < nullSize; i++) { if (u8[off + i] !== 0) { allZero = false; break; } }
    if (allZero) break;
    const node = readNode(off);
    if (!node) break;
    walk(node);
    off = node.end;
  }
  // Mỗi Video: span của FileName + RelativeFilename (prop chuỗi đầu tiên).
  return videos.map((v) => {
    const spans = [];
    for (const c of v.children) {
      if ((c.name === 'FileName' || c.name === 'RelativeFilename') && c.props[0] && c.props[0].type === 'S') {
        spans.push({ field: c.name, valueOff: c.props[0].valueOff, valueLen: c.props[0].valueLen, value: c.props[0].value });
      }
    }
    return { spans };
  });
}

function dedupeBinary(input) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  const out = src.slice(); // bản sao — bytes gốc không bị động vào
  const videos = collectVideoNameSpansBinary(src);
  const used = new Set();
  const renamed = [];
  for (const v of videos) {
    const rel = v.spans.find((s) => s.field === 'RelativeFilename');
    const fn = v.spans.find((s) => s.field === 'FileName');
    const key = (rel && rel.value) || (fn && fn.value) || '';
    if (!key) continue;
    if (!used.has(key)) { used.add(key); continue; }
    const next = makeUniqueName(key, used);
    if (!next) { renamed.push({ from: key, to: null, unresolved: true }); continue; }
    used.add(next);
    for (const s of v.spans) {
      if (s.valueLen !== next.length) continue; // chỉ ghi khi cùng độ dài
      for (let i = 0; i < next.length; i++) out[s.valueOff + i] = next.charCodeAt(i) & 0xff;
    }
    renamed.push({ from: key, to: next });
  }
  return { bytes: out.buffer, renamed, format: 'binary', applied: renamed.some((r) => r.to) };
}

// ---- FBX ASCII: tìm block Video: {...} (đếm ngoặc), đổi tên trùng trong đó.
function dedupeAscii(input) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  let text = '';
  for (let i = 0; i < src.length; i++) text += String.fromCharCode(src[i]);
  const used = new Set();
  const renamed = [];
  let cursor = 0;
  const outParts = [];
  let lastEnd = 0;
  const applyBlock = (blockStart, blockEnd) => {
    const block = text.slice(blockStart, blockEnd);
    // ASCII FBX viết "Filename" (n thường), nhị phân viết node "FileName"
    // (N hoa) — chấp nhận cả 2; RelativeFilename đặt trước trong alternation.
    const nameRe = /((RelativeFilename|FileName|Filename):\s*")[^"]*(")/g;
    const spans = [];
    let m;
    while ((m = nameRe.exec(block)) !== null) spans.push({ field: m[2], start: blockStart + m.index + m[1].length, end: blockStart + m.index + m[0].length - 1, value: block.slice(m.index + m[1].length, m.index + m[0].length - 1) });
    if (!spans.length) return;
    const key = (spans.find((s) => s.field === 'RelativeFilename') || spans[0]).value;
    if (!used.has(key)) { used.add(key); return; }
    const next = makeUniqueName(key, used);
    if (!next) { renamed.push({ from: key, to: null, unresolved: true }); return; }
    used.add(next);
    // Ghi đè trong text (cùng độ dài nên offset sau không lệch).
    for (const s of spans) {
      if (s.value.length !== next.length) continue;
      text = text.slice(0, s.start) + next + text.slice(s.end);
    }
    renamed.push({ from: key, to: next });
  };
  while (true) {
    const vi = text.indexOf('Video:', cursor);
    if (vi < 0) break;
    const open = text.indexOf('{', vi);
    if (open < 0) break;
    let depth = 0;
    let j = open;
    for (; j < text.length; j++) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}') { depth--; if (depth === 0) break; }
    }
    applyBlock(open, j + 1);
    cursor = j + 1;
  }
  void outParts; void lastEnd;
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return { bytes: bytes.buffer, renamed, format: 'ascii', applied: renamed.some((r) => r.to) };
}

/**
 * Đổi tên các texture nhúng TRÙNG TÊN trong file FBX để FBXLoader không ghi
 * đè blob của chúng lên nhau. Không bao giờ throw: lỗi thì trả bytes gốc.
 * @param {ArrayBuffer|Uint8Array} input
 * @returns {{bytes: ArrayBuffer, renamed: Array, format: string, applied: boolean, error?: string}}
 */
export function dedupeFbxEmbeddedFilenames(input) {
  try {
    const src = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (src.length < 27) return { bytes: src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength), renamed: [], format: 'unknown', applied: false };
    let magic = '';
    for (let i = 0; i < 18; i++) magic += String.fromCharCode(src[i]);
    if (magic === 'Kaydara FBX Binary') return dedupeBinary(src);
    // ASCII FBX bắt đầu bằng comment "; FBX ..."
    let head = '';
    for (let i = 0; i < Math.min(64, src.length); i++) head += String.fromCharCode(src[i]);
    if (head.includes('FBX')) return dedupeAscii(src);
    return { bytes: src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength), renamed: [], format: 'unknown', applied: false };
  } catch (e) {
    const src = input instanceof Uint8Array ? input : new Uint8Array(input);
    return { bytes: src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength), renamed: [], format: 'unknown', applied: false, error: String((e && e.message) || e) };
  }
}

// ---- Đọc chuỗi Creator của file FBX (để biết exporter nào viết file) ----
function readFbxCreatorBinary(u8) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const version = view.getUint32(23, true);
  const is64 = version >= 7500;
  const uSize = is64 ? 8 : 4;
  const nullSize = is64 ? 25 : 13;
  const readUInt = (off) => (is64 ? Number(view.getBigUint64(off, true)) : view.getUint32(off, true));
  let off = 27;
  while (off + nullSize <= u8.length) {
    let allZero = true;
    for (let i = 0; i < nullSize; i++) { if (u8[off + i] !== 0) { allZero = false; break; } }
    if (allZero) break;
    const end = readUInt(off);
    if (end === 0 || end <= off) break;
    const numProps = readUInt(off + uSize);
    const nameLen = u8[off + 3 * uSize];
    const nameOff = off + 3 * uSize + 1;
    let name = '';
    for (let i = 0; i < nameLen; i++) name += String.fromCharCode(u8[nameOff + i]);
    if (name === 'Creator' && numProps >= 1) {
      let p = nameOff + nameLen;
      const type = String.fromCharCode(u8[p]);
      if (type === 'S') {
        const len = view.getUint32(p + 1, true);
        let s = '';
        for (let i = 0; i < len; i++) s += String.fromCharCode(u8[p + 5 + i]);
        return s;
      }
      return null;
    }
    off = end;
  }
  return null;
}

/**
 * Đọc chuỗi Creator của file FBX ("Blender (stable FBX IO)...",
 * "Meshy Ultra Pro — FBX binary 7.4 exporter (browser)", ...).
 * Trả null khi không đọc được. Không throw.
 */
export function detectFbxCreator(input) {
  try {
    const src = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (src.length < 27) return null;
    let magic = '';
    for (let i = 0; i < 18; i++) magic += String.fromCharCode(src[i]);
    if (magic === 'Kaydara FBX Binary') return readFbxCreatorBinary(src);
    let text = '';
    for (let i = 0; i < Math.min(4096, src.length); i++) text += String.fromCharCode(src[i]);
    const m = text.match(/Creator:\s*"([^"]*)"/);
    return m ? m[1] : null;
  } catch (e) { return null; }
}

/**
 * Đặt flipY cho toàn bộ texture của model (mọi kênh). Dùng cho FBX do
 * exporter "Meshy Ultra Pro" (js/meshy-fbx-export.js) viết: exporter này ghi
 * UV y nguyên từ three.js (không lật V) nên phải đọc với flipY=false như
 * glTF; để flipY=true mặc định của TextureLoader thì texture bị lật dọc —
 * mặt lấy nhầm vùng áo/khăn của atlas (đo thật: flipY=true mặt loang
 * vàng/đỏ, flipY=false mặt đúng như bản GLB). File Blender xuất thì NGƯỢC
 * LẠI (flipY=true mặc định mới đúng — đo thật trên hoathuong3_9clips.fbx),
 * nên CHỈ áp khi Creator chứa "Meshy Ultra Pro", file khác giữ mặc định.
 * Trả số texture đã đặt.
 */
export function applyFbxTextureFlipY(object, flipY) {
  let n = 0;
  if (!object) return n;
  object.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      if (!m) continue;
      for (const [slot] of TEXTURE_SLOTS) {
        const t = m[slot];
        if (t && t.flipY !== flipY) { t.flipY = flipY; t.needsUpdate = true; n++; }
      }
    }
  });
  return n;
}

// ---- Audit texture sau nạp -----------------------------------------------
export const TEXTURE_SLOTS = [
  ['map', 'màu (diffuse/baseColor)'],
  ['normalMap', 'normal'],
  ['metalnessMap', 'metalness'],
  ['roughnessMap', 'roughness'],
  ['aoMap', 'ambient occlusion'],
  ['emissiveMap', 'emissive'],
  ['alphaMap', 'alpha'],
  ['bumpMap', 'bump'],
  ['displacementMap', 'displacement'],
  ['specularMap', 'specular'],
];

function textureSrc(t) {
  const img = t && t.image;
  if (!img) return 'chưa có ảnh';
  if (typeof img === 'string') return img.slice(0, 80);
  if (img.src) {
    if (img.src.startsWith('blob:')) return 'ảnh nhúng (blob URL)';
    if (img.src.startsWith('data:')) return 'ảnh nhúng (data URI)';
    return img.src.slice(0, 120);
  }
  return 'ảnh nhúng (ImageBitmap/HTMLImage)';
}

/**
 * Kiểm thật từng texture của model đã nạp: texture có ảnh không, kích thước,
 * colorSpace, map/normalMap có đang dùng chung 1 ảnh không (dấu hiệu lỗi
 * FBX trùng tên). Trả { total, okCount, missing, details, sharedMapNormal }.
 */
export function auditModelTextures(object) {
  const details = [];
  let sharedMapNormal = false;
  if (!object) return { total: 0, okCount: 0, missing: [], details, sharedMapNormal };
  object.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      if (!m) continue;
      if (m.map && m.normalMap && m.map.image && m.map.image === m.normalMap.image) sharedMapNormal = true;
      for (const [slot, label] of TEXTURE_SLOTS) {
        const t = m[slot];
        if (!t) continue;
        const img = t.image;
        const w = img ? (img.naturalWidth || img.width || 0) : 0;
        const h = img ? (img.naturalHeight || img.height || 0) : 0;
        const ok = w > 0 && h > 0;
        details.push({
          mesh: o.name || '(không tên)', material: m.name || '(không tên)',
          materialType: m.type || null, slot, slotLabel: label,
          ok, width: w, height: h,
          colorSpace: t.colorSpace || '',
          textureName: t.name || null,
          src: textureSrc(t),
        });
      }
    }
  });
  const missing = details.filter((d) => !d.ok);
  return { total: details.length, okCount: details.length - missing.length, missing, details, sharedMapNormal };
}

export function formatTextureAudit(audit) {
  if (!audit || audit.total === 0) return 'Model này không dùng texture nào (chỉ màu trơn).';
  const lines = [`Texture: giữ được ${audit.okCount}/${audit.total}.`];
  if (audit.sharedMapNormal) lines.push('CẢNH BÁO: map màu và normalMap đang dùng chung 1 ảnh — màu sẽ bị tím/xanh (lỗi FBX trùng tên texture nhúng).');
  for (const m of audit.missing) {
    lines.push(`THIẾU texture: mesh "${m.mesh}" / material "${m.material}" / kênh ${m.slotLabel} (${m.slot}) — ${m.src === 'chưa có ảnh' ? 'không tải được ảnh (file ngoài không kèm theo, hoặc định dạng TGA/DDS/PSD không hỗ trợ)' : 'ảnh lỗi (' + m.src + ')'}.`);
  }
  return lines.join('\n');
}
