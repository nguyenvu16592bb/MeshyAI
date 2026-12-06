// meshy-chatgpt-map.js — Đội 7: Bảng đối chiếu 1-1 với bản mô tả ChatGPT.
// Nguồn đối chiếu: bản share ChatGPT https://chatgpt.com/share/6b152ab7-a090-83ec-9f95-b374e02d2cba
// ("MODEL ANIMATOR AI PRO" 24 mục + "Ultra Pro" 20 PART / 37 mục, 6 phase, 18 acceptance test,
// 15 nguyên tắc, 5 tính năng khác biệt) — đã đọc trong chat chính.
// GIỚI HẠN NGUỒN: link share chỉ tải được tiêu đề khi fetch lại (trang ChatGPT render bằng JS),
// nên bảng dưới đối chiếu theo tóm tắt chi tiết đã đọc trong chat chính, KHÔNG bịa thêm mục.
// Bản 1 ghi 24 mục — bảng tách thành 27 mục (studio / camera-overlay / autosave / undo / queue
// tách riêng cho rõ trạng thái) và tách mục Import/Export thành 6 dòng (trạng thái khác nhau),
// tổng 32 dòng. Bản 2 ghi 37 mục / 20 PART — bảng đối chiếu 31 mục đã nêu rõ trong tóm tắt
// (6 phase + 5 khác biệt + 10 bước loop + 10 lỗi); 6 mục còn lại chưa đối chiếu được, không bịa.
//
// TRẠNG THÁI — chỉ 4 mức, không ghi mục nào là "xong" khi chưa chạy thật:
//   "Chạy thật" | "Chạy local giới hạn" | "Cần Meshy API" | "Chưa làm được"
// Bằng chứng: kết quả kiểm chứng Đội 4 (headless, 2026-12-06, ~/workspace/.shot-meshy-engine/)
// + test node (test/test-meshy-ultra.js 120/1, test-meshy-engine.js 122/2/5 SKIP,
// test-meshy-engine-features.js 45/0/1 SKIP, test-meshy-engine-fbx.js 42/0).
//
// File này là NGUỒN SỰ THẬT cho mục "Theo đúng mô tả ChatGPT" trong tools/meshy.html.
// Bảng trong HTML được sinh từ dữ liệu này (xem buildSectionHTML + ghi chú cuối file);
// script khi load trong trang chỉ điền số đếm + kiểm tra số dòng tĩnh khớp dữ liệu,
// không tự render lại bảng (tránh 2 bản lệch nhau).
// Kiểm cú pháp: node --check js/meshy-chatgpt-map.js
// Sinh lại HTML mục: node js/meshy-chatgpt-map.js > /tmp/mu-chatgpt-section.html

