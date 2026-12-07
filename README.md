# MeshyAI — Engine Three.js Meshy (chạy trong trình duyệt)

Engine mô phỏng quy trình Meshy (theo bản phân tích ChatGPT: 24 mục + 20 part, 6 phase, 3 module
Generator / Smart Rig / Animator), viết bằng Three.js r160, chạy hoàn toàn trong trình duyệt —
không cần server, không cần cài đặt.

**Mở trực tiếp:** trang chính là [`tools/meshy.html`](tools/meshy.html)
(trang chủ [`index.html`](index.html) tự chuyển tới đó).
Case study đi kèm trong trang là **Hòa Thượng 3** — nhân vật Meshy thật, rig + 9 clip keyframe,
nén về 1,33 MB (4.597 đỉnh / 59 xương / 9 clip).

## Tính năng

- **Engine Three.js:** renderer ACESFilmic + shadow, đèn key/fill/rim, OrbitControls chạm được
  trên điện thoại, SkeletonHelper, AnimationMixer + crossfade, Raycaster chọn mesh/bone.
- **Auto-Rig (Smart Rig):** phân loại sinh vật, đặt marker, sinh rig theo luật (không phải AI).
- **Auto-Gen Animation (procedural):** thư viện 81 clip procedural + text-to-motion theo luật;
  clip là **keyframe + IK tự sinh, KHÔNG phải mocap**. Khóa chân IK: Walk trượt
  0,099 m → 0,0013 m (đo bằng FK trong Node).
- **Xuất FBX 7.4 thật trong trình duyệt:** writer FBX nhị phân (port đã kiểm chứng), có verify-back.
  File Hòa Thượng 3 cả 9 clip: 12.279.232 B, đọc lại đủ 59 xương / 4.597 đỉnh / 9 clip.
- **Xuất GLB / BVH:** GLB qua GLTFExporter (round-trip 1.511.836 B, 9/9 clip); BVH text từ clip
  procedural; 9 file BVH của case Hòa Thượng 3 tải được khi có file mẫu.
- **Quay video WebM:** ghi lại viewport (MediaRecorder, VP9 → VP8), file thử Idle 49 KB, VP9.
- **Bảng đối chiếu ChatGPT:** 24 mục + 20 part, trạng thái từng mục (Chạy thật / Chạy local giới hạn /
  Cần Meshy API), kèm bảng kiểm acceptance test.
- **QA / đo thật:** đo model, clip, retarget; báo cáo chất lượng; không bịa tỉ lệ pass.
- **Layout design lại 2026-12-06:** header + sidebar trái 6 tab + viewport giữa + inspector phải
  4 tab + timeline dưới full ngang (tua, lặp, tốc độ 0,25×–2×), nút ≥ 44 px trên điện thoại.
