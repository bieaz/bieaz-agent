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
