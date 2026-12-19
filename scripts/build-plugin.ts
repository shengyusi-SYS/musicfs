import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } from '@zip.js/zip.js/index-native.js';
import type { PluginManifest } from '@musicfs/plugin-api';
import Ajv from 'ajv';
import standalone from 'ajv/dist/standalone/index.js';
import type { BunPlugin } from 'bun';

// Compile at build time so Workers can validate without runtime code generation.
export async function compileConfiguration(directory: string, schema: object) {
  const ajv = new Ajv({ allErrors: true, code: { source: true, esm: true } });
  await Bun.write(join(directory, 'generated-config.mjs'), standalone(ajv, ajv.compile(schema)));
}

/** Author tooling: bundle a plugin closure and package only its explicitly declared files. */
export async function buildPlugin(directory: string, destination: string, options: { schema?: object; define?: Record<string, string>; external?: string[]; plugins?: BunPlugin[]; banner?: string } = {}): Promise<Uint8Array> {
  const manifest = await Bun.file(join(directory, 'manifest.json')).json() as PluginManifest;
  const { schema, ...bundle } = options;
  if (schema) await compileConfiguration(directory, schema);
  const build = await Bun.build({ entrypoints: [join(directory, 'index.ts')], target: 'browser', format: 'esm', minify: false, ...bundle });
  if (!build.success || !build.outputs[0]) throw new AggregateError(build.logs, `Plugin build failed: ${manifest.id}`);
  // A ZIP's digest identifies its installed revision. Pin both timestamps to the original release:
  // zip.js otherwise derives the DOS fields from the build machine's local time zone.
  const writer = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false, useCompressionStream: false,
    lastModDate: new Date('2026-01-01T00:00:00Z'), rawLastModDate: 0x5c214000 // 2026-01-01 08:00 DOS
  });
  for (const name of ['manifest.json', ...manifest.files]) {
    const bytes = name === 'index.mjs' ? new Uint8Array(await build.outputs[0].arrayBuffer())
      : name === 'config.schema.json' && schema ? new TextEncoder().encode(JSON.stringify(schema, null, 2) + '\n')
      : new Uint8Array(await Bun.file(join(directory, name)).arrayBuffer());
    await writer.add(name, new Uint8ArrayReader(bytes));
  }
  const archive = await writer.close(); await mkdir(dirname(destination), { recursive: true }); await Bun.write(destination, archive);
  await Bun.write(join(dirname(destination), manifest.id, 'index.mjs'), build.outputs[0]);
  return archive;
}
