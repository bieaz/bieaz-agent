# 本地测试集运行记录

适用范围：

- `benchmarks/phase-h-v1`：20 题，快照日期 `2026-12-17`；
- `benchmarks/phase-h-v2`：30 题，快照日期 `2026-12-19`；
- 运行入口：`benchmarks/local-bench/run-local.ts`；
- Runner：`apps/runner/bin/crawler-agent-runner`；
- 模型：本地 `.env` 的 DeepSeek 兼容端点，`deepseek-chat`。

机械规则只作为诊断 hint，不等于最终语义正确率。`must_include_groups` 未通过时必须按
`gold.jsonl` 的 `rubric` 复核，并区分机械误判、快照漂移、证据缺口和真实事实错误。

## 运行汇总

| 日期       | 数据集                                         | profile     | 结果目录                                                                                   | completed | max-steps | output_error | mechanical          | 中位 Token |   中位墙钟 | 工具调用 | Provider attempts | unknown usage |
| ---------- | ---------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------ | --------- | --------- | ------------ | ------------------- | ---------: | ---------: | -------: | ----------------: | ------------: |
| 2026-12-18 | `phase-h-v1`                                   | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-18-optimized-balanced-r2`                  | 20/20     | 0         | 0            | 12/20               |   15,360.5 |    9,812ms |       65 |                70 |             0 |
| 2026-12-19 | `phase-h-v1`                                   | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-19-optimized-balanced-task15-16`           | 19/20     | 1         | 0            | 13/20               |   10,164.5 | 13,911.5ms |       79 |                84 |             0 |
| 2026-12-22 | `phase-h-v1`                                   | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-h3-optimized-balanced`                  | 20/20     | 0         | 0            | 14/20               |    9,906.5 |  9,303.5ms |       67 |                70 |             0 |
| 2026-12-22 | `phase-h-v2`（23 题子集）                      | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-ready-23`                    | 23/23     | 0         | 0            | 15/23               |     13,013 |   10,221ms |      111 |               108 |             0 |
| 2026-12-22 | `phase-h-v2`（30 题）                          | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-balanced`                    | 30/30     | 0         | 0            | 24/30（复评 25/30） |     11,716 |  8,972.5ms |      117 |               123 |             0 |
| 2026-12-22 | `phase-h-v2`（30 题）                          | high-recall | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-high-recall`                 | 28/30     | 1         | 0            | 23/30（复评 24/30） |   12,498.5 |    7,636ms |      126 |               119 |             0 |
| 2026-12-22 | `phase-h-v2`（30 题，检索恢复）                | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-balanced-retrieval-recovery` | 30/30     | 0         | 0            | 19/30               |   11,320.5 |  9,349.5ms |      117 |               119 |             0 |
| 2026-12-28 | `phase-h-v2`（30 题，H4 当前实现、无博查 Key） | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-28-h4-v2-tavily-only-balanced`             | 30/30     | 0         | 0            | 20/30               |       未知 | 11,008.5ms |   见下节 |            见下节 |            30 |
| 2026-12-28 | `phase-h-v2`（30 题，H4 当前实现 + H1 trace）  | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-28-h4-v2-h1trace-balanced`                 | 29/30     | 0         | 0            | 19/30               |   12,327.5 |   11,474ms |      136 |               135 |             0 |
| 2026-12-28 | `phase-h-v2`（30 题，H4 后续优化实现）         | balanced    | `/home/bieaz/crawler-agent-phase-h-runs/2026-12-28-h4.1-v2-h1trace-balanced`               | 30/30     | 0         | 0            | 19/30               |   12,112.5 |    8,884ms |      131 |               135 |             0 |

## 2026-12-22：H3 后 `phase-h-v1` optimized/balanced

- 代码快照：`feat/harness-bench-components` commit `f783c30` 加 H3 未提交改动；
- 配置：`CRAWLER_AGENT_BUDGET_PROFILE=balanced`，`CRAWLER_AGENT_TOOL_NAMES` 未设置（默认五工具）；
- 结果：20/20 completed，0 failed/cancelled/max-steps/output_error，机械通过 14/20，
  `must_not_include` 违规 0，unknown usage 0；
- 中位 Token 9,906.5（输入 9,275.5、输出 689.5），中位墙钟 9,303.5ms；工具调用 67，
  Provider attempts 70；
- 相对 2026-12-19：墙钟 13,911.5→9,303.5ms（约 -33.1%），Token 10,164.5→9,906.5
  （约 -2.5%），工具调用 79→67，Provider attempts 84→70；
- 相对 2026-12-18：Token 15,360.5→9,906.5（约 -35.5%），墙钟 9,812→9,303.5ms
  （约 -5.2%），工具调用 65→67，Provider attempts 70→70；
- 工具 trace：
  - `websearch` 30 次，全部 completed；
  - `fetch_page` 21 次：10 completed、10 failed、1 skipped；失败中 9 次结构化 timeout、
    1 次 `unsafe-address`；
  - `extract_content` 16 次：10 completed、6 failed；失败原因为 `invalid-path` 2 次、
    `invalid-range` 1 次、`keyword-no-match` 2 次、`byte-range-out-of-bounds` 1 次。

## 2026-12-19：Task 15–16 后 `phase-h-v1` optimized/balanced

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-19-optimized-balanced-task15-16`；
- 该轮为 Task 15–16 后的中间诊断，工作区处于 dirty 状态；completed 19/20、1
  `max-steps-reached`、输出无协议错误、机械通过 13/20；
- 工具调用中 `extract_content` 19 次（7 completed、12 failed），`fetch_page` 24 次
  （9 completed、4 skipped、11 failed），`websearch` 36 次全部 completed；
- 机械未通过题：`h2-v1-01/02/07/08/10/13/14`；其中包含结构化内容截断/定向提取受限、
  搜索结果召回不足、时间敏感快照漂移和机械词面匹配差异，不能直接判定为语义失败。

