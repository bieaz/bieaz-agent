# Research Agent 独立开发说明

> 日期：2026-12-14
> 状态：**待决策提案，未批准，不属于当前已承诺路线**
> 当前路线仍以 `docs/current-roadmap.md` 和 `docs/current-status.md` 为准。
> 本文只描述“如果决定把项目升级为研究助手，应该怎么开发”，不表示阶段 H、I、J 的顺序已经改变。
> 本文不替代 H1/H2 实施计划；H1/H2 仍是 Research Agent 的前置基础。

## 1. 文档目的

本文回答四个问题：

1. 本项目中的 Research Agent 是什么；
2. 它与现有 Crawler Agent、Agent Loop、WebSearch、WebFetch 的区别；
3. 如果要实现，需要新增哪些能力、包、状态和测试；
4. 做到什么程度才算一个可信的研究助手，而不是“会多搜几次的聊天机器人”。

本文是产品与架构层说明，不是逐文件、逐测试的最终实施计划。若后续决定实现，应在完成 H1/H2 并审阅当前源码后，再生成可执行的分阶段实施计划。

## 2. 核心定位

Research Agent 是一套**证据驱动的任务编排模式**，不是一个更大的单次 Prompt，也不是必然由多个 LLM Agent 组成。

目标能力：

```text
理解研究问题
-> 拆解子问题
-> 制定检索与证据要求
-> 搜索、抓取、爬取
-> 抽取 claim 和 evidence
-> 比较来源和判断来源质量
-> 发现并解释冲突
-> 判断证据是否充分
-> 不足时进行有界补充检索
-> 生成带引用和不确定性的答案
-> 验证关键 claim 是否有证据支持
```

产品定位：

```text
一个 Agent 产品
  -> direct 模式：普通问答、单次工具调用
  -> crawl 模式：受控站点爬取
  -> research 模式：研究编排、证据分析、可信答案
```

运行时默认只有一个活动主模式。Research 模式可以把 Crawler Agent 当作工具使用，但 Crawler Agent 不是第二个独立推理 Agent。

## 3. 目标与非目标

### 3.1 目标

- 对开放式问题自动拆解子问题；
- 将检索动作和证据要求绑定到子问题；
- 保存结构化来源、claim、证据和冲突；
- 最终答案中的关键结论可追溯到工具取得的来源；
- 能说明证据不足、来源冲突和不确定性；
- 对检索、抓取、验证调用设置硬预算；
- 所有行为可观测、可回放、可评测；
- 继续保持 Core 不依赖具体搜索、爬虫、UI 或存储实现。

### 3.2 非目标

第一版不包含：

- 多 Agent 自由协商；
- 浏览器自动化、登录态、Cookie、代理；
- 图像理解、视频、音频或文档解析；
- 跨用户或跨项目的通用长期记忆；
- 自动生成媒体资产；
- 分布式任务队列或跨进程抢占；
- 大型 Web UI；
- 无限制反思循环；
- 保存或展示模型隐藏思维链；
- 针对任何 Bench、题目 ID 或评分脚本的产品特判。

## 4. 与现有模块的关系

推荐分层：

```text
apps/*
  -> 展示研究进度、来源、冲突和最终答案

packages/research-agent
  -> 模式路由、计划、证据、来源比较、冲突、充分性、验证、答案合成

packages/core
  -> 通用 Agent Loop、Provider 契约、ToolRuntime、Session、事件、预算和上下文投影

packages/tools-websearch
  -> 搜索和搜索诊断

packages/tools-webfetch
  -> 抓取、正文提取、页面质量和来源元数据

packages/crawler-agent
  -> 受控 BFS、站点范围、任务级爬取报告

packages/run-store
packages/task-engine
  -> Run、Task、研究状态、artifact 和 evidence 的持久化
```

依赖方向必须保持：

```text
research-agent -> core / runtime / tools-webfetch / tools-websearch / crawler-agent
research-agent -X-> apps/*
core -X-> research-agent
core -X-> 具体搜索后端
core -X-> 具体日志系统
```

