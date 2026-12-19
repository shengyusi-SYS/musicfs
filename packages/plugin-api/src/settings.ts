import type { Configuration, Context, Json, JsonObject, Outcome, SourcePlugin } from './index';
import { selectQualities, type AudioPolicy, type QualityLookup } from './qualities';

const record = (value: Json): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);
export const defaultMetadataDays = 365;

type MusicSettings<Q extends string> = {
  label: string;
  qualities: readonly Q[];
  labels: Record<Q, string>;
  defaultQuality: Q;
  /** Default order is highest to lowest. Override when two encodings are peers. */
  lowerQualities?: (quality: Q) => readonly Q[];
  fallbackDescription?: string;
  /** Older schemas sometimes used a separate quality field for single mode. */
  separateSingleQuality?: boolean;
  properties?: Record<string, JsonObject>;
  legacyMetadataDays?: number;
};

type Validator = ((value: unknown) => boolean) & { errors?: { instancePath: string; message?: string }[] | null };
const retention = '封面、歌词等资料的保留天数，0 表示长期保留。修改后用于新获取的资料，缺失结果最多保留 30 天。需要更新时可在目录菜单重新获取。';
const modeDescription = '单版本每首保留一个文件，多版本按所选音质分别显示。可用音质取决于当前账号，仅导出完整歌曲。';
const naming = { fields: { title: '歌名', artist: '歌手', album: '专辑', albumArtist: '专辑艺术家', track: '专辑曲号',
  disc: '碟号', index: '目录序号', quality: '音质', id: '来源歌曲编号' } };
const statistics = { tracks: '曲目', files: '导出文件', hiddenTracks: '未导出曲目', missingVersions: '缺失目标版本',
  fallbackVersions: '回退目标', deduplicatedVersions: '合并重复版本' };

const english: Record<string, string> = {
  '音质查询结果不完整。': 'The response is missing quality results.',
  '目录序号': 'Directory index', '专辑曲号': 'Album track', '碟号': 'Disc', '目录名称': 'Folder name',
  '曲目': 'Tracks', '歌名': 'Title', '歌手': 'Artist', '专辑': 'Album', '专辑艺术家': 'Album artist', '音质': 'Quality',
  '来源歌曲编号': 'Source track ID', '导出文件': 'Exported files', '未导出曲目': 'Tracks not exported',
  '缺失目标版本': 'Unavailable target versions', '回退目标': 'Quality fallbacks', '合并重复版本': 'Duplicate versions merged',
  '音乐资料缓存天数': 'Metadata cache days', '音频版本': 'Audio versions', '导出模式': 'Export mode',
  '单版本': 'Single version', '多版本': 'Multiple versions', '目标音质': 'Target quality',
  '单版本目标音质': 'Single version quality', '多版本目标音质': 'Multiple version qualities',
  '目标音质缺失': 'When target quality is missing', '隐藏缺失版本': 'Hide unavailable versions',
  '自动回退到较低音质': 'Fall back to a lower quality', '不支持此配置版本。': 'Unsupported configuration version.',
  '配置无效': 'Invalid configuration', '请检查音乐来源配置。': 'Check the music source settings.',
  '音乐资料缓存天数必须是非负整数，0 表示长期保留。': 'Metadata cache days must be a nonnegative integer. 0 keeps data indefinitely.',
  [retention]: 'Days to keep covers, lyrics and other metadata. Use 0 to keep them indefinitely. Changes apply to new data. Missing results expire within 30 days. Use the folder menu to refresh.',
  [modeDescription]: 'Choose one file per song or one per selected quality. Available qualities depend on your account. Only full songs are exported.',
  '当前宿主不支持音乐资料缓存和标签处理。': 'This host does not support metadata caching and audio tags.',
  '封面请求过于频繁，请稍后重试。': 'Artwork requests are rate limited. Try again later.',
  '封面格式需要为 JPEG 或 PNG。': 'Artwork must be JPEG or PNG.',
  '暂时无法读取专辑封面。': 'Album artwork is temporarily unavailable.',
  '无效的音乐文件引用。': 'Invalid audio file reference.',
  '封面缓存已丢失，请刷新目录。': 'Cached artwork is missing. Refresh the folder.',
  '文件资料已丢失，请刷新目录。': 'File metadata is missing. Refresh the folder.',
  '歌曲资料已丢失，请刷新目录。': 'Track metadata is missing. Refresh the folder.',
  '按需文件需要来源提供音频格式和大小。': 'Lazy audio files need a source format and byte length.',
  '歌曲资料超过预留空间，请刷新目录后重新打开。': 'Metadata exceeds the reserved space. Refresh the folder and reopen the file.',
  '文件版本已变化，请刷新目录后重新打开。': 'The file changed. Refresh the folder and reopen the file.'
};

