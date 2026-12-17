# Runner 跑分记录与基线

本文件记录 `websearch-bench@v1` 的 Run ID、执行方式、结果和可用性判断。只有同一次 Run 中
使用同一代码、同一 Runner 客户端和同一配置完成全部题目的记录，才可作为质量比较基线。

## 记录

### Run 1：首次运行

- Run ID：`run_5jm3glf6nwfdqoislxcd2vcnag`
- 执行方式：首次 `harness-bench run --data-id websearch-bench@v1 -- <Runner>`
- 提交/评判：`7 / 7`
- 正确：`1 / 7`
- 总 Token：`2,406,386`
- 总耗时：`319,297 ms`
- 状态：已发布
- 判断：本 Run 是单次完成的首次运行，可作为过程记录；但当时 Runner 适配器尚未进入 Git，
  因此不能仅凭本记录复现代码状态。

### Run 2：中断与续跑诊断

- Run ID：`run_kopooy7eh2pszpydijbtjj3nzp`
- 执行方式：`--rerun` 启动，中断后使用 `--resume` 续跑
- 提交/评判：`7 / 7`
- 正确：`1 / 7`
- 总 Token：`null`，`unknown_token_tasks = 1`
- 总耗时：`742,232 ms`
- 状态：已发布
- 判断：该 Run 混合了超时、中断和续跑结果，不作为质量基线。

### Run 3：切换客户端后的续跑诊断

- Run ID：`run_psuz4eirv6xrorrpao36adnqi7`
- 执行方式：`--rerun` 启动，旧客户端恢复失败后改用新的 `harness-bench` 客户端 `--resume`
- 提交/评判：`7 / 7`
- 正确：`4 / 7`
- 总 Token：`null`，`unknown_token_tasks = 1`
- 总耗时：`459,994 ms`
- 状态：已发布
- 判断：最终结果可用作问题诊断，但同一 Run 中途切换了 Runner 客户端，不作为干净基线。

## 当前结论

1. 目前没有满足“同一客户端、同一代码、完整单次 Run”要求的干净性能基线。
2. Run 1 的 Token 数据完整，但准确率只有 `1 / 7`。
3. Run 2、Run 3 的总 Token 为 `null`，平台记录有 `1` 题 usage 未知；这不等同于没有调用
   Bench 模型。
4. 后续比较必须记录 Git 提交、Runner 客户端版本、环境变量加载情况和 Run ID。中断、续跑或
   切换客户端后的记录只能标记为诊断记录。
