# 阶段验收日志 0004：Tools 运行时参数校验

> 日期：2026-11-27  
> 位置：`docs/progress/`  
> 状态：阶段 3 收官。  
> 本文件在对应 Git 提交后不再修改。后续扩展以编号递增日志为准。

## 1. 本阶段定位

本阶段只处理 `docs/stages/03-tools.md` 中尚未满足的运行时参数校验缺口，不扩展爬虫工具、
权限沙箱、速率限制、输出 Schema 校验或 Agent 策略。

进入本阶段前的既有事实：

- `ToolDefinition`、`ToolSchema`、`ToolRegistry` 和 `ToolExecutor` 已经存在；
- Executor 已覆盖未知工具、对象形状、required 缺失、超时和执行异常；
- 但参数校验只是极简子集：
  - 未校验属性类型；
  - 未校验 `additionalProperties: false`；
  - 未校验字符串长度、enum、数字范围；
  - `integer` 类型没有严格校验。

## 2. 变更

### 2.1 类型化 Tool Property Schema

`ToolSchema.properties` 从 `Record<string, unknown>` 改为
`Readonly<Record<string, ToolPropertySchema>>`。

`ToolPropertySchema` 当前支持最小验证能力：

- `string`
  - `minLength`
  - `maxLength`
  - `enum`
- `number`
  - `minimum`
  - `maximum`
- `integer`
  - `minimum`
  - `maximum`
- `boolean`
- 每种字段可携带 `description`

这不是完整 JSON Schema 实现，而是当前工具已经实际需要的最小子集。

### 2.2 ToolExecutor 运行时校验

Executor 在调用工具执行函数前统一校验：

- `arguments` 必须是普通对象；
- required 字段必须存在；
- 已声明字段必须符合声明的类型和范围；
- `additionalProperties: false` 时拒绝未知字段；
- 非法输入不进入工具 `execute()`。

仍保留现有错误边界：

- 未知工具返回结构化错误；
- 执行异常转为结构化错误；
- 记录执行耗时；
- 超时保持默认 5000ms。

### 2.3 测试覆盖

新增 `packages/core/test/tools.test.ts`：

- 有效参数会进入工具执行函数；
- required 缺失在执行前被拒绝；
- `additionalProperties: false` 时未知参数在执行前被拒绝；
- 字符串类型、长度和 enum；
- integer / number 类型与范围；
- boolean 类型；
- 非对象参数；
- 未知工具；
- 执行异常转结构化结果；
- 执行耗时记录。

回归测试同时覆盖 Echo、WebSearch 和 Agent Loop。

当前测试数量为 43。

## 3. 边界

本阶段没有做：

- 完整 JSON Schema 实现；
- 数组、对象嵌套、格式、正则、oneOf / anyOf；
- 工具结果输出 Schema 校验；
- AbortSignal 取消执行；
- 工具权限、沙箱、审批或速率限制；
- 爬虫工具；
- Agent 策略调整；
- TUI 增强。

## 4. 验收

执行命令：

```sh
npm run format
npm run check
```

验收结果：

- format 通过；
- format:check 通过；
- typecheck 通过；
- test 通过；
- build 通过。

阶段 3 判断：完成收官。

## 5. 保留不足

以下不足不阻塞阶段 3 收官，留待后续独立小阶段：

1. 尚未实现完整 JSON Schema；
2. 工具执行结果没有输出 Schema 校验；
3. 超时只使用计时器竞争，尚未通过 AbortSignal 取消底层操作；
4. 工具错误没有结构化错误码或错误分类；
5. 没有权限、准入、沙箱、审批和速率限制；
6. 工具没有声明并发能力；
7. WebSearch 客户端和外部网络安全仍需后续专项防护。

## 6. 下一步建议

只选择一个小阶段：

1. 补阶段 5 缺口：Provider `request throws` 的 Agent Loop 失败路径测试；
2. 补充 `docs/release-checklist.md`，收尾阶段 6；
3. 设计 Crawler Tools 最小接口边界，但不实现网络请求。
