# MusicFS 架构设计

[English](../en/architecture.md)

MusicFS 是插件式只读音乐文件服务，桌面与 Worker 独立部署、共用核心和 WebUI。本体随附最小示例，平台适配及其依赖由[独立插件仓库](../adr/0008-separate-plugin-repositories.md)维护。用户结果以[统一需求](../requirements.md)为准，名词见[术语](../glossary.md)，结构与时序见[图表](diagrams.md)。本页描述现行职责，实际版本和通过范围查[发行页](../release.md)及[验收台账](../verification.md)。

## 领域划分与所有权

| 所有者 | 拥有的事实与行为 | 对外接口 |
|---|---|---|
| `extensions` | 插件身份、包合同、兼容性、安装记录与代际 | 包检查、安装/移除策略；不修改实例配置 |
| `sources` | 实例配置、认证、私有状态修订、调用代际与受约束插件调用 | 创建/配置/认证/退出/删除、迁移候选、`current` 与来源调用 |
| `library` | 内容源、完整快照、路径/命名、布局、刷新与周期策略 | `list/stat/statMany/open`、目录浏览、持久分页与发布 |
| 数据源插件 | 平台协议、授权、内容分类、可用版本、资料映射和原音频定位 | 自主选择透传、自带处理或使用宿主服务 |
| [音乐插件工具](../music-plugin.md) | 音质表单与回退、分页、计数、命名资料 | 公开作者包，随插件构建 |
| [音乐文件服务](../../packages/audio-tags/README.md) | 合并资料请求、缓存依赖、标签编码和最终字节映射 | 两个宿主通过 `ctx.audio` 注入，按需使用 |
| 桌面 `mounts` | 本地/远程挂载定义、就绪、卸载、移除、每挂载缓存 | 挂载管理接口；具体文件系统交给 rclone |
| 管理认证 | 单管理员账号、浏览器会话和桌面/扫码入口 | 共用管理 API 中间件；独立于来源授权与 DAV 读取凭据 |
| `application/read-coordinator` | 来源读取准入、短暂失败冷却和流名额；由宿主选择接入 | 装饰 FileView，排队交给 p-queue |
| 桌面 `read-cache` | 直接 DAV 已读字节的共享缓存、设置与清理 | 包装 `FileView.open`，保持原文件描述与 DAV 合同 |
| 桌面装配 / Worker 装配 | 原生进程/监听器或云端模块、后台续步、存储 Adapter | 组合真实能力并管理生命周期 |

音乐平台账号是来源的内部概念，管理账号归管理认证边界。安装插件后由用户添加来源；移除插件保留实例和布局，删除实例保留其他实例共用的插件。曲目出现位置、实际媒体与导出表示分别存在，各实例拥有自己的凭据和私有状态。

## 模块组织

| 层级 | 位置与职责 |
|---|---|
| 交互与协议 | `web`、`transport/http`、`transport/dav`：输入、管理 DTO、HTTP/DAV 响应 |
| 跨领域用例 | `application/change-plugin.ts`：冻结输入、候选迁移和整体激活 |
| 领域 | `core/extensions`、`core/sources`、`core/library`：各自状态和行为 |
| 公开合同 | `packages/plugin-api`：可序列化数据、配置/认证/目录/读取及错误语义 |
| 作者工具与最小示例 | `scripts/build-plugin.ts` 与 `plugins/sample`，提供独立作者包和可安装的测试音 ZIP |
| 基础设施与宿主 | `infrastructure`、`hosts/desktop`、`hosts/worker`：存储、加载/发布、系统适配 |
| 装配入口 | `desktop.ts`、`worker.ts`：选择 Adapter，不解释来源业务 |

领域单向依赖 `library → sources → extensions`，均可依赖公开合同。存储和执行接口由使用方声明，Adapter 从外侧实现并经工厂注入；跨领域安装由上层用例协调。其他单模块用例直接调用，不为同一组参数添加多层 Service/Manager/Repository。

前端只依赖管理合同与 HTTP 客户端。核心不导入来源 SDK、React、Hono 或音频工具；公开合同不导入核心/宿主；插件不导入核心私有模块；Worker 不间接导入桌面数据库、挂载或磁盘缓存。`dependency-cruiser`检查这些方向，实际构建另验运行时兼容。

[管理界面](web-ui.md)按音乐库、来源、插件和设备划分。页面组装这些功能，目录编辑和历史记录独立于组件。快捷入口与原始歌单共用清单，播放器只读取已发布布局。

显示语言由 WebUI、桌面入口和插件元数据各自负责，核心及文件身份不依赖语言；中英文、表单校验和终端接线见[国际化设计](i18n.md)。

WebDAV 与上下游 IO 的日志归宿主和适配边界，领域不依赖日志库；请求关联、高频限制及默认去标识字段见[日志设计](logging.md)。

## 文件接口与表示

`library` 向协议层提供 `list/stat/statMany/open`。已发布视图按来源戳和快照身份复用命名/路径索引；列出的条目可在当前进程关联解析目标，序列化后回退路径解析。完整 `Entry.info` 对应准确最终大小、内容身份和类型，单项与批量描述共用，不把未知大小伪装成零。

`open` 接受期望内容身份和范围，返回相同表示的实际范围与 Web Stream。核心核对身份、长度和来源代际；协议层处理条件、Range 与响应，不能把上游完整响应伪装为部分响应。流保留背压和取消，不缓冲整曲。

