// meshy-fbx-export.js — Xuất FBX binary 7.4 trong trình duyệt + tự kiểm bằng FBXLoader.
// Đội 2, 2026-12-06.
//
// "FBX xuất trong trình duyệt theo chuẩn đã kiểm, không phải xuất từ Blender":
// file viết theo đúng FBX binary 7.4 đã đo từ file thật (Blender export
// lenhhosung_1bai_10s.fbx + Tripo Meshy_AI…fbx trên đĩa):
//  - header 23 byte "Kaydara FBX Binary  \0\x1a\0" + version u32 7400;
//  - node 32-bit (endOffset/numProps/propListLen u32, nameLen u8), null record
//    13 byte 0 ở cuối node có con; footer 160 byte + pad 16-byte;
//  - tên object dạng "tên\0\x01Class" (byte NUL + 0x01 + class) — FBXLoader
//    cắt chuỗi ở byte NUL nên đọc được đúng tên ("T", "Hips", "Scene"...);
//  - Objects: Model (Null/LimbNode/Mesh) + Geometry (Vertices,
//    PolygonVertexIndex, LayerElementNormal/UV/Material) + Material (Phong) +
//    Texture/Video (Content = bytes ảnh nhúng) + Deformer Skin/Cluster
//    (Indexes/Weights/Transform/TransformLink) + Pose BindPose +
//    AnimStack/AnimLayer/AnimCurveNode/AnimCurve (KeyTime ticks
//    46186158000/s, KeyValueFloat, KeyAttrFlags linear 0x4004);
//  - Connections OO/OP đúng chiều loader đọc (xem ghi chú từng chỗ).
//  - RotationOrder = 5 (XYZ) cho mọi Model — khớp Euler XYZ three.js xuất;
//    loader mặc định 'ZYX' nếu thiếu nên BẮT BUỘC phải ghi.
//  - Đơn vị: 'cm' = tọa độ ×100, UnitScaleFactor 1.0 (chuẩn FBX); 'm' = ×1,
//    UnitScaleFactor 100.0. FBXLoader KHÔNG áp UnitScaleFactor khi đọc nên
//    file 'cm' đọc lại bằng three sẽ to gấp 100× — validator trừ hao đúng
//    tỉ lệ này, không tính là lỗi.
//  - Clip: lấy mẫu (sample) track three.js ở 30 fps, nội suy tuyến tính
//    (position/scale) + slerp (quaternion); kênh đứng yên thì bỏ (file gọn).
//  - Không ghi đè file gốc: chỉ tạo Blob mới để tải xuống; backup/rollback
//    vẫn do MeshyUltra quản lý.
//
// Kiểm: sau khi xuất, đọc ngược bằng FBXLoader (validateFbx) và đối chiếu
// verts / xương / tên clip / thời lượng / bbox (đã nhân tỉ lệ đơn vị).

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

export const FBX_VERSION = 7400;
const FBX_TICKS_PER_SEC = 46186158000;
const SAMPLE_FPS = 30;

// ---------------------------------------------------------------------------
// Byte buffer (ghi tuần tự, backpatch endOffset)
// ---------------------------------------------------------------------------
class Buf {
  constructor(cap = 1 << 20) {
    this.b = new Uint8Array(cap);
    this.pos = 0;
  }
  ensure(n) {
    if (this.pos + n <= this.b.length) return;
    let cap = this.b.length;
    while (cap < this.pos + n) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.b.subarray(0, this.pos));
    this.b = nb;
  }
  view() { return new DataView(this.b.buffer, 0, this.b.length); }
  u8(v) { this.ensure(1); this.b[this.pos++] = v & 0xff; }
  u32(v) { this.ensure(4); this.view().setUint32(this.pos, v >>> 0, true); this.pos += 4; }
  i32(v) { this.ensure(4); this.view().setInt32(this.pos, v | 0, true); this.pos += 4; }
  f32(v) { this.ensure(4); this.view().setFloat32(this.pos, v, true); this.pos += 4; }
  f64(v) { this.ensure(8); this.view().setFloat64(this.pos, v, true); this.pos += 8; }
  i64(v) { this.ensure(8); this.view().setBigInt64(this.pos, BigInt(v), true); this.pos += 8; }
  bytes(u8arr) { this.ensure(u8arr.length); this.b.set(u8arr, this.pos); this.pos += u8arr.length; }
  setU32(at, v) { this.view().setUint32(at, v >>> 0, true); }
  result() { return this.b.slice(0, this.pos); }
}

const ZERO13 = new Uint8Array(13);
const utf8 = (s) => new TextEncoder().encode(s);

// Node: { name, props: [{t, v}], children: [node] }
const N = (name, props = [], children = []) => ({ name, props, children });
const S = (v) => ({ t: 'S', v: String(v) });
const I = (v) => ({ t: 'I', v: Math.trunc(v) || 0 });
const L = (v) => ({ t: 'L', v: BigInt(v) });
const D = (v) => ({ t: 'D', v: Number(v) || 0 });
const F = (v) => ({ t: 'F', v: Number(v) || 0 });
const C = (v) => ({ t: 'C', v: !!v });
const R = (v) => ({ t: 'R', v });
const dArr = (v) => ({ t: 'd', v: v instanceof Float64Array ? v : Float64Array.from(v) });
const fArr = (v) => ({ t: 'f', v: v instanceof Float32Array ? v : Float32Array.from(v) });
const iArr = (v) => ({ t: 'i', v: v instanceof Int32Array ? v : Int32Array.from(v) });
const lArr = (v) => ({ t: 'l', v: v instanceof BigInt64Array ? v : BigInt64Array.from(v) });

// Tên object FBX binary: "tên\0\x01Class" (xem đầu file).
const oname = (name, cls) => `${String(name).replace(/[\u0000-\u001f]/g, '_')}\u0000\u0001${cls}`;

// P node trong Properties70: [S tên, S kiểu1, S kiểu2, S cờ, giá trị...]
function P(name, t1, t2, flags, vals) {
  const props = [S(name), S(t1), S(t2), S(flags)];
  for (const v of vals) props.push(v);
  return N('P', props);
}
const PD = (v) => D(v);
const PI = (v) => I(v);
const PS = (v) => S(v);
const PL = (v) => L(v);
const PC = (v) => C(v);
const props70 = (list) => N('Properties70', [], list);

