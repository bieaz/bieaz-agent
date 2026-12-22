# 测试集运行记录

本目录保存本地测试集和外部 Harness Bench 的运行记录，不把具体跑分结果写入
`docs/progress/` 的开发日志。

- [`local-dataset-runs.md`](local-dataset-runs.md)：`benchmarks/phase-h-v1`、`benchmarks/phase-h-v2`
  等本地测试集记录，可随主线提交；
- `harness-bench-runs.md`：官方 `benchmarks/harness-bench` 的 `websearch-bench@v1`/`v2` 记录；
  该文件通过本机 `.git/info/exclude` 忽略，只保留在本地，不提交 Git。

记录约束：

- 不记录任何 API Key、临时凭据或带签名 URL；
- 区分机械匹配结果、人工/LLM rubric 结果和快照漂移；
- 未报告 Token 记为未知，不能当成 0；
- 运行前后记录代码快照、分支、dirty 状态、Runner 配置和结果目录。
