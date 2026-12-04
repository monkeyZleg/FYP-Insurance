# 架构与实现说明

> eKYC（MyKad + 人脸）— 本轮做了哪些改动、系统怎么搭、每个判断的依据是什么。

---

## 1. 本轮做了什么

| # | 改动 | 原因 |
|---|---|---|
| 1 | 加"复核带"：`0.28 ≤ 相似度 < 0.38` 判 `review`（转人工），不再直接 FAIL | 老照片/重拍证件照会落在边界上，一刀切否决是错的 |
| 2 | 加"姓名一致性"检查：OCR 卡上姓名，与表单姓名模糊比对 | 号码 + 人脸之外，多一项证据；姓名不一致进 review |
| 3 | 判定优先级显式化，抽成纯函数 `decide()` | 便于单元测试，也便于以后换策略 |
| 4 | 界面的校验清单从 3 项变 4 项，新增 `Not provided` / `Needs review` 状态 | 让每一项证据都看得见，不假装通过 |
| 5 | `selftest.py` 增加 7 条判定策略用例 | 阈值改动后能立刻知道有没有破坏语义 |
| 6 | 修复姓名子串漏洞：`leong adfsafs` 曾被判满分放行 | 安全缺陷，见 §5.2 |
| 7 | 姓名三档：`match / partial / mismatch`，不再二分 | 部分匹配应进人工而非判死 |
| 8 | 结果弹窗列出**全部**未通过项（之前只显示第一条 reason） | 服务端返回多个 reason 时，界面曾吞掉后面几条 |
| 9 | 本文档 | 记录架构与决策依据 |

之前修掉的问题（记录在案）：上传预览块默认显示、取景虚线框不出现、弹窗自动聚焦产生描边、号码不匹配却显示人脸建议。

---

## 2. 架构

> **更新**：下图中的 `index.html` / `assets/` 界面已删除，改为 Next.js 页面
> `frontend/app/dashboard/policyholder/ekyc/page.tsx`。现在的调用链是
> 浏览器 → Express `POST /api/ekyc` → `server.py POST /verify`（`EKYC_URL`）。
> `server.py` 不再托管静态文件，也不开 CORS。判定 `review` 在后端按失败处理（无人工复核状态）。
> 购买/续保/付款前要求 eKYC 通过（`requireEkyc`），界面流程见 `ekyc-payment-gate-ui` 规范。

```
┌──────────────────────────────────────────────────────────────┐
│  浏览器 (http://127.0.0.1:8000)                               │
│                                                              │
│  index.html ── assets/styles.css                             │
│       │                                                      │
│       └── assets/app.js   ← 状态机（单页，无框架）              │
│             ├─ 表单校验（MyKad 格式 / 生日 / 18+）              │
│             ├─ 上传（点击 / 拖拽 / 预览 / 8MB 限制）            │
│             ├─ 摄像头 getUserMedia + 3-2-1 倒计时 + 抓帧        │
│             └─ fetch POST /verify  ──────────────┐            │
└──────────────────────────────────────────────────┼────────────┘
                                                   │ multipart
┌──────────────────────────────────────────────────▼────────────┐
│  server.py  (FastAPI, 127.0.0.1:8000)                          │
│    GET  /health   → 模型是否就绪、阈值                          │
│    POST /verify   → 解码图片 → 调 core.verify → 返回 JSON       │
│    /              → StaticFiles，同源托管界面（摄像头需要）      │
└──────────────────────────────┬────────────────────────────────┘
                               │
┌──────────────────────────────▼────────────────────────────────┐
│  ekyc_core.py   （纯函数，无 Web 依赖，可脚本调用）              │
│                                                                │
│   read_card_text()  ── RapidOCR ──► 全部文本 + 号码候选         │
│   name_score()      ── difflib  ──► 0..1 姓名匹配度             │
│   detect_faces()    ── YuNet   ──► 人脸框 + 5 关键点            │
│   align()           ── 仿射变换 ─► 112×112 对齐人脸             │
│   embed()           ── ArcFace ─► 512 维归一化特征              │
│   cosine()          ── 余弦相似度                               │
│   decide()          ── 策略 ──► pass / review / fail + reasons  │
└──────────────────────────────┬────────────────────────────────┘
                               │
                    models/  ── 本地 ONNX，全离线
                    ├─ face_detection_yunet_2023mar.onnx   227 KB
                    └─ w600k_mbf.onnx (ArcFace)             13 MB
```

**没有数据库、没有外部 API 调用。** 图片在内存里处理，不落盘；唯一输出是 stderr 的一行审计日志。

---

## 3. 组件职责

