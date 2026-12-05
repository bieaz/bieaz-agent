# 阶段 D：WebFetch 与 Crawler Tools

> 日期：2026-12-05

## 目标

新增 `packages/tools-webfetch`，实现页面抓取、链接解析和正文提取，并补齐 SSRF、超时、大小限制等安全边界。

## 完成内容

- 新增 `@crawler-agent/tools-webfetch` workspace 包。
- 引入 `node-html-parser` 作为轻量 HTML 解析依赖。
- 实现 `WebFetchClient`：
  - URL 协议白名单；
  - DNS 解析后 IP 校验；
  - 私有网络、环回、链路本地地址防护；
  - 手动处理重定向并记录重定向链；
  - 请求超时；
  - 响应大小限制；
  - Content-Type 检查；
  - 元数据提取：title、description、Open Graph。
- 实现工具：
  - `fetch_page`
  - `parse_links`
  - `extract_content`
- 实现 `webFetchPreset`，通过 Preset Plugin 注册三个工具。
- 增加依赖注入：`fetchImpl`、`resolveHostname`。

## 验收结果

| 命令                           | 结果                                         |
| ------------------------------ | -------------------------------------------- |
| `npm run format:check`         | 通过                                         |
| `npm run typecheck`            | 通过                                         |
| `npm test`                     | 通过，14 个测试文件，104 个测试              |
| `npm run build`                | 通过                                         |
| `node apps/demo/dist/index.js` | 通过，离线输出固定结果且 `status: completed` |
| `npm run verify:clean`         | 通过                                         |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux

## 工作区状态

截至本记录，阶段 D 改动尚未提交。按项目约束，未在用户明确确认前执行 Git 提交或 push。

## 下一步

进入 `docs/development-guide.md` 的阶段 E：Crawler Agent 策略层。