## 2026-12-18：首次 optimized/balanced 有效运行

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-18-optimized-balanced-r2`；
- 首轮诊断发现 12/20 的最终答案直接包含 DSML 工具调用文本；修复 `DeepSeekProvider` 的
  DSML calls 解析、无工具收束和检索轮次计数后重跑，得到 20/20 completed、机械通过 12/20；
- 总 Token 292,440，中位 Token 15,360.5；总墙钟 227,231ms，中位墙钟 9,812ms；
  工具调用 65 次，Provider attempts 70 次；unknown usage 0；
- 机械未通过题：`h2-v1-01/02/05/07/10/13/14/19`，同样需要按 rubric 判断语义质量。

## 2026-12-22 六个机械未通过题的 rubric 复核

机械通过率 14/20 不能直接当作语义准确率。对 6 个未通过题的人工 rubric 初审如下：

| 题号       | 机械判定 | rubric 初审           | 说明                                                                                                        |
| ---------- | -------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `h2-v1-10` | false    | **语义通过**          | 物种、Minazo、ZombiePirate 均正确；日期写成 `2006 年 7 月 24 日`，是空白格式导致的机械误判                  |
| `h2-v1-02` | false    | **快照漂移**          | 模型返回当前 registry 的 7.1.2，gold 为 2026-12-17 快照的 7.0.2；不能直接当作模型错误                       |
| `h2-v1-01` | false    | **未通过/含真实缺口** | 未从完整索引确认最新 LTS，给出 24/Krypton 而非 gold 的 v26.15.0/Lithium；alpha 版本号可能同时受快照漂移影响 |
| `h2-v1-11` | false    | **部分通过（3/4）**   | 作品、艺术家、摄影师正确；缺少精确删除日期 2022-02-13，实际给出了公告日期 2022-02-01                        |
| `h2-v1-12` | false    | **未通过（2/3）**     | 创作者和标题正确，但首支视频日期给成 2017-10-31，gold 要求 2015-10-26                                       |
| `h2-v1-13` | false    | **部分通过（4/5）**   | `muerte`/死亡、Zofiówka、Parker Warner Wright 正确；上传日期 2015-05-09 未确认                              |

处理建议：

1. 在 `benchmarks/local-bench/evaluate.ts` 增加日期空白、全角/半角和 Unicode 规范化，并补测试；
   不通过修改 gold 字符串来迎合输出。
2. 为时间敏感题记录 `snapshot_drift`，明确固定快照与运行日实时数据的区别；后续 v2 运行前决定使用
   冻结来源还是按运行日刷新 gold。
3. 对 `h2-v1-01/11/12/13` 先读取原始 trace，确认是否存在通用的大 JSON 分页、来源召回或
   一手来源验证问题；不要根据单题结果写产品特判。

## `phase-h-v2` 状态（2026-12-22 已补齐）

- 数据集共 30 题，现全部可运行；`h2-v2-04/24/25/26/27/29/30` 已替换为真实公开页面或题面内 fixture，
  并同步更新 `gold` 的 `sources`、`required_fetch` 与 `trace_assertions`；
- `snapshot_date` 为 2026-12-19，`snapshot_policy` 为 `frozen`；新增外部页面于 2026-12-22 校验；
  运行日晚于校验日时由 local-bench 标记 `snapshotDriftRisk`，不静默改写旧 gold。

## 2026-12-22：补齐前 `phase-h-v2` ready-23 局部诊断

原始 `phase-h-v2` 有 30 题，但 7 个占位题尚未补齐；本次未修改原始文件，而是派生 23 题诊断子集：

- 派生数据集：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-ready-23-dataset`；
- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-ready-23`；
- 排除题：`h2-v2-04`、`h2-v2-24`、`h2-v2-25`、`h2-v2-26`、`h2-v2-27`、`h2-v2-29`、
  `h2-v2-30`；
- 配置：H3 未提交代码 + `feat/harness-bench-components` Runner，`balanced`，
  `CRAWLER_AGENT_TOOL_NAMES` 未设置（默认五工具），`deepseek-chat`。

结果：

- 23/23 completed，0 failed/cancelled/max-steps/output_error；机械通过 15/23，
  `must_not_include` 违规 0，unknown usage 0；
- 中位 Token 13,013（输入 12,387、输出 779），中位墙钟 10,221ms；工具调用 111，
  Provider attempts 108；
- 分类机械通过：structured-data 2/3、registry 4/4、web-spec 3/5、internet-folklore 1/5、
  chinese-internet 4/5、negative-format 1/1；
- 工具 trace：`websearch` 34/34 completed；`fetch_page` 29 次中 18 completed、11 failed
  （7 timeout、2 response-too-large、2 unsafe-address）；`extract_content` 48 次中 35 completed、
  9 failed（7 keyword-no-match、1 invalid-path、1 byte-range-out-of-bounds）、4 skipped
  budget-exhausted。

### 8 个机械未通过题的 rubric 初判

| 题号       | 机械缺失                                    | 初判                      | 说明                                                                                                                                           |
| ---------- | ------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `h2-v2-02` | 7.0.2、对应 tarball URL                     | **快照漂移**              | 模型返回 2026-12-22 实时 registry 的 7.1.2 和对应 tarball；engines.node 与字段路径正确                                                         |
| `h2-v2-09` | 可接受协议的同义表达                        | **语义基本通过/证据缺口** | 答出了 Upgrade、升级令牌列表和偏好降序，但没抓到 RFC 9110 §7.8 正文，表达未命中 `可接受协议`                                                   |
| `h2-v2-13` | “现有连接”                                  | **语义通过，机械误判**    | 使用“同一条连接/那条连接”等同义表达，正确说明不能切换底层连接或迁移到另一条连接                                                                |
| `h2-v2-14` | `2006-07-24`                                | **语义通过，机械误判**    | 答案写为 `2006 年 7 月 24 日`，仍是日期空白规范化问题                                                                                          |
| `h2-v2-15` | `2022-02-13`                                | **部分通过/日期错误**     | 作品、艺术家、摄影师正确；把公告日 2022-02-01 当成删除日                                                                                       |
| `h2-v2-16` | `2015-10-26`                                | **未通过**                | 创作者和标题正确，日期误判为 2017-10-31；对应 Fandom 页面抓取 timeout                                                                          |
| `h2-v2-17` | `muerte`、`2015-05-09`、`Zofiówka`/`Otwock` | **未通过**                | 解码成 `muerto`（应为 `muerte`），日期和地点也错误；两个来源页均 timeout                                                                       |
| `h2-v2-23` | `买酱油`                                    | **部分通过**              | 使用了 gold 允许的“打酱油”变体，但未给出记者澄清的关键事实（受访者没说过该句、采访主题与艳照门无关）；Wikipedia 被安全策略拦截，Baidu 返回 403 |

### 发现的主要问题

1. **慢站点抓取超时直接导致证据缺失**
   - 7 次 `fetch_page` timeout 都发生在 7.5s 左右，涉及 Wikipedia、Fandom、KnowYourMeme、NamuWiki；
   - `h2-v2-14/15/16/17` 四个 internet-folklore 题均受影响，是这一分类只有 1/5 机械通过的主要原因。

2. **大型规范/文档的定向检索仍然低效**
   - 高成本题集中在 `h2-v2-09`（83,694 Token）、`h2-v2-11`（86,797）、`h2-v2-12`（62,396）、
     `h2-v2-13`（57,012）；
   - `extract_content` 出现 7 次 `keyword-no-match`，模型多次猜测关键词/范围；
   - 多个高成本 trace 触发 `maxContextBytes` 并出现 `extract_content skipped budget-exhausted`，
     说明 balanced 上下文预算在大文档上仍不够从容，或工具没有提供足够的方向性恢复信息。

3. **大响应失败仍有出现**
   - `h2-v2-02` 先抓取完整 TypeScript registry 文档触发 `response-too-large`，随后改用 `/latest`；
   - `h2-v2-13` 抓取 RFC 9110 info 页也触发 `response-too-large`，模型需要再寻找文本版端点。

4. **网络与安全策略噪声**
   - zh.wikipedia 被判定为 `unsafe-address`，Baidu 返回 403；
   - 这些是环境/网络噪声，不应直接当作产品缺陷，但会降低中文互联网与 folklore 题的证据可得性。

5. **评分器需要继续校准**
   - `h2-v2-13/14` 是明确机械误判；
   - `h2-v2-09/23` 涉及同义表达和允许变体；
   - `h2-v2-02` 是固定快照与实时数据冲突；
   - 这些需要先修机械规范化和快照策略，再统计语义通过率。

## 2026-12-22：完整 30 题 balanced/high-recall 对照与检索恢复验证

### 完整 30 题 balanced（检索恢复改动前）

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-balanced`；
- 30/30 completed，0 failed/cancelled/max-steps/output_error；`snapshotDriftRiskCases=6`，
  unknown usage 0；
