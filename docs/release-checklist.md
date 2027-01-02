# 发布检查清单

每个开发阶段关闭前、发布里程碑前使用本清单。

## 1. 源码状态

- [ ] `git status --short` 为空，或每个未提交变更都已理解并有明确归属。
- [ ] 本次里程碑改动已在本地审阅。
- [ ] 没有提交密钥、Cookie、日志、缓存、本地数据库或运行数据。
- [ ] `.env` 已被忽略，只跟踪 `.env.example`。
- [ ] 临时调试代码和不再需要的依赖已移除。

## 2. 可复现验证

- [ ] Node.js 22+ 和 npm 10+ 可用。
- [ ] 干净检出后 `npm ci` 成功。
- [ ] 在 TypeScript project references 场景下，`npm run build` 成功。
- [ ] `npm run check` 成功（格式检查、类型检查、测试和构建）。
- [ ] `node apps/demo/dist/index.js` 成功。
- [ ] CI 在 Ubuntu、macOS、Windows 上执行相同的核心检查。
- [ ] 最新验证命令、日期、Node 版本、npm 版本和提交记录写入阶段日志。

## 3. 文档

- [ ] README 描述当前里程碑、安装、命令、Demo、边界和扩展模型。
- [ ] `docs/current-status.md` 与真实进度一致。
- [ ] `docs/current-roadmap.md` 与阶段顺序、H/I/J 职责划分一致。
- [ ] `docs/architecture.md` 与实现的依赖方向和模块职责一致。
- [ ] `docs/development-constraints.md` 中的 workspace、Plugin、Core 契约和 UI 边界未被新实现绕过。
- [ ] `CHANGELOG.md` 记录里程碑变化和已知限制。
- [ ] 阶段进度日志记录已完成、未完成、验证结果和下一步。
- [ ] 文档中的命令不依赖机器特定绝对路径。

## 4. 架构边界

- [ ] 当前里程碑没有被描述成完整爬虫产品。
- [ ] Core 不依赖具体爬虫、搜索服务、UI、存储或监控实现。
- [ ] 新增 workspace 有明确的独立依赖、配置、生命周期或复用理由，没有为了形式解耦而拆包。
- [ ] Agent 可见工具通过 `ToolDefinition` / Preset 注册；核心执行契约没有被藏进工具插件。
- [ ] UI 通过公开事件、Run/Task 状态和结果模型读取数据，没有解析非结构化日志或访问 Core 私有对象。
- [ ] 工具调用、来源和推理摘要使用稳定展示契约；“思考过程”没有暴露隐藏原始思维链。
- [ ] 图片识别消息使用 Provider 中立的 image content part 和图片引用；大体积二进制没有直接写入 Session JSONL。
- [ ] 未引入不必要的框架或依赖。
- [ ] Breaking API 或行为变化已明确写入 changelog。

## 5. TUI 阶段边界

- [ ] 阶段 G、H 中，`apps/tui` 保持最小可用，不提前引入大型 UI 框架。
- [ ] 阶段 J 开始后，页面视觉、布局、工具卡片、交互和来源展示位于 `apps/tui` 或 presentation 包。
- [ ] `packages/tui-core` 只承担 Harness 组装和公开接口适配，不复制 Core 业务规则。
- [ ] 用户可见变化已同步更新 README 和当前状态文档。

## 6. 图像理解阶段边界

- [ ] 阶段 I 不强制细分子阶段，只完成图片输入契约、视觉模型适配和爬虫 / 结果接入；完整 TUI 展示在阶段 J。
- [ ] 图片引用具有 MIME、大小、来源、校验和生命周期约束；远程图片复用 WebFetch 安全边界。
- [ ] Provider 私有格式只在 LLM adapter 内转换。
- [ ] MockProvider 和至少一个真实视觉 Provider 的路径覆盖成功与失败测试。
- [ ] 图片引用可持久化、校验和回放，敏感信息不进入日志。
- [ ] 识别结果只输出文本或结构化文本，没有图片生成、编辑、视频、音频或文档解析依赖。

## 7. 里程碑收尾

- [ ] 所有当前阶段验收项都已勾选，或记录未完成原因。
- [ ] 剩余工作已拆成独立、小粒度后续阶段。
- [ ] 用户已批准需要执行的 commit / push / publish 操作。
