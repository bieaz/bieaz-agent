# 阶段记录：Harness Context 重构

日期：2026-11-26  
状态：已完成，未提交 Git

## 目标

让 Harness 使用真实 Runtime Context，并将具体能力从 Harness 选项中解耦。

## 变更

1. `packages/tui-core/src/harness.ts`
   - 使用 `createContext(events)`，不再手工拼装临时 Context。
   - Harness 拥有并注册 `toolRegistry`。
   - `MiniHarnessOptions.webSearch` 改为 `plugins?: readonly Plugin[]`。
2. `apps/tui/src/index.ts`
   - 显式安装 `webSearchPreset({ client })`。
3. `apps/demo/src/index.ts`
   - 同步改为插件数组组装。

## 边界

- 没有新增业务能力。
- 没有修改 Agent Loop。
- 没有引入新依赖。
- 没有提交 Git。

## 验收

- `npm run check` 通过。
- TUI 的 WebSearch 闭环保持可用；外部 DuckDuckGo 网络失败时仍会返回结构化工具错误结果，
  不破坏 Agent Loop。

## 下一步建议

1. 按用户要求进入更小的阶段开发。
2. 可先补阶段 6 文档整理，或补一个最小的 `echo` 公共工具插件作为回归示例。
3. 新爬虫工具再以独立包 + preset 接入。