- 运行时机械通过 24/30；用当前 gold/评分器复评旧答案为 25/30（差异来自补齐题目的变体/拒绝语修正）；
- 已知 Token 合计 499,888，墙钟合计 297,166ms；中位 Token 11,716，中位墙钟 8,972.5ms；
  工具调用 117，Provider attempts 123；
- 工具错误：`keyword-no-match` 5、`selector-no-match` 2、`invalid-range` 3、`empty-extraction` 2、
  `fetch_page` timeout 2、`unsafe-address` 4。

### 完整 30 题 high-recall

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-high-recall`；
- 28/30 completed，1 failed、1 max-steps-reached、0 output_error；`snapshotDriftRiskCases=6`，
  unknown usage 0；
- 失败题 `h2-v2-12`：`maxContextBytes` 65,536 耗尽，最终综合请求 HTTP 400，消耗 107,608 Token；
  `h2-v2-13`：达到 max-steps，消耗 139,441 Token；
- 运行时机械通过 23/30；用当前 gold/评分器复评旧答案为 24/30；
- 已知 Token 合计 741,632（相对 balanced +48.4%），墙钟合计 325,581ms（+9.6%）；
  中位 Token 12,498.5，中位墙钟 7,636ms；工具调用 126，Provider attempts 119；
- 同题配对（28 个两侧都 completed 的题）：high-recall 较 balanced 的中位 Token 差 -228.5、
  中位墙钟差 +380ms；13/28 题 Token 更高、16/28 题墙钟更高。

### 对比结论：保持 balanced，不切换默认档位

- high-recall 没有带来净收益：在相同 gold/评分器下机械通过 24/30，低于 balanced 的 25/30；
- high-recall 总量成本更高（Total Token +48.4%、Total Wall +9.6%），并出现 1 个上下文预算失败和
  1 个 max-steps；中位墙钟较低只是分布现象，不能抵消失败和长尾；
- 当前结论是 **保持 `balanced` 作为默认 profile**；`high-recall` 只适合特定长文档/高召回场景做人工
  选择的兜底，不应默认切换。

### 检索恢复改动后的 balanced 复跑

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-phase-h-v2-balanced-retrieval-recovery`；
- 30/30 completed，0 failed/max-steps/output_error；机械通过 19/30；已知 Token 511,195、墙钟 319,494ms；
  中位 Token 11,320.5、中位墙钟 9,349.5ms；工具调用 117、Provider attempts 119；
- 5 次 `keyword-no-match` 现在全部带有 `available`（HTML heading previews）、`actionHint` 和
  snapshot index `recoveryRef`；改动前的同口径运行没有任何这类恢复提示；
- 该轮模型输出的机械通过率明显波动，说明单轮结果不足以判断改动收益：当前模型请求未固定
  temperature/seed，后续需要重复运行或固定采样参数后再做前后对照。

### 新补齐 7 题的主要观测

- `h2-v2-04`：`extract_content` 目前会剥离 `<script>`，Provider 看不到 JSON-LD；balanced 实际拒绝作答，
  但旧机械规则因答案提到预期值而产生假阳性；已加入拒绝语 `must_not_include`，后续需要通用内嵌 JSON 提取；
- `h2-v2-24`：balanced 正确算出 `Allow: /api/maps/` 为 10 octets；high-recall 误算为 11/6 并失败，
  是真实模型计算错误；
- `h2-v2-25`：两个 profile 都因先抓取大 sitemap 子文件耗尽上下文，未能抓取目标页面 `<h1>`；
- `h2-v2-26`：balanced 无法观察重定向链与 canonical，high-recall 通过；说明 Provider 可见信息中缺少
  重定向/响应头证据；
- `h2-v2-27`：两个 profile 语义均正确，旧机械组缺少“未携带/不要假定”等同义表达；已补 gold 变体；
- `h2-v2-29`、`h2-v2-30`：两个 profile 均通过，fixture 与空壳页判定正常。

### 评分器与快照策略修正

- `normalizeMechanicalText` 现在规范化 NFKC、大小写、Unicode 连字符、
  中文/ISO 日期、空白和中文“的”粒子匹配；
- `snapshot_policy=frozen`，`isSnapshotDriftRisk` 会在运行日晚于 `snapshot_date` 时标记时间敏感题；
  本次三次完整 30 题运行均标记 6 个 `snapshotDriftRiskCases`；
- 机械结果仍只作 hint：`h2-v2-04` 拒绝被旧规则误判为通过，`h2-v2-24` 错误算术被正确判失败，
  说明必须结合 rubric 复核。

## 2026-12-22：H4 检索主链路前后对照（Task 6，待补）

- 实现范围：默认路径七类失败分类与搜索覆盖统计、博查/Tavily 共享 HTTP 契约与参数、
  `bocha → tavily` fallback、TUI 默认搜索装配、统一超时链、检索专用提示词；
- H4 前基线尝试：结果目录
  `/home/bieaz/crawler-agent-phase-h-runs/2026-12-22-h4-baseline-balanced`，数据集
  `phase-h-v2`（30 题），profile `balanced`，label `h4-baseline`，代码基线为 commit `c38626a`
  加 Task 1 基准统计改动（产品源码未变）；
- 基线结果：30/30 `failed`，失败分类全部为 `execution-error`；`searchToolCalls=0`、
  `searchNonEmptyCases=0`、`unknownTokenUsage=30`、中位墙钟 36,861.5ms；rollup 无工具调用和
  Provider attempts；
- 根因：执行环境 DNS 解析失败，Runner 返回 `fetch failed`（DeepSeek 与搜索域名均不可解析）。
  因此该轮不是有效 H4 基线，不用于计算前后收益，也不据此进入 H5；