function writeProp(buf, p) {
  switch (p.t) {
    case 'C': buf.u8(0x43); buf.u8(p.v ? 1 : 0); break;
    case 'D': buf.u8(0x44); buf.f64(p.v); break;
    case 'F': buf.u8(0x46); buf.f32(p.v); break;
    case 'I': buf.u8(0x49); buf.i32(p.v); break;
    case 'L': buf.u8(0x4c); buf.i64(p.v); break;
    case 'S': { buf.u8(0x53); const b = utf8(p.v); buf.u32(b.length); buf.bytes(b); break; }
    case 'R': { buf.u8(0x52); const b = p.v instanceof Uint8Array ? p.v : new Uint8Array(p.v); buf.u32(b.length); buf.bytes(b); break; }
    case 'd': case 'f': case 'i': case 'l': {
      buf.u8(p.t.charCodeAt(0));
      const arr = p.v;
      buf.u32(arr.length);
      buf.u32(0); // encoding 0 = raw (không nén zlib — loader đọc được)
      buf.u32(arr.byteLength);
      buf.bytes(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
      break;
    }
    default: throw new Error(`meshy-fbx: kiểu property lạ: ${p.t}`);
  }
}

function writeNode(buf, node) {
  const endOffPos = buf.pos;
  buf.u32(0); // endOffset — backpatch sau
  buf.u32(node.props.length);
  const propLenPos = buf.pos;
  buf.u32(0); // propertyListLen — backpatch sau
  const nameB = utf8(node.name);
  buf.u8(nameB.length);
  buf.bytes(nameB);
  const propsStart = buf.pos;
  for (const p of node.props) writeProp(buf, p);
  buf.setU32(propLenPos, buf.pos - propsStart);
  const kids = node.children || [];
  for (const ch of kids) writeNode(buf, ch);
  if (kids.length) buf.bytes(ZERO13); // null record cuối danh sách con
  buf.setU32(endOffPos, buf.pos);
}

function serializeFbx(topNodes) {
  const buf = new Buf();
  // Header 23 byte: "Kaydara FBX Binary  " (21 byte incl. NUL) + 0x1a 0x00.
  buf.bytes(utf8('Kaydara FBX Binary  \u0000'));
  buf.u8(0x1a);
  buf.u8(0x00);
  buf.u32(FBX_VERSION);
  for (const n of topNodes) writeNode(buf, n);
  buf.bytes(ZERO13); // null record top-level
  // Footer 160 byte: 16 byte 0 + 4 byte 0 + version + 120 byte 0 + 16 byte 0.
  buf.bytes(new Uint8Array(16));
  buf.u32(0);
  buf.u32(FBX_VERSION);
  buf.bytes(new Uint8Array(120));
  buf.bytes(new Uint8Array(16));
  // Pad 16-byte alignment (như SDK).
  const pad = (16 - (buf.pos % 16)) % 16;
  if (pad) buf.bytes(new Uint8Array(pad));
  return buf.result();
}

// ---------------------------------------------------------------------------
// Helpers three.js
// ---------------------------------------------------------------------------
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m4 = new THREE.Matrix4();

function eulerDegFromQuat(q) {
  _e.setFromQuaternion(q, 'XYZ');
  return [_e.x * 180 / Math.PI, _e.y * 180 / Math.PI, _e.z * 180 / Math.PI];
}
// Matrix 4x4 column-major, tịnh tiến nhân tỉ lệ đơn vị (cm).
function matrixArray(m, posScale) {
  const e = m.elements;
  const out = new Float64Array(16);
  for (let i = 0; i < 16; i++) out[i] = e[i];
  out[12] *= posScale; out[13] *= posScale; out[14] *= posScale;
  return out;
}
function fmtBytes(n) {
  if (!(n >= 0)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
}

// Lấy mẫu 1 track three.js tại thời điểm t (nội suy tuyến tính / slerp).
function sampleTrack(track, t, out) {
  const times = track.times;
  const vals = track.values;
  const n = times.length;
  if (n === 0) return false;
  if (t <= times[0]) { for (let k = 0; k < out.length; k++) out[k] = vals[k]; return true; }
  if (t >= times[n - 1]) {
    const o = (n - 1) * out.length;
    for (let k = 0; k < out.length; k++) out[k] = vals[o + k];
    return true;
  }
  let i = 0;
  while (i < n - 2 && times[i + 1] < t) i++;
  const t0 = times[i];
  const t1 = times[i + 1];
  const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  const a = i * out.length;
  const b = (i + 1) * out.length;
  if (out.length === 4) {
    // quaternion: slerp
    _q.set(vals[a], vals[a + 1], vals[a + 2], vals[a + 3]);
    const qb = new THREE.Quaternion(vals[b], vals[b + 1], vals[b + 2], vals[b + 3]);
    _q.slerpQuaternions(_q, qb, Math.max(0, Math.min(1, f)));
    out[0] = _q.x; out[1] = _q.y; out[2] = _q.z; out[3] = _q.w;
  } else {
    for (let k = 0; k < out.length; k++) out[k] = vals[a + k] + (vals[b + k] - vals[a + k]) * f;
  }
  return true;
}

// Lấy mẫu toàn bộ clip cho 1 xương (theo tên xương GỐC trong three).
// Trả { T: {times, x[], y[], z[]}, R: {...}, S: {...} } — chỉ kênh nào chuyển động.
function sampleBoneClip(clip, boneSrcName, posScale) {
  const dur = clip.duration || 0;
  if (dur <= 0) return null;
  // round (không floor): dur float32 như 1.89999997 × 30 = 56.9999… mà floor
  // thì mất key cuối (Attack 1.9s đọc lại thành 1.867s — lỗi đã gặp 2026-12-06).
  const n = Math.max(2, Math.round(dur * SAMPLE_FPS) + 1);
  const times = new Float64Array(n);
  for (let i = 0; i < n; i++) times[i] = Math.min(dur, i / SAMPLE_FPS);
  const find = (suffix) => clip.tracks.find((tr) => tr.name === `${boneSrcName}.${suffix}`) || null;
  const out = {};
  const channels = [
    { key: 'T', suffix: 'position', size: 3, eps: 1e-5, scale: posScale },
    { key: 'R', suffix: 'quaternion', size: 4, eps: 1e-4, scale: 1 },
    { key: 'S', suffix: 'scale', size: 3, eps: 1e-4, scale: 1 },
  ];
  for (const ch of channels) {
    const track = find(ch.suffix);
    if (!track) continue;
    const vals = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    const tmp = new Float64Array(ch.size);
    let moved = false;
    const first = new Float64Array(ch.size);
    for (let i = 0; i < n; i++) {
      sampleTrack(track, times[i], tmp);
      if (ch.key === 'R') {
        _q.set(tmp[0], tmp[1], tmp[2], tmp[3]);
        const eul = eulerDegFromQuat(_q);
        vals[0][i] = eul[0]; vals[1][i] = eul[1]; vals[2][i] = eul[2];
        if (i === 0) first.set(eul);
        else if (Math.abs(eul[0] - first[0]) > 0.01 || Math.abs(eul[1] - first[1]) > 0.01 || Math.abs(eul[2] - first[2]) > 0.01) moved = true;
      } else {
        for (let k = 0; k < 3; k++) {
          vals[k][i] = tmp[k] * ch.scale;
          if (i === 0) first[k] = vals[k][i];
          else if (Math.abs(vals[k][i] - first[k]) > ch.eps * ch.scale) moved = true;
        }
      }
    }
    if (moved) out[ch.key] = { times, vals };
  }
  return Object.keys(out).length ? out : null;
}

// Texture: chụp ảnh texture three.js sang bytes (best-effort).
//  - Ảnh MÀU (map/emissive): JPEG q90 — nhẹ hơn PNG ~5× mà mắt thường
//    không phân biệt được (đo thật 2026-12-07, Đội B: baseColor ngựa 2048
//    mean |diff| 1,87/255 p99=9, HT3 1024 mean 1,02/255 p99=7). JPEG không
//    có alpha: ảnh có pixel trong suốt (alpha < 250, lấy mẫu) thì fallback
//    PNG để giữ alpha; toBlob JPEG fail thì fallback PNG.
//  - NORMAL MAP: LUÔN PNG — JPEG làm hỏng normal (đo thật: JPEG q95 +
//    renormalize sai số góc trung bình ngựa 1,35° nhưng HT3 1,84° > ngưỡng
//    1,5° nên không dùng JPEG cho normal — giữ PNG cho mọi file).
async function textureImageBytes(tex, wantJpeg = false) {
  try {
    const img = tex && tex.image;
    if (!img) return null;
    const w = img.videoWidth || img.naturalWidth || img.width;
    const h = img.videoHeight || img.naturalHeight || img.height;
    if (!w || !h) return null;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    let useJpeg = !!wantJpeg;
    if (useJpeg) {
      // Kiểm alpha (lấy mẫu ~262k pixel): có pixel trong suốt -> giữ PNG.
      try {
        const data = ctx.getImageData(0, 0, w, h).data;
        const step = Math.max(4, Math.floor((w * h) / 262144)) * 4;
        for (let i = 3; i < data.length; i += step) {
          if (data[i] < 250) { useJpeg = false; break; }
        }
      } catch (e) { useJpeg = false; } // không đọc được pixel -> an toàn: PNG
    }
    let blob = await new Promise((res) => cv.toBlob(res, useJpeg ? 'image/jpeg' : 'image/png', useJpeg ? 0.9 : undefined));
    if (!blob && useJpeg) blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
    if (!blob) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: useJpeg ? 'jpg' : 'png', w, h };
  } catch (e) {
    return null; // canvas tainted (cross-origin) hoặc ảnh chưa sẵn — bỏ qua
  }
}

async function collectTextures(mesh, wantEmbed) {
  const out = []; // { slot, name, fileName, bytes|null }
  if (!wantEmbed) return out;
  const mats = [];
  const pushMat = (m) => { if (m && !mats.includes(m)) mats.push(m); };
  if (Array.isArray(mesh.material)) mesh.material.forEach(pushMat);
  else pushMat(mesh.material);
  const slots = [
    { key: 'map', slot: 'DiffuseColor', jpeg: true }, // ảnh màu -> JPEG q90
    { key: 'normalMap', slot: 'NormalMap', jpeg: false }, // normal LUÔN PNG
    { key: 'emissiveMap', slot: 'EmissiveColor', jpeg: true }, // ảnh màu -> JPEG q90
  ];
  for (const m of mats) {
    for (const s of slots) {
      const tex = m[s.key];
      if (!tex) continue;
      const base = (tex.name || m.name || 'texture').replace(/[^\w.-]+/g, '_');
      const img = await textureImageBytes(tex, s.jpeg);
      const fileName = `${base}.${img ? img.ext : 'png'}`;
      out.push({ slot: s.slot, name: base, fileName, bytes: img ? img.bytes : null });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Build cây FBX
// ---------------------------------------------------------------------------
function modelProps70(lclPos, lclRotDeg, lclScale) {
  return props70([
    P('Lcl Translation', 'Lcl Translation', '', 'A+', [PD(lclPos[0]), PD(lclPos[1]), PD(lclPos[2])]),
    P('Lcl Rotation', 'Lcl Rotation', '', 'A+', [PD(lclRotDeg[0]), PD(lclRotDeg[1]), PD(lclRotDeg[2])]),
    P('Lcl Scaling', 'Lcl Scaling', '', 'A+', [PD(lclScale[0]), PD(lclScale[1]), PD(lclScale[2])]),
    P('RotationOrder', 'enum', '', '', [PI(5)]), // 5 = XYZ (khớp three.js)
    P('DefaultAttributeIndex', 'int', 'Integer', '', [PI(0)]),
    P('InheritType', 'enum', '', '', [PI(1)]),
  ]);
}
function modelNode(id, name, attrType, lclPos, lclRotDeg, lclScale) {
  return N('Model', [L(id), S(oname(name, 'Model')), S(attrType)], [
    N('Version', [I(232)]),
    modelProps70(lclPos, lclRotDeg, lclScale),
    N('MultiLayer', [I(0)]),
    N('MultiTake', [I(0)]),
    N('Shading', [C(true)]),
    N('Culling', [S('CullingOff')]),
  ]);
}
// Phân rã matrix world thành Lcl (pos đã nhân tỉ lệ đơn vị).
function worldLcl(obj, posScale) {
  obj.updateWorldMatrix(true, false);
  _m4.copy(obj.matrixWorld);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  _m4.decompose(pos, quat, scl);
  return {
    pos: [pos.x * posScale, pos.y * posScale, pos.z * posScale],
    rot: eulerDegFromQuat(quat),
    scl: [scl.x, scl.y, scl.z],
  };
}
function localLcl(obj, posScale) {
  return {
    pos: [obj.position.x * posScale, obj.position.y * posScale, obj.position.z * posScale],
    rot: eulerDegFromQuat(obj.quaternion),
    scl: [obj.scale.x, obj.scale.y, obj.scale.z],
  };
}

// ---------------------------------------------------------------------------
// Export chính
// ---------------------------------------------------------------------------
export async function exportFbx({ model, clips = [], options = {} } = {}) {
  const o = {
    clipScope: options.clipScope === 'all' ? 'all' : 'current',
    currentClipName: options.currentClipName || null,
    embedTextures: options.embedTextures !== false,
    keepSkin: options.keepSkin !== false,
    unit: options.unit === 'm' ? 'm' : 'cm',
    mixamoNames: options.mixamoNames !== false,
  };
  if (!model) return { ok: false, reason: 'no_model', message: 'Chưa có model để xuất FBX — tải file, nhân vật mẫu hoặc case Hòa Thượng 3 trước.' };
  model.updateMatrixWorld(true);
  let mesh = null;
  model.traverse((m) => {
    if (!mesh && (m.isSkinnedMesh || m.isMesh) && m.geometry && m.geometry.attributes && m.geometry.attributes.position) mesh = m;
  });
  if (!mesh) return { ok: false, reason: 'no_mesh', message: 'Model không có mesh nào để xuất FBX.' };
  const geo = mesh.geometry;
  const posScale = o.unit === 'cm' ? 100 : 1;
  const unitFactor = o.unit === 'cm' ? 1 : 100;

  // --- xương ---
  const skel = (o.keepSkin && mesh.isSkinnedMesh && mesh.skeleton) ? mesh.skeleton : null;
  const bones = skel ? skel.bones.filter((b) => b && b.isBone) : [];
  const boneSet = new Set(bones);
  const exportBoneName = (b) => {
    let n = (b.name || 'Bone').replace(/[\u0000-\u001f]/g, '_');
    if (o.mixamoNames) {
      // Bỏ tiền tố có sẵn ở mọi dạng ("mixamorig:Hips" lẫn "mixamorigHips"
      // — GLTFLoader đã sanitize ':' khi load) rồi mới thêm lại, tránh
      // "mixamorigmixamorigHips" (lỗi đã gặp 2026-12-06).
      n = n.replace(/^mixamorig:?/i, '');
      n = `mixamorig:${n}`;
    }
    return n;
  };
  const meshName = (mesh.name || 'Body').replace(/[\u0000-\u001f]/g, '_') || 'Body';

  // --- clip ---
  const allClips = Array.isArray(clips) ? clips : [];
  let exportClips = [];
  if (o.clipScope === 'all') exportClips = allClips.slice();
  else {
    const cur = allClips.find((c) => c.name === o.currentClipName) || null;
    if (cur) exportClips = [cur];
  }
  const maxDur = exportClips.reduce((m, c) => Math.max(m, c.duration || 0), 0);

  // --- texture nhúng ---
  const texEntries = await collectTextures(mesh, o.embedTextures);
  const embeddedCount = texEntries.filter((t) => t.bytes).length;

  // --- geometry ---
  const posAttr = geo.attributes.position;
  const vertCount = posAttr.count;
  const indexAttr = geo.index || null;
  const triCount = indexAttr ? indexAttr.count / 3 : vertCount / 3;
  if (!Number.isInteger(triCount) || triCount <= 0) {
    return { ok: false, reason: 'bad_geometry', message: 'Geometry không phải lưới tam giác — không xuất được FBX.' };
  }
  // Đọc tọa độ qua getX/getY/getZ — KHÔNG đọc .array trực tiếp: GLB của
  // Meshy có POSITION bufferView byteStride 8 (VEC3 uint16 + 2 byte đệm)
  // nên GLTFLoader tạo InterleavedBufferAttribute — .array chứa cả byte
  // đệm, đọc trực tiếp sẽ xô lệch toàn bộ đỉnh (đo thật 2026-12-07: ngựa
  // nguaf1 bbox đọc ngược sai max X 125,02 thay vì 33,18; HT3 không
  // stride nên không lộ). getX/getY/getZ tôn trọng stride + offset.
  const positions = new Float64Array(vertCount * 3);
  for (let v = 0; v < vertCount; v++) {
    positions[v * 3] = posAttr.getX(v) * posScale;
    positions[v * 3 + 1] = posAttr.getY(v) * posScale;
    positions[v * 3 + 2] = posAttr.getZ(v) * posScale;
  }
  // Index tam giác + pháp tuyến + UV theo polygon-vertex.
  const polyIndex = new Int32Array(triCount * 3);
  const polyCount = triCount * 3;
  const idxAt = (k) => (indexAttr ? indexAttr.getX(k) : k);
  for (let t = 0; t < triCount; t++) {
    const a = idxAt(t * 3), b = idxAt(t * 3 + 1), c = idxAt(t * 3 + 2);
    polyIndex[t * 3] = a; polyIndex[t * 3 + 1] = b; polyIndex[t * 3 + 2] = ~c; // -c-1: đóng polygon
  }
  let normalAttr = geo.attributes.normal;
  let normalOwner = null;
  if (!normalAttr) {
    normalOwner = geo.clone();
    normalOwner.computeVertexNormals();
    normalAttr = normalOwner.attributes.normal;
  }
  const normals = new Float64Array(polyCount * 3);
  for (let k = 0; k < polyCount; k++) {
    const vi = idxAt(k);
    normals[k * 3] = normalAttr.getX(vi); normals[k * 3 + 1] = normalAttr.getY(vi); normals[k * 3 + 2] = normalAttr.getZ(vi);
  }
  const uvAttr = geo.attributes.uv || null;
  let uvs = null;
  let uvIndex = null;
  if (uvAttr) {
    // Đọc qua getX/getY (như position): vừa tôn trọng stride (nếu có),
    // vừa đổi normalized uint16 về 0..1 — đọc .array trực tiếp sẽ ghi
    // nguyên giá trị 0..65535 làm UV sai hoàn toàn.
    uvs = new Float64Array(vertCount * 2);
    for (let v = 0; v < vertCount; v++) {
      uvs[v * 2] = uvAttr.getX(v);
      uvs[v * 2 + 1] = uvAttr.getY(v);
    }
    uvIndex = new Int32Array(polyCount);
    for (let k = 0; k < polyCount; k++) uvIndex[k] = idxAt(k);
  }

  // --- skin clusters ---
  const clusters = []; // { bone, indexes: [], weights: [] }
  if (skel) {
    const byBone = new Map();
    const si = geo.attributes.skinIndex;
    const sw = geo.attributes.skinWeight;
    if (si && sw) {
      const comps = Math.min(4, si.itemSize || 4);
      for (let v = 0; v < vertCount; v++) {
        for (let k = 0; k < comps; k++) {
          const w = sw.getComponent(v, k);
          if (w <= 0) continue;
          const bi = si.getComponent(v, k);
          const bone = skel.bones[bi];
          if (!bone || !boneSet.has(bone)) continue;
          if (!byBone.has(bone)) byBone.set(bone, { bone, indexes: [], weights: [] });
          const cl = byBone.get(bone);
          cl.indexes.push(v); cl.weights.push(w);
        }
      }
    }
    for (const bone of bones) if (byBone.has(bone)) clusters.push(byBone.get(bone));
  }

  // --- material ---
  const mat0 = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const matName = (mat0 && mat0.name ? mat0.name : `${meshName}Mat`).replace(/[\u0000-\u001f]/g, '_');
  const diffuse = mat0 && mat0.color ? [mat0.color.r, mat0.color.g, mat0.color.b] : [0.8, 0.8, 0.8];
  const opacity = mat0 && typeof mat0.opacity === 'number' ? mat0.opacity : 1;

  // --- cấp ID ---
  let nextId = 1000000;
  const nid = () => nextId++;
  const docId = nid();
  const rootId = nid();
  const meshModelId = nid();
  const geoId = nid();
  const matId = nid();
  const skinId = skel ? nid() : 0;
  const clusterIds = new Map();
  for (const cl of clusters) clusterIds.set(cl.bone, nid());
  const boneModelIds = new Map();
  for (const b of bones) boneModelIds.set(b, nid());
  const poseId = skel ? nid() : 0;
  const texIds = new Map();
  const vidIds = new Map();
  for (const t of texEntries) { texIds.set(t, nid()); vidIds.set(t, nid()); }

  // --- cây Objects ---
  const objects = [];
  // RootNode (Null)
  objects.push(modelNode(rootId, 'RootNode', 'Null', [0, 0, 0], [0, 0, 0], [1, 1, 1]));
  // Mesh Model
  const meshLcl = worldLcl(mesh, posScale);
  objects.push(modelNode(meshModelId, meshName, 'Mesh', meshLcl.pos, meshLcl.rot, meshLcl.scl));
  // Bone Models
  for (const b of bones) {
    const isRoot = !b.parent || !boneSet.has(b.parent);
    const lcl = isRoot ? worldLcl(b, posScale) : localLcl(b, posScale);
    objects.push(modelNode(boneModelIds.get(b), exportBoneName(b), 'LimbNode', lcl.pos, lcl.rot, lcl.scl));
  }
  // Geometry
  const geoChildren = [
    props70([]),
    N('GeometryVersion', [I(124)]),
    N('Vertices', [dArr(positions)]),
    N('PolygonVertexIndex', [iArr(polyIndex)]),
    N('LayerElementNormal', [I(0)], [
      N('Version', [I(102)]),
      N('Name', [S('Normals')]),
      N('MappingInformationType', [S('ByPolygonVertex')]),
      N('ReferenceInformationType', [S('Direct')]),
      N('Normals', [dArr(normals)]),
    ]),
  ];
  if (uvs) {
    geoChildren.push(N('LayerElementUV', [I(0)], [
      N('Version', [I(101)]),
      N('Name', [S('map1')]),
      N('MappingInformationType', [S('ByPolygonVertex')]),
      N('ReferenceInformationType', [S('IndexToDirect')]),
      N('UV', [dArr(uvs)]),
      N('UVIndex', [iArr(uvIndex)]),
    ]));
  }
  geoChildren.push(N('LayerElementMaterial', [I(0)], [
    N('Version', [I(101)]),
    N('Name', [S('material')]),
    N('MappingInformationType', [S('AllSame')]),
    N('ReferenceInformationType', [S('IndexToDirect')]),
    N('Materials', [iArr(new Int32Array([0]))]),
  ]));
  const layerElems = [
    N('LayerElement', [S('LayerElementNormal'), I(0)]),
  ];
  if (uvs) layerElems.push(N('LayerElement', [S('LayerElementUV'), I(0)]));
  layerElems.push(N('LayerElement', [S('LayerElementMaterial'), I(0)]));
  geoChildren.push(N('Layer', [I(0)], [N('Version', [I(0)]), ...layerElems]));
  objects.push(N('Geometry', [L(geoId), S(oname(meshName, 'Geometry')), S('Mesh')], geoChildren));
  // Material (Phong)
  objects.push(N('Material', [L(matId), S(oname(matName, 'Material')), S('')], [
    N('Version', [I(102)]),
    N('ShadingModel', [S('Phong')]),
    N('MultiLayer', [I(0)]),
    props70([
      P('ShadingModel', 'KString', '', '', [PS('Phong')]),
      P('MultiLayer', 'bool', '', '', [PC(false)]),
      P('EmissiveColor', 'Color', '', 'A', [PD(0), PD(0), PD(0)]),
      P('EmissiveFactor', 'Number', '', 'A', [PD(1)]),
      P('AmbientColor', 'Color', '', 'A', [PD(0.2), PD(0.2), PD(0.2)]),
      P('DiffuseColor', 'Color', '', 'A', [PD(diffuse[0]), PD(diffuse[1]), PD(diffuse[2])]),
      P('DiffuseFactor', 'Number', '', 'A', [PD(1)]),
      P('SpecularColor', 'Color', '', 'A', [PD(0.2), PD(0.2), PD(0.2)]),
      P('SpecularFactor', 'Number', '', 'A', [PD(1)]),
      P('Shininess', 'Number', '', 'A', [PD(20)]),
      P('Opacity', 'Number', '', 'A', [PD(opacity)]),
      P('TransparencyFactor', 'Number', '', 'A', [PD(1 - opacity)]),
    ]),
  ]));
  // Texture + Video
  for (const t of texEntries) {
    objects.push(N('Texture', [L(texIds.get(t)), S(oname(t.name, 'Texture')), S('')], [
      N('Type', [S('TextureVideoClip')]),
      N('Version', [I(202)]),
      N('TextureName', [S(oname(t.name, 'Texture'))]),
      N('Media', [S(oname(t.name, 'Video'))]),
      N('FileName', [S(t.fileName)]),
      N('RelativeFilename', [S(t.fileName)]),
      N('ModelUVTranslation', [D(0), D(0)]),
      N('ModelUVScaling', [D(1), D(1)]),
      N('ModelUVRotation', [D(0)]),
      N('TextureAlphaSource', [S('None')]),
      N('Cropping', [I(0), I(0), I(0), I(0)]),
      props70([]),
    ]));
    const vidChildren = [
      N('Type', [S('Clip')]),
      props70([]),
      N('FileName', [S(t.fileName)]),
      N('RelativeFilename', [S(t.fileName)]),
    ];
    if (t.bytes) vidChildren.push(N('Content', [R(t.bytes)]));
    objects.push(N('Video', [L(vidIds.get(t)), S(oname(t.name, 'Video')), S('Clip')], vidChildren));
  }
  // Deformer Skin + Cluster
  if (skel) {
    objects.push(N('Deformer', [L(skinId), S(oname(`${meshName} Skin`, 'Deformer')), S('Skin')], [
      N('Version', [I(101)]),
      N('Link_DeformAcuracy', [D(50)]),
    ]));
    mesh.updateWorldMatrix(true, false);
    const meshBind = matrixArray(mesh.matrixWorld, posScale);
    for (const cl of clusters) {
      const bone = cl.bone;
      bone.updateWorldMatrix(true, false);
      const boneBind = matrixArray(bone.matrixWorld, posScale);
      objects.push(N('Deformer', [L(clusterIds.get(bone)), S(oname(exportBoneName(bone), 'SubDeformer')), S('Cluster')], [
        N('Version', [I(100)]),
        N('UserData', [S(''), S('')]),
        N('Indexes', [iArr(new Int32Array(cl.indexes))]),
        N('Weights', [dArr(new Float64Array(cl.weights))]),
        N('Transform', [dArr(meshBind)]),
        N('TransformLink', [dArr(boneBind)]),
        N('TransformAssociateModel', [dArr(meshBind)]),
      ]));
    }
    // Pose BindPose: mesh + tất cả xương
    const poseNodes = [];
    poseNodes.push(N('PoseNode', [], [
      N('Node', [L(meshModelId)]),
      N('Matrix', [dArr(meshBind)]),
    ]));
    for (const b of bones) {
      b.updateWorldMatrix(true, false);
      poseNodes.push(N('PoseNode', [], [
        N('Node', [L(boneModelIds.get(b))]),
        N('Matrix', [dArr(matrixArray(b.matrixWorld, posScale))]),
      ]));
    }
    objects.push(N('Pose', [L(poseId), S(oname(`${meshName} BindPose`, 'Pose')), S('BindPose')], [
      N('Type', [S('BindPose')]),
      N('Version', [I(100)]),
      N('NbPoseNodes', [I(poseNodes.length)]),
      ...poseNodes,
    ]));
  }

  // --- Animation: AnimStack / AnimLayer / AnimCurveNode / AnimCurve ---
  const animObjects = [];
  const animConns = [];
  const clipSummaries = [];
  for (const clip of exportClips) {
    const stackId = nid();
    const layerId = nid();
    const durTicks = BigInt(Math.round((clip.duration || 0) * FBX_TICKS_PER_SEC));
    animObjects.push(N('AnimationStack', [L(stackId), S(oname(clip.name, 'AnimStack')), S('')], [
      props70([
        P('LocalStart', 'KTime', 'Time', '', [PL(0n)]),
        P('LocalStop', 'KTime', 'Time', '', [PL(durTicks)]),
        P('ReferenceStart', 'KTime', 'Time', '', [PL(0n)]),
        P('ReferenceStop', 'KTime', 'Time', '', [PL(durTicks)]),
      ]),
    ]));
    animObjects.push(N('AnimationLayer', [L(layerId), S(oname(clip.name, 'AnimLayer')), S('')], [
      props70([
        P('Weight', 'Number', '', 'A', [PD(100)]),
        P('Mute', 'bool', '', '', [PC(false)]),
        P('Solo', 'bool', '', '', [PC(false)]),
        P('Lock', 'bool', '', '', [PC(false)]),
      ]),
    ]));
    animConns.push(['OO', layerId, stackId]);
    let boneCount = 0;
    let keyCount = 0;
    for (const b of bones) {
      const sampled = sampleBoneClip(clip, b.name, posScale);
      if (!sampled) continue;
      boneCount++;
      const chNames = { T: 'Lcl Translation', R: 'Lcl Rotation', S: 'Lcl Scaling' };
      for (const ch of ['T', 'R', 'S']) {
        const data = sampled[ch];
        if (!data) continue;
        const cnId = nid();
        const defVal = ch === 'S' ? 1 : 0;
        animObjects.push(N('AnimationCurveNode', [L(cnId), S(oname(ch, 'AnimCurveNode')), S('')], [
          props70([
            P('d|X', 'Number', '', 'A', [PD(defVal)]),
            P('d|Y', 'Number', '', 'A', [PD(defVal)]),
            P('d|Z', 'Number', '', 'A', [PD(defVal)]),
          ]),
        ]));
        animConns.push(['OO', cnId, layerId]);
        animConns.push(['OP', cnId, boneModelIds.get(b), chNames[ch]]);
        const axes = ['X', 'Y', 'Z'];
        for (let a = 0; a < 3; a++) {
          const curveId = nid();
          const keyTimes = BigInt64Array.from(data.times, (t) => BigInt(Math.round(t * FBX_TICKS_PER_SEC)));
          const keyVals = Float32Array.from(data.vals[a]);
          animObjects.push(N('AnimationCurve', [L(curveId), S(oname('', 'AnimCurve')), S('')], [
            N('KeyVer', [I(4008)]),
            N('DefaultValue', [F(defVal)]),
            N('KeyTime', [lArr(keyTimes)]),
            N('KeyValueFloat', [fArr(keyVals)]),
            N('KeyAttrFlags', [iArr(new Int32Array(keyTimes.length).fill(16388))]), // 0x4004: linear + break
            N('KeyAttrDataFloat', [fArr(new Float32Array(keyTimes.length * 4))]),
          ]));
          animConns.push(['OP', curveId, cnId, `d|${axes[a]}`]);
          keyCount += keyTimes.length;
        }
      }
    }
    clipSummaries.push({ name: clip.name, duration: clip.duration || 0, bones: boneCount, keys: keyCount });
  }
  objects.push(...animObjects);

  // --- Connections ---
  const conns = [];
  const C = (type, child, parent, rel) => {
    const props = [S(type), L(child), L(parent)];
    if (rel !== undefined) props.push(S(rel));
    return N('C', props);
  };
  conns.push(C('OO', meshModelId, rootId));
  conns.push(C('OO', geoId, meshModelId));
  conns.push(C('OO', matId, meshModelId));
  for (const t of texEntries) {
    conns.push(C('OP', texIds.get(t), matId, t.slot));
    conns.push(C('OO', vidIds.get(t), texIds.get(t)));
  }
  if (skel) {
    conns.push(C('OO', skinId, geoId));
    for (const cl of clusters) {
      conns.push(C('OO', clusterIds.get(cl.bone), skinId));
      conns.push(C('OO', boneModelIds.get(cl.bone), clusterIds.get(cl.bone)));
    }
  }
  for (const b of bones) {
    const parent = b.parent && boneSet.has(b.parent) ? boneModelIds.get(b.parent) : rootId;
    conns.push(C('OO', boneModelIds.get(b), parent));
  }
  conns.push(C('OO', rootId, 0));
  for (const [type, child, parent, rel] of animConns) conns.push(C(type, child, parent, rel));

  // --- Definitions (đếm thật) ---
  const defCounts = new Map();
  const countDef = (type, n) => { if (n > 0) defCounts.set(type, (defCounts.get(type) || 0) + n); };
  countDef('Geometry', 1);
  countDef('Model', 1 + 1 + bones.length);
  countDef('Material', 1);
  countDef('Texture', texEntries.length);
  countDef('Video', texEntries.length);
  countDef('Deformer', skel ? 1 + clusters.length : 0);
  countDef('Pose', skel ? 1 : 0);
  countDef('AnimationStack', exportClips.length);
  countDef('AnimationLayer', exportClips.length);
  let nCurveNode = 0;
  let nCurve = 0;
  for (const n of animObjects) {
    if (n.name === 'AnimationCurveNode') nCurveNode++;
    if (n.name === 'AnimationCurve') nCurve++;
  }
  countDef('AnimationCurveNode', nCurveNode);
  countDef('AnimationCurve', nCurve);
  const templates = {
    Geometry: 'FbxMesh', Model: 'FbxNode', Material: 'FbxSurfacePhong',
    Texture: 'FbxFileTexture', Video: 'FbxVideo',
    AnimationStack: 'FbxAnimStack', AnimationLayer: 'FbxAnimLayer',
    AnimationCurveNode: 'FbxAnimCurveNode', AnimationCurve: 'FbxAnimCurve',
  };
  const defChildren = [
    N('Version', [I(100)]),
    N('Count', [I(objects.length)]),
    N('ObjectType', [S('GlobalSettings')], [N('Count', [I(1)])]),
  ];
  for (const [type, n] of defCounts) {
    const kids = [N('Count', [I(n)])];
    if (templates[type]) kids.push(N('PropertyTemplate', [S(templates[type])]));
    defChildren.push(N('ObjectType', [S(type)], kids));
  }

  // --- Top-level ---
  const now = new Date();
  const pad2 = (v) => String(v).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}:000`;
  const topNodes = [
    N('FBXHeaderExtension', [], [
      N('FBXVersion', [I(FBX_VERSION)]),
      N('Creator', [S('Meshy Ultra Pro — FBX binary 7.4 exporter (browser)')]),
      N('SceneInfo', [S('GlobalInfo'), S('UserData')], [
        N('Type', [S('UserData')]),
        N('Version', [I(100)]),
        N('MetaData', [S('')]),
        props70([
          P('DocumentUrl', 'KString', 'Url', '', [PS('')]),
          P('SrcDocumentUrl', 'KString', 'Url', '', [PS('')]),
          P('Original', 'KString', '', '', [PS('Scene')]),
          P('Original|ApplicationVendor', 'KString', '', '', [PS('Meshy Ultra Pro')]),
          P('Original|ApplicationName', 'KString', '', '', [PS('Meshy Ultra Pro')]),
          P('Original|ApplicationVersion', 'KString', '', '', [PS('1.0')]),
          P('Original|DateTime_GMT', 'DateTime', '', '', [PS(stamp)]),
          P('Original|FileName', 'KString', '', '', [PS('')]),
        ]),
      ]),
    ]),
    N('FileId', [R(new Uint8Array(16))]),
    N('CreationTime', [S(stamp)]),
    N('Creator', [S('Meshy Ultra Pro — FBX binary 7.4 exporter (browser)')]),
    N('GlobalSettings', [], [
      N('Version', [I(1000)]),
      props70([
        P('UpAxis', 'int', 'Integer', '', [PI(1)]),
        P('UpAxisSign', 'int', 'Integer', '', [PI(1)]),
        P('FrontAxis', 'int', 'Integer', '', [PI(2)]),
        P('FrontAxisSign', 'int', 'Integer', '', [PI(1)]),
        P('CoordAxis', 'int', 'Integer', '', [PI(0)]),
        P('CoordAxisSign', 'int', 'Integer', '', [PI(1)]),
        P('OriginalUpAxis', 'int', 'Integer', '', [PI(-1)]),
        P('OriginalUpAxisSign', 'int', 'Integer', '', [PI(1)]),
        P('UnitScaleFactor', 'double', 'Number', '', [PD(unitFactor)]),
        P('OriginalUnitScaleFactor', 'double', 'Number', '', [PD(unitFactor)]),
        P('AmbientColor', 'ColorRGB', 'Color', '', [PD(0), PD(0), PD(0)]),
        P('DefaultCamera', 'KString', '', '', [PS('Producer Perspective')]),
        P('TimeMode', 'enum', '', '', [PI(6)]),
        P('TimeSpanStart', 'KTime', 'Time', '', [PL(0n)]),
        P('TimeSpanStop', 'KTime', 'Time', '', [PL(BigInt(Math.round(Math.max(maxDur, 1) * FBX_TICKS_PER_SEC)))]),
        P('CustomFrameRate', 'double', 'Number', '', [PD(30)]),
      ]),
    ]),
    N('Documents', [], [
      N('Count', [I(1)]),
      N('Document', [L(docId), S('Scene'), S('Scene')], [
        props70([
          P('SourceObject', 'object', '', '', []),
          P('ActiveAnimStackName', 'KString', '', '', [PS(exportClips.length ? exportClips[0].name : '')]),
        ]),
        N('RootNode', [L(0)]),
      ]),
    ]),
    N('References', []),
    N('Definitions', [], defChildren),
    N('Objects', [], objects),
    N('Connections', [], conns),
    N('Takes', [], [N('Current', [S('')])]),
  ];

  const bytes = serializeFbx(topNodes);
  const base = (meshName || 'model').replace(/[^\w.-]+/g, '_');
  const filename = `${base}_fbx74.${o.unit}.fbx`;
  const blob = new Blob([bytes], { type: 'application/octet-stream' });

  // BBox world (mét) để validator đối chiếu (đã nhân tỉ lệ đơn vị).
  const bbox = new THREE.Box3().setFromObject(mesh);
  const stats = {
    fileName: filename,
    bytes: bytes.byteLength,
    verts: vertCount,
    triVerts: polyCount,
    tris: triCount,
    bones: bones.length,
    clusters: clusters.length,
    clips: clipSummaries,
    texturesEmbedded: embeddedCount,
    texturesTotal: texEntries.length,
    texturesJpeg: texEntries.filter((t) => t.bytes && /\.jpg$/i.test(t.fileName)).length, // ảnh màu re-encode JPEG q90 (Đội B 2026-12-07); normal giữ PNG
    unit: o.unit,
    unitFactor,
    posScale,
    multiMaterial: Array.isArray(mesh.material) && mesh.material.length > 1,
    bboxMin: [bbox.min.x, bbox.min.y, bbox.min.z],
    bboxMax: [bbox.max.x, bbox.max.y, bbox.max.z],
  };
  return { ok: true, blob, bytes, filename, stats, buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}

// ---------------------------------------------------------------------------
// Validate: đọc ngược bằng FBXLoader, đối chiếu số đo thật
// ---------------------------------------------------------------------------
export async function validateFbx(arrayBuffer, stats) {
  const checks = [];
  const fail = (label, expected, actual) => checks.push({ label, pass: false, expected, actual });
  const pass = (label, expected, actual) => checks.push({ label, pass: true, expected, actual });
  let obj;
  try {
    obj = new FBXLoader().parse(arrayBuffer, 'validate.fbx');
  } catch (e) {
    return { ok: false, reason: 'parse_error', message: `FBXLoader không đọc được file: ${e && e.message ? e.message : e}`, checks };
  }
  let meshes = 0;
  let triVerts = 0;
  let bones = 0;
  obj.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) { meshes++; triVerts += (o.geometry.attributes.position?.count || 0); }
    if (o.isBone) bones++;
  });
  if (meshes >= 1) pass('mesh', '≥1', String(meshes)); else fail('mesh', '≥1', String(meshes));
  if (triVerts === stats.triVerts) pass('đỉnh (theo polygon-vertex)', String(stats.triVerts), String(triVerts));
  else fail('đỉnh (theo polygon-vertex)', String(stats.triVerts), String(triVerts));
  if (bones === stats.bones) pass('xương', String(stats.bones), String(bones));
  else fail('xương', String(stats.bones), String(bones));
  const gotClips = obj.animations.map((a) => a.name);
  const wantClips = stats.clips.map((c) => c.name);
  if (JSON.stringify(gotClips) === JSON.stringify(wantClips)) pass('clip', wantClips.join(', ') || '(không có)', gotClips.join(', ') || '(không có)');
  else fail('clip', wantClips.join(', ') || '(không có)', gotClips.join(', ') || '(không có)');
  for (const c of stats.clips) {
    const got = obj.animations.find((a) => a.name === c.name);
    if (!got) { fail(`thời lượng ${c.name}`, `${c.duration.toFixed(3)}s`, 'thiếu clip'); continue; }
    if (Math.abs(got.duration - c.duration) <= 0.05) pass(`thời lượng ${c.name}`, `${c.duration.toFixed(3)}s`, `${got.duration.toFixed(3)}s`);
    else fail(`thời lượng ${c.name}`, `${c.duration.toFixed(3)}s`, `${got.duration.toFixed(3)}s`);
  }
  // BBox: so với bbox gốc × posScale (FBXLoader không áp UnitScaleFactor).
  try {
    const bb = new THREE.Box3().setFromObject(obj);
    const tol = Math.max(0.02 * stats.posScale, 0.002 * stats.posScale);
    const expMin = stats.bboxMin.map((v) => v * stats.posScale);
    const expMax = stats.bboxMax.map((v) => v * stats.posScale);
    const close = (a, b) => Math.abs(a - b) <= tol;
    const okBox = close(bb.min.x, expMin[0]) && close(bb.min.y, expMin[1]) && close(bb.min.z, expMin[2])
      && close(bb.max.x, expMax[0]) && close(bb.max.y, expMax[1]) && close(bb.max.z, expMax[2]);
    if (okBox) pass('bbox (× tỉ lệ đơn vị)', `min ${expMin.map((v) => v.toFixed(2))} / max ${expMax.map((v) => v.toFixed(2))}`, `min ${[bb.min.x, bb.min.y, bb.min.z].map((v) => v.toFixed(2))} / max ${[bb.max.x, bb.max.y, bb.max.z].map((v) => v.toFixed(2))}`);
    else fail('bbox (× tỉ lệ đơn vị)', `min ${expMin.map((v) => v.toFixed(2))} / max ${expMax.map((v) => v.toFixed(2))}`, `min ${[bb.min.x, bb.min.y, bb.min.z].map((v) => v.toFixed(2))} / max ${[bb.max.x, bb.max.y, bb.max.z].map((v) => v.toFixed(2))}`);
  } catch (e) {
    fail('bbox', 'đo được', `lỗi: ${e && e.message ? e.message : e}`);
  }
  const fails = checks.filter((c) => !c.pass);
  return { ok: fails.length === 0, checks, fails: fails.length, message: fails.length ? `${fails.length} check FAIL` : 'Tất cả check PASS' };
}

// ---------------------------------------------------------------------------
// Wiring trang (Đội A gọi initMeshyFbxExport sau khi load xong)
// ---------------------------------------------------------------------------
function muLog(msg) {
  try { if (window.MeshyUltra && typeof window.MeshyUltra.log === 'function') window.MeshyUltra.log(msg); } catch (e) { /* bỏ qua */ }
  console.log('[MeshyFbxExport]', msg);
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function initMeshyFbxExport() {
  const btn = document.getElementById('mu-export-fbx-btn');
  const resEl = document.getElementById('mu-fbx-result');
  if (!btn) return { ok: false, reason: 'no_button' };
  const setResult = (html) => { if (resEl) resEl.innerHTML = html; };
  btn.addEventListener('click', async () => {
    // P2a (sửa 2026-12-06, Đội 6): ưu tiên MODEL OBJECT (chỉ model), không
    // lấy cả scene — engine.scene là scene đầy đủ (grid/ground/đèn + model),
    // xuất cả scene sẽ lọt mesh sàn vào FBX. Trước đây window.MeshyEngine
    // chưa tồn tại nên nhánh scene chết, thực tế chạy bằng ultra.model;
    // nay engine đã gán singleton, nhánh scene sống lại nên phải đặt
    // getModel()/ultra.model TRƯỚC scene (scene chỉ là fallback cuối).
    const model = (window.MeshyEngine && typeof window.MeshyEngine.getModel === 'function' ? window.MeshyEngine.getModel() : null)
      || (window.MeshyUltra && window.MeshyUltra.model)
      || (window.MeshyEngine && window.MeshyEngine.scene)
      || null;
    let clips = [];
    try {
      if (window.MeshyUltra && typeof window.MeshyUltra.getClips === 'function') clips = window.MeshyUltra.getClips();
      else if (window.MeshyEngine && typeof window.MeshyEngine.getClips === 'function') clips = window.MeshyEngine.getClips();
    } catch (e) { /* không có clip */ }
    const currentClipName = (window.MeshyUltra && window.MeshyUltra.currentClip)
      || (window.MeshyEngine && typeof window.MeshyEngine.getStats === 'function' ? (window.MeshyEngine.getStats() || {}).currentClip : null)
      || null;
    const scopeEl = document.querySelector('input[name="mu-fbx-clips"]:checked');
    const options = {
      clipScope: scopeEl ? scopeEl.value : 'current',
      currentClipName,
      embedTextures: document.getElementById('mu-fbx-embed-tex')?.checked !== false,
      keepSkin: document.getElementById('mu-fbx-keep-skin')?.checked !== false,
      unit: document.getElementById('mu-fbx-unit')?.value || 'cm',
      mixamoNames: document.getElementById('mu-fbx-mixamo')?.checked !== false,
    };
    if (!model) {
      setResult('❌ Chưa có model để xuất FBX — tải file, nhân vật mẫu hoặc case Hòa Thượng 3 trước.');
      muLog('Xuất FBX thất bại: chưa có model.');
      return;
    }
    btn.disabled = true;
    setResult('⏳ Đang xuất FBX binary 7.4… (ghi geometry + skin + clip, rồi đọc ngược để kiểm).');
    try {
      const res = await exportFbx({ model, clips, options });
      if (!res.ok) {
        setResult(`❌ ${res.message || res.reason || 'Xuất FBX thất bại.'}`);
        muLog(`Xuất FBX thất bại: ${res.message || res.reason}`);
        return;
      }
      const st = res.stats;
      downloadBlob(res.blob, res.filename);
      setResult(`⬇ Đã tải <strong>${res.filename}</strong> (${fmtBytes(st.bytes)}) — ${st.verts.toLocaleString('vi-VN')} đỉnh · ${st.tris.toLocaleString('vi-VN')} tris · ${st.bones} xương · ${st.clusters} cluster · ${st.clips.length} clip (${st.clips.map((c) => c.name).join(', ') || 'không có clip'}) · texture nhúng ${st.texturesEmbedded}/${st.texturesTotal} · đơn vị ${st.unit} (UnitScaleFactor ${st.unitFactor}) · Y-up.<br>⏳ Đang kiểm lại bằng FBXLoader…`);
      muLog(`Đã xuất FBX ${res.filename} (${fmtBytes(st.bytes)}). Đang kiểm lại bằng FBXLoader…`);
      const val = await validateFbx(res.buffer, st);
      const rows = val.checks.map((c) => `${c.pass ? '✓' : '✗'} ${c.label}: kỳ vọng ${c.expected} → đọc lại ${c.actual}`).join('<br>');
      setResult(`<b class="${val.ok ? 'mu-ok' : 'mu-bad'}">FBX round-trip: ${val.ok ? 'PASS' : 'FAIL'}</b> — ${res.filename} (${fmtBytes(st.bytes)}) · ${st.clips.length} clip · texture nhúng ${st.texturesEmbedded}/${st.texturesTotal} · đơn vị ${st.unit} · Y-up<br>${rows}${st.multiMaterial ? '<br>⚠ Model có nhiều material — chỉ xuất material đầu tiên.' : ''}`);
      muLog(`Kiểm FBX ${res.filename}: ${val.message}.`);
    } catch (e) {
      setResult(`❌ Xuất FBX lỗi: ${e && e.message ? e.message : e}`);
      muLog(`Xuất FBX lỗi: ${e && e.message ? e.message : e}`);
      console.error('[MeshyFbxExport]', e);
    } finally {
      btn.disabled = false;
    }
  });
  return { ok: true };
}

if (typeof window !== 'undefined') {
  window.MeshyFbxExport = {
    FBX_VERSION, exportFbx, validateFbx, initMeshyFbxExport,
  };
}
