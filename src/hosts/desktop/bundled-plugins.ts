import { basename, dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { PluginInspection } from '../../contracts/management';
import { ExtensionError, isPackagePath } from '../../core/extensions';
import { DEFAULT_PACKAGE_LIMITS, inspectPackage } from '../../infrastructure/archives';
import { sha256 } from '../../infrastructure/sha256';

const entry = z.object({
  id: z.string().refine(value => !value.includes('/') && isPackagePath(value)),
  version: z.string(),
  revision: z.hash('sha256')
});
const release = z.object({ identity: z.object({ plugins: z.array(entry) }) });

/** Release ZIPs sit alongside the program, outside both the WebUI and the installed revisions. */
export function bundledPlugins(resources: string) {
  const parent = dirname(resources);
  const root = basename(parent) === 'Contents' && dirname(parent).endsWith('.app') ? dirname(dirname(parent)) : parent;
  const previews = new Map<string, PluginInspection>();

  async function entries() {
    try {
      const parsed = release.safeParse(JSON.parse(await readFile(join(root, 'release.json'), 'utf8')));
      return parsed.success ? parsed.data.identity.plugins : [];
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function load(item: z.infer<typeof entry>, signal: AbortSignal) {
    signal.throwIfAborted();
    const file = Bun.file(join(root, 'plugins', item.id + '.zip'));
    if (!await file.exists() || file.size > DEFAULT_PACKAGE_LIMITS.compressedBytes) return;
    const archive = new Uint8Array(await file.arrayBuffer());
    if (sha256(archive) !== item.revision) return;
    // Recheck the bytes at install time, but don't unpack unchanged archives on each visit.
    let preview = previews.get(item.revision);
    if (!preview) {
      try { preview = await inspectPackage(archive, 'desktop', signal); }
      catch (error) { if (error instanceof ExtensionError) return; throw error; }
      previews.set(item.revision, preview);
    }
    if (preview.manifest.id === item.id && preview.manifest.version === item.version) return { preview, archive };
  }

  return {
    async list(signal: AbortSignal) {
      const items: PluginInspection[] = [];
      for (const item of await entries()) {
        const bundle = await load(item, signal);
        if (bundle) items.push(bundle.preview);
      }
      return items;
    },
    async read(revision: string, signal: AbortSignal) {
      const item = (await entries()).find(value => value.revision === revision);
      return item ? (await load(item, signal))?.archive : undefined;
    }
  };
}