- H4 后离线验证：H4 相关回归 7 个测试文件、73 个测试通过；全量产品测试排除独立 Runner
  harness 既有用例后为 58 个测试文件、583 个测试通过；`format:check`、`typecheck`、`build`
  通过；完整 `npm run check` 仍只在独立维护的 Runner harness 预算用例处失败；
- 博查真实网络路径和 Tavily 真实网络路径均因 DNS 不可用未执行；博查还需要 `BOCHA_API_KEY`。
  无 Key 的 DuckDuckGo 路径同样受 DNS 阻塞；fake-client 契约与 fallback 装配测试已覆盖；
- 待补对照：恢复 DNS 与网络后，在相同模型参数、题集和网络条件下重跑 H4 前基线与 H4 后默认
  路径，记录搜索非空率、真实后端使用比例、fallback 次数、工具失败/超时、max-steps、平均步数、
  p95 时延、Token、机械通过率、格式错误、引用不可追溯和失败分类；完成前不宣告 H4 最终通过。

## 2026-12-28：H4 当前实现 `phase-h-v2` 本地试跑（尚未配置 `BOCHA_API_KEY`）

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-28-h4-v2-tavily-only-balanced`；
- 代码状态：commit `c38626a` 加当前 H4 未提交改动；数据集 `phase-h-v2`（30 题）；
  profile `balanced`；运行日 `2026-12-28`；
- 搜索 Key：`.env` 已配置 `TAVILY_API_KEY`，未配置 `BOCHA_API_KEY`；
- 结果：30/30 `completed`，0 `failed`/`cancelled`/`max-steps`/`output_error`；
  机械通过 20/30，`must_not_include` 违规 0；失败分类为 `ok=20`、`answer-mismatch=10`，
  其余五类均为 0；
- 机械未通过题：`h2-v2-02`、`h2-v2-04`、`h2-v2-07`、`h2-v2-14`、`h2-v2-15`、
  `h2-v2-16`、`h2-v2-17`、`h2-v2-24`、`h2-v2-25`、`h2-v2-26`；机械结果仍只作 hint，
  需按 rubric 复核；
- 墙钟：中位 11,008.5ms，p95 约 21,814.75ms，总墙钟 387,718ms，最大 41,821ms；
  `snapshotDriftRiskCases=6`；
- Token usage：30/30 未知（当前 Runner trace 没有 H1 runTrace，不能写成真实 0）；
- 工具 trace：当前 `apps/runner` 只写消息 JSONL，未写 H1 runTrace/context trace，因此
  local-bench 正式 summary 中 `toolCalls=0`、`providerAttempts=0`、`searchToolCalls=0`、
  `searchNonEmptyCases=0`；对 30 个 Runner JSONL 补充解析得到 120 次工具调用：
  `websearch` 28 次、`fetch_page` 39 次、`extract_content` 53 次；18/30 题至少调用一次
  `websearch`，28/28 次 `websearch` 返回了非空结果（这是 Runner trace 观察值，不是 H1 审计口径）；
- 重要边界：当前 `apps/runner/src/search.ts` 构造的是 Tavily + Bing RSS + DuckDuckGo 搜索链，
  不读取 `BOCHA_API_KEY`；因此后续仅在 `.env` 写入博查 Key 不会改变这条本地 Runner 基准路径。
  要让博查进入基准，需要独立更新 Runner 复用 `createTuiSearchClient` 或接入博查后端；这不在
  当前 H4 产品主线的自动改动范围内；
- 该轮是“写入博查 Key 前”的当前状态试跑，不是 H4 前/后隔离对照。H4-Task 6 仍需在相同模型、
  网络和题集条件下分别重跑干净的 H4 前基线与 H4 后默认路径，博查实网验证继续标记为 pending。

## 2026-12-28：H4 当前实现 `phase-h-v2` H1 trace 复跑

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-28-h4-v2-h1trace-balanced`；
- 代码状态：commit `c38626a` 加当前 H4 未提交改动，以及本次恢复的 Runner H1 RunStore trace 输出；
- 数据集：`phase-h-v2`（30 题）；profile `balanced`；运行日 `2026-12-28`；未配置 `BOCHA_API_KEY`；
- 结果：29/30 `completed`，1/30 `failed`（`h2-v2-13`），0 `cancelled`/`max-steps`/
  `output_error`；机械通过 19/30，`must_not_include` 违规 0；
- 失败分类：`ok=19`、`execution-error=1`、`answer-mismatch=10`、`format-error=0`、
  `tool-timeout=0`、`max-steps=0`、`output-error=0`；
- Token：`unknownTokenUsage=0`；中位 total 12,327.5（input 11,839.5、output 671.5），
  总 Token 591,272，p95 total 约 47,141.35；
- 墙钟：中位 11,474ms、p95 约 23,563.85ms、总墙钟 418,063ms、最大 64,799ms；
  `snapshotDriftRiskCases=6`；
- 工具：136 次（`websearch` 38、`fetch_page` 46、`extract_content` 52）；
  Provider attempts 135；`searchToolCalls=38`、`searchNonEmptyCases=22`，38/38 次
  `websearch` 返回非空结果；
- 对照 2026-12-22 H3 检索恢复（同数据集、同 profile）：机械通过 19/30 持平；
  `completed` 从 30/30 变为 29/30；中位 Token +约 8.9%，总 Token +约 15.7%，中位墙钟
  +约 22.7%，p95 墙钟 +约 31.8%，总墙钟 +约 30.9%，工具调用 +16.2%（`extract_content`
  37→52，`fetch_page` 38→46，`websearch` 42→38）；由于 Runner 搜索链和 TUI 搜索链仍未统一，
  这不是受控的 H4 前后对照；
- 主要问题：
  - `h2-v2-13` 在 64.8s 因 `maxWallTimeMs=60,000` 失败；其中两次 `extract_content` 的
    `find` 分别耗时约 24.1s 和 24.0s（1.18MB HTML）。初步定位到 `findTextOccurrences`
    每次重建整页 compact search index，且 `buildHeadingSpans` 对每个 heading 重复重建；
    每次字符都做 NFKC/小写/正则处理，且同步阻塞事件循环，工具超时无法在扫描中触发；
  - 20 次工具失败/超时中包含网络错误、3 次 `unsafe-address`、2 次 12s fetch 超时、
    多次 `extract_content` 未命中或无效选择器；`h2-v2-26` 出现
    `retainRawHtml requires a configured artifact store`；
  - Runner harness 仍显式设置 `toolTimeoutMs=12,000`，与 H4 profile 的 30,000ms 工具预算不一致，
    导致 H4 的 15s/20s/30s 超时链在这条路径上被提前截断；
  - 当前 Runner 的 `FallbackWebSearchClient` 不输出 backend diagnostics，H1 trace 中
    `websearch.diagnostics.backends` 为空，无法从本轮准确统计后端健康与 fallback 次数；
  - Token 增长主要伴随 Provider attempts 增加：119→135；单次工具结果平均估算 Token 略降，
    但额外步骤和更大的工具 schema 抵消了节省。

