# 阶段 I：图像理解开发计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 阶段 I（图像理解）开发计划：让 Agent 能安全获取并识别图片（首选智谱 GLM-4V-Flash），把图片内证据转换为可审计文本并进入检索证据链。文末附后续路线概览（R5 证据充分性、登录态 Cookie 注入、阶段 J TUI），不属于本阶段范围。

**Architecture:** 沿用既有边界：Provider 中立 image content part 契约在 Core/契约层；视觉厂商格式只在 LLM adapter 内转换；远程图片复用 WebFetch 安全边界；二进制不进 Session JSONL；UI 只在阶段 J 动。每个小阶段独立可验收、独立 commit。

**Tech Stack:** TypeScript、Node 22+、Vitest、npm workspaces；视觉模型首选智谱 GLM-4V-Flash（免费档，bigmodel.cn）；文本模型 DeepSeek 不变。

**Spec:** `docs/development-guide.md` 阶段 I/J 定义（2027-01-02 对调后）；H5 遗留债务见
`docs/superpowers/plans/2027-01-01-phase-h5-retrieval-correction.md`「H5 收口决策」节。
**Progress:** 阶段 I 新建 `docs/progress/0018-phase-i-vision.md`；小轮次记录挂当前活跃日志。

## Global Constraints

- 一次只推进一个明确小阶段；每阶段有目标、边界、验收和测试；失败测试先行；
- 双指标门槛沿用：质量/完成率不降为前提，成本下降只是附带结果；
- 不写 Bench 特判；不伪装 partial/失败；未知 usage 不写 0；
- Key/Cookie 只从环境变量读，不进日志、trace、artifact、答案；
- 阶段 I 期间 `apps/tui` 保持冻结；Core 不依赖 UI；
- 每阶段完成后报告 diff 并等用户批准 commit；不自行 push/merge。

## 执行顺序与依赖（含阶段 I 之后的路线概览）

```text
0. H5 存档 commit（等用户批准）
1. 阶段 I：图像理解（主线）
   1a. 图片输入契约 + 安全获取
   1b. GLM-4V-Flash adapter + Mock 失败路径
   1c. 爬取页面图片 → 识别 → 进证据链（首条端到端路径）
   1d. 16 题对照验收（重点复核图片证据题：custom-08/11/13/16）
2. 穿插小轮次（与阶段 I 并行或前后，各自独立验收）
   2a. R5 证据充分性（H5 遗留债务：decideRetrievalAction 接入，v2 max-steps/Token 收敛）
   2b. 登录态 Cookie 注入（知乎/微博/抖音；用户从浏览器导出 Cookie 写入 .env）
3. 阶段 J：端到端 Demo + TUI（消费 H1/H5 契约 + 阶段 I 识别结果，一次性设计）
```

## 阶段 I 任务分解

### Task I-1: 图片输入契约与二进制存储

- Core 增加 Provider 中立 image content part（图片 ID、URI、MIME、大小、校验和、来源引用）；
- Session JSONL 只存引用元数据；二进制走独立 artifact 存储（复用现有 artifact 边界）；
- MIME/大小/路径校验；远程图片必须经 WebFetch 安全边界（SSRF/DNS/重定向/类型/大小）；
- 测试：契约校验、超限拒绝、非法类型拒绝、引用可持久化回放。

### Task I-2: 视觉 Provider 适配（GLM-4V-Flash）

- LLM 包新增智谱视觉 adapter：统一 image content part → 厂商格式；Key 从 `ZHIPU_API_KEY` 读；
- MockProvider 覆盖：成功识别、非图片响应、超限、不支持输入、网络失败；
- 识别结果是文本/结构化文本，带来源引用与 usage（未知不伪造）；
- 测试：adapter 请求格式、错误映射、脱敏（Key 不进任何输出）。

### Task I-3: 爬取页面图片 → 识别 → 证据链

- `fetch_page` 结果中的图片引用（og:image/正文 img）可被提取为受控图片候选；
- 新工具或 extract 扩展（开工时定）：按图片引用安全获取 → 视觉识别 → 有界文本进上下文；
- 识别结果带 `imageRef`、来源 URL、模型、usage；计入既有工具/上下文预算，不新增预算口径；
- 每 Run 识别次数有界（免费档保护，开工时定上限并写入计划）；
- 测试：端到端（fixture 页面含图 → 识别文本进最终综合）、失败不伪装、预算记账。

### Task I-4: 验收

- `npm run check` 全绿；文本能力回归不破坏；
- 16 题同采样（seed=42）对照：图片题（08/11/13/16）逐题复核，其余题不回退；
- 结果写 `benchmarks/docs/local-dataset-runs.md`；阶段日志 `0018-phase-i-vision.md`；
- 用户批准后 commit。

## 后续路线概览（不属于阶段 I，另行立项）

### 小轮次 2a：R5 证据充分性（H5 遗留债务）

- 把 `decideRetrievalAction()`（或等价证据覆盖判断）接入 AgentLoop：
  证据覆盖问题要点 → 提示收敛作答；无新证据 → 不再继续同质检索；
- 验收：v2 同采样两轮，max-steps partial ≤3、Token 不高于 R4、机械 ≥26/30；
- 不新增预算数字、不恢复轮次硬停。

### 小轮次 2b：登录态 Cookie 注入

- 按域名注入 Cookie（`CRAWLER_COOKIE_ZHIHU/WEIBO/DOUYIN` 等环境变量）；
- 域名精确匹配，绝不跨域携带；Cookie 值全链路脱敏（日志/trace/答案/错误）；
- 保持既有限速；失效检测（返回登录页 → 标记失效并提示用户更新）；
- 用户操作：虚拟机浏览器登录 → 开发者工具 Network 面板复制请求 Cookie → 写入 .env；
- 验收：16 题中登录墙题（07/08/09/12/13/14）逐题复核 + 脱敏测试全绿。

### 阶段 J（TUI，等待 I 完成）

- 技术选型开工时定；消费 H1/H5 公开事件/DTO，不解析日志；
- 一次性纳入：工具卡片、状态交互、来源链接、流式、stop/retry/resume、图片识别结果展示；
- 独立 Crawler Demo；UI 在 apps/tui 或 presentation 包，Core 不依赖 UI。

## 里程碑判定

| 里程碑      | 判定                                    |
| ----------- | --------------------------------------- |
| H5 存档     | 用户批准 commit（R1–R4 + EXP-1 + 文档） |
| 阶段 I 完成 | I-1~I-4 验收全过，图片题有可复核收益    |
| R5 完成     | v2 两轮 max-steps/Token 达标            |
| 登录态完成  | 登录墙题复核 + 脱敏全绿                 |
| 阶段 J 完成 | TUI 验收 + 端到端 Demo                  |
