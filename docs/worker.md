# 部署与升级 Cloudflare Worker

[English](en/worker.md)

Worker 版通过 HTTPS 提供同一套音乐库、管理页面和 WebDAV。可以直接在浏览器部署，也可以使用发行附件中的 Worker 包。

## 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/shengyusi-SYS/musicfs)

1. 连接 GitHub 和 Cloudflare，创建自己的仓库副本、Worker 和 D1 数据库。
2. 自行设置并保存 `ADMIN_TOKEN`（管理令牌）、`DAV_USERNAME`、`DAV_PASSWORD`（播放器账号密码）。在 Cloudflare [创建 API Token](https://dash.cloudflare.com/profile/api-tokens/)，选择 **Account → Workers Scripts → Edit** 权限和当前账号，将生成的 Token 填入 `CF_API_TOKEN`，用于安装、更新和移除插件。
3. 根目录保持 `/`，构建命令保留 `bun run build`，部署命令保留 `bun run deploy`。关闭「启用预览构建」；默认的 `npx wrangler preview` 不经过 MusicFS 的模块组装和数据库迁移流程。部署完成后按下方[访问与凭据](#访问与凭据)打开管理页。

**两个 API 令牌分别做什么？** `CF_API_TOKEN` 保存在 Worker 中，让 MusicFS 在安装、更新或移除插件时发布插件代码；它不是 MusicFS 登录密码，也不是音乐平台令牌。页面「高级设置 → API 令牌」则供 Cloudflare 构建系统部署项目、执行 D1 迁移。选择为本次项目创建的构建令牌，不要直接沿用其他项目的令牌；它不会自动填入 `CF_API_TOKEN`。

**为什么用 Bun？** Bun 只负责云端构建和部署脚本，运行后的服务使用 Cloudflare Workers。构建环境原生支持 Bun，仓库通过 `packageManager` 固定版本，不需要在自己电脑安装。[Cloudflare 构建环境](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)

账号 ID 和 Worker 名称由部署工具填写，数据库迁移自动执行。首次部署会替换目标 Worker 的占位代码；已有 MusicFS 安装则保留插件升级。来源平台的扫码登录仍在 MusicFS 中完成。官方流程见 [Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/)。

之后更新自己的仓库，沿用同一部署命令即可保留 D1、凭据和云端已安装插件，替换核心与页面。更新前先等管理页中的插件安装或移除完成。源码部署也可用 `bun run deploy --dry-run` 只组装并检查部署文件。

## 网页更新版本

在 Cloudflare 关联的 GitHub 仓库中打开 **Actions → 更新 MusicFS / Update MusicFS → Run workflow**，保留 `latest` 即可更新到最新正式版，也可填写 `v0.1.1` 这样的发行版本。使用仓库默认分支运行。

1. 等检查完成，在运行摘要点击「确认更新 / Review and merge」。
2. 查看版本说明，点击 **Merge pull request → Confirm merge**。
3. 到 **Cloudflare → 你的 Worker → Deployments** 查看部署结果；成功后重新打开 MusicFS。合并完成与部署完成是两个步骤。

已是目标版本或更新版本时不会创建更新请求。默认不降级、不追踪开发分支；预发布版只有填写对应发行版本才会使用。重复运行会更新同一个待合并请求。

更新会替换应用源码并删除已移除的源码文件，同时保留 Worker 名称、账号、数据库 ID、自定义域名、变量和用户部署设置；新版入口、模块规则和迁移路径随程序升级。D1 数据、Worker Secrets 和已安装插件由现有部署流程保留。工作流文件与本地环境文件不参与覆盖。自己改过程序源码时，可在合并前查看差异。

### 旧部署首次接入

只需在自己的部署仓库添加一个文件，无需重新部署资源或创建 Token：

1. 打开官方的 [更新工作流文件](https://github.com/shengyusi-SYS/musicfs/blob/main/.github/workflows/update-musicfs.yml)，点击 **Copy raw file** 复制全部内容。
2. 打开 Cloudflare 关联的 GitHub 仓库，选择 **Add file → Create new file**，文件名填写 `.github/workflows/update-musicfs.yml`，粘贴并提交到默认分支。已有同名文件时直接编辑替换。
3. 在 **Settings → Actions → General → Workflow permissions** 勾选 **Allow GitHub Actions to create and approve pull requests**，保存。组织仓库若不允许修改此项，需要组织管理员开启。新部署也只需开启一次此选项。
4. 返回 **Actions**，按上面的步骤运行。此方式从目标发行版本取得更新工具，旧仓库不需要已有更新脚本；支持从 `0.1.1` 及之后的发行版本获取更新。

首次提交工作流可能触发 Cloudflare 对旧代码的构建；无需重复创建 Worker，继续运行更新按钮即可。Cloudflare 的「预览构建」保持关闭，让更新请求只做本地构建检查，合并后才部署。

### 更新失败时

- **更新检查失败：** 当前服务不受影响；在 Actions 中查看失败步骤，修正后重新运行。提示无法创建 Pull Request 时检查上述权限设置。
- **合并后部署失败：** 在 Cloudflare 构建日志中定位原因，修正后重试该构建；不要删除数据库或重新走一键部署。数据库迁移可能已经执行，不应把失败理解为所有变更均已回滚。
- **没有自动构建：** 在 Cloudflare 的 **Settings → Builds** 确认关联的是本仓库默认分支、生产分支自动部署已开启。

<a id="首次部署"></a>

## 用发行包部署

准备 Cloudflare 账号、Bun 和 Wrangler。解压 Worker 发行包；从源码生成发行目录可运行 `bun run build` 和 `bun run build:worker`。

在解压的 Worker 目录中执行：

```sh
bunx wrangler@4.119.0 login
bunx wrangler@4.119.0 d1 create musicfs
```

编辑 `wrangler.jsonc`：填写数据库的 `database_id` 和账号的 `CF_ACCOUNT_ID`；`CF_WORKER_NAME` 与配置顶层 `name` 保持相同。保留随包的模块规则、ASSETS、兼容设置和迁移目录。

准备一个位于发行目录之外的 JSON 文件：

```json
{
  "ADMIN_TOKEN": "your-management-token",
  "DAV_USERNAME": "musicfs",
  "DAV_PASSWORD": "your-reader-password",
  "CF_API_TOKEN": "your-worker-publishing-token"
}
```

前三项分别用于首次进入管理页及播放器读取。`CF_API_TOKEN` 用于 Worker 在管理页安装、更新或移除插件时发布代码；[创建 API Token](https://dash.cloudflare.com/profile/api-tokens/) 时选择 **Account → Workers Scripts → Edit** 权限和目标账号。Wrangler 登录用于本机部署，不能替代云端运行时的发布凭据。

应用包内全部迁移，再部署：

```sh
bunx wrangler@4.119.0 d1 migrations apply musicfs --remote
bunx wrangler@4.119.0 deploy --secrets-file /absolute/path/to/musicfs-secrets.json
```

## 访问与凭据

部署完成后，打开部署结果中的 HTTPS 网址，也可从 Cloudflare 控制台选择这个 Worker，打开其 `workers.dev` 域名，例如 `https://musicfs.你的子域.workers.dev/`。收藏这个地址即可再次访问；手机也直接打开它。

1. 首次打开，在「管理令牌」中输入部署时自行设置的 `ADMIN_TOKEN`，点击「连接」。没有项目统一的默认口令。
2. 在「设置 → 登录账号」按需设置用户名和密码。以后可以直接用账号密码登录，并勾选「记住登录」；`ADMIN_TOKEN` 仍可用于找回账号。
3. 在「音乐库」点「安装插件」，手动导入一个来源插件。
   - 一键部署时，选「下载链接」，将下方地址中的域名换成自己的 Worker 域名，粘贴后点「继续」。
     - 网易云音乐 `https://你的域名/plugin-packages/org.musicfs.netease.zip`
     - QQ 音乐 `https://你的域名/plugin-packages/org.musicfs.qq.zip`
   - 使用 Worker 发行包时，选「本地文件」，拖入包内 `plugin-packages/` 下的插件 ZIP。
4. 点「安装并添加来源」，选择音质，点「添加并登录」，按提示登录音乐平台。[浏览和整理音乐](user-guide.md#浏览和整理音乐)
5. 点击「连接播放器」，在「WebDAV 播放器」中选择「扫码导入」，或点「查看账号密码」复制地址、用户名和密码。播放器地址是同一域名下的 `/dav/`，例如 `https://musicfs.你的子域.workers.dev/dav/`。

云端通过同一 HTTPS 域名的不同路径提供管理与 WebDAV，分别校验凭据；无需桌面版的局域网开关或本地端口设置。

| 凭据 | 用于哪里 | 设置与修改 |
|---|---|---|
| `ADMIN_TOKEN` | 管理页首次进入、找回管理账号 | 部署时自行设置，保存到自己的密码管理器；在 Cloudflare Worker 的 Secrets 中修改 |
| 管理用户名、密码 | 管理页日常登录 | 在「设置 → 登录账号」创建或修改，保存于 D1 |
| `DAV_USERNAME`、`DAV_PASSWORD` | 播放器、远程挂载读取音乐 | 部署时设置初始值；之后在「查看账号密码 → 修改账号密码」修改，已保存的值以 D1 为准 |
| `CF_API_TOKEN` | Worker 后台发布插件 | 在 Cloudflare 创建，在 Worker Secrets 中保存或替换；不填入管理登录页或播放器 |

部署表单中的口令保存在 Worker Secrets，不写进公开仓库。修改运行时凭据的位置是 **Workers & Pages → 你的 Worker → Settings → Variables and Secrets**，选择 Secret 类型并部署生效；构建环境变量是另一处设置。[Cloudflare Secrets 说明](https://developers.cloudflare.com/workers/configuration/secrets/)

### 忘记或更换凭据

- **忘记管理账号或密码：** 登录页展开「使用管理令牌」，输入 `ADMIN_TOKEN`，进入后在「设置 → 登录账号」重新设置。
- **忘记 `ADMIN_TOKEN`：** Cloudflare 不再显示已保存的 Secret 原文。在上述 Worker 设置中把 `ADMIN_TOKEN` 换成新值并部署，再用新令牌进入。更换令牌后浏览器需要重新登录，管理账号和音乐数据保留。
- **忘记播放器密码：** 登录管理页，在「WebDAV 播放器 → 查看账号密码」中查看或修改，并同步更新播放器。已在页面保存过的凭据不会被 Cloudflare 中的初始 `DAV_*` 值覆盖。

升级沿用现有 Secrets 和 D1，无需重新生成口令。音乐平台登录状态由对应插件保存，与以上凭据分开。

## 日常运行

- **插件安装：** 在管理页上传 ZIP 或填下载链接，等后台进度完成。使用者无需重新编译核心或重新运行 Wrangler。
- **更新内容：** 来源和目录复用持久任务，页面关闭或重开不会丢失进度。已有内容在更新期间继续可读。
- **关页后继续：** 默认每分钟 Cron 推进一步，优先处理插件变更，再处理目录工作；保持页面打开可持续推进。若不需要关页续跑，可将 `triggers.crons` 设为 `[]`，之后重开页面继续。
- **缓存与费用：** 音乐资料保存在 D1，音频正文按需流式读取；播放器或 OpenList 可自行缓存。请求量取决于刷新、扫描与实际播放，定时范围按自己需要设置。

两宿主共用插件和文件合同，Worker 按单次调用预算分页。免费计划的大目录与 CPU 范围见源码中的验收台账；付费账号已有部署记录不代表免费配额实测。

## 升级核心与 WebUI，保留云端插件

管理页安装后的云端插件可能不同于最初的本地包。升级使用同版本完整源码包中的组装工具，读取原 Worker 的精确插件模块，再替换核心和页面；原 D1、配置和 Secrets 继续使用。

在源码目录安装锁定依赖，等现有插件变更完成后执行。通过 `CF_API_TOKEN` 或 `CLOUDFLARE_API_TOKEN` 环境变量提供已有发布 Token：

```sh
bun run build:web
bun scripts/build-worker-upgrade.ts \
  --config /absolute/path/to/existing/wrangler.jsonc \
  --out /absolute/path/to/musicfs-upgrade
```

新目录与原配置目录分开。工具只准备文件，不自动部署。使用新目录中的全部迁移更新原数据库，然后部署：

```sh
bunx wrangler@4.119.0 d1 migrations apply musicfs --remote \
  --config /absolute/path/to/musicfs-upgrade/wrangler.jsonc
bunx wrangler@4.119.0 deploy \
  --config /absolute/path/to/musicfs-upgrade/wrangler.jsonc \
  --keep-vars --autoconfig=false
```

`--keep-vars` 保留现有变量，Secrets 继续保留。[Wrangler 部署选项](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)

升级期间完成这一组装和部署后，再继续管理页中的插件变更。打开新页面确认实例与目录仍在，并读取一个已有文件即可。

## 部署包中的文件

| 文件 | 用途 |
|---|---|
| `worker.mjs`、`core.mjs`、`registry.mjs` | 入口、共用核心、当前可执行插件注册表 |
| `plugins/<修订>/…` | 已预载的插件模块；安装激活仍通过管理页完成 |
| `plugin-packages/` | 构建时选入的原插件 ZIP，可用于管理页安装 |
| `bundle.json` | 精确模块、插件及源码身份 |
| `web/` | 共用管理页面 |
| `migrations/` | 按顺序应用的 D1 迁移 |
| `wrangler.jsonc` | Worker 名称、DB、ASSETS、Cron 与兼容设置 |

## 常见问题与备份

运行日志在 Cloudflare 的 Worker → Observability 查看。模板默认只记录应用警告、错误和未捕获异常，不为每次扫描或 Range 请求写调用日志；临时 debug 和链路字段见[IO 诊断](architecture/logging.md)。

| 现象 | 检查 |
|---|---|
| 安装显示未配置发布能力 | 核对 `CF_API_TOKEN`、账号和 Worker 名称 |
| 插件停在安装或迁移中 | 查看插件页进度；重新打开页面会继续原操作 |
| 新目录首次暂时不可用 | 在音乐库查看刷新或文件准备进度，完成后重试播放器 |
| 升级后提示数据库字段缺失 | 对同一 D1 应用新版包内的全部迁移 |

备份 D1：

```sh
bunx wrangler@4.119.0 d1 export musicfs --remote --output /absolute/path/to/musicfs-backup.sql
```

[D1 导出命令](https://developers.cloudflare.com/d1/wrangler-commands/#d1-export)

同时保存部署配置、Secrets 的自有副本和插件发布包。D1 保存实例与目录，插件可执行代码随 Worker 发布；二者一起保留才能恢复完整安装。核心开发和离线验证见[开发指南](development.md)。