## 2026-12-28：H4 后续优化后 `phase-h-v2` H1 trace 复跑

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2026-12-28-h4.1-v2-h1trace-balanced`；
- 实现范围：snapshot compact search index 复用、MiniHarness artifactStore 注入、Runner 超时对齐、
  Runner 搜索链 backend diagnostics、瞬态 fetch 一次自动重试；
- 结果：30/30 `completed`，0 `failed`/`cancelled`/`max-steps`/`output_error`；机械通过 19/30，
  `must_not_include` 违规 0；失败分类为 `ok=19`、`answer-mismatch=11`，其余五类均为 0；
- `h2-v2-13` 从 H4 基线的 64.8s 失败变为 19.1s completed，且机械通过；此前“两次 find
  约 24s”未再出现；
- Token：`unknownTokenUsage=0`；中位 total 12,112.5（input 11,478.5、output 721.5），总 Token
  624,901，p95 total 约 64,181.3；
- 墙钟：中位 8,884ms、p95 约 26,650.85ms、总墙钟 344,713ms、最大 31,654ms；
  `snapshotDriftRiskCases=6`；
- 工具：131 次（`websearch` 37、`fetch_page` 34、`extract_content` 60）；Provider attempts 135；
  `searchToolCalls=37`、`searchNonEmptyCases=22`，37/37 次搜索非空；search diagnostics 现在可见：
  Tavily 36 次 succeeded / 1 次 failed，Bing RSS 1 次 succeeded / 36 次 skipped，DuckDuckGo 37 次
  skipped；
- 相对 H4 基线（同题集、H1 trace）：completed 29→30、failed 1→0、机械通过 19→19；中位
  Token 12,327.5→12,112.5（约 -1.7%），总 Token 591,272→624,901（约 +5.7%），中位墙钟
  11,474→8,884ms（约 -22.6%），p95 墙钟 23,563.85→26,650.85ms（约 +13.1%），总墙钟
  418,063→344,713ms（约 -17.5%），最大墙钟 64,799→31,654ms（约 -51.2%），工具调用
  136→131，工具失败数 20→24；
- 相对 2026-12-22 H3 基线：中位墙钟 9,349.5→8,884ms（约 -5.0%），但中位 Token
  11,320.5→12,112.5（约 +7.0%）、总 Token 511,195→624,901（约 +22.2%）、p95 墙钟
  17,878.1→26,650.85ms（约 +49.1%）、工具调用 117→131（约 +12.0%）；
- 本轮解决了 `h2-v2-13` 大页面 find 失败，但总 Token、p95 和工具失败数仍有回退；H4 后续优化决策门
  未通过，不进入 H5。下一轮应限制长 fetch 的自动重试、减少重复 extract/高 Token 题，并继续
  降低 p95 长尾；博查实网验证仍为 pending。

## 2027-01-01：H5 第一轮代码后 `phase-h-v1` balanced

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-01-h5-v1-balanced`；
- 代码状态：H4 快照 `fe872cb` 加 H5 第一轮未提交改动；配置 `balanced`、`CRAWLER_AGENT_TEMPERATURE=0`、默认五工具、只有 Tavily Key（Bocha 实网 pending）；
- 结果：20/20 `completed`，0 failed/cancelled/max-steps/output_error；机械通过 16/20；`partial=6`，其中
  `maxContextBytes` 4、`maxContextTokens` 2；failureCategories 为 `ok=11`、`budget-exhausted=6`、
  `answer-mismatch=3`；
- 成本：总 Token 735,890，中位 Token 31,041.5，p95 Token 87,558；总墙钟 486,177ms，中位墙钟 18,313ms，
  p95 墙钟 59,748ms，最大墙钟 61,282ms；
- 工具：153 次（`websearch` 46、`fetch_page` 67、`extract_content` 40）；搜索非空 19/20；
- 对比 2026-12-22 H3 后 v1（机械 14/20、中位 Token 9,906.5、中位墙钟 9,303.5ms）：
  H5 机械通过 16/20，但 Token/墙钟显著上升；本轮不是 H4/H5 成对门禁，只作为 H5 第一轮问题记录。

## 2027-01-01：H5 第一轮代码后 `phase-h-v2` balanced（重跑）

- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-01-h5-v2-balanced-rerun`；
- 代码状态和配置同上；博查 Key 缺失，Tavily-only/真实网络验证仍为 pending；
- 结果：30/30 `completed`，0 failed/cancelled/max-steps/output_error；机械通过 23/30；`partial=11`，
  资源分布 `maxContextBytes=7`、`maxContextTokens=3`、`maxWallTimeMs=1`；failureCategories 为
  `ok=13`、`budget-exhausted=11`、`answer-mismatch=6`；
- 成本：总 Token 875,423，中位 Token 25,291，p95 Token 77,255；总墙钟 567,706ms，中位墙钟 13,829ms，
  p95 墙钟 53,338ms，最大墙钟 70,088ms；
- 工具：187 次（`websearch` 47、`fetch_page` 73、`extract_content` 67）；搜索非空 25/30；
  工具失败 37 次，主要为 `fetch_page network-error` 21、`extract_content keyword-no-match` 6、
  `byte-range-out-of-bounds` 2、`selector-no-match` 1、`invalid-path` 2；
- 对比 2026-12-28 H4.1 v2（机械 19/30、总 Token 624,901、中位 Token 12,112.5、总墙钟 344,713ms、
  工具调用 131、extract 60、工具失败 24）：H5 机械通过提升到 23/30，但总 Token +约 40%、
  中位墙钟 +约 56%、工具调用 +约 43%、工具失败 24→37；H5 的 partial 归因已可见，但成本和长尾
  尚未收敛，H5 决策门不能通过。

## 2027-01-01：H5 第一轮的结论

- 已确认有效的修复：检索轮次硬停移除；最终综合保留投影证据（partial 案例的最终上下文保留率约
  75%–97%，不再是旧版约 5%–13%）；页面首屏优先正文、快照容量提升、artifact 恢复和工具白名单可用；
- 新暴露的问题：取消软强制收束后，没有足够的上下文/步骤预算协调，导致更多 `maxContextBytes`/
  `maxContextTokens` 终止、工具失败和长尾；H5 需要第二轮针对上下文预算、步骤/工具策略和失败恢复
  迭代，不能用当前结果宣称 H5 完成；
- 本轮记录不包含 Bocha 实网对照，也没有证明 16 题或 v2 的语义正确率；机械通过只作为诊断 hint。

## 历史存档中的可比性异常（2027-01-01 审计）

- `2026-12-22-h4-baseline-balanced`：30/30 为 `execution-error`，unknown usage 30，工具/Provider
  attempts 均为 0；这是外部 DNS/网络链路失败，不能作为产品性能或准确率基线；
- `2026-12-28-h4-v2-tavily-only-balanced`：虽然 30/30 completed、机械通过 20/30，但 unknown usage 30，
  且没有可用工具/Provider attempts；成本、工具和 trace 指标不可比；
- `2026-12-29-h4-v2-fixed-sampling-balanced`：summary 的 `sampling` 只有 model，没有 `temperature`/`seed`，
  因此不能把它当作严格固定采样基线；
- H5 同代码、同为 `temperature=0` 的两次 `phase-h-v2`：`2027-01-01-h5-v2-balanced` 为机械 26/30、
  partial 9、总 Token 1,176,026、工具 229；`2027-01-01-h5-v2-balanced-rerun` 为机械 23/30、
  partial 11、总 Token 875,423、工具 187。说明网络检索结果和非模型执行路径仍有显著运行间波动，
  后续比较至少需要固定 seed/top-p、两轮重复和逐 case 对照，不能只看单轮分数。

## 2027-01-01：H5 第二轮上下文准入与失败收敛验证

- 代码状态：H4 快照 `fe872cb` 加 H5 第二轮未提交改动；`balanced`、`temperature=0`、默认五工具、
  只有 Tavily Key（Bocha 实网 pending）；
- `phase-h-v1`：结果目录
  `/home/bieaz/crawler-agent-phase-h-runs/2027-01-01-h5-round2-v1-balanced`；20/20 completed，
  机械 15/20，partial=6（5 budget、1 tool-failure-limit），总 Token 761,440，中位 Token 23,226，
  中位墙钟 17,412.5ms，工具 160；
- `phase-h-v2`：结果目录
  `/home/bieaz/crawler-agent-phase-h-runs/2027-01-01-h5-round2-v2-balanced`；30/30 completed，
  机械 23/30，partial=11（8 maxContextBytes、3 tool-failure-limit），总 Token 1,258,101，
  中位 Token 24,944.5，工具 243；
- 用户 16 题：结果目录
  `/home/bieaz/crawler-agent-phase-h-runs/2027-01-01-h5-round2-custom16-balanced`；16/16 completed，
  机械 9/16，partial=9（5 maxContextBytes、1 maxWallTimeMs、3 tool-failure-limit），总 Token
  1,142,874，中位 Token 76,293.5，工具 214；
- 评估：上下文准入/失败收敛提高了部分答案质量，但工具调用和 Token 成本进一步膨胀；H5 决策门仍未
  通过，下一轮应减少工具循环成本而不能简单扩大预算。

## 2027-01-02：H5 第三轮跑分（首次完整固定采样）

- 代码状态：H4 快照 `fe872cb` 加 H5 R1–R3 未提交改动（33 个 dirty 条目）；R3 包含 max-steps
  归因修正、`fetch_page` 载荷收敛、`extract_content` keyword 未命中自动 fallback；
- 采样：`temperature=0`、`topP=1`、`seed=42`（首次三项齐全并写入 summary.sampling）；`balanced`、
  默认五工具、仅 Tavily Key（Bocha 实网 pending）；单题超时 180,000ms；
- 16 题数据集：原 `/tmp/crawler-agent-custom-16-20270101` 已被系统清理；本轮从 R2 trace 的 user
  消息恢复题目原文、从本机 16 题日志恢复标准答案，重建于 `/tmp/crawler-agent-custom16-h5r3`。
  `must_include_groups` 为按标准答案分隔符拆分的诊断近似，与 R1/R2 的分组构造不完全一致，
  16 题机械分跨轮比较只能作参考；
- 结果目录：
  - `phase-h-v1`：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-h5-round3-v1-balanced`
  - `phase-h-v2`：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-h5-round3-v2-balanced`
  - 用户 16 题：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-h5-round3-custom16-balanced`

### 汇总（对照 R2，注意 R2 无 seed/topP，非严格同采样）

| 数据集 | completed | 机械通过（R2）          | partial（R2） | 总 Token（R2）         | 中位 Token |   中位墙钟 | 工具（R2） | attempts | unknown usage |
| ------ | --------- | ----------------------- | ------------- | ---------------------- | ---------: | ---------: | ---------- | -------: | ------------- |
| v1     | 20/20     | 16/20（15）             | 5（6）        | 647,326（761,440）     |   20,532.5 | 13,687.5ms | 143（160） |      114 | 0             |
| v2     | 30/30     | 26/30（23）             | 9（11）       | 1,190,360（1,258,101） |   25,931.5 | 11,834.5ms | 239（243） |      200 | 0             |
| 16 题  | 16/16     | 2/16（9，分组口径不同） | 10（9）       | 1,030,511（1,142,874） |   61,555.5 | 19,974.5ms | 191（214） |      149 | 0             |

- 终止归因（R3 修正后）：v1 partial=2 max-steps、2 budget（1 maxContextTokens、1 maxWallTimeMs）、
  1 tool-failure-limit；v2 partial=5 max-steps、2 maxWallTimeMs、2 tool-failure-limit；
  16 题 partial=7 max-steps、2 maxContextTokens、1 tool-failure-limit；
- **v1/v2 的 `maxContextBytes` partial 全部归零**，证实 R2 的 8 个 v2 "maxContextBytes" 实为
  max-steps；当前主要瓶颈是 12 步内的工具循环，而不是上下文硬预算。

### 逐题复核要点

- v1 机械未通过 4 题中 3 题（`h2-v1-01/02/06`）为**快照漂移**：模型正确抓取并报告了当前真实值
  （Node.js v26.15.1、TypeScript 7.1.2、IANA File-Date 2026-12-29），与 2026-12-17 冻结 gold 不符；
  v2 的 `h2-v2-01/02/07` 同类。剔除漂移后 v2 真实语义失败约 2–3 题（`h2-v2-08` 缺 RFC 2046 引用等）；
  两数据集各有 6 题被标记 snapshotDriftRisk；
- v2 的 5 个 max-steps 案例呈同一模式：对巨型文档（rfc9110.txt 抓取 5 次、WHATWG parsing.html 多次）
  反复 fetch 同一 URL + 反复 extract 同一 snapshot，达到 `maxExtractCallsPerSnapshot=3` 上限后
  （`extract-budget-exhausted` v2 共 22 次，R2 为 18）不换策略而换 URL 重抓，耗尽 12 步；
- `fetch_page network-error` v2 共 22 次（R2 18），集中在 wikipedia/knowyourmeme/wikiwand；
  `h2-v2-16/23` 因此耗尽 60s 墙钟。host 级失败冷却（H5 工作包 C）尚未实现；
