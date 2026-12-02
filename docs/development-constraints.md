# 长期开发约束

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 本文件是跨会话的工作约定。新会话开始开发前必须先阅读本文件、`docs/architecture.md`
> 、`docs/current-status.md` 和 `docs/development-guide.md`。不要因为会话变化丢失这些约束。

## 1. 阶段性开发

- 不在一次会话中一次性实现大范围功能。
- 每次只推进一个明确的小阶段或小模块。
- 每个阶段必须有目标、边界、验收标准和测试。
- 每完成一个阶段，新增或更新一个 Markdown 说明文件，记录：
  - 本阶段做了什么；
  - 没做什么；
  - 与整体方向的关系；
  - 下一步建议。
- 阶段记录放在 `docs/progress/`，编号递增；阶段关闭后按 `docs/archive/FROZEN.md` 规则归档。
- 原始阶段路线和早期 progress 已冻结在 `docs/archive/`；当前进度以 `docs/current-status.md` 和 `CHANGELOG.md` 为准。

## 2. Git

- 不擅自 commit、push 或修改历史。
- 只有用户明确要求时才执行 Git 提交。
- 用户没有要求提交时，工作区保持未提交状态即可。
- 提交信息使用 Conventional Commits，也必须在用户确认后执行。

## 3. 方向约束

- 教师要求只作为最低实现基线，后续可以在此基础上扩展功能，但不能因扩展破坏 Core 边界。
- 优先保证 Mini Harness Core 边界清晰，再扩展爬虫能力。
- TUI 已满足教师要求，冻结在最小形态；等核心能力临近收官后再重新设计。
- Core 不依赖具体爬虫、具体搜索服务、具体 UI 或具体存储实现。
- 新能力优先作为独立 workspace 和 Preset Plugin 接入。
- 不引入复杂框架和大型依赖，除非用户同意。
- 不为了演示而绕过模块边界。

## 4. 扩展约定

- 新工具实现 `ToolDefinition`，通过 Preset Plugin 注册到 `toolRegistry`。
- 新模型实现 `Provider`。
- 新搜索或外部服务实现对应 Client 接口。
- 新插件包可先放在 `packages/<capability>`；数量增多后收敛到 `packages/plugins/<capability>`。
- 不新建顶级 `plugins/` 目录。
- 应用层只组装，不复制 Core 逻辑。

## 5. 验收纪律

每个阶段结束前至少执行：

```sh
npm run format:check
npm run typecheck
npm test
npm run build
```

可以合并为：

```sh
npm run check
```

测试通过后才向用户报告阶段完成。不要用输出掩盖失败路径。

## 6. 会话开场检查

新会话如果继续开发，应先确认：

1. `git status` 是否干净或理解当前未提交变更；
2. 是否存在上一阶段的 `docs/progress/*.md`；
3. 当前阶段目标是否在已有阶段路线内；
4. 是否有未完成验收；
5. 不重复实现已经存在的模块。