插件可在目录页提供完整 `Entry.info`，也可声明 `deferredInfo`，由批量属性请求触发 `file-info` 持久任务。旧插件省略信息时仍走实时 stat。补标签和准备时机由插件选择，公开描述始终对应最终文件。[刷新与按需读取](refresh-performance.md)

## 状态与持久提交

安装代际、实例代际、私有状态 CAS、刷新身份与快照身份分别承担不同责任。换号、配置语义变化或删除使旧调用失效；普通凭据续期不应被当作换号。插件只返回候选私有状态，不取得裸数据库句柄。

网络等待在事务外，SQLite 事务与 D1 batch 使用共同条件 SQL 提交：输入版本、租约和有效操作仍匹配时才接受结果。进程锁或并发库不能替代跨请求条件提交。查询按领域操作设计，不建立通用数据库插件或仓储框架。

目录页暂存，末页完整成功才切换该目录发布指针；失败保留旧成功内容与失败标记。任务终态、目录失败和布局分别保存，另一目录成功不能清除原目录失败。刷新不写用户布局。

每实例一个活动刷新。缓存缺失合并到原操作，显式刷新可替换；单目录更新只处理本层，全实例或递归目录更新包含新发现的后代。桌面后台持续续步并适度让步，Worker 每次独立后台调用推进一项工作，Cron 提供后续唤醒。自动更新与命名分别复用持久任务和展示投影，职责及流程见[自动更新与命名](updates-and-naming.md)、[缓存策略](cache-policy.md)。

## 配置、认证与安装

管理页采用 Better Auth 的单管理员会话：账号密码、桌面启动和手机 ticket 兑换汇入同一管理中间件，SQLite 与 D1 分别适配；DAV 读取和音乐平台授权各有独立凭据与生命周期。详见[管理访问](management-access.md)。

插件实例配置通过 JSON Schema 和有限 UI 数据声明；前端 RJSF/Ant Design 生成表单，TanStack Query 管请求与失效。Zod 检查核心管理输入，官方插件工具在构建时用 Ajv standalone 生成结构校验；来源可达性与账号能力仍由插件判断。插件不传 React 组件、验证器对象或任意前端代码。

`sources` 持久化交互操作、挑战与版本，取消先提交终态，再尝试来源清理。插件判断凭据是否就绪、是否需要续期，核心通过短租约和条件写协调同实例的并发续期，普通读取可以并行。

安装检查与运行分开。桌面准备不可变外置代码，Worker 发布并核对精确模块集合；结构升级冻结完整实例输入、逐个准备候选，再原子切换安装和全部实例。Cloudflare 与 SQL 没有全局事务，响应不明时原操作核对结果；不能盲目重传或只回退代码而忽略已变更状态。详见[插件变更图](diagrams.md#插件变更)、[Worker 发布](../worker.md)和[迁移证据](https://github.com/shengyusi-SYS/musicfs/blob/b637d4d19da97e3473942be9ad7925b740afd47a/docs/verification/p2-plugin-migration.md)。

## 桌面资源与共享读取

对外 DAV 始终沿用共用协议。桌面 `read-cache` 仅接入字节读取，通过不可变最终身份的内部路径复用 rclone 服务端 VFS；App 本机挂载走内部原文件视图，使用自身 VFS，避免同一次读取重复落盘。Worker 保持原来源流。

rclone RC 进程由桌面装配统一拥有，挂载和共享读取模块各管理自己的 VFS。退出先停止新增直接读取、正常卸载，再关闭共享服务和原生进程；失败恢复接收与可操作状态。未用功能的查询/关闭不启动原生服务。缓存详见[共享读取](shared-read-cache.md)，系统驱动、HTTPS 与原生映射详见[桌面挂载](desktop-mounts.md)。

## 第三方机制与自有代码

| 机制 | 现行复用 | MusicFS 负责 |
|---|---|---|
| HTTP / 页面 / 请求状态 | Hono、React/Vite、Ant Design、TanStack Query | 用例、交互和失效关系 |
| 表单 / 校验 | RJSF AntD、Zod、Ajv standalone | 声明合同、来源语义与错误映射 |
| 显示语言 / 格式 | i18next、react-i18next、浏览器语言检测、ajv-i18n；Ant Design / Day.js 区域包 | 文案所有权、客户端与运行机器的偏好范围、插件显示元数据 |
| 日历 / 命名模板 | Croner、Mustache.js、sanitize-filename | 规则持久执行、来源字段、继承与同名身份 |
| ZIP / 版本 | zip.js、npm semver；fflate 仅开发期独立编码互操作 | 包合同、兼容与安装切换 |
| 发布 / 持久化 | Cloudflare 官方 SDK、bun:sqlite、D1 | 发布核对、领域 SQL 和条件提交 |
| 管理登录 | Better Auth | 单管理员范围、一次访问 ticket、产品入口与凭据职责 |
| 托盘 / 自启 | tray-icon、tao、auto-launch、系统 registry/plist 库 | 原生小辅助程序、后台事件与启动设置 |
| 系统 / 缓存 | rclone、Bun.spawn、proper-lockfile、env-paths、open、selfsigned、lru-cache | 资源生命周期、缓存身份及必要宿主适配 |
| DAV / 依赖方向 | Fetch 原生映射、xmldom、range-parser；dependency-cruiser | 只读协议接线、允许的依赖边界 |

采用现成机制不等于把领域责任交给库。缺失的协议或运行时合同须明确比较修正 Adapter 与替代成本；不为“用了依赖”额外造一层框架。历史 DAV 候选取舍见[ADR 0004](../adr/0004-shared-fetch-readonly-dav.md)，依赖解释与比较见[选型说明](../dependencies.md)。
