# Runner 适配器管理说明

## 1. 管理原则

Runner 是可以在跑分结束后删除的实验性外部适配器，不是 Crawler Agent 的长期产品模块。

遵循以下原则：

1. 跑分专用参数、搜索降级和输出格式只放在 `apps/runner/`，不扩散到 Core。
2. 共享包只接受向后兼容、产品本身也合理的最小扩展。
3. 每次跑分必须记录代码版本、Run ID、配置和结果，不能只保存一个分数。
4. 不提交 trace、临时凭据、带签名的附件链接、`.env` 或 `.harness-bench` 缓存。
5. 不在未获批准时提交、推送或创建 Git tag。

## 2. 当前隔离程度

Runner 目录没有 `package.json`，但位于根 `workspaces` 的匹配路径下。npm 只会把包含
`package.json` 的目录视为 workspace，因此当前根目录的 `build`、`typecheck` 和 workspace 脚本不会
自动包含它。

Runner 对共享代码的唯一改动是：

```text
packages/tui-core/src/harness.ts
  + MiniHarnessOptions.toolTimeoutMs?: number
  + createToolRuntime(registry, options.toolTimeoutMs)

packages/tui-core/test/harness-controls.test.ts
  + 验证可选 Tool timeout 的测试
```

该参数是可选的；不传时行为与改动前一致。删除 `apps/runner/` 不会使产品构建或运行失效。

## 3. 修改 Runner

修改前先确认：

- 改动是否只影响跑分协议或 Runner 特有策略；
- 是否可以通过现有公开接口完成；
- 是否需要新增共享依赖；
- 是否会改变 `apps/tui`、Core 契约或持久化格式。

如果只需要改变搜索顺序、步数、超时或提示词，优先修改 `apps/runner/src/`。只有产品调用方也
确实需要同一能力时，才扩展共享包。

## 4. 跑分纪律

一条可比较的基线必须满足：

- 使用同一次 `--rerun` 或首次 Run 创建；
- 所有题目使用同一份代码和同一套参数；
- 不把 `--resume` 前后切换配置的题目混成一条干净基线；
- 记录 `git rev-parse HEAD`，未提交改动则记录 `git status --short`；
- 记录 Run ID、提交进度、通过数和失败分类；
- 失败原因只引用结构化摘要，不粘贴凭据或签名 URL。

推荐命令：

```bash
RUNNER_BIN="$(git rev-parse --show-toplevel)/apps/runner/bin/crawler-agent-runner"
git rev-parse HEAD
git status --short
harness-bench run --data-id websearch-bench@v1 --rerun -- "$RUNNER_BIN"
```

## 5. 删除步骤

确认不再需要跑分后，按以下顺序操作：

```bash
# 1. 删除 Runner 本体和专用文档
rm -rf apps/runner docs/runner-adapter

# 2. 删除可选共享扩展（仅在确认没有其他改动时）
git restore packages/tui-core/src/harness.ts \
  packages/tui-core/test/harness-controls.test.ts

# 3. 重新验证产品路径
npm run check
```

如果这两个共享文件还包含其他未完成改动，不要直接 `git restore`。手动删除
`toolTimeoutMs` 选项、传给 `createToolRuntime` 的第二参数和对应测试即可。完成后运行：

```bash
npx tsc -p packages/tui-core/tsconfig.json --noEmit
npx vitest run packages/tui-core/test/harness-controls.test.ts
npm run check
```

删除 Runner 不需要清理 `~/.harness-bench/runner/` 才能保证项目可用。若确实要清理本地跑分缓存，
先确认它不属于其他 Agent 或历史 Run；默认缓存目录可通过 `HARNESS_BENCH_HOME` 改变。

## 6. 删除后的验收

- `git status --short` 中不存在 Runner 源码或文档；
- 根 `npm run check` 通过；
- `npm run dev` 和 `node apps/demo/dist/index.js` 仍可用；
- `apps/tui` 与产品命令没有 Runner 引用；
- 共享包没有必须依赖 Runner 才能成立的 API 或测试。

## 7. 文档维护

- [`README.md`](README.md)：接口、命令和限制；
- `MANAGEMENT.md`：隔离、修改、删除和验证；
- [`BASELINE.md`](BASELINE.md)：Run ID、配置、结果和失败原因。

只有完成一次干净 Run 后，才能把结果标为“基线”。混合配置、未完成 Run 或人工中断 Run 要明确
标注为“诊断记录”，不能作为质量对比依据。
