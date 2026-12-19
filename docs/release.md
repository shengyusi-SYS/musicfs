# 下载与升级

[English](en/release.md)

<!-- release-version -->
当前版本为 **0.1.4**。

## 选择下载

已发布附件统一在 [GitHub Releases](https://github.com/shengyusi-SYS/musicfs/releases)。按下表选择包名；从源码运行见[开发指南](development.md)。

| 你要做什么 | 包名 |
|---|---|
| 在 Linux 上使用 | `musicfs-0.1.4-linux-x64.zip` |
| 在 Windows 上使用 | `musicfs-0.1.4-windows-x64.zip` |
| 部署 Cloudflare Worker | `musicfs-0.1.4-worker.zip` |
| 编写自己的来源插件 | `musicfs-0.1.4-plugin-author-kit.zip` |
| 修改或构建 MusicFS | `musicfs-0.1.4-source.zip` |

Windows x64 和 Linux x64 使用同版源码构建。macOS 目前提供构建入口。

桌面包和 Worker 包只附带最小音频示例。其他来源请向插件作者获取 ZIP。各包内容和摘要见 `release-manifest.json`、`SHA256SUMS`。

推送版本标签后，GitHub Actions 构建并发布本体和最小示例。[维护者发行步骤](development.md#github-自动发行)

## 首次使用

完整解压桌面包，保留程序旁的 `resources/` 和 `plugins/`。Windows 打开 `MusicFS.exe`，Linux 运行 `musicfs`，按[使用指南](user-guide.md)添加来源和连接播放器。普通使用无需安装 Bun 或 Node。

Worker 部署从[部署指南](worker.md)开始。插件作者从[作者指南](plugin-authoring.md)开始。

## 升级已有安装

1. 从托盘或管理页正常退出 MusicFS。
2. 将新版解压到完整的新目录，运行其中的启动程序。
3. 使用过 `--data` 时继续指定同一数据目录。账号、目录和设置会保留。
4. 已安装的插件继续保留。要更新插件，在「插件」中导入作者发布的新 ZIP。提示接口版本过低时，先升级 MusicFS。

由旧共享端口版本升级时，旧地址优先保留给 WebDAV；管理页面从启动器重新打开。Worker 升级会保留原 D1 与精确插件模块，按[核心升级步骤](worker.md#升级核心与-webui保留云端插件)操作。

备份位置见[桌面指南](desktop.md#数据备份与常见问题)。版本变化与实测范围分别见[发行历史](release-history.md)和[验收台账](verification.md)。