| 文件 | 职责 | 不该做的事 |
|---|---|---|
| `index.html` | 结构与文案：表单 / 校验中 / 已验证 + 扫描、结果两个弹窗 | 不含业务判断 |
| `assets/styles.css` | 设计 token（`:root`）、布局、组件状态 | 不含逻辑 |
| `assets/app.js` | 状态机、输入校验、摄像头、调用 API、渲染结果 | 不实现识别算法 |
| `server.py` | HTTP 层、文件解码、错误映射、审计日志 | 不含算法细节 |
| `ekyc_core.py` | 三项检查 + 判定策略 | 不依赖 Web 框架 |
| `selftest.py` | 用真实样本 + 合成用例回归 | — |

这样拆的好处：算法可以脱离 Web 单独测（`selftest.py`），换前端也不用动阈值逻辑。

---

## 4. 一次核验的流程

```
用户填姓名 + 号码 + 上传 MyKad 正面/背面
        │
        ▼
[前端] 格式校验 → 通过 → 打开扫描弹窗
        │
        ▼
[前端] 摄像头抓帧 或 选择照片 → 3-2-1 → 得到 selfie
        │
        ▼  POST /verify (selfie, ic_front, ic_back?, mykad_number, name)
        │
[后端] 1. 解码（PIL + EXIF 矫正 → BGR）
        │  2. OCR 正面/背面 → 全部文本 + 号码候选
        │  3. 号码比对（12 位；背面 14 位取前 12）
        │  4. 姓名比对（逐词：块内包含 / 模糊匹配）
        │  5. 人脸：检测 → 对齐 → 特征 → 余弦
        │  6. decide() → decision + reasons
        ▼
[前端] 清单逐项点亮（Complete / Needs review / Failed / Not enforced）
        │
        ├─ pass   → 已验证页（含脱敏 IC、相似度证据行）
        ├─ review → 琥珀色弹窗「Needs a manual check」
        └─ fail   → 红色弹窗，按首因给建议与下一步动作
```

**关键：任何一步失败都不会静默通过。** 后端不可达时弹「Verification service unavailable — nothing was approved」。

---

## 5. 三项检查

### 5.1 号码（硬检查）

- RapidOCR 逐块识别 → 每块抽出数字
- 单块正好 12 位 → 候选
- 否则按 y 坐标把同一行的块合并后再看是否 12/14 位（号码常被切成 `550106` `12` `5821`）
- 与用户输入做纯数字比较；14 位取前 12 位匹配

> 实测：270×173 的低分辨率样本能稳定读出 `550106-12-5821`。

### 5.2 姓名（软检查）

- 从 OCR 文本里取字母词，剔除证件固定用语（`MALAYSIA`、`WARGANEGARA`…）
- **逐词**比对：每词取与卡上词的最大 `difflib` 相似度，≥ 0.85 记为命中
- **块内包含**：某个词出现在某块 OCR 文本内部即算命中
  （OCR 常把 `ROWAN SEBASTIAN` 读成一块 `ROWANSEBASTIAN`）
- ⚠️ **不做整串包含比对**：早期版本用「短名是长串的子串就判 1.0」，导致
  `leong adfsafs` 对 `LEONG SENG KHUAN` 直接满分放行。现在纯逐词计分，
  该案例得分 0.5 → partial
- ≥ 0.8 一致；0.4–0.8 只算部分匹配（`name_partial`）；< 0.4 不一致（`name_mismatch`）
- 两者都只进 `review`，不硬否决（OCR 与姓名顺序差异误伤率太高）

### 5.3 人脸（硬检查 + 复核带）

| 步骤 | 实现 | 参数 |
|---|---|---|
| 检测 | OpenCV `FaceDetectorYN`（YuNet） | 置信度 ≥ 0.6，取面积最大的一张脸 |
| 对齐 | 5 关键点 → `estimateAffinePartial2D` → 112×112 | LMEDS |
| 特征 | ArcFace `w600k_mbf`，ONNX Runtime CPU | 输入 `(x−127.5)/127.5`，RGB |
| 相似度 | L2 归一化后点积 | 余弦 |

**为什么不用更大的 ResNet50 版？** 实测同一对"老照片 vs 现在"的图：`mbf` 0.376、`r50` 0.359——换大模型反而更低，说明差距不在模型容量，而在年龄与印刷质量。r50 模型仍保留在 `models/w600k_r50.onnx` 供对比实验。

---

## 6. 判定策略

```
                  ┌── 号码不一致 ────────────────► fail (id_number_mismatch)
                  ├── 人脸 < 0.28 ──────────────► fail (face_mismatch)
输入 checks ──────┼── 人脸 0.28–0.38 ───────────► review (face_low_confidence)
                  ├── 号码读不出 ───────────────► review (id_number_unreadable)
                  ├── 姓名只对上一部分 ──────────► review (name_partial)
                  ├── 姓名不一致 ───────────────► review (name_mismatch)
                  ├── 卡上/自拍无人脸 ──────────► review (no_face_*)
                  └── 全部通过 ─────────────────► pass
```

- **硬否决只有两个**：号码不一致、人脸低于下限
- 其余一律 `review` —— 无法确认时交人工，而不是替用户猜
- 优先级：硬否决 > 复核 > 通过（号码错且人脸在带内 → fail，不因"脸有点像"而降级）