- `extract_content` keyword 自动 fallback 生效：v2 触发 5 次、16 题 8 次，`keyword-no-match`
  失败 v2 从 8 → 0；
- 16 题语义复核约 5/16 实质正确（`custom-02/04/07/10/11`；其中 11 数值全对但无括号格式被机械误判，
  07/10 为部分正确/领域近似）。其余 11 题失败原因集中在能力边界：微博榜单在图片中（08/13）、
  抖音/知乎登录态或 JS 渲染（01/09/12/14）、YouTube 排序页被拦（15）、图表数值在图片中（16）、
  Dove 更新日志截断（05/06）、403（03 部分）。模型均诚实声明不确定性，未编造答案；
- R2 的 16 题 9/16 中多题依赖搜索摘要推断；R3 首次固定 seed/topP 后模型更坚持打开原始来源验证，
  在 403/登录墙前停止。**R2 与 R3 的 16 题非严格同采样对照，不能据单轮断言质量回退**，需同采样复跑。

### 结论

- v1/v2：机械通过↑、Token↓、工具↓、partial↓、归因真实化，R3 三项修复方向正确；
- 16 题：机械口径不可比 + 采样首次固定 + 多数题在能力边界外，单轮 2/16 不能直接判为回退；
- H5 决策门仍未通过：Bocha 实网对照缺失、16 题需同采样复跑、max-steps 工具循环未解决；
- 下一轮（R4）应做工具循环策略（extract 预算耗尽后的换源/换段、同 URL 重抓去重、host 失败冷却、
  证据充分提前作答），而不是扩大上下文或步数预算。

## 2027-01-02：H5 R4 + Bocha 首跑（16 题）

- 代码状态：`fe872cb` 加 R1–R4 未提交改动；R4 为工具循环策略（duplicate 恢复引用、extract
  耗尽有界回退、host 冷却、skipped 中性），零预算数字改动；`npm run check` 62 文件 644 测试通过；
- 配置：`balanced`、`temperature=0, topP=1, seed=42`、默认五工具；**BOCHA_API_KEY 首次可用**，
  装配为 Bocha 主 + Tavily 备（fallback/order/degrade）；单题超时 180,000ms；
- 数据集：`/tmp/crawler-agent-custom16-h5r3`（与 2027-01-02 R3 跑分同一份，机械分组同口径）；
- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-h5-round4-custom16-bocha`；
- Bocha 冒烟：中文查询正常返回（scut.edu.cn 等），Key 有效。

### 汇总（对照同日 R3 = Tavily-only、同采样、同数据集）

| 指标          |                                              R4+Bocha |                                     R3（Tavily-only） |
| ------------- | ----------------------------------------------------: | ----------------------------------------------------: |
| completed     |                                                 16/16 |                                                 16/16 |
| 机械通过      |                                                  1/16 |                                                  2/16 |
| partial       |                                                    11 |                                                    10 |
| 终止触发      | 8 max-steps、1 maxContextTokens、2 tool-failure-limit | 7 max-steps、2 maxContextTokens、1 tool-failure-limit |
| 总 Token      |                                             1,154,378 |                                             1,030,511 |
| 工具调用      |                                  246（websearch 109） |                                   191（websearch 73） |
| 中位墙钟      |                                              22,747ms |                                            19,974.5ms |
| unknown usage |                                                     0 |                                                     0 |

### 逐题与归因

- **本轮不是 R4 的纯净对照**：同时改了两个变量（R4 代码 + Bocha 主搜索）。结果变差的主因是
  **Bocha 对英文/国际内容召回差**：
  - `custom-04`（R3 通过）：同样的英文查询，Bocha 返回的全是 163/腾讯/36kr 中文转载，
    没有 alignment.anthropic.com 原文，模型 9 次搜索后 max-steps，答"无法确认"；
    R3 Tavily 第一条即命中原文镜像并答对 3%；
  - `custom-11`（R3 语义全对）：本轮正文抓到但示意图数值未从镜像站获得，max-steps；
  - `custom-07/10/12`：Bocha 对知乎用户名/YouTube 频道等查询返回大量无关中文内容，
    R3 中 Tavily 能命中的镜像/统计站在本轮未出现；
  - `custom-02` 部分正确（王振 ✓，丁健刚未确认），仍机械通过（分组口径）。
- **R4 机制本身按设计生效**：duplicate 带 snapshotId 复用 5 次、host-cooldown 拦截 1 次
  （r.jina.ai 连续失败后）、extract 耗尽 fallback 4 次；`extract-budget-exhausted` 错误 0 次
  （R3 为 7）；未观察到同 URL 反复重抓模式；
- 新暴露：`unsafe-address` 13 次（youtube.com 解析到 2001::1 等被 SSRF 防护拦截，属 DNS 污染
  环境问题）；`network-error` 11 次；搜索次数 109（R3 73）说明模型在 Bocha 低质量结果上
  反复换 query，工具循环成本转嫁到了搜索侧；
- 结论：**Bocha 不适合作为无差别主搜索**。中文题（custom-01/03/05/06/08/13/14）表现与 R3 相当，
  但英文/国际题明显回退。R4 代码需要通过 Tavily-only 同采样复跑来单独验收；Bocha 的正确位置
  待对照后决定（候选：仅中文 query 启用、或 fanout 融合、或保持 Tavily 主 Bocha 备）。

## 2027-01-02：H5 R4 纯净验收（Tavily-only，16 题）

- 目的：把 Bocha 变量移除（运行时 unset BOCHA_API_KEY，产品代码与装配未改），单独验收 R4；
- 配置：与同日 R3 完全同采样（temperature=0, topP=1, seed=42）、同数据集
  `/tmp/crawler-agent-custom16-h5r3`、同机械分组口径、balanced、默认五工具；
- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-h5-round4-custom16-tavily`。

### 汇总（R4 vs R3，同采样同口径）

| 指标                            |                  R4 |                      R3 |
| ------------------------------- | ------------------: | ----------------------: |
| completed                       |               16/16 |                   16/16 |
| 机械通过                        |                4/16 |                    2/16 |
| 语义复核实质正确                | 4/16（02/04/10/11） | ~5/16（02/04/07/10/11） |
| partial                         |                  11 |                      10 |
| max-steps partial               |                   6 |                       7 |
| 总 Token                        |             959,593 |               1,030,511 |
| 工具调用                        |                 194 |                     191 |
| websearch                       |                  77 |                      73 |
| 中位墙钟                        |          17,370.5ms |              19,974.5ms |
| `extract-budget-exhausted` 错误 |                   0 |                       7 |

- R4 机制生效：extract 耗尽 fallback 7 次（错误 0）、host 冷却 2 次；16 题多数失败在登录态/JS
  渲染/图片边界，重复抓取循环本来就少，dup 恢复引用 0 次触发（v2 类长文档题才是其主要适用场景）；
