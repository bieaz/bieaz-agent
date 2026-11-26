# 阶段记录 0003：Runtime 文档一致性与测试补充

> 日期：2026-11-26  
> 位置：`docs/progress/`  
> 状态：阶段 1 收尾补充，不进入阶段 6。  
> 本文件记录一次小范围修正，不改变 Runtime API。

## 1. 本阶段定位

本次只处理阶段 1 收尾中的两类问题：

1. README 中的 Runtime API 示例仍使用旧字符串服务键；
2. Runtime 测试覆盖还可以补充少量、与当前阶段直接相关的用例。

不新增 Runtime 功能，不进入阶段 6，也不实现 CI。

## 2. 完成点

### README

- 将插件扩展示例改为：
  - 导入 `toolRegistryToken`；
  - 使用 `context.require(toolRegistryToken)`；
  - 不再演示 `context.require<ToolRegistry>('toolRegistry')`。

### 架构文档

- 将阶段 6 的状态描述更新为当前真实状态：
  - 已具备 README、CHANGELOG、架构文档和统一命令；
  - 仍缺 CI、发布检查清单和干净环境复现记录。
- 明确 CI 属于阶段 6 的后续事项，本次不实现。

### Runtime 测试

新增测试覆盖：

1. 多层依赖的确定性安装顺序；
2. 已安装插件可作为后续插件依赖；
3. 重复插件名在 `installPlugins()` 中报错；
4. `get()` 对缺失服务返回 `undefined`；
5. `listenerCount()` 的总数统计；
6. 未触发前的 `once` 可以取消。

以上均为当前 Runtime 已承诺行为，不引入新功能。

## 3. 不属于本阶段的事项

以下事项明确暂缓，留待阶段 6：

- GitHub Actions CI；
- `docs/release-checklist.md`；
- 干净环境复现记录；
- 版本策略；
- License。

其中 CI 已被记录为阶段 6 的待办事项。当前不新增，是因为用户明确要求先按阶段顺序完成各阶段交付，暂不进入阶段 6。

## 4. 验收

执行命令：

```sh
npm run check
```

验收结果：

- format check 通过；
- typecheck 通过；
- 全部测试通过；
- build 通过。

## 5. 下一步

继续按阶段顺序推进，建议下一阶段从阶段 2 的 Session / Message 强化开始，优先考虑：

1. System Prompt 写入 Session；
2. Session 记录结构增强；
3. 为后续持久化适配器预留接口边界。