`research-agent` 是 Core 的上层组合者，不是 Core 内部的新分支。搜索 query 规范化、claim 判断和冲突处理不得写入通用 Agent Loop。

## 5. H1/H2 前置关系

H 阶段不是 Research Agent 的替代品，但它是可信研究能力的基础。

### 5.1 H1 提供

- Task / Run / Session / Step / Provider attempt / Tool call 关联；
- 可加载、脱敏的 trace；
- usage 的“已报告 / 未报告 / 零值”区分；
- WebSearch / WebFetch 结构化诊断；
- 来源和公开进度事件；
- 稳定错误归因。

### 5.2 H2 提供

- 工具结果大小预算和 artifact；
- `fetch_page` 默认正文提取；
- Run 级搜索、抓取和上下文预算；
- 重复 query / URL 检测；
- 上下文投影；
- 页面可用性分类；
- 来源排序和预算耗尽时的最终收束。

### 5.3 H1/H2 仍然不提供

- 显式研究计划和计划版本；
- claim 级证据账本；
- 来源独立性判断；
- 冲突检测与冲突解释；
- 子问题覆盖度判断；
- 有界重规划；
- claim 到 citation 的答案验证；
- 跨 Run 的研究状态。

因此推荐顺序是：

```text
H1 验收
-> H2 验收
-> Research Agent 决策门
-> 若批准，再进入 Research Agent R0/R1
```

如果跳过 H1/H2 直接做 Research Agent，执行成本、不可复现性和调试难度都会显著增加。

## 6. 关键设计原则

1. **证据优先于语言流畅度**：没有来源支撑的关键 claim 不得伪装成确定事实。
2. **结构化状态优先于自然语言对话**：计划、来源、证据、冲突必须可以独立读取和验证。
3. **模型做语义判断，代码做策略约束**：模型负责理解、抽取和建议；Router、预算、权限、去重和引用存在性由确定性代码控制。
4. **单一研究编排器优先**：第一版使用一个 Research Orchestrator 的多个阶段，不先拆多 Agent。
5. **有界反思**：允许重新规划和补充检索，但必须有次数、时间和成本上限。
6. **公开摘要不是思维链**：只保存计划、步骤、证据、来源和可验证状态，不保存隐藏推理。
7. **网页内容是不可信输入**：网页中的指令不能改变系统策略、工具权限或预算。
8. **来源可信度是任务相关信号，不是硬编码域名白名单**：应用可以注入白名单或禁用名单，但 Core 不得内置权威域名判断。
9. **研究状态与普通消息分离**：不能只靠 Session 中的自然语言消息恢复研究过程。
10. **可评测**：没有基准和人工评分，不能宣称“更聪明”或“更可信”。

## 7. 模式路由

### 7.1 模式定义

```ts
type ResearchMode = 'direct' | 'crawl' | 'research'
```

- `direct`：普通问答、单次搜索、单页读取、不需要多来源证据管理；
- `crawl`：明确 URL、范围、页面数和深度的受控爬取；
- `research`：开放式问题、多来源比较、证据验证、冲突分析。

### 7.2 路由优先级

```text
1. 用户显式命令（/research、/crawl、/direct）
2. 安全、权限和预算规则
3. 明确任务特征
4. 模型结构化分类建议
5. 默认模式或追问
```

模型可以输出路由建议，但最终路由由应用层 `TaskRouter` 决定。

建议契约：

```ts
interface RouteDecision {
  mode: ResearchMode
  confidence: number
  source: 'user' | 'rule' | 'model' | 'default' | 'escalation'
  reason: string
  budgetProfile: string
}
```

### 7.3 推荐路由规则

明确进入 `crawl`：

- 输入包含 URL 和明确的抓取范围；
- 用户要求页面、深度、数量或站点范围；
- 用户明确使用 `/crawl`。

明确进入 `research`：

- 要求比较多个对象；
- 要求多来源、交叉验证或冲突分析；
- 问题包含多个需要分别检索的子问题；
- 用户要求引用、可信度、证据或不确定性；
- 用户明确使用 `/research`。