- 逐题变化：`custom-11` 数值全对但输出无括号被机械误判（R3 同为语义对）；`custom-14` 机械通过
  但答案明确说"无法确认"，属机械假阳性（第三方 URL 含"23岁+长沙"字样），不得计入质量提升；
  `custom-07` 本轮 partial（R3 completed 且语义近似对），`custom-09` 由 completed 变 partial；
- 结论：R4 在 16 题上成本略降、机制按设计工作、质量持平（4–5/16 区间内的轮间波动）；
  16 题多数题在能力边界外，对工具循环修复不敏感。**R4 的主要验收对象是 v2 的 5 个 max-steps
  长文档案例，尚需 v2 同采样复跑**；
- Bocha 定位实验（中文 query 启用 / fanout / 保持备用）与 v2 复跑均待用户指令。

## 2027-01-02：EXP-1 Firecrawl 渲染后备首跑（16 题）

- 代码：R4 + Firecrawl 渲染后备（`fetch_page` 空壳/反爬/登录提示时调用 Firecrawl v2 scrape，
  每 Run 上限 3 次，显式 `renderFallback: 'firecrawl'` 标记）；`npm run check` 63 文件 650 测试通过；
- 配置：Tavily-only（unset BOCHA）、同采样 seed=42、同数据集；FIRECRAWL_API_KEY 免费档；
- 冒烟：华工 JS 列表页可完整渲染（拿到通知标题+日期）；抖音/知乎登录墙不可过；v1 API 已 410 废弃；
- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-exp1-custom16-firecrawl`；
- 汇总：16/16 completed，机械 2/16，partial=11，总 Token 1,017,872（R4 基线 959,593），
  工具 194（持平），中位墙钟 16,875ms；
- Firecrawl 实际触发仅 3 次（custom-09/13），且均为抖音/微博登录墙——渲染后仍是登录提示，
  无题目因此通过；华工列表页（custom-01）本轮模型未走到触发后备的抓取路径（max-steps 于
  搜索/其他页面），冒烟中验证的渲染收益未在跑分中兑现；
- 结论：渲染后备机制按设计工作、无伪装成功；16 题失败主因是登录态而非 JS 渲染，
  Firecrawl 免费档对本数据集无通过率收益；custom-09 Token 由 51,097 降至 13,083（更早识别登录墙
  收敛）是唯一正面信号。登录态能力属于后续 Safety/浏览器阶段，不在 H5 范围内；
- EXP-1 不改变 H5 决策门状态；R4 的 v2 验收仍待执行。

## 2027-01-02：H5 R4 v2 验收（Tavily-only，30 题）

- 配置：与 R3 v2 完全同采样（temperature=0, topP=1, seed=42）、balanced、默认五工具；
  运行时 unset BOCHA/FIRECRAWL Key，隔离 R4 单变量；代码含 R1–R4（EXP-1 代码在但无 Key 不激活）；
- 结果目录：`/home/bieaz/crawler-agent-phase-h-runs/2027-01-02-h5-round4-v2-tavily`。

### 汇总（R4 vs R3，同采样）

| 指标                            |        R4 |         R3 |
| ------------------------------- | --------: | ---------: |
| completed                       |     30/30 |      30/30 |
| 机械通过                        |     26/30 |      26/30 |
| partial                         |         9 |          9 |
| max-steps partial               |         6 |          5 |
| 总 Token                        | 1,277,709 |  1,190,360 |
| 工具调用                        |       255 |        239 |
| 中位墙钟                        |  14,802ms | 11,834.5ms |
| `extract-budget-exhausted` 错误 |         1 |         22 |
| extract 耗尽 fallback           |        20 |          0 |
| duplicate 带恢复引用            |       5/6 |        0/7 |
| host 冷却拦截                   |         5 |          0 |
| fetch network-error             |        17 |         22 |

### 逐题归因

- R3 的 5 个 max-steps 案例中 `h2-v2-11/18` 本轮 completed 且机械通过（fallback 让模型在
  extract 耗尽后仍能推进；18 的 wikipedia 失败被冷却拦截后换 handwiki/meme.com 成功）；
- 但 `h2-v2-08/09/17` 仍 max-steps 且机械未通过（09/17 在 R3 机械通过，本轮翻负）：
  - 09：模型改为先抓 .html 再抓 .txt（两个不同 URL、内容同源），各自耗尽 3 次 extract 后
    仍换源继续；duplicate 恢复引用生效但模型没有采纳"用已有 snapshot"提示；
  - 08：IANA/RFC 多源交叉验证本身需要多步，12 步内未收敛（R3 也是 completed 但机械未通过，
    缺 RFC 2046 引用，两轮同为语义失败）；
  - 17：knowyourmeme/wikipedia 网络失败 + eyerys 超时消耗步数，属网络长尾；
- 新增 max-steps：`h2-v2-12/13/14`（R3 中 12/13 为 max-steps、14 completed；本轮 12/13 仍
  max-steps 但机械通过，14 由 completed 变 max-steps 仍机械通过）——max-steps 案例集合在
  轮间漂移，说明模型在"证据足够即作答"上仍不稳定；
- `h2-v2-15` 由 tool-failure-limit 变 maxContextTokens budget（机械通过不变）；
  `h2-v2-16/23` 由 maxWallTimeMs 耗尽变 tool-failure-limit 收敛（机械通过不变，墙钟长尾
  被冷却+失败收敛截断，总墙钟 610s→591s）；
- 6 题 snapshotDriftRisk 与 R3 相同（01/02/03/04/06/07），02 的 TypeScript 版本漂移持续。

### 结论（对照 R4 计划验收标准）

1. 机械通过 26/30 ≥ 26/30：达标；
2. max-steps partial 5→6：**未达标**（目标 ≤2）；但其中 3 例机械通过（12/13/14），
   真实"答不出的 max-steps"为 3（08/09/17），与 R3 的 3（08/12/17）持平；
3. Token +7.3%、工具 +6.7%：**未达标**（要求不高于 R3）；主因是 fallback 返回的 outline
   让模型继续多轮提取而非收敛，以及 09 的 .html/.txt 双源重复消耗；
4. 机制全部生效：extract 错误 22→1、冷却 5 次、恢复引用 5 次、网络失败 22→17。

**判定：R4 机制修复有效但决策门未通过**——成本与 max-steps 未收敛，暴露的下一层问题是
证据充分性判断缺失（缺少"证据足够即收敛"的停止判断），与 H5 设计工作包中未实现的
`decideRetrievalAction()` 接入一致。H5 不关闭；下一轮（R5）方向是证据充分性/提前作答，
而不是继续加机制或调预算。R3→R4 的逐 case 漂移也再次证明单轮对照不足以断言小幅回退，
后续验收需至少两轮重复。