(function (root) {
  'use strict';

  var STATUS = {
    REAL: 'Chạy thật',
    LIMITED: 'Chạy local giới hạn',
    API: 'Cần Meshy API',
    TODO: 'Chưa làm được'
  };

  var DATA = {
    meta: {
      sourceTitle: 'MODEL ANIMATOR AI PRO + Ultra Pro (ChatGPT share)',
      sourceUrl: 'https://chatgpt.com/share/6b152ab7-a090-83ec-9f95-b374e02d2cba',
      date: '2026-12-06',
      evidence: 'Đội 4 kiểm chứng headless 2026-12-06 (~/workspace/.shot-meshy-engine/) + test node trong repo',
      note: 'Link share chỉ tải lại được tiêu đề (trang ChatGPT render bằng JS) nên đối chiếu theo tóm tắt chi tiết đã đọc trong chat chính; mục nào chưa đọc được toàn văn thì ghi rõ "chưa đối chiếu được", không bịa.'
    },

    // 3 module lõi theo ChatGPT — ưu tiên hiển thị.
    coreModules: [
      {
        id: 'CORE-1', name: 'Model Generator',
        status: STATUS.LIMITED,
        note: 'Sinh nhân vật mẫu procedural theo luật từ prompt + upload GLB/FBX. Text-to-3D / Image-to-3D thật cần Meshy API + credit — không chạy trong trang.'
      },
      {
        id: 'CORE-2', name: 'Auto Rigging Studio',
        status: STATUS.LIMITED,
        note: 'Rig theo luật trong trình duyệt: quét xương, kiểm weight, bone editor, IK/FK, Smart Rig Beta. Rig trên cloud Meshy (API 5 credit/task, web 0 credit) không chạy ở đây; rig mặt chi tiết chưa có.'
      },
      {
        id: 'CORE-3', name: 'Model Animator',
        status: STATUS.LIMITED,
        note: '81 clip procedural + Text-to-Animation tổng hợp theo luật + timeline / graph / layer / crossfade + import BVH (module features, chưa load trong trang). 600+ preset Meshy thật cần API.'
      }
    ],

    // Bản 1 "MODEL ANIMATOR AI PRO" — 27 mục / 32 dòng (mục Import/Export tách 6 dòng).
    part1: [
      { id: 'B1-01', item: 'Pipeline 25 bước (end-to-end: generate → texture → remesh → rig → animate → export)', status: STATUS.LIMITED, evidence: '6 phase trong trang chạy theo luật local (sinh procedural, rig theo luật, animate procedural, xuất FBX). Các bước cần Meshy cloud (Text-to-3D, rig cloud, 600+ preset) không chạy trong trang.' },
      { id: 'B1-02', item: 'Studio 4 vùng: sidebar trái (assets/generator) · viewport giữa (real-time) · inspector phải (properties/material/rig/animation) · timeline dưới · toolbar trên · AI assistant panel · docking/resize', status: STATUS.LIMITED, evidence: '4 vùng + toolbar chạy thật (grid 3 cột desktop, tab, nút ≥44px). Docking / resize panel và AI assistant panel chưa có.' },
      { id: 'B1-03', item: 'Camera view + wireframe / material / render preview + skeleton / weight / collision / trajectory', status: STATUS.LIMITED, evidence: 'Camera 6 góc: Đội 4 kiểm 4 góc (trước/trái/trên/3D) đổi đúng vị trí. Wireframe + skeleton bật/tắt thật. Weight bật được trạng thái nhưng Đội 4 đo meshes: 0. Collision / trajectory overlay chưa có. Render preview = viewport WebGL thật, chưa có chế độ render riêng.' },
      { id: 'B1-04', item: 'Autosave', status: STATUS.TODO, evidence: 'Không có autosave trong code (grep 0 kết quả trong js/).' },
      { id: 'B1-05', item: 'Undo / Redo', status: STATUS.TODO, evidence: 'Không có undo/redo. Chỉ có backup/rollback bytes gốc (giữ file gốc, parse lại khi rollback).' },
      { id: 'B1-06', item: 'Task queue (hàng đợi, cancel/retry, progress, ETA)', status: STATUS.LIMITED, evidence: 'Hàng đợi tải + tiến trình % + bước + ETA + nút Hủy chạy thật (Đội 4: progress 100%, cancellable: true, 0 console error). Retry chưa có nút riêng.' },
      { id: 'B1-07', item: 'Text-to-3D / Image-to-3D / multi-view / AI 3D Agent', status: STATUS.API, evidence: 'Adapter chỉ sinh code gọi /v2/text-to-3d/tasks và /v2/image-to-3d/tasks (js/meshy-codegen.js + createApiManager). Trang không gọi API, không nhập key. Multi-view chưa có.' },
      { id: 'B1-08', item: 'Geometry editor', status: STATUS.LIMITED, evidence: 'Remesh vertex-clustering thật (js/meshy-remesh.js) nhưng module js/meshy-engine-features.js chưa load trong trang nên chưa dùng được từ UI. Chưa có chỉnh sửa đỉnh trực tiếp.' },
      { id: 'B1-09', item: 'AI texture / PBR 512–8192', status: STATUS.API, evidence: 'Sinh texture AI cần Meshy API. Local chỉ nén texture có sẵn bằng canvas (compressSceneTextures, nằm ở features.js chưa load).' },
      { id: 'B1-10', item: 'UV studio', status: STATUS.LIMITED, evidence: 'analyzeUVIslands + uvOverlapHeatmap có trong js/meshy-texture.js; chưa gắn UI, features.js chưa load trong trang.' },
      { id: 'B1-11', item: 'Retopology / Remesh 1K–100K + LOD0–3 + collision', status: STATUS.LIMITED, evidence: 'Remesh thật, giới hạn 100–300.000 faces (Smart Remesh) / 100–15.000 (Low Poly). LOD0–3 và collision mesh chưa có.' },
      { id: 'B1-12', item: 'Auto Rigging Studio: full humanoid, facial/hair/cloth/tail/wing/weapon, weight painting, bone editor, IK/FK, rig QC', status: STATUS.LIMITED, evidence: 'scanBones / checkWeights / bone editor (đổi tên thật) / IK-FK / pole / foot-roll chạy thật qua js/meshy-ultra-rig.js. Facial / hair / cloth / tail / wing / weapon rig chưa có. Rig theo luật, không phải AI cloud Meshy.' },
      { id: 'B1-13', item: 'AI Pose Generator', status: STATUS.TODO, evidence: 'Không có sinh pose bằng AI. Chỉ có state machine 14 trạng thái + 81 clip procedural.' },
      { id: 'B1-14', item: 'AI Animation Generator + thư viện Idle / Movement / Jump / Combat / Death / Interaction', status: STATUS.LIMITED, evidence: '81 clip procedural (không phải 600+ preset Meshy thật) + Text-to-Animation tổng hợp theo luật. Preset thật cần API (1 credit/action — giả định, Meshy không công bố số).' },
      { id: 'B1-15', item: 'Animation Editor: timeline, keyframe, graph, layer, retiming, blending, mirroring, warping, root-motion, foot/hand lock', status: STATUS.LIMITED, evidence: 'Timeline / keyframe (moveKeyframe) / graph (graphCurveData) / layer / crossfade / root-motion / foot-lock có trong ultra-rig + features. Mirroring / warping chưa có; retiming (resampleClipFPS) có trong features.js nhưng chưa load.' },
      { id: 'B1-16', item: 'Mocap Studio (video-to-motion)', status: STATUS.TODO, evidence: 'Không có video-to-motion. Chỉ import BVH có sẵn (parseBVH trong features.js, chưa load trong trang).' },
      { id: 'B1-17', item: 'Animation Repair', status: STATUS.LIMITED, evidence: 'runRepairChecks đo trượt / chìm / xuyên / jitter thật trên mixer + applyRepairFix theo luật, có ngưỡng (REPAIR_THRESHOLDS). Lỗi mesh gốc vẫn cần Blender.' },
      { id: 'B1-18', item: 'Retargeting (chibi ↔ humanoid)', status: STATUS.LIMITED, evidence: 'retargetClipTracks + scaleClipToHeight + scoreRetarget (ultra-export); state machine theo tỉ lệ cơ thể. Chưa kiểm headless end-to-end.' },
      { id: 'B1-19', item: 'Library (assets / prompts / clips)', status: STATUS.REAL, evidence: '81 clip procedural + 14 prompt copy-paste + 9 clip case Hòa Thượng 3 + 9 file BVH case. Đội 4 tải case: 9/9 clip.' },
      { id: 'B1-20', item: 'Viewport / Playback', status: STATUS.REAL, evidence: 'WebGL2, OrbitControls, phát / tạm dừng / dừng, FPS 24/30/60, scrub timeline. Đội 4 kiểm desktop + mobile 768px, 0 console error.' },
      { id: 'B1-21', item: 'Scene Studio', status: STATUS.LIMITED, evidence: '1 model / scene. Chưa có multi-model, ánh sáng, môi trường ngoài grid.' },
      { id: 'B1-22', item: 'Quality Inspector (đo thật)', status: STATUS.LIMITED, evidence: 'QA subset trình duyệt (runQaSubset, ngưỡng thật) + buildQualityReport. Bộ đầy đủ 718 luật chỉ chạy bằng Python (Blender/scripts/rigclaude.py).' },
      { id: 'B1-23a', item: 'Import: GLB / GLTF', status: STATUS.REAL, evidence: 'Tải GLB thật: case 1.332.924 B, 4.597 đỉnh / 59 xương / 9 clip (Đội 4 desktop + mobile).' },
      { id: 'B1-23b', item: 'Import: FBX / OBJ', status: STATUS.LIMITED, evidence: 'Upload chấp nhận .fbx; engine khai báo hỗ trợ .fbx/.obj (SUPPORTED_EXTENSIONS). Chưa kiểm headless đường upload FBX.' },
      { id: 'B1-23c', item: 'Export: GLB / GLTF', status: STATUS.TODO, evidence: 'Chưa làm được (đang sửa P0) — Đội 4: file rỗng 148 B, 0 node, 0 clip (round-trip FAIL). Module exportGlbValidated có trong features.js nhưng chưa load.' },
      { id: 'B1-23d', item: 'Export: FBX', status: STATUS.REAL, evidence: 'Chạy thật (round-trip PASS) — nút trang: 12.279.232 B, 9/9 clip, 59 xương, thời lượng khớp, texture nhúng 2/2. Chỉ giữ baseColor (normal + metallicRoughness bị bỏ — writer v1).' },
      { id: 'B1-23e', item: 'Export: BVH', status: STATUS.LIMITED, evidence: 'exportBvhForCurrentModel + 9 file BVH case tải được. Nút BVH trong trang chưa kiểm headless.' },
      { id: 'B1-23f', item: 'Export: OBJ / BLEND / STL / USDZ / 3MF', status: STATUS.TODO, evidence: 'USDZ cần qua Blender (ghi rõ trong trang). OBJ / BLEND / STL / 3MF không có đường xuất.' },
      { id: 'B1-24', item: '4 workflow 1-click', status: STATUS.TODO, evidence: 'Chưa có workflow 1-click gộp. 6 phase chạy rời bằng nút riêng.' },
      { id: 'B1-25', item: 'AI Assistant (lệnh tự nhiên)', status: STATUS.TODO, evidence: 'Không có assistant trong code. Chỉ có ô prompt + nút chạy phase.' },
      { id: 'B1-26', item: 'Kiến trúc module + provider adapter', status: STATUS.LIMITED, evidence: 'Module tách rõ: ultra / rig / export / engine / fbx / record / features. Adapter Meshy API có (createApiManager, CREDIT_PRICES, codegen) nhưng chưa kết nối thật, chưa có key.' },
      { id: 'B1-27', item: 'Performance: async, queue, cancel/retry, progress, cache, lazy load, memory, autosave, backup version, log, batch, export validation', status: STATUS.LIMITED, evidence: 'Async + hàng đợi tải + cancel + progress/ETA + log + backup bytes + export validation (GLB round-trip, FBX verifyBack) có thật. Autosave, cache, lazy load, batch, retry chưa có.' }
    ],

    // Bản 2 "Ultra Pro" — 31 mục đã nêu rõ trong tóm tắt (6 phase + 5 khác biệt + 10 bước loop + 10 lỗi).
    // Bản 2 ghi 37 mục / 20 PART — 6 mục còn lại chưa đối chiếu được vì chưa tải lại được toàn văn share.
    part2: [
      { group: '6 phase', id: 'B2-P1', item: 'Phase 1 — Model Generation', status: STATUS.LIMITED, evidence: 'Sinh nhân vật mẫu procedural theo luật từ prompt + upload file. Text-to-3D thật cần Meshy API.' },
      { group: '6 phase', id: 'B2-P2', item: 'Phase 2 — Model Processing', status: STATUS.LIMITED, evidence: 'Texture PBR đọc thật từ scene; nén texture + remesh nằm ở features.js (chưa load). Giới hạn faces ghi rõ trong trang.' },
      { group: '6 phase', id: 'B2-P3', item: 'Phase 3 — Auto Rigging', status: STATUS.LIMITED, evidence: 'Rig theo luật qua ultra-rig (humanoid / quadruped / Smart Rig Beta). Rig mặt chi tiết chưa có.' },
      { group: '6 phase', id: 'B2-P4', item: 'Phase 4 — Model Animator', status: STATUS.LIMITED, evidence: '81 clip procedural, preview real-time, retarget theo tỉ lệ. 600+ preset Meshy thật cần API.' },
      { group: '6 phase', id: 'B2-P5', item: 'Phase 5 — Advanced Motion', status: STATUS.LIMITED, evidence: 'Text-to-Animation tổng hợp theo luật + blend/crossfade. Kém ổn định hơn preset — trang ghi rõ.' },
      { group: '6 phase', id: 'B2-P6', item: 'Phase 6 — Production', status: STATUS.LIMITED, evidence: 'FBX PASS 12,3 MB; GLB FAIL P0 (148 B); BVH chưa kiểm; USDZ cần Blender; backup/rollback có.' },
      { group: '5 tính năng khác biệt', id: 'B2-D1', item: 'Smart Rig Agent', status: STATUS.LIMITED, evidence: 'classifyCreature + generateSmartRig phân loại/sinh rig theo luật (js/meshy-smartrig.js). Chưa có vòng lặp agent 10 bước + bước xin phê duyệt.' },
      { group: '5 tính năng khác biệt', id: 'B2-D2', item: 'AI Deformation Doctor', status: STATUS.LIMITED, evidence: 'runRepairChecks đo trượt/chìm/xuyên/jitter thật + applyRepairFix theo luật. Không phải AI chẩn đoán.' },
      { group: '5 tính năng khác biệt', id: 'B2-D3', item: 'Video-to-Rig Motion Lab', status: STATUS.TODO, evidence: 'Không có video-to-motion; không có lab nối video → rig.' },
      { group: '5 tính năng khác biệt', id: 'B2-D4', item: 'Universal Character Animator', status: STATUS.LIMITED, evidence: 'Retarget + scale theo chiều cao + scoreRetarget; chibi ↔ humanoid qua state machine 14 trạng thái. Chưa kiểm headless end-to-end.' },
      { group: '5 tính năng khác biệt', id: 'B2-D5', item: 'Game Asset Validator', status: STATUS.LIMITED, evidence: 'QA subset + buildQualityReport + export validation (GLB round-trip, FBX verifyBack). Bộ 718 luật đầy đủ chỉ chạy Python.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L1', item: 'Observe — quan sát model', status: STATUS.LIMITED, evidence: 'scanBones + đo thật qua ultra-rig; measureModel đầy đủ nằm ở features.js chưa load.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L2', item: 'Analyze — phân tích lỗi', status: STATUS.LIMITED, evidence: 'classifyCreature + checkWeights + runRepairChecks theo luật, có ngưỡng.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L3', item: 'Plan — lập kế hoạch sửa', status: STATUS.TODO, evidence: 'Không có bước lập kế hoạch sửa tự động; sửa theo luật cố định.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L4', item: 'Select — chọn phương án', status: STATUS.TODO, evidence: 'Không có chọn lựa giữa nhiều phương án sửa.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L5', item: 'Execute — thực thi sửa', status: STATUS.LIMITED, evidence: 'applyRepairFix + applyPoseOffsets theo luật, có backup trước khi sửa.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L6', item: 'Inspect — kiểm tra sau sửa', status: STATUS.LIMITED, evidence: 'Đo lại bằng runRepairChecks / QA subset sau khi sửa.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L7', item: 'Evaluate — đánh giá điểm', status: STATUS.LIMITED, evidence: 'scoreRetarget + buildQualityReport; điểm 718 đầy đủ chỉ chạy Python.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L8', item: 'Repair — sửa lại nếu chưa đạt', status: STATUS.LIMITED, evidence: 'Chỉ 1 lượt sửa theo luật khi bấm nút; không có vòng lặp tự động cho tới khi đạt.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L9', item: 'Compare — so sánh trước/sau', status: STATUS.TODO, evidence: 'Không có so sánh trước/sau tự động; chỉ có backup/rollback bằng tay.' },
      { group: 'Vòng lặp Smart Rig Agent (10 bước)', id: 'B2-L10', item: 'Ask approval — xin phê duyệt', status: STATUS.TODO, evidence: 'Không có bước xin phê duyệt; sửa áp ngay khi bấm nút, chỉ rollback được bằng backup.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E1', item: 'Thiếu mặt sau', status: STATUS.TODO, evidence: 'Không phát hiện / sửa model thiếu mặt sau.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E2', item: 'Tay chân dính (tay/chân dính vào thân)', status: STATUS.LIMITED, evidence: 'Phát hiện tay xuyên thân bằng runRepairChecks (ngưỡng tay–trục thân); sửa triệt để cần Blender — trang ghi rõ.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E3', item: 'Model đẹp nhưng không animate được', status: STATUS.LIMITED, evidence: 'scanBones + checkWeights phát hiện xương/weight lỗi; rig lại theo luật.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E4', item: 'Xương sai vị trí', status: STATUS.LIMITED, evidence: 'scanBones phát hiện; bone editor đổi tên + đặt lại marker; cấm dời xương để vá thiếu geometry (nguyên tắc).' },
      { group: '10 lỗi phải xử lý', id: 'B2-E5', item: 'Giáp biến dạng', status: STATUS.TODO, evidence: 'Không có kiểm / sửa biến dạng giáp riêng.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E6', item: 'Vải giãn', status: STATUS.TODO, evidence: 'Không có kiểm / sửa giãn vải riêng; chỉ đo trượt/chìm/xuyên chung.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E7', item: 'Retarget sai tỉ lệ', status: STATUS.LIMITED, evidence: 'scaleClipToHeight + scoreRetarget đo lệch tỉ lệ.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E8', item: 'Giật (jitter)', status: STATUS.LIMITED, evidence: 'runRepairChecks đo jitter °/frame, có ngưỡng.' },
      { group: '10 lỗi phải xử lý', id: 'B2-E9', item: 'Trượt chân', status: STATUS.LIMITED, evidence: 'Đo trượt m/frame khi tiếp đất + foot lock (applyFootLock).' },
      { group: '10 lỗi phải xử lý', id: 'B2-E10', item: 'Mất animation khi export', status: STATUS.LIMITED, evidence: 'Export validation đọc lại khớp clip: FBX PASS 9/9; GLB FAIL P0 — đang sửa.' }
    ],

    // 18 acceptance test của ChatGPT — trạng thái theo kiểm chứng thật (Đội 4 headless + test node).
    // "Đã kiểm trong headless" = chạy bằng Playwright headless trên trang thật, có số đo.
    // "Đã kiểm (node)" = chạy bằng node trên module, không cần trình duyệt.
    acceptance: [
      { id: 'AT-01', test: 'Tải case Hòa Thượng 3: 4.597 đỉnh / 59 xương / 9 clip', status: 'Đã kiểm trong headless', evidence: 'PASS — đo headless local 2026-12-07 (môi trường local có đủ asset, KHÔNG phải bản Pages): desktop 1280 + mobile 768, file 1.332.924 B, 59 xương / 9 clip, 0 pageerror, 0 console error. Nhân vật mẫu: 22 xương / 4 clip, phát Walk pixel đổi (diffSampled 5119).' },
      { id: 'AT-02', test: 'Phát đủ 9 clip, đúng thời lượng (Idle 3,2 s … Long quyền 10 s)', status: 'Đã kiểm trong headless', evidence: 'PASS — đo headless local 2026-12-07 (môi trường local có đủ asset, KHÔNG phải bản Pages): phát đủ 9/9 clip qua playClip; Walk pixel đổi desktop (diffSampled 8680); Walk procedural trên case HT3 phát được (tên xương resolve, unresolved 0, pixel đổi 8641); BVH Walk nạp xong phát được qua player chính, Hips y 0,607 m.' },
      { id: 'AT-03', test: 'Camera 6 góc (trước/sau/trái/phải/trên/3D) đổi đúng vị trí', status: 'Đã kiểm trong headless', evidence: 'PASS 4/6 góc đo vị trí thật (trước/trái/trên/3D); sau/phải chưa bấm riêng, cùng code path.' },
      { id: 'AT-04', test: 'Toggle wireframe / skeleton / weight / grid', status: 'Đã kiểm trong headless', evidence: 'PASS qua API trực tiếp (ok: true cả 4). Lưu ý: weight đo meshes: 0 — bật được trạng thái nhưng chưa áp màu lên mesh nào.' },
      { id: 'AT-05', test: 'Xuất GLB + đọc lại khớp node / clip / texture', status: 'Đã kiểm trong headless', evidence: 'PASS — Đội 6 sửa 2026-12-06 (currentModel lấy object 3D thật thay vì getState()): GLB 1.511.836 B, round-trip PASS — nodes 64 → 64, animations 9 → 9, textures 3 → 3, meshes 1 → 1, skins 1 → 1.' },
      { id: 'AT-06', test: 'Xuất FBX binary 7.4 + đọc lại bằng FBXLoader', status: 'Đã kiểm trong headless', evidence: 'PASS — nút trang: 12.279.232 B, 9/9 clip, 59 xương, thời lượng khớp từng clip, texture nhúng 2/2.' },
      { id: 'AT-07', test: 'Xuất BVH', status: 'Chưa kiểm', evidence: 'Module có exportBvhForCurrentModel + 9 file BVH case tải được; nút BVH trong trang chưa bấm trong headless.' },
      { id: 'AT-08', test: 'Quay video qua nút → file .webm tải được', status: 'Đã kiểm trong headless', evidence: 'PASS — Đội 6 sửa 2026-12-06 (timeline z-index 1 + getActiveCanvas lấy canvas đang render thật): bấm nút bằng chuột thật → quay Idle, file .webm 29.326 B (EBML 1a45dfa3), 568×354, 4 s, preview xem lại được.' },
      { id: 'AT-09', test: 'Chụp PNG qua nút → ảnh không đen', status: 'Đã kiểm trong headless', evidence: 'PASS — Đội 6 sửa 2026-12-06 (preserveDrawingBuffer:true ở ultra + render-then-toBlob + kiểm ảnh trống bằng mẫu pixel): PNG 152.026 B, 568×354, 535 màu mẫu (không đen).' },
      { id: 'AT-10', test: 'Không trùng id trong DOM (mu-timeline)', status: 'Đã kiểm trong headless', evidence: 'PASS — Đội 6 sửa 2026-12-06 (div rig đổi id thành #mu-rig-timeline): chỉ còn 1 #mu-timeline (INPUT slider), slider chạy theo clip (27 → 43, Frame 40/96 · Idle).' },
      { id: 'AT-11', test: 'window.MeshyEngine được gán + engine init', status: 'Đã kiểm trong headless', evidence: 'PASS — Đội 6 sửa 2026-12-06: js/meshy-engine.js gán singleton window.MeshyEngine (+ class ở window.MeshyEngineClass), init() nhận {canvas, container}, nhận nuôi scene ultra để không mất nhân vật; engineStatus “đã kết nối”.' },
      { id: 'AT-12', test: 'js/meshy-engine-features.js được load trong trang', status: 'Đã kiểm trong headless', evidence: 'PASS — Đội 6 sửa 2026-12-06: trang đã load js/meshy-engine-features.js + init({THREE, GLTFExporter, GLTFLoader}) ở boot (hasEngineFeatures: true).' },
      { id: 'AT-13', test: 'Bộ test cũ test-meshy-ultra.js', status: 'Đã kiểm (node)', evidence: 'PASS — Đội 6 sửa assertion lỗi thời 2026-12-06 (FBX đã xuất được trong trình duyệt từ Đội 2; chỉ USDZ cần Blender): test-meshy-ultra.js 121 PASS / 0 FAIL / 0 SKIP.' },
      { id: 'AT-14', test: 'Bộ test engine node (engine / features / fbx)', status: 'Đã kiểm (node)', evidence: 'PASS — Đội 6 sửa 2026-12-06: engine 124 PASS / 0 FAIL / 5 SKIP; features 45 PASS / 0 FAIL / 1 SKIP; fbx 42 PASS / 0 FAIL; ultra 121 PASS / 0 FAIL / 0 SKIP.' },
      { id: 'AT-15', test: 'Mobile 768px: tải case + phát clip, layout không vỡ', status: 'Đã kiểm trong headless', evidence: 'PASS — đo headless local 2026-12-07 (môi trường local có đủ asset, KHÔNG phải bản Pages): mobile 768 tải case 9 clip; FK→IK, two-bone IK, Run, combobox layer, nút Thêm layer đều bấm được sau khi cuộn tự nhiên (topmost chính nút); bấm thật nút Run đổi Idle → Run. Sửa CSS 2026-12-07: timeline về static ≤ 1023px, nút rig/layer đủ 44px.' },
      { id: 'AT-16', test: 'Không console error / page error khi tải + phát', status: 'Đã kiểm trong headless', evidence: 'PASS — 0 console error, 0 page error cả desktop + mobile (Đội 4).' },
      { id: 'AT-17', test: 'Text-to-3D / Image-to-3D ghi rõ "Cần Meshy API", không nhập key, không kết quả giả', status: 'Đã kiểm trong headless', evidence: 'PASS — banner + mu-api-status trong trang ghi rõ; adapter chỉ sinh code, không gọi API.' },
      { id: 'AT-18', test: 'Backup / rollback trước khi sửa, file gốc không bị ghi đè', status: 'Chưa kiểm', evidence: 'Code có backupCurrent/rollback (giữ bytes gốc trong bộ nhớ); chưa kiểm trong headless.' }
    ],

    // 15 nguyên tắc trung thực của ChatGPT — 9 nguyên tắc nêu rõ trong tóm tắt (6 còn lại chưa
    // đối chiếu được vì chưa tải lại được toàn văn share — không bịa).
    principles: [
      { id: 'P-01', name: 'Không mockup tĩnh', status: 'Đang giữ', evidence: 'Viewport WebGL thật; Đội 4 kéo chuột đổi pixel thật, không ảnh tĩnh giả.' },
      { id: 'P-02', name: 'Không kết quả giả', status: 'Đang giữ', evidence: 'Số liệu đo thật từ model đã tải; xuất GLB lỗi báo FAIL thật 148 B, không giấu.' },
      { id: 'P-03', name: 'Không báo xong trước khi backend trả kết quả', status: 'Đang giữ', evidence: 'Trạng thái phase Pending → chạy → xong; kết quả chỉ đổi khi tác vụ trả về.' },
      { id: 'P-04', name: 'Không lộ key', status: 'Đang giữ', evidence: 'Trang không nhập API key; adapter chỉ sinh code, key (nếu có) chỉ giữ trong bộ nhớ phiên.' },
      { id: 'P-05', name: 'Không sửa âm thầm model/animation gốc', status: 'Đang giữ', evidence: 'Backup bytes gốc trước mọi sửa; rollback parse lại bản sao; file gốc không bị ghi đè.' },
      { id: 'P-06', name: 'Điểm đo thật', status: 'Đang giữ', evidence: 'QA đo thật trên model/clip đang nạp, ghi rõ số check đo được; không bịa tỉ lệ pass (js/meshy-engine-features.js).' },
      { id: 'P-07', name: 'Test có ngưỡng', status: 'Đang giữ', evidence: 'REPAIR_THRESHOLDS + ngưỡng QA; test node có PASS/FAIL rõ (120/1, 122/2/5 SKIP, 45/0/1, 42/0).' },
      { id: 'P-08', name: 'Không sửa thiếu geometry bằng dời xương', status: 'Đang giữ', evidence: 'Trang ghi rõ: xử lý geometry dính (hai chân dính, áo choàng che chân) ở Phase 2, đừng cố rig rồi mới sửa.' },
      { id: 'P-09', name: 'Phân biệt video render với dữ liệu animation 3D', status: 'Đang giữ', evidence: 'Panel quay video ghi rõ: "Video quay ra là video render, KHÔNG phải dữ liệu animation 3D"; muốn animation 3D thì xuất GLB/FBX/BVH.' }
    ]
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var STATUS_CLASS = {
    'Chạy thật': 'mu-st-real',
    'Chạy local giới hạn': 'mu-st-limited',
    'Cần Meshy API': 'mu-st-api',
    'Chưa làm được': 'mu-st-todo'
  };
  var AT_CLASS = {
    'Đã kiểm trong headless': 'mu-at-pass',
    'Đã kiểm (node)': 'mu-at-node',
    'Chưa kiểm': 'mu-at-unchecked',
    'FAIL': 'mu-at-fail'
  };

  function statusBadge(status) {
    return '<span class="mu-st ' + (STATUS_CLASS[status] || '') + '">' + esc(status) + '</span>';
  }
  function atBadge(status) {
    return '<span class="mu-st ' + (AT_CLASS[status] || '') + '">' + esc(status) + '</span>';
  }
  function mapRows(rows) {
    return rows.map(function (r) {
      return '<tr><td>' + esc(r.id) + '</td><td>' + esc(r.item) + '</td><td>' + statusBadge(r.status) + '</td><td>' + esc(r.evidence) + '</td></tr>';
    }).join('\n');
  }
  function countByStatus(rows) {
    var c = { real: 0, limited: 0, api: 0, todo: 0, total: rows.length };
    rows.forEach(function (r) {
      if (r.status === STATUS.REAL) c.real++;
      else if (r.status === STATUS.LIMITED) c.limited++;
      else if (r.status === STATUS.API) c.api++;
      else if (r.status === STATUS.TODO) c.todo++;
    });
    return c;
  }
  function countAcceptance(rows) {
    var c = { headless: 0, node: 0, unchecked: 0, fail: 0, total: rows.length };
    rows.forEach(function (r) {
      if (r.status === 'Đã kiểm trong headless') c.headless++;
      else if (r.status === 'Đã kiểm (node)') c.node++;
      else if (r.status === 'Chưa kiểm') c.unchecked++;
      else if (r.status === 'FAIL') c.fail++;
    });
    return c;
  }

  // Sinh toàn bộ HTML của mục (dùng để tạo bảng tĩnh trong tools/meshy.html).
  function buildSectionHTML() {
    var all = DATA.part1.concat(DATA.part2);
    var c = countByStatus(all);
    var c1 = countByStatus(DATA.part1);
    var c2 = countByStatus(DATA.part2);
    var at = countAcceptance(DATA.acceptance);
    var core = DATA.coreModules.map(function (m) {
      return '<div class="mu-mat-item"><strong>' + esc(m.name) + '</strong> — ' + statusBadge(m.status) +
        '<br>' + esc(m.note) + '</div>';
    }).join('\n');
    var atRows = DATA.acceptance.map(function (r) {
      return '<tr><td>' + esc(r.id) + '</td><td>' + esc(r.test) + '</td><td>' + atBadge(r.status) + '</td><td>' + esc(r.evidence) + '</td></tr>';
    }).join('\n');
    var prRows = DATA.principles.map(function (r) {
      return '<tr><td>' + esc(r.id) + '</td><td>' + esc(r.name) + '</td><td><span class="mu-st mu-st-real">' + esc(r.status) + '</span></td><td>' + esc(r.evidence) + '</td></tr>';
    }).join('\n');
    return '' +
    '<h2>Theo đúng mô tả ChatGPT</h2>\n' +
    '<p class="mu-note">Đối chiếu 1-1 với bản mô tả ChatGPT <a href="' + esc(DATA.meta.sourceUrl) + '" target="_blank" rel="noopener">MODEL ANIMATOR AI PRO + Ultra Pro</a> (share ChatGPT, đã đọc trong chat chính). ' +
    'Mỗi mục ChatGPT → 1 dòng, chỉ 4 mức trạng thái — <strong>không ghi mục nào là "xong" khi chưa chạy thật</strong>. ' +
    'Bằng chứng: kiểm chứng Đội 4 (headless, 2026-12-06) + test node trong repo.</p>\n' +
    '<p class="mu-note"><strong>Giới hạn nguồn:</strong> link share chỉ tải lại được tiêu đề (trang ChatGPT render bằng JS) nên bảng dưới đối chiếu theo tóm tắt chi tiết đã đọc trong chat chính. ' +
    'Bản 1 ghi 24 mục — bảng tách thành 27 mục và tách mục Import/Export thành 6 dòng (trạng thái khác nhau), tổng ' + DATA.part1.length + ' dòng. ' +
    'Bản 2 ghi 37 mục / 20 PART — bảng đối chiếu 31 mục đã nêu rõ trong tóm tắt; 6 mục còn lại chưa đối chiếu được, không bịa.</p>\n' +
    '<p class="mu-note" id="mu-chatgpt-summary">Tổng ' + all.length + ' dòng đối chiếu: ' +
    '<strong>' + c.real + ' Chạy thật</strong> · ' + c.limited + ' Chạy local giới hạn · ' + c.api + ' Cần Meshy API · ' + c.todo + ' Chưa làm được. ' +
    'Acceptance test: ' + at.headless + ' đã kiểm trong headless · ' + at.node + ' đã kiểm (node) · ' + at.unchecked + ' chưa kiểm · ' + at.fail + ' FAIL.</p>\n' +
    '<h3>3 module lõi theo ChatGPT</h3>\n' + core + '\n' +
    '<h3>Bản 1 — MODEL ANIMATOR AI PRO (' + DATA.part1.length + ' dòng: ' + c1.real + ' thật · ' + c1.limited + ' local giới hạn · ' + c1.api + ' cần API · ' + c1.todo + ' chưa làm được)</h3>\n' +
    '<div class="mu-table-wrap"><table class="mu-table" id="mu-chatgpt-part1"><thead><tr><th>Mã</th><th>Mục ChatGPT</th><th>Trạng thái</th><th>Bằng chứng (code thật / Đội 4)</th></tr></thead><tbody>\n' +
    mapRows(DATA.part1) + '\n</tbody></table></div>\n' +
    '<h3>Bản 2 — Ultra Pro: 6 phase · 5 tính năng khác biệt · vòng lặp Smart Rig Agent · 10 lỗi phải xử lý (' + DATA.part2.length + ' dòng: ' + c2.real + ' thật · ' + c2.limited + ' local giới hạn · ' + c2.api + ' cần API · ' + c2.todo + ' chưa làm được)</h3>\n' +
    '<div class="mu-table-wrap"><table class="mu-table" id="mu-chatgpt-part2"><thead><tr><th>Mã</th><th>Mục ChatGPT</th><th>Trạng thái</th><th>Bằng chứng (code thật / Đội 4)</th></tr></thead><tbody>\n' +
    mapRows(DATA.part2) + '\n</tbody></table></div>\n' +
    '<h3>18 acceptance test của ChatGPT (' + at.headless + ' đã kiểm trong headless · ' + at.node + ' đã kiểm (node) · ' + at.unchecked + ' chưa kiểm · ' + at.fail + ' FAIL)</h3>\n' +
    '<div class="mu-table-wrap"><table class="mu-table" id="mu-chatgpt-at"><thead><tr><th>Mã</th><th>Acceptance test</th><th>Trạng thái</th><th>Bằng chứng</th></tr></thead><tbody>\n' +
    atRows + '\n</tbody></table></div>\n' +
    '<h3>15 nguyên tắc trung thực — 9 nguyên tắc nêu rõ trong tóm tắt (6 còn lại chưa đối chiếu được toàn văn, không bịa)</h3>\n' +
    '<div class="mu-table-wrap"><table class="mu-table" id="mu-chatgpt-principles"><thead><tr><th>Mã</th><th>Nguyên tắc</th><th>Tuân thủ</th><th>Bằng chứng</th></tr></thead><tbody>\n' +
    prRows + '\n</tbody></table></div>\n';
  }

  // Khi load trong trang: chỉ điền số đếm + kiểm tra bảng tĩnh khớp dữ liệu.
  // Không tự render lại bảng — bảng tĩnh trong meshy.html là bản hiển thị.
  function verifyInPage() {
    try {
      var all = DATA.part1.concat(DATA.part2);
      var c = countByStatus(all);
      var at = countAcceptance(DATA.acceptance);
      var set = function (id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
      set('mu-chatgpt-count-total', String(all.length));
      set('mu-chatgpt-count-real', String(c.real));
      set('mu-chatgpt-count-limited', String(c.limited));
      set('mu-chatgpt-count-api', String(c.api));
      set('mu-chatgpt-count-todo', String(c.todo));
      set('mu-chatgpt-at-headless', String(at.headless));
      set('mu-chatgpt-at-node', String(at.node));
      set('mu-chatgpt-at-unchecked', String(at.unchecked));
      set('mu-chatgpt-at-fail', String(at.fail));
      var check = function (tableId, expected) {
        var t = document.getElementById(tableId);
        if (!t) return;
        var rows = t.querySelectorAll('tbody tr').length;
        if (rows !== expected) {
          console.warn('[meshy-chatgpt-map] ' + tableId + ': bảng tĩnh có ' + rows + ' dòng, dữ liệu có ' + expected + ' — cần sinh lại từ js/meshy-chatgpt-map.js');
        }
      };
      check('mu-chatgpt-part1', DATA.part1.length);
      check('mu-chatgpt-part2', DATA.part2.length);
      check('mu-chatgpt-at', DATA.acceptance.length);
      check('mu-chatgpt-principles', DATA.principles.length);
    } catch (e) { console.warn('[meshy-chatgpt-map] verify failed:', e); }
  }

  var api = {
    STATUS: STATUS,
    DATA: DATA,
    countByStatus: countByStatus,
    countAcceptance: countAcceptance,
    buildSectionHTML: buildSectionHTML,
    verifyInPage: verifyInPage
  };

  if (typeof window !== 'undefined') {
    window.MESHY_CHATGPT_MAP = api;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', verifyInPage);
      } else {
        verifyInPage();
      }
    }
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    // Chạy trực tiếp bằng node: in HTML của mục ra stdout để chèn vào tools/meshy.html.
    if (typeof require !== 'undefined' && require.main === module) {
      process.stdout.write(buildSectionHTML());
    }
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