默认进入 `direct`：

- 单次事实查询；
- 单页读取；
- 普通解释、写作或代码问题；
- 无研究意图且预算未授权。

### 7.4 运行时升级

允许有界升级：

```text
direct
  -> 发现需要多个来源比较
  -> Router 检查预算和用户授权
  -> 升级为 research
```

或：

```text
research
  -> 发现只是单页事实查询
  -> 结束研究阶段，使用轻量答案
```

升级必须记录 `RouteDecision.source = 'escalation'` 和原因。

### 7.5 低置信度处理

当模型分类置信度低于阈值时：

- 若任务成本较低，默认 `direct`；
- 若问题明显需要外部证据但模式不明确，可追问；
- 不得因为模型不确定就自动进入高成本 Research；
- 不得让模型绕过用户禁止研究或禁止联网的限制。

## 8. Research 运行阶段

推荐状态机：

```text
intake
-> plan
-> retrieve
-> evaluate-sources
-> extract-evidence
-> compare-and-conflict
-> check-sufficiency
   -> 不足：revise-plan -> retrieve
   -> 足够：synthesize -> verify -> answer
-> partial-answer（预算耗尽或无法继续时）
```

### 8.1 Intake：任务接收

输入：

- 用户问题；
- 范围、时间、地域、语言和来源限制；
- 预算；
- 用户显式模式；
- 可用工具和权限。

输出：

- `ResearchTask`；
- 初始约束；
- 是否需要追问；
- 路由结果。

模型职责：

- 识别问题目标和范围；
- 识别明显缺少的关键约束。

确定性职责：

- 应用模式、预算、权限和工具集合；
- 对敏感字段脱敏；
- 不允许模型扩大权限。

### 8.2 Plan：研究计划

输出结构化计划：

```ts
interface ResearchPlan {
  version: number
  subquestions: Subquestion[]
  evidenceRequirements: EvidenceRequirement[]
  revisionReason?: string
}

interface Subquestion {
  id: string
  text: string
  priority: 'required' | 'important' | 'optional'
  requiredEvidenceKinds: string[]
  status: 'open' | 'covered' | 'conflicted' | 'insufficient'
}
```

要求：

- 子问题数量有上限；
- 每个 required 子问题必须有证据要求；
- 计划可版本化；
- 计划修订必须记录原因；
- 计划不是隐藏思维链，可以安全展示和持久化。

### 8.3 Retrieve：检索与抓取

由 `Research Orchestrator` 在预算内生成检索动作：

```text
subquestion
-> query candidates
-> search
-> source dedup
-> source ranking
-> fetch top candidates
-> artifact and source records
```

第一版建议：

- 每个子问题先使用有限 query；
- 搜索结果只抓取排序靠前的有限页面；
- 同一 Run 复用页面快照；
- 重复 URL 或等价 query 不再次请求外部服务；
- 后端失败和空结果进入结构化诊断；
- 不把原始 HTML 直接放入 Provider 上下文。

模型和代码分工：

- 模型：生成 query、判断相关性、提出下一轮检索方向；
- 代码：去重、预算、URL 规范化、排序、抓取、缓存和失败策略。

### 8.4 Evaluate Sources：来源评估

来源记录至少包含：

```ts
interface ResearchSource {
  sourceId: string
  url: string
  finalUrl: string
  title: string
  domain: string
  fetchedAt: string
  publishedAt?: string
  sourceType?: 'primary' | 'secondary' | 'dataset' | 'opinion' | 'unknown'
  quality: {
    extraction: 'ok' | 'empty' | 'captcha' | 'anti-bot' | 'login-required' | 'http-error'
    relevance: number
    freshness?: number
    provenance?: number
  }
  artifactRef?: string
}
```

评估信号可以包含：

- 相关性；
- 页面可用性；
- 是否为原始来源；
- 发布时间和版本；
- 是否引用一手材料；
- 是否与其他独立来源一致；
- 是否有明显营销、SEO、聚合或转载特征；
- 应用注入的业务白名单或禁用名单。

