# eKYC — MyKad 身份核验

界面按 5 张参考图实现，**并且真的会拒绝错误的人**：卡面号码用 OCR 读出来跟你填的比，姓名做一致性检查，自拍跟证件照做人脸比对。

判定有三档：`pass` / `review` / `fail`。**「像但不够确信」走人工复核，既不硬否决也不放行** —— 这是真实 eKYC 的做法。

---

## 快速开始

```cmd
start-server.cmd
```

自动打开 `http://127.0.0.1:8000`。等价于 `python server.py`。首次请求加载模型 2–4 秒。

---

## 判定规则

| 条件 | 结果 |
|---|---|
| 号码一致 + 姓名一致 + 人脸 ≥ 0.38 | **pass** |
| 人脸 **0.28–0.38**（看起来像，但不足以自动认证） | **review**（人工复核） |
| 号码读不出 / 姓名只对上一部分 / 姓名不一致 / 卡上无人脸 | **review** |
| 号码不一致，或人脸 **< 0.28** | **fail** |

阈值都在 `ekyc_core.py` 顶部：`DEFAULT_THRESHOLD=0.38`、`REVIEW_FLOOR=0.28`、`NAME_THRESHOLD=0.8`、`NAME_PARTIAL=0.4`。

---

## 实测结果

| 输入 | 判定 | 说明 |
|---|---|---|
| 填 `040309-10-1691` + 你的自拍 + 你的卡 | **fail** | 卡上读到 `550106-12-5821`；人脸 −0.128 |
| 填卡上真实号码 + 你的自拍 | **fail** | 号码对，脸不对 |
| 用卡面照片本身当自拍 | **pass** | 相似度 1.000 |
| 卡背面当正面 | **review** | `no_face_on_card` |
| **童年证件照 vs 现在的自拍** | **review** | 0.376（阈值 0.38）— 落在复核带 |

最后一行就是加复核带的原因：0.376 说明「像」，但不足以自动认证。旧策略会判 fail，等于把「本人但证件照太旧」直接拒了。

⚠️ 你那张「IC front」是 Rowan Sebastian Atkinson 的样例卡，不是你的卡。所以「你的号 + 这张卡 + 你的脸」被判失败是**正确行为**。

---

## 它做了什么

**1. 号码** — RapidOCR 逐块识别 → 按行合并被切碎的号码 → 与输入比对（12 位；背面 14 位取前 12）
**2. 姓名** — 逐词判断：该词是否出现在某个 OCR 块内部（应对 `ROWANSEBASTIAN` 这种粘连）或模糊匹配卡上词。≥ 0.8 视为一致，0.4–0.8 只算「部分匹配」→ review。**不做整串包含比对**，否则 `leong adfsafs` 会因为含 `LEONG` 而被判满分
**3. 人脸** — YuNet 检测 → 5 点对齐 112×112 → ArcFace `w600k_mbf` 512 维 → 余弦相似度

---

## 接口

```
POST /verify   multipart: selfie, ic_front, ic_back?, mykad_number, name
GET  /health   -> {ok, detector, recognition, threshold, review_floor, name_threshold}
```

返回 `decision` + `reasons` + `checks{id_number, name, face, quality}` + 阈值。界面把证据行直接展示在弹窗里（`id match yes · name 1 · similarity 0.331`）。

详见 [ARCHITECTURE.md](ARCHITECTURE.md)。

---

## 目录

```
ekyc/
├─ index.html          界面（5 个视图 + 结果弹窗）
├─ assets/styles.css   设计 token
├─ assets/app.js       状态机 / 摄像头 / 调 API
├─ server.py           FastAPI 网关 + 静态托管
├─ ekyc_core.py        三项检查 + decide()
├─ selftest.py         真实样本 + 7 条策略用例
├─ models/             YuNet 227KB + ArcFace 13MB（r50 对比模型 174MB 超出 GitHub 限制，未提交）
├─ samples/            测试图（含童年证件照）
├─ docs/               界面截图
├─ ARCHITECTURE.md     架构与决策记录
├─ start-server.cmd
└─ requirements.txt
```

---

## 演示

- 右下角 `Demo`：跳任意状态、查看服务在线状态（`service online · threshold 0.38`）
- `Run sample check (mismatched)`：一键跑样本，必失败
- URL 深链：`?state=form|scan|verifying|verified|failed|review|sample`
- 无摄像头时弹窗内有「Camera not working? Use a photo」

自检：

```powershell
python selftest.py     # 真实样本 + 判定策略回归，最后输出 all decision-policy expectations passed
```

---

## 诚实边界

- **没有活体检测**，界面标 `Not enforced`。照片对着摄像头也能过。
- **没有证件真伪校验**：不验全息/UV/芯片/挂失。
- **年龄跨度是模型真实边界**：童年照落在复核带属正常，不是 bug。
- **阈值仅 4 张样本**，未校准；生产要按数据画 FAR/FRR。
- **审计日志含号码明文**（stderr），生产必须脱敏。
- **无鉴权/HTTPS/限流**，仅限本机演示。

---

## 故障排查

| 现象 | 原因 |
|---|---|
| 「Verification service unavailable」 | 后端没起 —— 跑 `start-server.cmd` |
| 摄像头黑屏 | 非 localhost/https —— 用「Use a photo」 |
| 首次比对照慢 | 模型冷启动，2–4 秒 |
| 端口占用 | 改 `server.py` 的 port，同时改 `app.js` 的 `API_BASE` |
