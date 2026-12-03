# 阶段 A：工程基线与可复现交付（设计文档）

日期：2026-12-02
状态：待确认

## 意图与原因

用户目标是把本项目做成一个工程规范、可复现、可验证的 Agent Harness，
并且明确要求主要按 `docs/development-guide.md` 的阶段 A 执行，不提前进入后续功能阶段。
阶段 A 的价值不在于新增业务能力，而在于证明仓库“干净、可复现、可验证、
文档一致、无密钥风险”。

## 目标

1. 补齐阶段 A 的剩余硬性缺口：
   - 版本策略；
   - MIT License；
   - 当前阶段进度记录。
2. 让“离线 demo”名副其实：
   - 默认 `node apps/demo/dist/index.js` 不依赖外网，可确定性地跑完整工具闭环。
3. 增加轻量工程收尾，便于长期维护和验收：
   - `npm run verify:clean` 一键复现验收；
   - README / current-status / CHANGELOG 与真实实现一致。

## 非目标

- 不实现阶段 B 的 Agent 可靠性强化；
- 不实现阶段 C 的 WebSearch 多后端融合；
- 不实现阶段 D 的 WebFetch / Crawler Tools；
- 不引入数据库、Web 框架或大型依赖；
- 不改动 TUI 的最小形态；
- 不擅自 commit 或 push。

## 约束

- Core 不依赖具体搜索服务、模型、UI 或存储实现；
- 新能力通过独立 workspace 和 Preset Plugin 接入；
- 验收顺序固定为 `npm ci -> npm run build -> npm run check -> demo`；
- 用户没有明确要求时不执行 Git 提交。

## 方案选择

### 方案一：仅补齐 A 的纯文本收尾

只加 License、packageManager、进度日志和文档同步。

- 优点：范围最小、风险最低；
- 缺点：没有解决“离线 demo 实际访问外网”的问题，工程亮点少。

### 方案二：A 硬性收尾 + 真正离线 demo + 轻量工程文档收尾（已选）

在方案一基础上：

- 默认 demo 改为固定假响应；
- 保留 `CRAWLER_DEMO_LIVE=1` 显式真实网络路径；
- 增加 `npm run verify:clean`；
- 更新 README / current-status / CHANGELOG。

- 优点：完全落在 A 的工程基线范围内，同时增强可复现性和工程说服力；
- 缺点：需要小范围改动 `apps/demo`。

### 方案三：进入阶段 B 或提前加入抓取能力

- 优点：功能更多；
- 缺点：违反“每次只推进一个阶段”的约束，且超出阶段 A 边界，已排除。

## 实施内容

### 1. 版本策略

- `package.json` 增加：
  - `"packageManager": "npm@10.9.9"`；
  - `engines.npm` 约束为 `>=10.9.0`。
- 不升级 Node / npm，不改锁文件策略。

### 2. License

- 新增 `LICENSE`，使用标准 MIT；
- 版权主体写 `2026 Crawler Agent contributors`；
- 更新 README 的 License 区块，移除“尚未包含 LICENSE”的表述。

### 3. 真正离线 Demo

修改 `apps/demo/src/index.ts`：

- 新增可复现搜索响应构造和 `createOfflineDemoSearchClient()`；
- 默认入口使用离线客户端；
- 当 `CRAWLER_DEMO_LIVE === '1'` 时使用真实 `DuckDuckGoClient`，保留真实网络验证路径；
- `apps/demo/test/demo.test.ts` 保持或改为复用源码中的固定响应构造。

### 4. 一键验收脚本

`package.json` 增加：

```json
"verify:clean": "npm ci && npm run build && npm run check && node apps/demo/dist/index.js"
```

完成开发后，在 `docs/development-guide.md` 新增“工程脚本说明”小节，写清楚：

- `verify:clean` 做什么：从干净依赖安装开始，依次完成构建、格式检查、类型检查、测试和离线 demo 验收；
- 何时使用：阶段收尾、本地发布前、CI 同等验证；
- 如何使用：直接执行 `npm run verify:clean`；
- 与 `npm run check` 的区别：`verify:clean` 多出 `npm ci` 和 `node apps/demo/dist/index.js`，覆盖干净环境和可复现 demo 两条路径。

### 5. 文档同步

- `README.md`：
  - 更新 License、快速开始和 demo 说明；
  - 补充 `verify:clean`；
  - 说明离线 demo 与 `CRAWLER_DEMO_LIVE`。
- `docs/current-status.md`：
  - 日期更新到 2026-12-02；
  - 标记阶段 A 完成；
  - 记录离线 demo、MIT、packageManager。
- `CHANGELOG.md`：
  - 在 `Unreleased` 记录本次改动与已知限制。

### 6. 阶段进度记录

新增 `docs/progress/0008-phase-a-release-baseline.md`，记录：

- 验收命令及结果；
- Node / npm 版本；
- 未提交改动状态；
- 下一步建议。

## 验收

全部执行并通过：

```sh
npm run format:check
npm run typecheck
npm test
npm run build
node apps/demo/dist/index.js
```

可合并执行：

```sh
npm run check
node apps/demo/dist/index.js
```

最终干净环境复现命令：

```sh
npm ci
npm run build
npm run check
node apps/demo/dist/index.js
```

预期 demo 输出包含固定结果 URL 且 `status: completed`，不再依赖外网。
