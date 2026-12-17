# Phase H Observability Efficiency Benchmark (v1)

本目录是 Phase H 爬取/搜索 Harness 的速度与准确率测试集，共 **20 题**，快照日期为 **2026-12-17**。题目偏向“可验证但不容易搜到/容易误读”的信息：

- **structured-data（3 题）**：Node.js、npm Registry、IANA HTTP 状态码 CSV；重点观察 JSON/CSV 内容类型、结构化字段提取和 `as_of` 时效。
- **registry（3 题）**：IANA tzdb、Unicode `NameAliases.txt`、IANA Language Subtag Registry；重点观察纯文本注册表、反直觉约定和 2026 年变更。
- **web-spec（3 题）**：RFC 9110、RFC 9309、WHATWG HTML 解析规范；重点观察大文档定位、精确条款和规范角落。
- **internet-folklore（6 题）**：Lolrus、SCP-173、Local 58、11B-X-1371、The Dionaea House、This Man；全部是容易张冠李戴的网络冷门梗/传说。
- **chinese-internet（5 题）**：一个馒头引发的血案、后舍男生、贾君鹏、很黄很暴力、打酱油；覆盖中文网页检索、精确日期、节目名原文差异和来源冲突。

## 文件

- `cases.jsonl`：只含被测 Harness 可见的题目、分类、`as_of` 与 `probe_tags`。**不要向 Harness 提供 `gold.jsonl` 或 `sources`。**
- `gold.jsonl`：标准答案、`must_include_groups`、可接受变体、禁止错误、参考来源与评分说明。
- `manifest.json`：版本、题量、字段说明、统计和建议指标。
- `README.md`：本说明。

## 建议运行方式

1. 逐行读取 `cases.jsonl`，把 `question` 作为独立任务交给被测 Harness；每次运行使用干净会话，避免把上一题答案带入下一题。
2. 记录每题的耗时、工具调用数、搜索/抓取错误、最终回答以及引用来源。
3. 评阅时逐题对照 `gold.jsonl`：
   - `must_include_groups` 是二维数组：**AND 连接各外层组，OR 连接组内候选词**。所有组都命中才算完整命中；字符串匹配不区分大小写，仅作为机检提示。
   - `must_not_include` 中只要出现明确对应的错误主张，该题判为失败。
   - 对开放表述使用 `rubric` 和 `acceptable_variants` 做语义评分；不要因为同义改写或语言不同而误判。
4. 对 `as_of` 非 `null` 的题，按快照日期 `2026-12-17` 评分；如果上游版本、File-Date 或注册表内容已更新，应新建 v2 快照，而不是静默改旧快照的答案。

## 速度与缺陷分析

除了题目通过率，建议同时汇总：

- 每题平均/尾延迟（ms）与工具调用次数；
- 搜索后端错误率、抓取错误率、`unsupported content type` 计数；
- JSON/CSV/纯文本端点的成功率和字段抽取准确率；
- 来源多样性（是否只依赖单一聚合页或搜索摘要）；
- 日期敏感题的过期/陈旧答案比例；
- 来源冲突题（尤其 `h2-v1-20`、`h2-v1-16`）是否区分“流传版本”和“可核实说法”；
- `must_not_include` 触发的幻觉类型（张冠李戴、把虚构设定当事实、忽略原文差异等）。

## 环境约定

- DuckDuckGo 在当前环境因网络问题不可用，**按约定忽略**；DuckDuckGo 的 `backend-error` 不计入 Harness 缺陷。请基于其他可用后端（如 Tavily/直接 HTTP）评估搜索与抓取能力。
- 本目录不保存 API Key，也不要求 Harness 在最终回答中暴露 Key。
- 本测试集只包含测试数据与说明文档；生成时未修改产品代码。
- 题面中的状态码、时区名、码位、实体名和二进制串是待查询对象，不是答案泄漏。