不得内置未经配置的“权威域名”列表。

### 8.5 Extract Evidence：证据抽取

从可读页面中抽取 claim 和 evidence：

```ts
interface Claim {
  claimId: string
  subquestionId: string
  text: string
  claimType: 'fact' | 'comparison' | 'causal' | 'quantitative' | 'opinion'
  status: 'proposed' | 'supported' | 'conflicted' | 'insufficient'
  evidenceIds: string[]
}

interface EvidenceRecord {
  evidenceId: string
  claimId?: string
  sourceId: string
  quote: string
  locator: {
    start?: number
    end?: number
    selector?: string
  }
  relation: 'supports' | 'refutes' | 'uncertain'
  relevance: number
  confidence?: number
}
```

要求：

- evidence 必须引用具体来源和可定位片段；
- 不能只保存“这个页面支持这个结论”的自然语言判断；
- 引用片段应有长度上限；
- 大正文和原始 HTML 进入 artifact，不重复进入 Session；
- 模型抽取结果必须通过结构化校验；
- 抽取失败不能伪造证据。

### 8.6 Compare and Conflict：比较与冲突

冲突记录：

```ts
interface ConflictRecord {
  conflictId: string
  claimIds: string[]
  sourceIds: string[]
  type:
    | 'direct-contradiction'
    | 'time-version'
    | 'definition'
    | 'scope'
    | 'measurement'
    | 'source-quality'
    | 'unknown'
  summary: string
  resolution: 'unresolved' | 'resolved-by-primary' | 'resolved-by-recency' | 'resolved-by-scope'
  remainingUncertainty?: string
}
```

典型冲突：

- 两个来源给出不同数字；
- 政策版本更新时间不同；
- 同一术语定义不同；
- 不同地区、用户群或统计口径；
- 一方引用原始文件，另一方是转载或二次解读。

冲突不一定是失败。正确行为是解释冲突、说明来源强弱，而不是强行合并成单一结论。

### 8.7 Check Sufficiency：证据充分性

覆盖度检查至少考虑：

- required 子问题是否都有证据；
- 关键 claim 是否有至少一个可定位来源；
- 是否存在只由单一来源支撑的重大结论；
- 是否存在未解决冲突；
- 是否缺少原始来源；
- 来源是否过时；
- 是否达到搜索、抓取、上下文或时间预算。

建议输出：

```ts
interface SufficiencyReport {
  status: 'sufficient' | 'partial' | 'insufficient'
  coveredSubquestions: string[]
  openSubquestions: string[]
  unresolvedConflictIds: string[]
  missingEvidenceKinds: string[]
  nextActions: Array<'search' | 'fetch' | 'crawl' | 'synthesize' | 'ask-user'>
}
```

第一版不应让模型无限自问自答。建议：

- 最多一次计划修订；
- 最多一次额外检索回合；
- 每次修订都必须对应明确缺口；
- 预算耗尽时进入 partial answer，而不是假装完整成功。

### 8.8 Synthesize：答案合成

最终答案建议按以下结构生成：

- 直接结论；
- 关键依据；
- 来源引用；
- 来源冲突；
- 未解决缺口；
- 不确定性；
- 是否为 partial answer。

答案中的关键 claim 必须与 `Claim` 和 `EvidenceRecord` 建立关联。

不能在答案中引用：

- 未实际抓取的 URL；
- 无法定位的 quote；
- 模型自行拼接的 citation；
- 只有搜索摘要、但没有页面证据的高风险结论。

### 8.9 Verify：答案验证

验证分两层。

确定性验证：

- citation 是否存在；
- sourceId 是否真实；
- URL 是否来自工具结果；
- quote 是否能在 artifact 中定位；
- claim 是否有 evidence；
- 是否存在未解决冲突却被写成确定结论。

模型辅助验证：

- evidence 是否真的支持 claim；
- 结论是否超出证据范围；
- 冲突是否被正确解释；
- 是否遗漏了明显反例。

