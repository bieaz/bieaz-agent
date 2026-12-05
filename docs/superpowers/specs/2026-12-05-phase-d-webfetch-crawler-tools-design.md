# 阶段 D：WebFetch 与 Crawler Tools（设计文档）

日期：2026-12-05
状态：待确认

## 意图与原因

阶段 D 要让 Agent 从“只能搜索摘要”升级为“可以抓取页面、提取链接、抽取正文”。这是 Crawler Agent 的第一个真实抓取能力层，也为后续阶段 E 的策略层提供基础工具。

## 原始阶段目标

1. 新增包：
   - 采用 `packages/tools-webfetch`。
2. 首批工具：
   - `fetch_page`：抓取页面；
   - `parse_links`：提取链接；
   - `extract_content`：提取正文或字段。
3. 必须实现的安全边界：
   - URL 协议白名单；
   - DNS 解析后 IP 校验；
   - 私有网络、环回和链路本地地址防护；
   - 重定向次数限制；
   - 请求超时；
   - 响应大小限制；
   - User-Agent 配置；
   - Content-Type 检查；
   - HTML 解析输入限制；
   - 敏感信息脱敏；
   - 结构化错误返回。
4. 完成标准：
   - 每个工具都有成功和失败测试；
   - SSRF 测试覆盖私网 IP、环回、链路本地；
   - 大响应、超时、重定向均有测试。

## 额外拓展目标（不越阶段）

1. **依赖注入**：
   - `fetchImpl`
   - `resolveHostname`
   - 便于离线测试 SSRF 和超时，不引入 IoC 容器。

2. **重定向链记录**：
   - 返回 `redirects` 列表，便于调试和后续策略层使用。

3. **常用元数据提取**：
   - `title`
   - `description`
   - Open Graph 字段：`og:title`、`og:image`。

4. **链接归一化和去重**：
   - 相对链接解析为绝对链接；
   - 去除 hash；
   - 去除重复链接；
   - 返回 `text` 和 `href`。

5. **HTML 输入大小限制**：
   - 对 `parse_links` / `extract_content` 设置最大输入长度。

6. **响应头白名单化**：
   - 只返回安全字段，如 `contentType`、`contentLength`；
   - 不把 cookie、authorization 等敏感头带回给模型。

## 非目标

- 不解析 `robots.txt`；
- 不做域名级速率限制；
- 不做缓存；
- 不做 JavaScript 渲染 / 无头浏览器；
- 不做复杂正文提取算法；
- 不修改 Agent Loop 和 Core 边界。

## 架构方案

### 新包

```text
packages/tools-webfetch/
```

依赖：

- `@crawler-agent/core`
- `@crawler-agent/runtime`
- `node-html-parser`（轻量 HTML 解析，需确认引入）

### 核心类型

```ts
interface WebFetchDependencies {
  readonly fetchImpl?: typeof fetch
  readonly resolveHostname?: (
    hostname: string,
  ) => Promise<readonly { address: string; family: number }[]>
}

interface WebFetchClientOptions extends WebFetchDependencies {
  readonly userAgent?: string
  readonly timeoutMs?: number
  readonly maxRedirects?: number
  readonly maxBytes?: number
  readonly allowedContentTypes?: readonly string[]
}

interface FetchedPage {
  readonly finalUrl: string
  readonly status: number
  readonly contentType?: string
  readonly contentLength?: number
  readonly body: string
  readonly title?: string
  readonly description?: string
  readonly ogTitle?: string
  readonly ogImage?: string
  readonly redirects: readonly string[]
}
```

### 工具设计

#### `fetch_page`

输入：

```ts
{
  url: string
  maxBytes?: number
  timeoutMs?: number
}
```

行为：

- 校验 URL；
- DNS 安全校验；
- 手动处理重定向；
- 检查 Content-Type；
- 读取响应并限制大小；
- 提取标题、描述、Open Graph；
- 返回结构化结果。

#### `parse_links`

输入：

```ts
{
  html: string
  baseUrl?: string
}
```

行为：

- 限制 HTML 长度；
- 提取 `<a href>`；
- 相对链接解析；
- 去除 hash；
- 去重；
- 返回 `{ text, href }[]`。

#### `extract_content`

输入：

```ts
{
  html: string
  selector?: string
}
```

行为：

- 限制 HTML 长度；
- 默认提取正文文本；
- 指定 `selector` 时提取目标节点文本；
- 对结果做基本压缩和脱敏。

### 安全边界实现

- 协议白名单：`http:`、`https:`
- DNS 解析后 IP 校验：
  - IPv4：`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`
  - IPv6：`::1`、`fc00::/7`、`fe80::/10`
- 重定向手动处理，限制次数
- 请求超时
- 响应大小限制
- Content-Type 白名单
- HTML 输入大小限制
- 结构化错误返回

## 测试计划

- 每个工具的成功和失败测试；
- SSRF 测试覆盖：
  - `127.0.0.1`
  - `10.x.x.x`
  - `192.168.x.x`
  - `169.254.x.x`
  - IPv6 `::1`
- 大响应、超时、重定向测试；
- 链接解析和去重测试；
- 元数据提取测试；
- 依赖注入测试。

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

- 新包通过类型检查和构建；
- 工具测试通过；
- SSRF、超时、大小限制、重定向可复现；
- 现有 Demo 和 WebSearch 不回归。

## 待确认

1. 新包名采用 `packages/tools-webfetch`；
2. 引入 `node-html-parser`；
3. 工具输入模型按本文档；
4. 额外拓展目标按本文档纳入阶段 D。
