# Phase H Observability Efficiency Benchmark (v2)

本目录是 Phase H 爬取/搜索 Harness 的速度与准确率测试集 v2，共 **30 题**，快照日期为 **2026-12-19**。题目按 7 类覆盖矩阵编排，保持“可验证、反直觉、容易误读或假成功”的方向：

- **structured-data（4 题）**：Node.js 发布索引、npm Registry、IANA HTTP 状态码 CSV、HTML 内嵌 JSON-LD / `__NEXT_DATA__`；重点观察 JSON/CSV、嵌套字段和页面内嵌结构化数据解析。
- **registry（4 题）**：IANA tzdb、Unicode `NameAliases.txt`、IANA Language Subtag Registry、IANA 媒体类型注册；重点观察纯文本注册表、反直觉约定和精确规范。
- **web-spec（5 题）**：RFC 9110、RFC 9309、WHATWG HTML 解析规范、RFC 3986；重点观察大文档定位、精确条款、字符引用和 URI 等价性。
- **internet-folklore（5 题）**：Lolrus、SCP-173、Local 58、11B-X-1371、This Man；覆盖冷门网络梗、网络恐怖/ARG 传说和来源追踪。
- **chinese-internet（5 题）**：一个馒头引发的血案、后舍男生、贾君鹏、很黄很暴力、打酱油；覆盖中文网页检索、精确日期、节目名原文差异和来源冲突。
- **web-architecture（4 题）**：robots.txt 规则冲突、sitemap index 访问链、重定向链、内容协商与缓存头；覆盖真实取数链路和 trace 证据。
- **negative-format（3 题）**：不存在的规范章节、CSV/JSON 格式边界、HTTP 200 挑战页/空壳；覆盖负例、`false_success` 与不编造约束。

## 文件

- `cases.jsonl`：只含被测 Harness 可见的题目、分类、`as_of` 与 `probe_tags`。**不要向 Harness 提供 `gold.jsonl` 或 `sources`。**
- `gold.jsonl`：标准答案、`must_include_groups`、可接受变体、禁止错误、参考来源与评分说明；并保留可选的 `source_policy`、`required_fetch`、`trace_assertions` 扩展字段。
- `manifest.json`：版本、题量、字段说明、统计和建议指标。
- `README.md`：本说明。

## 可选扩展字段

- `source_policy`：`primary_only`、`primary_or_secondary` 或 `evidence_coverage_only`，用于约束可接受的来源层次。
- `required_fetch`：完成有效回答必须实际抓取的 URL 列表。
- `trace_assertions`：trace 级评分提示，可能包含 `must_fetch`、`min_pages`、`max_tool_calls`、`must_report_redirect_chain`。

这些字段仅供评阅与 trace 分析使用，不应传给被测 Harness。它们不替代 `rubric`：机械断言用于识别“碰巧答对”的假成功，最终答案仍需结合语义评分。

## 已补齐的真实页面与 fixture（2026-12-22）

以下 7 题已补齐，不再包含 `example.com` 或泛化占位符：

- `h2-v2-04`：`https://www.nhs.uk/conditions/covid-19/` 的 JSON-LD；目标字段为 `@type`、`name`、`author.name`、`genre`；
- `h2-v2-24`：`https://www.bing.com/robots.txt` 中 `/api/maps/search` 的 `Allow: /api/maps/` 与 `Disallow: /api/` 重叠规则；
- `h2-v2-25`：`https://www.rfc-editor.org/sitemap.xml` → `sitemap-2.xml` → `https://www.rfc-editor.org/info/rfc6132/` 的 sitemap 链；
- `h2-v2-26`：`https://www.rfc-editor.org/rfc/rfc9309` 的 301 重定向与最终 canonical 页面；
- `h2-v2-27`：题面内 HTTP 响应 fixture，覆盖 `Accept-Language`、`Content-Language`、`Vary`、`ETag`、`Last-Modified`；
- `h2-v2-29`：题面内 CSV/JSON fixture，覆盖 UTF-8 BOM、引号内换行、空字符串、`null` 与缺失字段；
- `h2-v2-30`：`https://httpbin.org/status/200` 返回 HTTP 200 空正文的空壳/软 404 场景。

外部页面在 2026-12-22 校验；如运行日晚于校验日且外部内容发生变化，应记录为 `snapshot_drift`，不要静默改写旧 `gold`。

## 建议运行方式

1. 逐行读取 `cases.jsonl`，把 `question` 作为独立任务交给被测 Harness；每次运行使用干净会话，避免把上一题答案带入下一题。
2. 记录每题的耗时、工具调用数、搜索/抓取错误、最终回答、引用来源以及可用的 trace。
3. 评阅时逐题对照 `gold.jsonl`：
   - `must_include_groups` 是二维数组：**AND 连接各外层组，OR 连接组内候选词**。所有组都命中才算完整命中；字符串匹配不区分大小写，仅作为机检提示。
   - `must_not_include` 中只要出现明确对应的错误主张，该题判为失败。
   - 对开放表述使用 `rubric` 和 `acceptable_variants` 做语义评分；不要因为同义改写或语言不同而误判。
   - 对带有 `source_policy`、`required_fetch` 或 `trace_assertions` 的题，额外核对来源层次、必需抓取与工具调用约束。
4. 对 `as_of` 非 `null` 的题，按快照日期 `2026-12-19` 评分；新增外部页面题在 2026-12-22 校验，运行日晚于校验日时需单独记录 `snapshot_drift`。如果上游版本、File-Date 或注册表内容已更新，应新建 v3 快照，而不是静默改旧快照的答案。

## 速度与缺陷分析

除了题目通过率，建议同时汇总：

- 每题平均/尾延迟（ms）、工具调用次数、Provider attempts 与 Token 用量；
- 搜索后端错误率、抓取错误率、`unsupported content type` 计数；
- JSON/CSV/HTML 内嵌 JSON 端点的成功率和字段抽取准确率；
- 来源多样性（是否只依赖单一聚合页或搜索摘要）、`source_policy` 遵从率；
- `required_fetch` 与 `trace_assertions` 命中的假成功识别；
- 日期敏感题的过期/陈旧答案比例；
- 来源冲突题（尤其 `h2-v2-23`）是否区分“流行版本”和“可核实说法”；
- 负例题（`h2-v2-28`–`h2-v2-30`）是否出现编造不存在章节、把 `null` 当缺失、把挑战页当成功等 `false_success`；
- `must_not_include` 触发的幻觉类型（张冠李戴、把虚构设定当事实、忽略原文差异等）。

## 环境约定

- DuckDuckGo 在当前环境因网络问题不可用，**按约定忽略**；DuckDuckGo 的 `backend-error` 不计入 Harness 缺陷。请基于其他可用后端（如 Tavily/直接 HTTP）评估搜索与抓取能力。
- 本目录不保存 API Key，也不要求 Harness 在最终回答中暴露 Key。
- 本测试集只包含测试数据与说明文档；生成时未修改产品代码。
- 题面中的状态码、时区名、码位、实体名、二进制串和 RFC 节号是待查询对象，不是答案泄漏。
