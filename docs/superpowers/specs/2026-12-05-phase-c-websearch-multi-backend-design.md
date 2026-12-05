# 阶段 C：WebSearch 多后端融合（设计文档）

日期：2026-12-05
状态：待确认

## 意图与原因

当前 `websearch` 只会在 DuckDuckGo 和 Tavily 中二选一。阶段 C 要让同一个搜索任务可以使用多个后端，并把结果去重、融合、按失败策略返回。这样单个后端不可用时，系统仍能工作或明确降级。

## 目标

1. 结果项携带 `provider` 标识；
2. canonical URL 去重；
3. 支持融合策略：`order` / `interleave` / `weighted` / `rrf`；
4. 支持后端失败策略：`ignore` / `degrade` / `partial` / `fail`；
5. 每个后端独立超时；
6. `maxResults` 是融合后最终结果数；
7. 必要时给结果增加 `score` / `rank`；
8. 保留单后端路径，Demo 默认离线行为不破坏。

## 非目标

- 不接入新的真实搜索 API；
- 不实现网络代理或绕过 DuckDuckGo 访问限制；
- 不引入复杂检索重排模型；
- 不修改 Agent Loop 和 Core 循环；
- 不改变 TUI 的交互形态。

## 约束

- 新能力放在 `packages/tools-websearch`；
- 新多后端客户端实现现有 `WebSearchClient` 接口；
- 不新增运行时依赖；
- 用户没有明确要求时不执行 Git 提交或 push。

## 方案选择

### 方案 A：最小顺序合并

只按后端顺序取第一个非空结果，不做真实融合。

- 优点：简单；
- 缺点：不能利用多个后端同时补充结果，也不满足“融合策略”。

### 方案 B：可配置融合与失败策略（已选）

新增 `MultiWebSearchClient`，支持策略、失败策略、超时和去重。

- 优点：完整覆盖阶段 C 验收；
- 缺点：需要更多测试，但仍限于 `tools-websearch` 包。

## 实施内容

### 1. 类型扩展

在 `packages/tools-websearch/src/types.ts`：

```ts
export interface WebSearchResultItem {
  readonly title: string
  readonly url: string
  readonly snippet?: string
  readonly provider?: string
  readonly score?: number
  readonly rank?: number
}

export interface WebSearchOutput {
  readonly provider: string
  readonly query: string
  readonly results: WebSearchResultItem[]
  readonly failures?: readonly string[]
}
```

### 2. 新增多后端客户端

新文件 `packages/tools-websearch/src/multi.ts`：

```ts
export interface WebSearchBackend {
  readonly name: string
  readonly client: WebSearchClient
  readonly timeoutMs?: number
  readonly weight?: number
}

export type WebSearchFusionStrategy = 'order' | 'interleave' | 'weighted' | 'rrf'
export type WebSearchFailurePolicy = 'ignore' | 'degrade' | 'partial' | 'fail'

export interface MultiWebSearchClientOptions {
  readonly backends: readonly WebSearchBackend[]
  readonly strategy?: WebSearchFusionStrategy
  readonly failurePolicy?: WebSearchFailurePolicy
  readonly maxResults?: number
  readonly canonicalizeUrl?: (url: string) => string
}
```

`MultiWebSearchClient` 实现 `WebSearchClient`。

### 3. 融合策略

- `order`：按 backend 顺序拼接，去重后截断；
- `interleave`：按 backend 顺序轮询取结果，去重后截断；
- `weighted`：按 weight 分配结果配额，去重后不足时继续补位；
- `rrf`：每个结果按 `1 / (60 + rank)` 计算分数，重复 URL 合并分数，按分数降序。

### 4. 失败策略

- `ignore`：忽略失败，不记录失败信息；
- `degrade`：返回成功结果，并附加 `failures`；
- `partial`：至少一个成功时返回成功结果；全部失败时抛错；
- `fail`：任一个后端失败即抛错。

### 5. 超时与去重

- 每个 backend 使用独立超时包装，超时视为失败；
- 默认 canonical URL 去重逻辑：
  - 解析 URL；
  - 移除 hash；
  - 移除 `utm_*` 查询参数；
  - host 小写。

### 6. 应用层接入

- 更新 `apps/tui/src/index.ts`：
  - 有 Tavily key 时，构造 Tavily + DuckDuckGo 两个后端；
  - 没有 Tavily key 时保持单 DuckDuckGo；
  - 多后端时使用 `MultiWebSearchClient`，策略默认 `interleave`，失败策略默认 `partial`。

### 7. 测试

- 两个 mock 后端结果融合；
- URL 去重；
- `order` / `interleave` / `weighted` / `rrf` 各自策略；
- 四种失败策略；
- backend 超时；
- 单后端默认路径不回归；
- 现有 websearch 测试继续通过。

## 验收

```sh
npm run format:check
npm run typecheck
npm test
npm run build
node apps/demo/dist/index.js
npm run check
npm run verify:clean
```

预期：

- 多后端客户端测试通过；
- 去重、超时、失败策略可复现；
- 单后端行为仍作为默认路径；
- 离线 Demo 输出 `status: completed`。

## 阶段记录

完成后新增 `docs/progress/0010-phase-c-websearch-multi-backend.md`，同步 `docs/current-status.md`、`CHANGELOG.md`。
