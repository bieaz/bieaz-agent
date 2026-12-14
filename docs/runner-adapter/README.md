# Runner 跑分适配器

> 状态：临时、按需启用。该适配器不属于产品主运行路径，可以整体删除。
> 范围：只负责把本项目的 Agent 能力包装成 `harness-bench` 所需的单次 CLI。

## 1. 目的

`harness-bench` 每道题都会启动一次 Agent 进程，要求它：

1. 接收固定的六参数命令；
2. 自动完成一道题；
3. 在 stdout 输出唯一的 `<hb_result>` JSON；
4. 写出可校验的 JSONL trace；
5. 退出并返回状态码。

项目原有的 TUI 是长期运行的交互程序，不能直接作为这个协议的执行器。因此新增
`apps/runner/`，用现有 Core、Provider、WebSearch、WebFetch 和 Crawler 能力组装一个一次性的
无界面入口。

## 2. 隔离边界

```text
harness-bench
  -> apps/runner/bin/crawler-agent-runner
  -> apps/runner/src
  -> packages/tui-core::createMiniHarness
  -> 既有 Core / LLM / WebSearch / WebFetch / Crawler 包
```

边界约束：

- `apps/runner` 不是 npm workspace，不进入根目录 `build`、`typecheck` 和产品发布脚本。
- 不修改 `apps/tui`，不改变 README 中的产品入口。
- 不依赖图形界面、stdin、人工确认或全局配置。
- 不写入数据库或 RunStore；每次只生成临时 trace。
- 失败时仍尽量写出 trace 和结果块，但以非零状态码退出。
- Runner 只复用现有公开接口，不把跑分专用逻辑放进 Core。

为了让较慢的网页抓取在单题内完成，`packages/tui-core/src/harness.ts` 增加了一个可选
`toolTimeoutMs` 参数。未传该参数时仍使用 Core 原有的 `5000ms`，所以 TUI 和既有调用方行为不变。

## 3. 文件说明

```text
apps/runner/
  bin/crawler-agent-runner  sh 启动器，通过仓库内 tsx 运行 TypeScript
  src/args.ts               固定参数解析
  src/command.ts            单题生命周期和结果输出
  src/harness.ts            Harness 组装、系统提示和运行上限
  src/protocol.ts           <hb_result> JSON 格式
  src/redaction.ts          凭据、Bearer Token、签名 URL 查询参数脱敏
  src/search.ts             Tavily / Bing RSS / DuckDuckGo 降级搜索
  src/trace.ts              Runner 轨迹生成
  test/                     参数、协议、脱敏、搜索、Harness 和命令测试
```

## 4. 命令协议

Runner 固定接收：

```text
crawler-agent-runner \
  --baseurl <模型地址> \
  --key <临时凭据> \
  prompt "<完整提示词>"
```

参数名称和顺序不可调整。`--baseurl` 是模型服务根地址，Runner 通过现有
`DeepSeekProvider` 请求其 `/chat/completions`；模型名称由平台侧决定，Runner 不接收模型参数。

标准输出只包含一组结果块：

```text
<hb_result>
{
  "answer": "...",
  "outputs": [],
  "trace": "/absolute/path/to/trace-....jsonl"
}
</hb_result>
```

进度和错误摘要写 stderr。当前不生成文件产物，所以 `outputs` 固定为 `[]`。

## 5. 准备与自测

首次运行前安装依赖并构建各 workspace：

```bash
npm ci
npm run build
```

Runner 自身不在根 workspace 中，单独执行：

```bash
npx tsc -p apps/runner/tsconfig.json --noEmit
npx vitest run apps/runner/test
```

在空工作目录中，可用测试模型服务执行一次手工 smoke test。不要把真实临时凭据写入 shell
历史、文档或 Git：

```bash
RUNNER_BIN="$(git rev-parse --show-toplevel)/apps/runner/bin/crawler-agent-runner"
mkdir -p /tmp/crawler-runner-smoke
cd /tmp/crawler-runner-smoke
"$RUNNER_BIN" \
  --baseurl "https://your-model-service.example/v1" \
  --key "temporary-key" \
  prompt "求 19 与 23 的和，只返回答案。"
```

检查点：

- 程序不等待 stdin 并会自动退出；
- stdout 只有一组 `<hb_result>` / `</hb_result>`；
- 块内只有一个合法 JSON 对象；
- `trace` 是绝对路径且文件逐行可解析；
- stdout、stderr 和 trace 中都没有临时凭据；
- 成功返回 `0`，失败返回非零状态码。

## 6. 跑分命令

首次跑分：

```bash
RUNNER_BIN="$(git rev-parse --show-toplevel)/apps/runner/bin/crawler-agent-runner"
harness-bench run --data-id websearch-bench@v1 -- "$RUNNER_BIN"
```

中断后续跑：

```bash
harness-bench run --resume <run_id>
```

使用当前代码重新开一轮：

```bash
RUNNER_BIN="$(git rev-parse --show-toplevel)/apps/runner/bin/crawler-agent-runner"
harness-bench run --data-id websearch-bench@v1 --rerun -- "$RUNNER_BIN"
```

`--rerun` 会创建新的 Run。不要把不同代码版本或配置下产生的题目结果拼成同一条基线。

## 7. 当前运行参数

| 项目               | 当前值                         | 说明                                             |
| ------------------ | ------------------------------ | ------------------------------------------------ |
| `maxSteps`         | 12                             | 为多轮搜索、抓取和修正留出步骤，同时避免无限研究 |
| Tool timeout       | 12 秒                          | 通过 `MiniHarnessOptions.toolTimeoutMs` 注入     |
| WebFetch timeout   | 10 秒                          | 必须小于单次 Tool timeout                        |
| Search order       | Tavily → Bing RSS → DuckDuckGo | Tavily 仅在环境中存在 `TAVILY_API_KEY` 时启用    |
| Bing timeout       | 5 秒                           | 使用 Bing RSS，结果质量受查询词影响              |
| DuckDuckGo timeout | 3 秒                           | 当前网络环境下可能不可用，因此只作降级           |
| Trace              | 每题一个 `.jsonl`              | 默认位于系统临时目录                             |

## 8. 脱敏规则

Runner 输出和 trace 会移除：

- `--key` 传入的临时凭据；
- `Authorization: Bearer ...` 中的令牌；
- URL 查询字符串，包括带签名的附件和图片链接。

原始 trace、标准输出、签名附件链接、`.env` 和运行缓存都不应提交到 Git。详细管理规则见
[`MANAGEMENT.md`](MANAGEMENT.md)，跑分记录见 [`BASELINE.md`](BASELINE.md)。

## 9. 已知限制

- 当前适配器是文本研究 Agent；图片附件只能作为 Markdown 链接出现，尚无视觉模型输入能力。
- 不生成或提交 `outputs` 文件；需要产物文件的题目会受此限制。
- Bing RSS 结果可能偏题；搜索质量依赖查询改写和后续 WebFetch 校验。
- 部分网页响应很慢或拒绝抓取，会消耗步骤和 Tool timeout。
- trace 中的工具结果会截断到 4 MiB 总量以内，不保留无限正文。
- 跑分只验证当前实现质量，不代表产品已具备完整的图片来源安全、视觉理解或文件产物能力。