- **Giải mã file `.meshy` ngay trong trình duyệt:** xem mục
  [Bộ giải mã .meshy tự host](#bộ-giải-mã-meshy-tự-host).

## Bộ giải mã .meshy tự host

Trang nhận file `.meshy` (model mã hóa tải từ Meshy) và giải mã thành GLB
thật ngay trong trình duyệt (`js/meshy-meshy-decode.js`). Bộ giải mã là code
của Meshy, **tự host cùng repo** vì CDN meshy.ai không gửi header CORS
(đã đo thật 2026-12-07) nên tải trực tiếp từ CDN chết trên GitHub Pages:

- `js/meshy-loader.js` (88.792 B) — `mesh_loader.js` gốc của Meshy, giữ
  nguyên code (chỉ thêm header ghi nguồn).
- `js/meshy-loader-wasm.b64.js` (664.128 B) — `mesh_loader.wasm`
  (490.787 B, md5 `176d012b00b9a1d5f962dedafdd6d7e3`) encode base64; trang
  decode thành bytes rồi truyền `Module({ wasmBinary })` nên không cần file
  `.wasm` riêng. **Không có file nhị phân nào trong repo — chỉ dạng text.**

**Giấy phép — tồn đọng, không giấu:** Meshy không công bố giấy phép cho
phép tự host/redistribute loader này; việc tự host có thể vi phạm điều
khoản sử dụng của Meshy. Trang chỉ dùng loader để giải mã model do chính
user tạo trên Meshy, giải mã ngay trong trình duyệt của user, không gửi
file đi đâu, không lưu gì lên server. **Nếu Meshy yêu cầu gỡ:** xóa 2 file
`js/meshy-loader*.js` + trả `MESHY_DECODE_CONFIG.loaderSource` về `'cdn'`
(trang sẽ lại báo `CORS_BLOCKED` + hướng giải mã local bằng script Node
`~/workspace/ngua1/decode.mjs`).

## Giới hạn — nói thật

- **Không có Text-to-3D / Image-to-3D / AI thật.** Các tính năng đó chỉ là adapter sinh code gọi
  Meshy API (`/v2/text-to-3d/tasks`, `/v2/image-to-3d/tasks`) — cần Meshy API key + credit,
  trang không gọi API, không nhập key ở client.
- **Không xuất USDZ** trực tiếp trong trình duyệt.
- **Video WebM là bản ghi hình render, không phải dữ liệu animation 3D** (không mở lại được
  thành rig/clip).
- **Clip procedural là keyframe + IK theo luật, không phải motion capture** từ người thật.
- **File mẫu case study không đi kèm trong repo này** (repo chỉ chứa mã nguồn text):
  `assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb` (1.332.924 B), 9 file `.bvh`,
  ảnh `xem_truoc_9_clip.png` đều vắng mặt. Nút “Tải GLB case vào viewport” sẽ báo lỗi rõ ràng
  (`Không tải được case Hòa thượng… HTTP 404`) và trang vẫn chạy bình thường — bấm
  “Tải nhân vật mẫu” để dùng nhân vật procedural, hoặc upload file GLB / FBX của riêng bạn.
  Ảnh xem trước tự ẩn khi lỗi tải (không hiện icon ảnh vỡ).
- **Chưa kiểm trên điện thoại thật / Chrome Android** và chưa kiểm import FBX bằng Blender
  (chỉ FBXLoader + parser Python độc lập). Headless trong VM bị chặn CDN jsDelivr
  (`ERR_TUNNEL_CONNECTION_FAILED`) — giới hạn môi trường kiểm, không phải lỗi trang.

## Cách mở trên điện thoại (GitHub Pages)

1. Bật GitHub Pages cho repo này (Settings → Pages → Deploy from branch → `main` → `/ (root)`).
2. Mở bằng trình duyệt điện thoại: `https://nguyenvu16592bb.github.io/MeshyAI/`
   (tự chuyển tới `tools/meshy.html`).
3. Cần mạng để tải Three.js r160 từ CDN jsDelivr (`cdn.jsdelivr.net/npm/three@0.160.0`).
   Không cần cài app, không cần máy tính.

## Cấu trúc thư mục

```
MeshyAI/
├── index.html                  Trang chủ — tự chuyển tới tools/meshy.html
├── README.md                   File này
├── tools/
│   └── meshy.html              Trang công cụ chính (166.983 B, 2.005 dòng)
├── js/                         33 file (engine + ultra + 19 file phụ)
│   ├── meshy-engine.js         Engine lõi (load model, progress, cancel)
│   ├── meshy-engine-features.js Tính năng engine (remesh/QA/adapter API...)
│   ├── meshy-engine-fbx.js     Convert GLB → FBX nhị phân 7400
│   ├── meshy-fbx-export.js     Xuất FBX từ model trong trang
│   ├── meshy-loader.js         Bộ giải mã .meshy của Meshy (tự host, xem mục trên)
│   ├── meshy-loader-wasm.b64.js mesh_loader.wasm dạng base64 (490.787 B)
│   ├── meshy-meshy-decode.js   Giải mã file .meshy → GLB (loaderSource mặc định same-origin)
│   ├── meshy-video-recorder.js Quay video WebM (MediaRecorder)
│   ├── meshy-engine-record.js  Record module (codec probe, giới hạn)
│   ├── meshy-engine-autogen.js Sinh animation procedural tự động
│   ├── meshy-chatgpt-map.js    Bảng đối chiếu ChatGPT (24 mục + 20 part)
│   ├── meshy-ultra.js          MeshyUltra: viewport, load case/sample
│   ├── meshy-ultra-rig.js      Rig / scan xương / IK
│   ├── meshy-ultra-export.js   Export GLB / BVH / API manager
│   └── ... 19 file phụ (meshy-clips, meshy-cloud, meshy-smartrig,
│       meshy-text2motion, meshy-remesh, meshy-texture, meshy-material-fix,
│       meshy-limits, meshy-markers, meshy-fbx-texture-fix, meshy-optimizer,
│       meshy-codegen, meshy-examples, mocap-bvh, mocap-import, bvh-export,
│       clip-tracks, mapping, packs)
├── css/
│   ├── meshy-pipeline.css      Style riêng của meshy.html
│   └── main.css                Style chung
├── data/
│   └── packs.json              Dữ liệu pack cho packs.js
└── test/
    ├── test-meshy-ultra.js
    ├── test-meshy-engine.js
    ├── test-meshy-engine-fbx.js
    ├── test-meshy-engine-features.js
    ├── test-meshy-meshy-decode.js
    ├── test-meshy-blackfix.js
    ├── test-meshy-rig-real.js
    └── test-meshy-rigfix-items.js
```

Tổng cây: **47 file, 2.413.565 B (2,30 MB), toàn text, 0 binary.**

## Cách chạy test

```bash
node test/test-meshy-ultra.js            # kiểm ultra/export, không cần browser
node test/test-meshy-engine.js           # kiểm engine + parse GLB case thật
node test/test-meshy-engine-fbx.js       # kiểm convert GLB → FBX 7400
node test/test-meshy-engine-features.js  # kiểm hàm pure + adapter + import BVH
node test/test-meshy-meshy-decode.js     # kiểm giải mã .meshy + loader tự host + xuất FBX
node test/test-meshy-blackfix.js         # kiểm sửa nhân vật đen thui (material fix)
```

Mỗi file in `N PASS / M FAIL / K SKIP`, exit 0 khi pass. Các check cần trình duyệt thật
(WebGL, phát clip, export GLB trong trang) được SKIP ở Node, xem báo cáo headless trong trang.

Kết quả đo thật trong cây này (đo 2026-12-06, hàng decode/blackfix đo lại 2026-12-07 sau đồng bộ loader tự host):

| Test | Kết quả |
|---|---|
| `test-meshy-ultra.js` | **112 PASS / 0 FAIL / 1 SKIP** (SKIP: 9 file BVH mẫu vắng theo thiết kế text-only) |
| `test-meshy-engine.js` | **90 PASS / 0 FAIL / 6 SKIP** |
| `test-meshy-engine-features.js` | **40 PASS / 0 FAIL / 2 SKIP** |
| `test-meshy-engine-fbx.js` | **14 PASS / 0 FAIL** |
| `test-meshy-meshy-decode.js` | **126 PASS / 0 FAIL / 3 SKIP** (SKIP: 3 check cần GLB case HT3 vắng theo thiết kế text-only; đo lại 2026-12-07 sau đồng bộ loader tự host) |
| `test-meshy-blackfix.js` | **64 PASS / 0 FAIL** |
| `node --check` (33 file js + 8 test) | **PASS toàn bộ** |

## Tình trạng module (kiểm ngày 2026-12-06)

`tools/meshy.html` load 9 module JS. Đủ 19 file JS phụ (~366 KB) nên **0 import thiếu**
(quét toàn bộ import tương đối trong `js/`: 20/20 resolve được, gồm `packs.js` →
`../data/packs.json`). 2 đường dẫn vắng duy nhất là asset dữ liệu, vắng theo thiết kế
text-only: `../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb` và `bvh/` (9 file BVH).

## Đường dẫn trong cây mới

| Đường dẫn | Trạng thái |
|---|---|
| `tools/meshy.html` → `../js/*.js`, `../css/*.css` | ✅ đúng (giữ nguyên cấu trúc tương đối) |
| `tools/meshy.html` → `../index.html` (link “← Trang chủ”) | ✅ đúng — trỏ tới `index.html` mới ở root repo |
| CDN importmap `three@0.160.0` (jsDelivr) + `three/addons/` | ✅ đúng, cần mạng |
| `../assets/meshy-case-hoathuong3/hoathuong_rig_anim.glb` | ❌ thiếu file — nút tải case báo lỗi rõ ràng, trang không crash |
| `../assets/meshy-case-hoathuong3/bvh/*.bvh` (9 link tải) | ❌ thiếu file — link 404 khi bấm; không ảnh hưởng lúc mở trang |
| `../assets/meshy-case-hoathuong3/xem_truoc_9_clip.png` | ❌ thiếu file — ảnh tự ẩn nhờ `onerror` |
| `https://chatgpt.com/share/6b152ab7-...` | ✅ link ngoài, không phụ thuộc repo |

## Sửa tối thiểu đã làm trên `tools/meshy.html` (so với `Demo-Game3D`)

Chỉ 1 thay đổi, không đụng tính năng:

1. Thêm `onerror="this.style.display='none'"` vào `<img id="mu-case-img">`
   để ảnh xem trước tự ẩn khi thiếu file, không hiện icon ảnh vỡ.

Lưu ý: đoạn ghi chú case study của bản 2026-12-06 (“repo chỉ chứa mã nguồn
text — file mẫu GLB/BVH/ảnh không đi kèm”) không còn trong file này sau các
vòng đồng bộ từ `Demo-Game3D`; nội dung đó vẫn nằm ở mục
[Giới hạn](#giới-hạn--nói-thật) của README này, và nút “Tải GLB case vào
viewport” vẫn báo lỗi rõ ràng (`Không tải được case Hòa thượng… HTTP 404`)
khi file mẫu vắng.

## Nguồn

- Engine + trang `tools/meshy.html`: port từ `Demo-Game3D`, theo prompt phân tích
  ChatGPT (24 mục + 20 part, 6 phase, 3 module), phân tích Claude Pro (RigClaude),
  case study Hòa Thượng 3.
- Three.js r160 qua CDN jsDelivr. Không dùng API key, không gọi Meshy API từ trang.
