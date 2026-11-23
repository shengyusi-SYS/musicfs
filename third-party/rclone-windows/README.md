# Windows rclone

Windows x64 发行物使用 `v1.75.2-musicfs.1`（上游 [rclone v1.75.2](https://github.com/rclone/rclone/tree/be8d6044eacb843b74d335db0c5fbe09222031fe) 加本目录的 `notify.patch`）。构建检查上游源码 SHA-256，应用补丁，保留上游 MIT 正文和 README，并记录源码、补丁、Go 版本及结果摘要。Linux 和 macOS 仍使用官方归档，WinFsp 驱动不变。

构建 Windows 目标需要 Go 1.26.0、Git 和 tar；运行不需要 Go。可用 `MUSICFS_RCLONE_SOURCE` 指向已下载的固定源码归档，校验仍然生效。`noselfupdate` 防止产品管理的二进制被上游自更新覆盖。

补丁为现有 `cmount` 增加经 RC 提交的文件/目录名称通知。MusicFS 仅向自己的本地 WebDAV 挂载提交实际名称差异；它先使受影响的 VFS 目录缓存失效。WinFsp 在挂载根目录的原生打开回调中接收通知，避免从任意 Go 协程直接使用可能已经在卸载的原生句柄。传统监听器无需知道 RC 或 WebDAV。MusicFS 的 WebDAV 使用区分大小写的挂载；不保证此补丁让其他后端或大小写模式获得同样的通知行为。
