# 桌面 WebDAV 共享读取缓存

桌面 `src/hosts/desktop/read-cache.ts` 复用随包 rclone 的服务端 VFS，缓存直接 DAV 客户端已读取的最终表示片段。对外协议仍由 MusicFS DAV 负责，Worker 沿用来源流；无需新增插件 API、字节存储依赖或自制分块引擎。实测范围与版本见[验证记录](https://github.com/shengyusi-SYS/musicfs/blob/b637d4d19da97e3473942be9ad7925b740afd47a/docs/verification/shared-read-cache.md)。

## 所有权与调用

```mermaid
flowchart LR
  Direct[播放器 / 直接 WebDAV] --> DAV[对外 DAV 认证 条件 Range]
  DAV --> Shared[桌面 read-cache Adapter]
  Shared -->|缓存命中前后核对| Current[sources.current 来源代际]
  Shared --> VFS[rclone 服务端 VFS 稀疏片段]
  VFS -->|缺失范围| KeyDAV[内部 DAV：不可变键路径]
  KeyDAV --> Key[定位与来源代际核对]
  App[App 本机挂载 VFS] -->|绕过共享落盘| PathDAV[内部 DAV：普通路径]
  Key --> Admission[读取准入与失败冷却]
  PathDAV --> Admission
  Admission --> Library[原 library FileView]
  Library -->|持久任务写入| Store[桌面持久化接线]
  Store -->|写入成功后唤醒| Runner[桌面后台队列]
  Runner -->|续步并发布目录| Library
  Library --> Plugin[来源插件 可选补标签与取源]
```

目录、HEAD、ETag、条件请求和错误映射仍走原文件视图与协议层，只包装 `open`。缓存保存最终表示字节，不保存临时 URL。服务端 VFS 本身无需 WinFsp/FUSE，系统驱动只用于本机磁盘挂载。

内部 DAV 是独立回环监听器，不经过对外管理服务的响应中间件。桌面宿主在持久任务及周期策略写入成功后统一唤醒执行器，不再按 HTTP 路径或响应头决定是否运行任务。公开 DAV、内部挂载、文件属性准备和管理操作共用这条持久化接线；协议层仅返回 `503 / Retry-After` 等读取结果。任务使用后台自身的生命周期，不依赖当前目录请求或 Web 页面继续打开。

内部键由实例/代际、插件身份/修订/代际、文件引用和最终 `contentId/size/mediaType` 组成。不以路径、大小或 mtime 单独判断表示；相同路径和大小的新内容身份进入新键。键不可变，内部固定 mtime 只服务该键，外部 mtime/ETag 保持原值。命中前后沿原 `current` 核对来源有效性，无需仅为验证缓存重新解析 CDN URL。

内部定位使用有界 LRU 与活动读取引用，文件视图在打开前重新登记；不持久化第二套目录。共享读取组拥有取消信号，只有仍有消费者的键允许打开来源；最后一个消费者离开即中止该组取源。新键只失效所属固定桶的清单。App 内部直读保留原 `statMany`，不退化成逐首查属性。

## 失效与恢复

```mermaid
flowchart TD
  Read[内部缓存地址读取] --> Current{来源代际仍有效?}
  Current -->|否| Retire[移除定位，返回 404]
  Current -->|是| Open[核心打开文件]
  Open -->|stale_call| Recheck{重新核对来源代际}
  Recheck -->|已改变| Retire
  Recheck -->|仍有效| Retry[保留定位，返回临时失败]
  Retire -.->|客户端重新打开时| Fresh[重新获取公开文件，登记新键]
  Retry --> Again[后续请求可重试同一地址]
```

`stale_call` 也可能表示私有会话状态的并发提交冲突，不能仅凭错误码永久废弃文件。只有来源代际核对失败才退役不可变地址；公开路径仍遵循原 DAV 错误合同。退役不强制删除正在消费的磁盘片段，也不保证客户端自动重新打开公开路径。

## 设置与容量

默认容量、期限和各层区别统一在[缓存策略](cache-policy.md)维护。共享层与每挂载缓存独立管理、合计磁盘预算；App 本机挂载同一次读取不再写共享层。原生上限为软上限，统计可能滞后，容量须能容纳常用扫描工作集。

共享 VFS 使用 full 稀疏缓存：128KiB 内存缓冲、1MiB 起步递增、额外 ReadAhead 为零、关闭句柄立即保存范围记录。`LowLevelRetries: 1` 缩减底层请求重试，但不控制 rclone VFS 自身的下载器重试循环；后者由活动读取门禁和来源冷却限制实际取源。不开启额外整曲下载。

管理路由为 `/api/desktop/read-cache`：GET 查询，PUT 保存 `maxMiB/maxAgeHours`，DELETE 清理共享片段。容量零关闭新缓存但不删除旧片段，期限零关闭按时间淘汰。查询未运行的服务不启动 rclone 或扫描磁盘；清理只删除该固定 remote 的 `vfs/vfsMeta`，不删除资料、标签计划或挂载缓存。完整接口见[管理 API](../management-api.md)。

## 生命周期

流完成、取消或请求中止均释放活动读取；保留背压、实际范围和长度检查。内部取源失败立即通知同组消费者，回传原领域错误，不等待原生下载器耗尽重试。一个消费者取消不影响同组其他读取者。配置及清理同时检查公开读取和实际取源是否空闲。

`application/read-coordinator.ts` 包装来源 FileView，桌面直接 DAV 和本机挂载共用，每实例最多 4 条在途来源流、64 个排队请求；排队最多 15 秒，打开来源最多 30 秒，正常整曲传输没有这两个时限。`p-queue` 管排队，`read-stream.ts` 持有名额直到流完成或清理结束；取得响应头不会提前释放。取消排队与取消正在读取分别处理，避免原生工作尚未释放就补入更多请求。

临时错误只冷却相同最终文件表示；明确的平台限流冷却该来源代际。冷却默认 2 秒，来源给出的等待时间优先，状态用有界 LRU 保存。协调器不自行重试，也不把单曲网络失败扩散为整个音源不可用。Worker 不接入这套进程队列或桌面磁盘缓存。

```mermaid
flowchart LR
  Demand[公开读取者] --> Group[同键活动读取组]
  Group --> Native[原生 VFS 合并和缓存]
  Native --> Gate{仍有读取者?}
  Gate -->|是| Queue[来源准入 / 冷却]
  Gate -->|否| Stop[404，不再取源]
  Queue --> Stream[打开并持有流名额]
  Stream -->|失败| Group
  Demand -->|最后一个取消| Abort[取消组内取源]
  Abort --> Stream
```

App 挂载由 rclone 持有系统文件句柄，MusicFS 看不到每个 OS 读取者的取消；该入口共用准入和冷却，但不套用直接 DAV 的消费者计数。原生内部等待可能继续存在，不能将“已停止平台 IO”写成“所有原生任务立即消失”。

容量为零只关闭字节缓存，仍从`open`准备阶段跟踪在途读取，直至流完成、失败或取消后释放。退出/清理门禁在两种模式下相同；关闭缓存不计算缓存键、不启动rclone，复用同一流生命周期处理。

挂载和共享服务复用同一受管理 RC 进程，由装配层拥有进程关闭权。退出准备先拒绝新增直接读取，再正常卸载、停止共享服务、关闭 RC；卸载失败恢复接收。未曾启用共享服务的关闭不创建或删除 remote；异常遗留服务仅核对并停止本模块拥有的 remote，不引入自动重启框架。

## 能力边界

首次资料准备、新范围、版本变化和淘汰后仍可能取源。开放 GET 的取消时机、预读及区段对齐可使再次打开取得不同范围，不能承诺任意第二次打开零网络。HTTP 源排队、读取器消费和 VFS 实存是不同计数；已缓存一段不代表整曲已保存。

不将单曲回环或 VM 结果外推为真实全库 GUI 耗时，也不将桌面磁盘收益外推为免费 Worker 成本。候选比较及重开条件见[缓存决定](https://github.com/shengyusi-SYS/musicfs/blob/b637d4d19da97e3473942be9ad7925b740afd47a/docs/planning/cache-optimization.md)。
