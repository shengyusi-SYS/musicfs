# 为歌曲来源接入音乐文件服务

[English](en/music-plugin.md) · [从最小示例开始](plugin-authoring.md)

原文件已有完整标签时，直接沿用示例的 `stat`、`open`。如果平台把歌曲、封面和歌词分开返回，可以把它们交给宿主，播放器读取时就能得到带标签的音频。插件也能自带其他处理方式。

宿主音乐文件服务从 0.1.13 起可用。使用下方逐字歌词示例时，在 `manifest.json` 声明 `"apiRange": ">=0.1.14 <0.2.0"`。以下片段分别放在插件配置、构建脚本和入口中。完整类型见 [AudioAdapter 和 AudioFiles](../packages/plugin-api/src/index.ts)。

## 1. 用同一份配置生成表单和校验器

```ts
import { musicSettings } from '@musicfs/plugin-api/music';

export const settings = musicSettings({
  label: 'My music',
  qualities: ['lossless', 'normal'],
  labels: { lossless: 'FLAC', normal: 'MP3' },
  defaultQuality: 'normal'
});
```

在作者包的构建脚本中调用 `await buildPlugin(directory, destination, { schema: settings.schema })`，清单的 `files` 保留 `config.schema.json`。脚本会生成 Ajv 校验器并将同一份 Schema 写入 ZIP。保留示例中复制依赖许可的步骤。

入口导入 `validate`（`./generated-config.mjs`）和 `settings`，在 `SourcePlugin` 中展开 `...settings.plugin(validate, translations)`。它提供配置校验、通用翻译、命名字段、统计和重新获取资料入口。额外字段放在 `properties`，例如登录渠道。每个来源实例单独选音质和资料保留天数。仅调整保留天数会保留现有目录和会话。

## 2. 告诉宿主如何读取源文件和音乐资料

```ts
import type { AudioAdapter, AudioLyrics, Context } from '@musicfs/plugin-api';
import { audioFiles, basicTags } from '@musicfs/plugin-api/music';

function files(ctx: Context, read: AudioAdapter['read'], loadLyrics: (id: string) => Promise<AudioLyrics>) {
  return audioFiles(ctx, {
    read,
    async tags(facts, assets) {
      const song = facts as { id: string; title: string; artist: string; coverUrl?: string };
      const tags = basicTags({ title: song.title, artists: [song.artist] });
      const extras = await assets.artworkAndLyrics({
        ...(song.coverUrl && { cover: { key: song.coverUrl, url: song.coverUrl } }),
        lyrics: { key: song.id, load: () => loadLyrics(song.id) }
      });
      return { ...tags, ...extras };
    }
  });
}
```

一个来源调用共用一个服务对象。实现以下回调时使用本次调用的 `ctx.fetch` 和取消信号。

| 插件提供 | 宿主完成 |
|---|---|
| `read(source, sourceInfo)` 返回读取原音频闭区间的函数 | 只读必要的文件结构，按最终文件的 Range 拼接标签和原音频 |
| `tags(facts, assets)` 返回歌名、歌手、专辑等，按需调用 `assets.get(key, load)` 取得专辑资料 | 合并同一份资料的请求，让生成的文件索引随依赖到期 |
| `assets.artworkAndLyrics({ cover: { key, url }, lyrics: { key, load } })`，两项均可省略 | 获取 JPEG 或 PNG，保留歌词时间轴、译文和罗马音 |
| 按需模式另提供 `describe(source)`，从稳定引用还原原始大小、格式与内容身份 | 支持先列目录，在首次打开时固定文件内容 |

资料默认保留 365 天，0 表示长期保留。确实缺失的资料用 `null` 或空对象表示，最多保留 30 天。临时错误或限流应抛出失败，避免把故障记成长期缺失。

### 传入歌词

`loadLyrics` 返回来源提供的原文、译文和罗马音（`romanization`），可以是普通文本或 LRC。保留逐行版。有逐字版时，另传 `wordTimed`。它接受可读的增强 LRC（`elrc`）、YRC 或 QRC。若逐字版有单独时间轴的译文或罗马音，放在 `wordTimed.translation` 和 `wordTimed.romanization`。

```ts
const lyrics: AudioLyrics = {
  original: '[00:01.20]One day',
  translation: '[00:01.20]有一天',
  wordTimed: { format: 'elrc', original: '[00:01.200]<00:01.200>One <00:01.700>day<00:02.100>' }
};
```

宿主按时间匹配译文，缺行不顺延。MP3 用 `USLT` 保存双语正文，用 `SYLT` 保存逐字同步。FLAC、M4A、APE 在主歌词中使用增强 LRC。若逐行版的正文或译文更完整，优先写入双语逐行版，逐字版另存为 `SYNCEDLYRICS`。播放器负责选择语言、排版和高亮。

## 3. 按歌曲分页

`settings.select(config, tracks, lookup)` 可选用。它去重后每轮调用一次 `locate`，由插件按平台支持的方式批量请求，按输入顺序返回实际版本，已确认不可用的项返回 `null`。用 `key` 标识歌曲，`qualityOf` 和 `identityOf` 标识实际音质和文件。默认按声明顺序降级，同级编码可通过 `lowerQualities` 指定回退范围。重复出现的歌曲仍按原位置列出。

```ts
import { musicPage, type MusicRow } from '@musicfs/plugin-api/music';
import type { AudioFiles, Context } from '@musicfs/plugin-api';

async function listBatch(ctx: Context, audio: AudioFiles, rows: MusicRow[]) {
  const page = musicPage(ctx, audio);
  await page.append(rows);
  return page.result();
}
```

每行表示歌单中一次出现，`files` 包含这首歌的所有实际版本。每个文件提供 `entryId`、`name` 和 `track: { source, sourceInfo, format, facts }`。把稳定媒体引用放入 `source`，临时地址仅供当次 `reader` 使用。按 `consumed` 推进游标，确保隐藏歌曲和多音质文件都能正确续页。跨批次追加时，`append` 返回 `false` 就结束本页。

| 追加方式 | 使用条件 |
|---|---|
| `append(rows)` | 先生成精确文件，支持 MP3、FLAC、M4A、APE |
| `append(rows, true)` | 先列目录，单文件查询或批量准备时确定大小 |
| `append(rows, { id, modifiedAt })` | 在一次扫描中复用同一代次和 ISO 时间。MP3、FLAC、M4A 可固定预留 1 MiB，首次打开再生成标签。APE 或缺少原子缓存时使用延迟准备 |

`ctx.fileInfo === 'required'` 时工具自动准备精确文件。常规读取直接委托给 `audio.stat(fileRef)` 和 `audio.open(fileRef, request)`。两者返回 `undefined` 时由插件处理自己的原始引用。

## 4. 处理会话和测试

[`sourceRunner`](../packages/plugin-api/src/source.ts) 可以为每次调用创建一个带 `state` 和 `changed` 的客户端，返回 `Outcome`。调用中令牌更新后，即使随后读取失败，新的私有状态也会一起返回。`rateLimited(message, response)` 保留服务端的等待时间。

离线测试只需模拟平台请求。作者包提供内存缓存和真实的宿主音频服务，能在本机检查目录大小、首次打开与拖动播放。以下代码放在作者包根目录的测试文件中。

```ts
import { memoryCache } from '@musicfs/plugin-api/testing';
import { createAudioFiles } from './testing/audio.mjs';

const services = { cache: memoryCache(), audio: createAudioFiles };
```

把 `...services` 展开到测试用的 `Context` 中。同一个实例连续列目录和打开文件时复用这份缓存。测试模块无需放入插件 ZIP。