/** One declaration drives the form, build-time validator, defaults and content identity. */
export function musicSettings<const Q extends string>(options: MusicSettings<Q>) {
  const { label, defaultQuality, qualities, labels, separateSingleQuality: separate, properties = {} } = options;
  const choices = qualities.map(quality => ({ const: quality, title: labels[quality] }));
  const initial = (): AudioPolicy<Q> => ({ mode: 'single', qualities: [defaultQuality], missingQuality: 'hide' });
  const defaults = Object.fromEntries(Object.entries(properties).flatMap(([key, spec]) => spec.default === undefined ? [] : [[key, spec.default]]));
  const schema: JsonObject = {
    $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', additionalProperties: false,
    properties: {
      label: { type: 'string', title: '目录名称', minLength: 1, maxLength: 80, default: label },
      metadataCacheDays: { type: 'integer', title: '音乐资料缓存天数', minimum: 0, default: defaultMetadataDays, description: retention },
      ...properties,
      ...(separate ? { quality: { type: 'string', title: '单版本目标音质', default: defaultQuality, oneOf: choices } } : {}),
      audio: {
        type: 'object', title: '音频版本', additionalProperties: false, description: modeDescription,
        default: initial(), required: ['mode', 'qualities', 'missingQuality'],
        properties: {
          mode: { type: 'string', title: '导出模式', default: 'single', oneOf: [
            { const: 'single', title: '单版本' }, { const: 'multiple', title: '多版本' }] },
          qualities: { type: 'array', title: separate ? '多版本目标音质' : '目标音质', minItems: 1, maxItems: qualities.length,
            uniqueItems: true, default: [defaultQuality], items: { type: 'string', oneOf: choices } },
          missingQuality: { type: 'string', title: '目标音质缺失',
            ...(options.fallbackDescription ? { description: options.fallbackDescription } : {}),
            default: 'hide', oneOf: [{ const: 'hide', title: '隐藏缺失版本' }, { const: 'fallback', title: '自动回退到较低音质' }] }
        },
        ...(!separate ? { allOf: [{ if: { properties: { mode: { const: 'single' } } },
          then: { properties: { qualities: { type: 'array', maxItems: 1 } } } }] } : {})
      }
    }
  };

  function normalize(config: Json): Json {
    if (!record(config)) return config;
    const { audio = {}, metadataCacheDays, ...rest } = config;
    return { label, ...structuredClone(defaults), ...(separate ? { quality: defaultQuality } : {}), ...rest,
      ...(metadataCacheDays === undefined || metadataCacheDays === defaultMetadataDays ? {} : { metadataCacheDays }),
      audio: record(audio) ? { ...initial(), ...audio } : audio };
  }
  function policy(config: Json): AudioPolicy<Q> {
    const value = record(config) ? config : {};
    const audio = value.audio as Partial<AudioPolicy<Q>> | undefined;
    const mode = audio?.mode ?? 'single';
    return { mode, qualities: separate && mode === 'single' ? [(value.quality ?? defaultQuality) as Q] : audio?.qualities ?? [defaultQuality],
      missingQuality: audio?.missingQuality ?? 'hide' };
  }
  function contentConfiguration(config: Json): Json {
    const value = normalize(config);
    if (record(value)) delete value.metadataCacheDays;
    return value;
  }
  function migrateConfig(input: { fromVersion: number; config: Json }): Json {
    if (input.fromVersion !== 1) throw new Error('不支持此配置版本。');
    const value = normalize(input.config);
    if (record(value) && value.metadataCacheDays === options.legacyMetadataDays) delete value.metadataCacheDays;
    return value;
  }
  function plugin(validate: Validator, translations: Configuration['translations'] = {},
    initialize?: (ctx: Context, config: Json) => Promise<Outcome<Json>>) {
    const configuration: Configuration = { schema, translations: { ...translations, en: { ...english, ...translations.en } },
      ui: { order: ['label', ...Object.keys(properties), ...(separate ? ['quality'] : []), 'audio', 'metadataCacheDays'] } };
    return {
      naming, statistics, metadataRefresh: true, configuration, contentConfiguration,
      ...(options.legacyMetadataDays === undefined ? {} : { migrateConfig }),
      async validateConfig(ctx, candidate) {
        const config = normalize(candidate);
        if (!validate(config)) return { ok: false, error: { kind: 'invalid_config', message: '请检查音乐来源配置。',
          fields: (validate.errors ?? []).map(error => ({ path: error.instancePath, message: error.message ?? '配置无效' })) } };
        return initialize ? initialize(ctx, config) : { ok: true, value: config };
      }
    } satisfies Partial<SourcePlugin>;
  }

  const lowerQualities = options.lowerQualities ?? ((quality: Q) => qualities.slice(qualities.indexOf(quality) + 1));
  function select<T, V>(config: Json, tracks: T[], lookup: QualityLookup<T, Q, V>) {
    const selection = policy(config);
    const targets = qualities.filter(quality => selection.qualities.includes(quality));
    return selectQualities(tracks, targets, lowerQualities, selection.missingQuality === 'fallback', lookup);
  }
  function pageSize(config: Json, maxFiles: number) {
    return Math.max(1, Math.floor(maxFiles / policy(config).qualities.length));
  }
  return { schema, policy, plugin, select, lowerQualities, pageSize };
}
