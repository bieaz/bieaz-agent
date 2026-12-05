# 阶段 C：WebSearch 多后端融合

> 日期：2026-12-05

## 目标

让 `websearch` 从单后端选择升级为可组合的多后端搜索，支持结果融合、去重、独立超时和失败策略。

## 完成内容

- `WebSearchResultItem` 增加 `provider`、`score`、`rank` 可选字段。
- `WebSearchOutput` 增加可选 `failures`，用于降级时记录失败后端。
- 新增 `MultiWebSearchClient`：
  - 实现现有 `WebSearchClient`；
  - 支持 `order` / `interleave` / `weighted` / `rrf` 四种融合策略；
  - 支持 `ignore` / `degrade` / `partial` / `fail` 四种失败策略；
  - 每个 backend 独立超时；
  - canonical URL 去重；
  - `maxResults` 作用于融合后的最终结果。
- TUI 在配置 `TAVILY_API_KEY` 时使用 DuckDuckGo + Tavily 多后端；否则保持单 DuckDuckGo。
- 单后端路径和离线 Demo 保持不回归。

## 验收结果

| 命令                           | 结果                                         |
| ------------------------------ | -------------------------------------------- |
| `npm run format:check`         | 通过                                         |
| `npm run typecheck`            | 通过                                         |
| `npm test`                     | 通过，11 个测试文件，73 个测试               |
| `npm run build`                | 通过                                         |
| `node apps/demo/dist/index.js` | 通过，离线输出固定结果且 `status: completed` |
| `npm run verify:clean`         | 通过                                         |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux

## 工作区状态

截至本记录，阶段 C 改动尚未提交。按项目约束，未在用户明确确认前执行 Git 提交或 push。

## 下一步

进入 `docs/development-guide.md` 的阶段 D：WebFetch 与 Crawler Tools。
