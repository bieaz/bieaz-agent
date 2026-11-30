# 阶段验收日志 0002：Mini Runtime 完善

> 日期：2026-11-26  
> 位置：`docs/progress/`  
> 状态：阶段 1 完成收官。  
> 本文件在本次验收后不再修改。后续扩展以编号递增日志为准。

## 1. 本阶段定位

本阶段只完善 `docs/stages/01-mini-runtime.md` 对应的 Runtime 基础能力，不扩展爬虫、TUI、
持久化或具体业务工具。原始 `docs/stages/01-mini-runtime.md` 保持参考文档，不改写完成状态。

阶段目标：

1. 服务访问类型化；
2. 事件接口类型化；
3. 插件支持异步安装；
4. 插件支持 dispose；
5. 插件安装失败可回滚；
6. 插件依赖可声明并确定性排序；
7. Harness 暴露完整生命周期；
8. 相关行为有自动化测试。

## 2. 完成点

### Runtime

- 新增 `ServiceToken<T>` 和 `createServiceToken<T>()`。
- `Context.set/get/require` 支持 token 与字符串键。
- `Context.use(plugin)` 改为异步安装。
- `Context.onDispose()` 支持插件安装期注册清理回调。
- `Context.dispose()` 异步执行并按安装逆序清理。
- 插件安装失败时撤销该插件注册的服务和清理回调。
- `Plugin` 支持 `dependencies` 和可选 `dispose`。
- 新增 `installPlugins()`：
  - 依赖顺序拓扑排序；
  - 缺失依赖检测；
  - 循环依赖检测；
  - 重复插件检测。

### EventDispatcher

- `createEventDispatcher<TEvents>()` 支持事件表类型约束。
- `on/once/emit/listenerCount` 使用事件表中的事件名和 payload 类型。

### Core / Harness / 插件

- Core 新增 `AgentEventMap`，固定 Agent Loop 与 TUI 使用的事件契约。
- Core 新增 `toolRegistryToken`。
- `createMiniHarness()` 改为异步函数，内部通过 `installPlugins()` 装配。
- `MiniHarness` 新增 `dispose()`。
- Echo 和 WebSearch preset 改用类型化 token。
- TUI 与 Demo 应用适配异步 Harness 创建。
- README 插件扩展示例改用类型化 `toolRegistryToken`。
- 架构文档同步当前阶段状态。

## 3. API 破坏性变更

1. `Context.use(plugin)` 由同步改为 `Promise<void>`。
2. `Context.dispose()` 由同步改为 `Promise<void>`。
3. `createMiniHarness(options)` 由同步改为 `Promise<MiniHarness>`。
4. `installPreset(context, plugin)` 由同步改为 `Promise<void>`。
5. 推荐使用 `ServiceToken<T>` 访问服务；字符串键暂时保留以降低迁移成本。

迁移方式：

```ts
const harness = await createMiniHarness(options)
await harness.dispose()
```

```ts
const registry = context.require(toolRegistryToken)
```

## 4. 测试覆盖

新增或调整 Runtime 测试覆盖：

- 类型化服务注册和读取；
- 重复注册服务；
- 缺失服务；
- 缺失服务时 `get()` 返回 `undefined`；
- 异步插件安装；
- 逆序 dispose；
- 安装失败回滚；
- 重复插件安装；
- 重复 dispose 不重复清理；
- 多层依赖排序；
- 已安装插件满足后续插件依赖；
- 依赖排序；
- 缺失依赖；
- 循环依赖；
- 重复插件名提前拒绝；
- 类型化事件订阅、取消订阅和 `once`；
- `once` 未触发前的取消；
- `listenerCount()` 的总数统计。

集成测试覆盖：

- Harness 异步安装插件；
- Agent Loop 事件类型；
- Harness dispose；
- Echo preset 通过 token 获取服务。

## 5. 收官补充与验收

本阶段在提交前的收官检查中完成补充。该补充最初曾被误写为独立的
`0003-runtime-documentation-and-tests.md`，现已并入本文件，`0003` 编号保留给阶段 2。

### 5.1 README 修正

将插件扩展示例改为：

- 导入 `toolRegistryToken`；
- 使用 `context.require(toolRegistryToken)`；
- 不再演示 `context.require<ToolRegistry>("toolRegistry")`。

### 5.2 架构文档修正

将阶段 6 的状态描述更新为当前真实状态：

- 已具备 README、CHANGELOG、架构文档和统一命令；
- 仍缺 CI、发布检查清单和干净环境复现记录。

同时明确：CI 属于阶段 6 的后续事项，本阶段不实现。

### 5.3 Runtime 测试补充

新增或调整测试覆盖：

1. 多层依赖的确定性安装顺序；
2. 已安装插件可作为后续插件依赖；
3. 重复插件名在 `installPlugins()` 中报错；
4. `get()` 对缺失服务返回 `undefined`；
5. `listenerCount()` 的总数统计；
6. 未触发前的 `once` 可以取消。

以上均为当前 Runtime 已承诺行为，不引入新功能。

### 5.4 阶段边界确认

以下事项明确暂缓，留待阶段 6：