阈值集中在 `ekyc_core.py`：

```python
DEFAULT_THRESHOLD = 0.38   # >= 同人
REVIEW_FLOOR      = 0.28   # < 不同人；中间进复核
NAME_THRESHOLD    = 0.8    # 姓名命中比例才算一致
NAME_PARTIAL      = 0.4    # 0.4–0.8 只算部分匹配 -> review
```

---

## 7. 实测数据

| 场景 | 相似度 | 判定 |
|---|---|---|
| 自拍 ↔ 同一张卡的照片 | 1.000 | pass |
| 自拍 ↔ 无关路人（Rowan 样例卡） | −0.128 | fail |
| 现在 ↔ 童年证件照 | 0.376 (mbf) / 0.359 (r50) | **review**（旧策略是 fail） |
| 童年照 ↔ 无关路人 | −0.100 | fail |

判据：同人 0.7–1.0，不同人 −0.2–0.25，边界区间就是复核带的价值所在。

**这些数字只来自 4 张图，不能当作校准结论。** 生产上要收几百对真样本，画 FAR/FRR 再定阈值。

---

## 8. 接口契约

```
POST /verify   multipart/form-data
  selfie        file   required
  ic_front      file   required
  ic_back       file   optional
  mykad_number  str    required
  name          str    optional（不传则姓名项为 "Not provided"）

200 → {
  "decision": "pass" | "review" | "fail",
  "reasons": ["face_low_confidence", ...],
  "threshold": 0.38,
  "review_floor": 0.28,
  "checks": {
    "id_number": {"claimed","on_card","match","readable","candidates","ocr_tokens"},
    "name":      {"claimed","on_card","score","match","checked"},
    "face":      {"selfie_faces","card_faces","similarity","threshold","review_floor","match"},
    "quality":   {"selfie_blur","selfie_brightness","card_blur"}
  }
}

GET /health → {ok, detector, recognition, threshold, review_floor, name_threshold}
```

`name` 相关字段：`checked=false` 表示用户没填姓名，此时 `match=null`，不参与判定。

---

## 9. 前端状态机

```
form ──submit──► scanning(modal) ──capture──► verifying ──┬─► verified
                                                            ├─► review(modal)
                                                            └─► failed(modal)

failed/review 的操作：
  "Fix details and retry"  → 回表单，聚焦号码输入
  "Try a clearer scan"     → 重开扫描弹窗
  "Re-upload MyKad"        → 回表单并高亮上传区
```

清单 5 种状态：`Waiting / In progress / Complete / Failed / Needs review / Not enforced`。
结果弹窗按 `reasons` 逐条渲染，不再只取第一条；两条原因时标题退化为「2 checks did not pass」。

`liveness` 永远是 `Not enforced` —— 没做就不打勾。

---

## 10. 关键决策记录

| 决策 | 理由 | 代价 |
|---|---|---|
| 原生 JS，不用框架 | 无需构建、双击即看、答辩环境零风险 | 状态机要手写 |
| RapidOCR 而非 Tesseract | 无需外部二进制、离线、pip 即装 | 模型体积、个别字体弱 |
| YuNet 而非 MTCNN/dlib | 227 KB、自带关键点、无需编译 | 大角度侧脸较弱 |
| 复核带而非降阈值 | 降阈值会同时放进冒名者；复核带把不确定的交给人工 | 多一个 UI 状态与人工流程 |
| 姓名只做软检查 | OCR 与姓名顺序差异太多，硬否决误伤率高 | 少一道防线 |
| 后端同源托管前端 | 摄像头要求 localhost，避免 CORS/file:// 限制 | 前后端耦合部署 |

---

## 11. 已知限制

1. **无活体** —— 照片对着摄像头也能过。界面如实标 `Not enforced`。
2. **无证件真伪** —— 不验全息/UV/芯片/挂失状态。
3. **年龄跨度** —— 童年照 vs 成年脸落在复核带，这是模型能力的真实边界。
4. **审计日志含号码明文**（stderr）—— 生产必须脱敏。
5. **无鉴权/HTTPS/限流** —— 仅限本机演示。
6. **阈值未校准** —— 仅 4 张样本。

---

## 12. 文件清单

```
ekyc/
├─ index.html              界面（5 个视图状态 + 结果弹窗）
├─ assets/styles.css       设计 token 与组件
├─ assets/app.js           前端状态机（约 900 行）
├─ server.py               FastAPI 网关 + 静态托管
├─ ekyc_core.py            三项检查 + decide()
├─ selftest.py             真实样本 + 7 条策略用例
├─ models/                 YuNet + ArcFace(mbf, r50)
├─ samples/                测试图（含童年证件照）
├─ docs/                   界面截图
├─ start-server.cmd        一键启动
├─ requirements.txt
├─ README.md               怎么用、结果怎么看
└─ ARCHITECTURE.md         本文
```