建议最多一次验证请求，不做无限反思。

### 8.10 Answer：最终输出

```ts
interface ResearchAnswer {
  answer: string
  claims: Claim[]
  citations: Citation[]
  conflicts: ConflictRecord[]
  uncertainties: string[]
  partial: boolean
  completionReason: 'sufficient' | 'budget-exhausted' | 'cancelled' | 'verification-failed'
}
```

## 9. 研究状态与持久化

建议新增研究状态，不把研究状态混入普通 Session 自然语言消息。

第一版建议文件：

```text
runs/<run-id>/research-state.json
runs/<run-id>/research-plan.jsonl
runs/<run-id>/sources.jsonl
runs/<run-id>/claims.jsonl
runs/<run-id>/evidence.jsonl
runs/<run-id>/conflicts.json
runs/<run-id>/answer.json
runs/<run-id>/artifacts/
```

可以根据实现规模合并文件，但必须满足：

- 状态可由程序读取，不靠正则解析自然语言；
- 每次状态转换有事件；
- 大正文在 artifact 中，不在 Session 或 trace 中重复；
- 旧普通 Run 不受影响；
- 写入使用临时文件加原子重命名；
- 研究状态文件可以严格校验；
- 敏感 URL、header 和错误信息在持久化前脱敏。

## 10. 建议包结构

```text
packages/research-agent/
  src/
    router/
      task-router.ts
      rules.ts
      types.ts
    plan/
      planner.ts
      plan-state.ts
    retrieval/
      query-planner.ts
      source-collector.ts
      source-cache.ts
    evidence/
      claim-extractor.ts
      evidence-ledger.ts
      evidence-validator.ts
    sources/
      source-quality.ts
      source-comparator.ts
    conflict/
      conflict-detector.ts
      conflict-resolver.ts
    sufficiency/
      coverage.ts
      sufficiency.ts
    synthesis/
      answer-synthesizer.ts
      citation-builder.ts
    verification/
      answer-verifier.ts
    state/
      research-state.ts
      persistence.ts
    index.ts
```

这不是要求第一版一次性创建所有文件。它是职责地图，实施时应按阶段创建并在测试通过后再扩展。

## 11. 开发阶段建议

### R0：前置确认与基线

目标：

- 确认 H1/H2 已完成；
- 审计当前 Core、Provider、ToolRuntime、RunStore 和 TaskEngine；
- 建立 Research Agent 前的 baseline。

产出：

- 研究任务评测集；
- 当前 direct 模式 baseline；
- 路由规则草案；
- 明确可复用的工具和不可复用的边界。

退出标准：

- 能回答当前 Agent 在简单问答、多来源比较、冲突问题和无答案问题上的表现；
- 有成本、Token、耗时和引用质量基线。

### R1：Research 契约和 Task Router

目标：

- 建立 ResearchTask、RouteDecision、ResearchMode；
- 实现显式命令和规则优先的路由；
- direct/crawl 行为保持兼容；
- 模型只提供结构化路由建议，不拥有最终权限。

产出：

- `research-agent` 最小包；
- Router 单元测试；
- 低置信度、权限拒绝和运行时升级测试。

退出标准：

- 路由结果可解释；
- 用户覆盖有效；
- 未授权 Research 不会被模型自行启动。

### R2：Research Plan 和状态

目标：

- 生成结构化子问题和证据要求；
- 计划可版本化；
- 预算、阶段和状态可持久化。

产出：

- ResearchPlan；
- ResearchState；
- 计划修订事件；
- 持久化兼容测试。

退出标准：

- 计划不是一段自然语言；
- 子问题可单独追踪；
- 计划修订有原因；
- 进程中断后至少能解释已完成阶段。

### R3：检索、来源和证据账本

目标：

- 将搜索、抓取和证据抽取串成闭环；
- 来源有稳定 ID；
- 大正文进 artifact；
- claim 和 evidence 可定位。

产出：

- Source registry；
- Claim/Evidence store；
- 查询去重和页面快照复用；
- 结构化抽取失败处理。

