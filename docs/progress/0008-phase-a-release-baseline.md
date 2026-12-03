# 阶段 A：工程基线与可复现交付

> 日期：2026-12-02

## 目标

完成阶段 A 的工程基线收尾，使仓库可复现、可验证、文档一致、无密钥风险，并让离线 demo 名副其实。

## 完成内容

- 在 `package.json` 中增加 `packageManager: npm@10.9.9` 和 `engines.npm: >=10.9.0`。
- 新增标准 MIT `LICENSE`。
- 新增 `npm run verify:clean` 一键验收脚本。
- 将 `apps/demo` 默认路径改为离线固定响应；`CRAWLER_DEMO_LIVE=1` 时显式使用真实 DuckDuckGo。
- 在 `docs/development-guide.md` 中增加“工程脚本说明”，说明 `verify:clean` 的作用、场景、使用方法和与 `npm run check` 的区别。
- 同步更新 `README.md`、`docs/current-status.md`、`CHANGELOG.md`。

## 验收结果

| 命令                           | 结果                                     |
| ------------------------------ | ---------------------------------------- |
| `npm run format:check`         | 通过                                     |
| `npm run typecheck`            | 通过                                     |
| `npm test`                     | 通过，10 个测试文件，54 个测试           |
| `npm run build`                | 通过                                     |
| `node apps/demo/dist/index.js` | 通过，输出固定结果且 `status: completed` |
| `npm run verify:clean`         | 通过                                     |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux
- 提交：`f66545c94cada401becaecbc875a2cd3da4db9af`

## 工作区状态

截至本记录，改动尚未提交。按项目约束，未在用户明确确认前执行 Git 提交或 push。

## 下一步

进入 `docs/development-guide.md` 的阶段 B：Agent Core 可靠性强化。
