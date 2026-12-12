# 共用管理界面

[English overview](../en/architecture.md#management-ui) · [使用指南](../user-guide.md) · [管理接口](../management-api.md)

音乐库把两件事放在一个工作区。音乐来源显示账号中的原始歌单，播放器目录决定挂载盘和 WebDAV 看到的层级。用户可以直接浏览，也可以把不同来源的入口放进同一个文件夹。整理只改 MusicFS 的目录引用。

## 页面与职责

```mermaid
flowchart TD
  Shell["shell.tsx · 管理会话、主导航、保存生命周期"] --> Routes["pages · 组装页面"]
  Shell --> Save["library · 目录编辑会话"]
  Shell --> Setup["plugins · 安装进度与接续操作"]
  Routes --> Lib["音乐库"]
  Routes --> Connect["连接与挂载"]
  Routes --> Settings["设置"]
  Routes --> Plugins["插件"]
  Lib --> Save
  Lib --> Browse["library · 浏览位置、清单、整理操作"]
  Lib --> Sources["sources · 选择来源、配置、登录"]
  Sources --> Setup
  Plugins --> Setup
  Settings --> Rules["library · 更新规则与进度"]
  Lib --> Rules
  Connect --> Devices["devices · 连接、挂载、桌面设置"]
  Settings --> Devices
  Browse --> API["api.ts · 管理 HTTP"]
  Save --> API
  Setup --> API
  Devices --> API
  Rules --> API
  Sources --> API
```

- [shell.tsx](../../src/web/shell.tsx) 负责登录、页面切换和离开时的保存。[components](../../src/web/components) 只放通用框架、语言和反馈。桌面侧栏可拖动调宽、收起，手机使用同一导航抽屉。
- [pages](../../src/web/pages) 组装页面并按需加载。功能模块不反向导入页面。目录树变更与历史记录独立于组件、HTTP 和查询缓存，这些边界由 [dependency-cruiser](../../.dependency-cruiser.cjs) 检查。
- [plugins](../../src/web/plugins) 将随包、上传和下载接到同一安装流程。桌面宿主依据发行清单核对 ZIP 的摘要、插件标识与版本。Worker 使用上传或下载。后台变更由一个观察者跟踪，通过当前标签页的操作 ID 恢复进度。只有从添加来源发起的安装会自动接着填表。
- [sources](../../src/web/sources) 根据插件 Schema 生成表单。先选来源，保存后按插件能力进入登录或浏览。显示名称、音质和登录方式属于各个实例。来源登录步骤由插件提供。
- [devices](../../src/web/devices) 按实际连接对象组织操作。WebDAV 地址、凭据、扫码导入与磁盘挂载放在连接页，管理页面的局域网访问和手机登录放在设置页。两类地址使用各自的端口和访问范围。Worker 隐藏本机操作。见[管理访问](management-access.md)。
- 设置页按任务分组。自动更新规则与来源侧栏共用表单和进度，切换页签时保留输入。显示文案在渲染时[翻译](i18n.md)，用户命名、配置值和文件身份保持原样。

## 浏览与整理

[音乐库](../../src/web/library) 用同一套操作处理树、列表、网格和整理栏。来源拖入播放器目录时新建引用，播放器条目之间拖动时移动已有节点。Pragmatic Drag and Drop 处理拖拽生命周期，落点校验、排序与历史由 MusicFS 处理。键盘、触屏和鼠标菜单共用相同命令。

| 位置 | 用户操作 | 状态归属 |
|---|---|---|
| 日常浏览 | 点箭头展开一层，点名称打开，按名称或歌曲资料搜索 | 浏览器历史记录位置。最近 40 个目录的筛选、勾选、页码与滚动位置保留在内存 |
| 侧栏与主列表 | 拖到文件夹中部移入，拖到边缘排序，也可用菜单或按钮指定位置 | 节点 ID 跟随移动和改名。筛选或排序时不按屏幕顺序重排 |
| 批量整理 | 左边找来源，右边选目标。窄屏在两栏间切换 | `use-workspace-location.ts` 单独管理两栏。打开播放器快捷入口时左栏定位回原账号，右栏保留目标 |
| 切换页面 | 暂时去看插件、连接或设置 | React Activity 保留浏览状态，隐藏时暂停页面副作用。保存会话留在外层，继续处理日常修改 |

```mermaid
flowchart LR
  Layout["GET /api/layout"] --> Auto{"nodes 为 null"}
  Auto -->|是| Defaults["读取自动目录副本"]
  Defaults -->|入口齐全| Draft["当前目录"]
  Defaults -->|来源尚未就绪| Browse["可单独浏览其他来源"]
  Auto -->|否| Draft
  Draft --> Daily["日常操作 · 800 ms 内合并"]
  Draft --> Batch["整理模式 · 独立撤销记录"]
  Batch -->|取消| Draft
  Batch -->|完成| Write["按修订号提交布局"]
  Daily --> Write
  Write -->|成功| Published["WebDAV 与挂载使用新布局"]
  Write -->|失败| Retry["保留草稿，重试或载入较新修订"]
```

自动布局取自 `GET /api/layout/default`，由核心统一处理名称、重名和稳定 ID。首次编辑才从自动布局转为自定义布局。撤销回 `null` 会重新跟随来源变化。某个账号不可用时，页面允许先浏览其他账号，保留上一次完整布局的撤销入口。

`layout-draft.ts` 处理纯树操作，`layout-history.ts` 记录最近 50 步。新建文件夹并添加多项算一步。整理期间的操作可逐步撤回，完成后整批算一次日常操作。取消恢复进入整理前的目录及历史。

`use-library-layout.ts` 串行提交同一会话的修改。自动保存期间仍可编辑，返回的修订号用于下一次提交。进入整理、连接播放器或退出前先提交待保存的日常修改。发生修订冲突时暂停写入，用户可载入新目录。历史和未提交的草稿仅在当前页面会话内保留。

## 清单与刷新

- 目录树、列表和快捷入口共享 TanStack Query 数据。来源根列表直接复用 `/roots`，子目录按实例、账号代际和目录引用复用。切换账号后丢弃旧代际的展开和选择状态。音乐库不逐首请求音频属性。
- 虚拟文件夹从当前布局列出子项。来源入口通过 `instanceId + sourceId` 跟随插件的当前根引用，单张歌单额外记录 `directoryRef`。改名和移动不改变来源身份。
- 管理清单从已有命名字段投影可选的 `track`。有资料时支持按歌曲或文件名查看，缺失时回退到文件名。歌曲只进内容列表，树只显示目录。
- 首次读取遇到 `503 refresh_pending` 时，界面跟踪同一持久任务。读进度与串行推进分开，完成后只让受影响的查询及等待该任务的调用方重新读取。取消后可重新读取，登录失效时按账号重新授权。浏览器查询新鲜期和后台的[来源缓存](cache-policy.md)各自管理。

## 验收

用 [Playwright 本地流程](../development-reference.md#wsl-中的-playwright-截图) 检查示例插件安装、实际拖拽、撤销与重做、整批提交、重载和窄屏浏览。改动跨账号导航时再检查两个来源、切换目标和旧查询失效。改动连接页时分别检查桌面和 Worker。