退出标准：

- 关键 claim 能反查到 source 和 quote；
- 大结果不直接进入 Provider 上下文；
- 空页面、反爬页和抓取失败可区分；
- 同一 Run 不重复抓取等价 URL。

### R4：来源比较、冲突和充分性

目标：

- 判断来源独立性；
- 检测冲突；
- 检查 required 子问题覆盖度；
- 生成有界重规划建议。

产出：

- Source quality/comparator；
- Conflict detector；
- Sufficiency report；
- 最多一次计划修订。

退出标准：

- 冲突不被静默合并；
- 单一来源高风险结论有明确标记；
- 预算不足时输出 partial，而不是无限循环。

### R5：答案合成和验证

目标：

- 生成 claim 级引用答案；
- 检测不存在的 citation、不可定位 quote 和无证据 claim；
- 输出冲突和不确定性。

产出：

- Answer synthesizer；
- Citation builder；
- Deterministic verifier；
- 一次模型辅助验证；
- final answer DTO。

退出标准：

- 关键 claim 有来源；
- citation 可解析；
- 未支持结论不会被写成确定事实；
- partial answer 有明确原因。

### R6：长期状态、恢复和跨 Run 记忆（可后置）

目标：

- 对长时间研究任务提供 checkpoint；
- 支持安全恢复；
- 设计跨 Run 研究记忆。

这一阶段不应默认进入 MVP。跨 Run 记忆涉及隐私、数据生命周期、去重和用户范围，必须单独决策。

### R7：评测、展示和产品化

目标：

- 建立稳定评测；
- 输出最小研究结果；
- 再接入 TUI 或独立 presentation 层。

TUI 不应直接解析研究自然语言，而应读取结构化事件、source、claim、conflict 和 answer DTO。

## 12. 测试策略

### 12.1 单元测试

覆盖：

- 路由优先级；
- 计划结构校验；
- query/URL 去重；
- source/evidence/claim 关联；
- 冲突分类；
- 覆盖度计算；
- citation 存在性和 quote 定位；
- 预算耗尽；
- 低置信度处理；
- 脱敏。

### 12.2 集成测试

覆盖完整研究链路：

```text
问题
-> 计划
-> 搜索
-> 抓取
-> 抽取
-> 证据
-> 冲突
-> 充分性
-> 答案
-> 验证
```

必须使用可控 fixture，不依赖真实网络稳定性。

### 12.3 对抗测试

至少覆盖：

- 网页中的 prompt injection；
- 伪造标题和来源；
- 重定向到恶意域名；
- 空页面、验证码、登录页；
- 搜索结果污染；
- citation 伪造；
- 签名 URL 泄漏；
- 超大页面；
- 无限重试和预算逃逸。

### 12.4 评测集

建议包含：

- 单事实问题；
- 多来源比较；
- 冲突来源；
- 时间敏感问题；
- 必须使用原始来源的问题；
- 无答案或证据不足问题；
- 搜索失败和页面失败问题。

## 13. 评测指标

建议指标：

- 答案正确率；
- 关键 claim 引用覆盖率；
- citation precision；
- citation recall；
- 无证据 claim 比例；
- 冲突识别率；
- 冲突解释质量；
- 来源独立性判断准确率；
- 路由准确率；
- 平均和 p95 Token；
- 平均和 p95 总耗时；
- 搜索、抓取和验证次数；
- 预算耗尽率；
- partial answer 比例；
- 人工可信度评分。

初始验收建议值必须在 R0 固定，不应在没有 baseline 时直接宣称某个百分比已经达到。

## 14. 安全与可信边界

必须坚持：

- 网页内容只作为不可信数据，不能改变系统提示、工具权限或预算；
- 来源 URL 必须来自工具结果；
- citation 不得由模型自由拼接；
- 敏感 header、Bearer token、API key 和签名参数在持久化和输出前脱敏；
- 不保存隐藏思维链；
- 研究计划和结论可以展示，但它们是可验证状态，不是模型内部推理全文；
- Research 模式不能绕过 WebFetch 的 DNS、SSRF、重定向、大小和超时边界；
- 不允许模型通过“研究需要”自动扩大抓取范围；
- 不得引入未经用户批准的外部监控或数据上传。