- GitHub Actions CI；
- `docs/release-checklist.md`；
- 干净环境复现记录；
- 版本策略；
- License。

其中 CI 已被记录为阶段 6 的待办事项。当前不新增，是因为阶段 1 的职责是 Runtime
能力与验收，不应提前进入发布整理阶段。

### 5.5 验收

执行命令：

```sh
npm run format
npm run check
```

验收结果：

- format 通过；
- typecheck 通过；
- 测试通过；
- build 通过；
- 全部测试数量为 23。

阶段 1 判断：完成收官。

### 5.6 收官后日志修正

在 `1930b24 第一阶段收官（1）` 提交后，发现 `0003` 编号被阶段 1 的普通收官补充占用，
而按 `0001` 的规则，`0003` 应保留给下一次阶段验收。因此本修正：

1. 将原 `0003-runtime-documentation-and-tests.md` 的全部内容并入本文件；
2. 删除该普通补充日志；
3. 保留 `0003` 编号给阶段 2 `Session 与 Message` 的后续验收日志；
4. 不改写已有 Git 历史，通过新的工作区变更记录本次修正。

本文件因此违反了一次“提交后不再修改”的约定。该修改是用户明确要求的编号修正，
且修正原因、原始提交和文件删除记录都保留在 Git 历史中，事实链未丢失。后续仍应遵守：
编号日志在对应提交后不再修改；普通修正应作为下一次阶段日志或阶段内变更的一部分记录。

## 6. 当前仍存在的不足

以下不足不影响阶段 1 收官，也不要求在本阶段继续修复。它们被记录为后续开发的输入，
避免后续会话把当前实现误判为完整插件框架。

### 6.1 Runtime 自身不足

1. **字符串服务键与 token API 并存**
   - 当前推荐使用 `ServiceToken<T>`，但字符串键暂时保留以降低迁移成本。
   - 两套 API 并存会增加误用风险。
   - 字符串键未来可移除，作为独立的兼容性清理阶段处理。

2. **token 类型冲突不能在运行时校验**
   - `ServiceToken<T>` 的类型信息只存在于编译期。
   - 若两个 token 使用相同 key 但声明了不同服务类型，当前 Context 只按 key 判重，
     不能在运行时发现类型声明不一致。
   - 后续如需强校验，可设计 token 元数据或服务 token 注册表。

3. **dispose 和 rollback 的异常处理仍是最小形态**
   - 当前会顺序执行清理逻辑。
   - 如果某个插件清理失败，可能影响后续插件清理。
   - rollback 中清理回调抛错时，可能掩盖原始安装错误。
   - Context 会先进入 disposed 状态，即使清理没有完全成功。
   - 后续接入数据库、浏览器、文件句柄等资源时，需要设计错误聚合和部分失败报告。

4. **插件外部副作用无法自动撤销**
   - Runtime 能回滚通过 Context 注册的服务和 `onDispose()` 注册的清理回调。
   - 它不能自动感知插件在 Context 外部的注册、连接、定时器或全局状态修改。
   - 后续插件必须自行通过 `dispose()` 或 `onDispose()` 清理外部副作用。
   - 对 crawler、storage 等插件，应在各自阶段定义资源清理验收标准。

5. **事件 handler 错误传播策略比较严格**
   - `emit()` 当前顺序等待 handler。
   - 某个 handler 抛错时，后续 handler 不会执行。
   - 该行为明确但偏严格。
   - 后续如果多个日志、UI、监控组件监听同一事件，可考虑错误聚合、handler 隔离或
     可配置的 errorHandler。

6. **插件依赖排序覆盖的是最小场景**
   - 已支持显式依赖、缺失依赖和循环依赖检测。
   - 未支持版本范围、可选依赖、动态依赖解析、热加载或插件发现。
   - 复杂多层依赖图和安装中途失败的组合场景仍可继续补充测试。

7. **复杂生命周期组合测试不足**
   - 当前覆盖了安装、失败回滚、逆序 dispose 和重复 dispose。
   - 但尚未覆盖清理失败、一个插件 dispose 失败后其余插件的行为、异步清理交错等场景。
   - 这些应在引入真实资源型插件前单独补充。

### 6.2 不属于 Runtime 阶段的后续功能

以下功能明确不属于阶段 1，不应在本阶段实现：

1. **插件热卸载**
   - 支持运行期动态移除插件及其影响。
   - 需要服务依赖追踪、外部副作用撤销和事件隔离，属于后续独立设计阶段。

2. **插件动态发现和插件市场**
   - 包括扫描目录、远程注册表、版本解析、下载安装等。
   - 当前项目只接受显式传入的插件数组，保持可控和可测试。

3. **复杂依赖注入容器**
   - 包括生命周期作用域、条件注入、作用域容器、自动绑定推断等。
   - 当前 Runtime 只做服务注册、获取和插件装配，不做完整 IoC 框架。

4. **版本化插件依赖系统**
   - 当前 `dependencies` 只声明插件名。
   - 版本范围、兼容性矩阵和依赖冲突处理属于后续扩展。

5. **完整复刻 Cordis 或 DSH 插件系统**
   - 本项目只提取必要的装配思想，不追求上游一致性。

