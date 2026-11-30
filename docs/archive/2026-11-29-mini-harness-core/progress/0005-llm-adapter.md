# 阶段验收日志 0005：LLM Adapter 特化

> 日期：2026-11-28  
> 位置：`docs/progress/`  
> 状态：阶段 4 收官。  
> 本文件在对应 Git 提交后不再修改。后续扩展以编号递增日志为准。

## 1. 本阶段定位

本阶段只处理 `docs/stages/04-llm-adapter.md` 中尚未固化的协议测试和 Mock 可脚本化能力，
不接入新的真实模型，不实现多模型路由、重试、流式输出或 UI。

进入本阶段前的既有事实：

- 统一 `Provider` / `LlmRequest` / `LlmResponse` 类型已存在；
- MockProvider 已支持两轮默认流程；
- DeepSeekProvider 已支持 HTTP 请求和响应解析；
- 但 MockProvider 只能固定执行一次 Tool Call 和一次 Final Answer；
- 模型错误响应缺少明确测试；
- `0001` 中记录的 LLM Adapter 缺口尚未收敛。

## 2. 变更

### 2.1 MockProvider 可脚本化

`packages/llm` 新增 `MockProviderOptions` 和 `MockScriptEntry`：

```ts
type MockScriptEntry = { response: LlmResponse } | { error: Error }
```

MockProvider 现在支持：

1. 显式脚本数组；
2. 每轮返回预设 response；
3. 每轮抛出预设 error；
4. 脚本耗尽后重复最后一项，便于测试循环边界；
5. 兼容原有 `{ toolCall, finalAnswer }` 两轮用法；
6. 默认 Tool Call 只在 `request.tools` 非空时返回，避免生成模型无法使用的工具调用。

### 2.2 模型错误边界测试

DeepSeekProvider 新增协议级错误测试：

- fetch 抛出网络错误时，错误原样抛给 Agent Loop；
- 响应中没有 choices 时，返回明确诊断错误；
- 测试凭据为 `test-key`，断言错误信息不包含凭据。

### 2.3 测试覆盖

新增或调整测试覆盖：

- Mock 可按脚本返回 Tool Call；
- Mock 可根据 Tool Result 返回 Final Answer；
- Mock 可按脚本抛出模型错误；
- Mock 在没有工具时拒绝返回默认 Tool Call；
- 兼容旧版 `{ toolCall, finalAnswer }`；
- DeepSeek 网络错误；
- DeepSeek 空响应 / 无 choices 错误。

当前测试总数：49。

## 3. 边界

本阶段没有做：

- 新增真实 LLM Provider；
- 多模型路由；
- 重试策略；
- 流式输出；
- 请求取消 / AbortSignal；
- 统一错误分类；
- 复杂多轮协议转换；
- Agent Loop 修改；
- UI 增强。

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

阶段 4 判断：完成收官。

## 5. 保留不足

以下不足不阻塞阶段 4 收官，留待后续独立阶段：

1. 无流式输出；
2. 无统一 LLM 错误模型；
3. 未区分网络错误、认证错误、限流和响应格式错误；
4. 无重试策略；
5. 无请求取消；
6. DeepSeek Provider 仍只有协议级测试，没有真实 API 集成测试；
7. 复杂多轮协议转换仍简化；
8. 日志层没有明确脱敏策略。

## 6. 下一步建议

只选择一个小阶段：

1. 补阶段 5 缺口：Provider `request throws` 的 Agent Loop 失败路径测试；
2. 补充 `docs/release-checklist.md`，收尾阶段 6；
3. 设计 Crawler Tools 最小接口边界，但不实现网络请求。