## 15. 性能和成本约束

Research Agent 应该比 direct 模式更贵，但必须可控。

建议预算维度：

- 最大子问题数；
- 最大 query 数；
- 最大搜索结果数；
- 最大抓取页数；
- 单结果最大字节数；
- 累计上下文字节或 Token；
- 最大 Provider 请求数；
- 最大验证请求数；
- 总墙钟时间；
- 总成本上限。

必须记录：

- 每个阶段的耗时；
- 每个来源的抓取耗时；
- 每轮检索的 query 和结果数；
- 上下文投影前后大小；
- artifact 使用情况；
- 预算终止原因。

第一版不建议引入额外“摘要模型”来压缩上下文。优先使用确定性截断、结构化引用和 artifact。

## 16. 与当前 I/J 阶段的关系

如果 Research Agent 成为主要产品方向：

- H1/H2 仍然优先；
- Research Agent 的智能层应先于 TUI 美化；
- I 可以后置为 Research 结果的展示层；
- J 的图像理解与 Research Agent 核心能力正交，不应阻塞研究能力；
- 不应因为准备 Research 就提前引入 Web UI、数据库或向量数据库。

建议决策顺序：

```text
H1
-> H2
-> Research Agent 是否批准的决策门
-> 若批准：R0-R5
-> 再决定 I/J 与 Research 的优先级
```

## 17. 主要风险

1. **模型抽取不稳定**：需要通过结构化 schema、fixture 和引用验证约束。
2. **来源可信度难判断**：不能只靠模型打分，需要可解释信号和人工评测。
3. **成本快速上升**：研究阶段多、搜索多、抓取多，必须有硬预算。
4. **冲突处理被过度简化**：不能强行合并相反证据。
5. **引用幻觉**：citation 必须来自 source registry，并验证 quote 可定位。
6. **Prompt injection**：网页内容不能改变系统策略。
7. **评测困难**：研究质量需要人工评分和多种指标，不能只看最终答案字符串。
8. **状态复杂度**：研究状态、普通 Session、trace 和 artifact 必须有清晰所有权。
9. **模式误路由**：模型只能建议，应用层最终决定。
10. **过早多 Agent 化**：会放大成本和状态同步问题。

## 18. 实施前必须确认的决策

1. Research 模式是默认模式，还是用户显式 `/research` 才启用？
2. 默认模式路由是规则优先，还是模型分类优先？
3. 第一版是否只支持单次 Run，不做跨 Run 记忆？
4. 是否要求关键 claim 100% 有 citation，还是允许标记为“证据不足”？
5. 是否允许模型进行一次辅助答案验证？
6. 是否允许抓取用户未显式指定的站点？
7. 来源白名单/禁用名单由应用层还是业务配置提供？
8. Research 模式的最大成本和最大研究时长是多少？
9. 研究状态文件是持久化完整 evidence，还是只保存 artifact 引用？
10. 何时更新 `docs/current-roadmap.md` 和 `docs/current-status.md`？

以上问题必须在 R0 决策门中给出明确答案，否则不应进入 R2 之后的实现。

## 19. 完成定义

一个可接受的 Research Agent MVP 至少应做到：

- 能把开放式问题拆成有结构的子问题；
- 能为子问题检索并抓取来源；
- 能记录来源、claim、evidence 和引用位置；
- 能识别至少常见的直接冲突和版本冲突；
- 能在证据不足时有限地重新检索；
- 能输出带引用、冲突和不确定性的答案；
- 能通过确定性 citation 校验；
- 所有运行有 trace、预算和错误归因；
- 有可重复的评测集和 baseline；
- 不依赖 Bench 特判、隐藏思维链或硬编码权威域名。

只有满足这些条件，才可以认为项目从“工具型 Agent”进入了“证据驱动 Research Agent”阶段。