6. **业务型插件能力**
   - Crawler Tools、Storage、真实浏览器控制、任务队列等不属于 Runtime。
   - 后续必须作为独立 workspace 和 preset plugin 接入。

7. **Session 持久化**
   - Runtime dispose 只管理插件资源，不负责会话存储。
   - 持久化适配器、恢复协议、fork / migrate 属于 Session 后续阶段。

8. **TUI 增强**
   - TUI 仍冻结在教师要求的最小形态。
   - UI 展示、状态面板、交互增强不属于 Runtime 收官条件。

### 6.3 当前阶段验收判断

上述不足均不阻塞阶段 1 收官。理由：

1. 原始 `docs/stages/01-mini-runtime.md` 的验收标准已满足；
2. `0001` 日志列出的 Runtime 核心短板已补齐；
3. 未引入热卸载、动态发现、插件市场或复杂 IoC 等越界能力；
4. Echo、WebSearch、Harness 和 Agent Loop 均通过回归；
5. `npm run check` 全链路通过；
6. 本文件已明确当前不足与后续边界。

## 7. 本阶段不做与未来阶段标注

以下功能不属于当前阶段。为避免后续会话误把这些功能塞回 Runtime 收官，这里为它们标注
建议进入的开发阶段。该标注是路线建议，不修改 `docs/stages/` 的原始阶段定义；未来真正进入
时，必须先创建新的 `docs/progress/` 编号日志，并明确该阶段的目标、边界和验收标准。

### 7.1 未来阶段规划标注

| 功能                           | 建议开发阶段                  | 进入条件与边界                                                                                              |
| ------------------------------ | ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 插件热卸载                     | Mini Runtime 生命周期强化二期 | 当前 Runtime 收官且出现真实运行期卸载需求后；需要先定义服务依赖追踪、外部副作用撤销和事件隔离验收。         |
| 插件动态发现                   | 插件生态一期                  | Mini Harness Core 完成且多插件稳定运行后；只建议从显式目录扫描开始，不做远程生态。                          |
| 插件市场 / 远程分发            | 插件生态二期                  | 动态发现稳定且项目确有分发需求后；涉及版本、安全、信任和离线安装，不属于课程主线。                          |
| 版本化依赖解析                 | 插件生态二期                  | 插件数量足以产生版本冲突后；需要定义版本语义、兼容范围和冲突报告。                                          |
| 复杂依赖注入容器               | 架构扩展阶段，暂不规划        | 只有当现有 `Context + ServiceToken + Plugin` 被证明无法支撑模块组装时才评估；默认不做完整 IoC。             |
| 完整复刻 Cordis / DSH 插件系统 | 不作为独立开发阶段            | 本项目只提取设计思想；若上游机制有可借鉴点，应拆成具体小能力并重新评估。                                    |
| 事件 handler 隔离与错误聚合    | Agent 可观测性强化阶段        | 阶段 6 收官后，若日志、UI、监控同时订阅 Agent 事件，再设计 handler 错误隔离和错误聚合。                     |
| 插件外部副作用自动撤销         | 资源型插件规范阶段            | 不追求通用自动撤销；在 crawler、storage 等具体资源型插件接入前，为其分别定义清理协议和验收。                |
| 爬虫工具                       | Crawler Tools 阶段            | Mini Harness Core 阶段 6 完成后进入；先设计 Fetch / Parse / Extract 等接口边界和防护要求，再实现网络请求。  |
| Storage 插件                   | Storage 适配阶段              | Crawler Tools 的数据结构稳定后进入；作为独立 preset plugin 接入，不内置进 Core。                            |
| Session 持久化                 | Session 强化阶段              | 在完成 System Prompt 历史真源和 run record 结构化后进入；定义持久化适配器、恢复协议和 fork / migrate 边界。 |
| TUI 增强                       | UI 完善阶段                   | Core 与爬虫能力稳定后进入；当前 TUI 继续冻结，不作为核心验收条件。                                          |

### 7.2 当前阶段明确不做

- 插件热卸载；
- 插件动态发现；
- 插件市场；
- 版本化依赖解析；
- 复杂依赖注入容器；
- 完整复刻 Cordis 或 DSH；
- 事件 handler 隔离与错误聚合；
- 插件外部副作用自动撤销；
- 爬虫工具；
- Storage 插件；
- TUI 增强；
- Session 持久化。

## 8. 下一步建议

优先选择一个小阶段，不要继续扩大 Runtime：

1. 为 Provider `request throws` 补 Agent Loop 失败测试；
2. 将 System Prompt 写入 Session，统一历史真源；
3. 增强最小 JSON Schema 参数校验；
4. 设计 Crawler Tools 的最小接口边界，但不实现真实网络请求；
5. 补充 `docs/release-checklist.md` 收尾阶段 6。

若未来重新进入 Runtime，优先项建议为：

1. 移除字符串服务键；
2. 设计 dispose / rollback 错误聚合；
3. 补复杂依赖图与清理失败测试；
4. 评估事件 handler 错误隔离策略；
5. 为外部资源型插件制定资源清理规范。
