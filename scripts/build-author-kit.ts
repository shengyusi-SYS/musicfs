import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createReleaseIdentity } from './helpers/release-identity';
import { writePackageDocumentation } from './helpers/documentation';
import { writeBundleLicenses } from './helpers/bundle-licenses';

/** The actual public sources and build tooling, without the MusicFS application or its dependencies. */
export async function buildAuthorKit(): Promise<string> {
  const directory = resolve('dist/plugin-author-kit');
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  const files = ['packages/plugin-api/package.json', 'packages/plugin-api/src', 'scripts/build-plugin.ts', 'scripts/build-sample.ts',
    'plugins/sample/index.ts', 'plugins/sample/manifest.json', 'plugins/sample/config.schema.json', 'plugins/sample/translations.json',
    'plugins/sample/generated-config.d.mts', 'plugins/sample/LICENSE.txt', 'plugins/sample/README.md', 'plugins/sample/README.en.md'];
  if (await Bun.file('LICENSE').exists()) files.push('LICENSE');
  for (const file of files) {
    const destination = join(directory, file); await mkdir(dirname(destination), { recursive: true });
    await cp(file, destination, { recursive: true });
  }
  // Optional offline integration runner. It is never imported by plugin runtime code.
  const runner = await Bun.build({ entrypoints: ['packages/audio-tags/src/files.ts'], target: 'bun', format: 'esm',
    external: ['node-taglib-sharp'], minify: false, metafile: true });
  if (!runner.success || !runner.outputs[0]) throw new AggregateError(runner.logs, 'Audio test runner build failed');
  await Bun.write(join(directory, 'testing/audio.mjs'), runner.outputs[0]);
  await writeBundleLicenses(runner.metafile, join(directory, 'testing/licenses'));
  await Bun.write(join(directory, 'testing/audio.d.mts'),
    "export declare const createAudioFiles: NonNullable<import('@musicfs/plugin-api').Context['audio']>;\n");
  const audio = await Bun.file('packages/audio-tags/package.json').json();
  const root = await Bun.file('package.json').json() as { version: string; packageManager: string; license: string;
    dependencies: Record<string, string>; devDependencies: Record<string, string> };
  await Bun.write(join(directory, 'package.json'), JSON.stringify({ name: 'musicfs-plugin-author-kit', private: true, type: 'module',
    version: root.version, packageManager: root.packageManager, license: root.license,
    scripts: { build: 'bun run scripts/build-sample.ts', typecheck: 'tsc --noEmit' },
    dependencies: { '@musicfs/plugin-api': 'file:./packages/plugin-api' }, devDependencies: {
      'node-taglib-sharp': audio.dependencies['node-taglib-sharp'],
      '@zip.js/zip.js': root.dependencies['@zip.js/zip.js'], ajv: root.devDependencies.ajv,
      typescript: root.devDependencies.typescript, '@types/bun': root.devDependencies['@types/bun']
    } }, null, 2) + '\n');
  await Bun.write(join(directory, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
    target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler', lib: ['ES2023', 'DOM', 'DOM.Iterable'], types: ['bun'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true,
    verbatimModuleSyntax: true, resolveJsonModule: true, skipLibCheck: true, noEmit: true
  }, include: ['packages', 'plugins', 'scripts'] }, null, 2) + '\n');
  // Match the workspace layout so Bun emits the same module paths in both sample bundles.
  await Bun.write(join(directory, 'bunfig.toml'), '[install]\nlinker = "isolated"\n');
  await Bun.write(join(directory, '.gitignore'), 'node_modules/\ndist/\nplugins/sample/generated-config.mjs\n');
  await writePackageDocumentation(directory, 'author');
  // Pin the author's entire toolchain independently of the application.
  const lock = Bun.spawn([process.execPath, 'install', '--lockfile-only', '--ignore-scripts', '--prefer-offline'], {
    cwd: directory, stdout: 'pipe', stderr: 'pipe'
  });
  const [code, errors] = await Promise.all([lock.exited, new Response(lock.stderr).text()]);
  if (code !== 0) throw new Error(`Could not generate the author kit lockfile: ${errors}`);
  await Bun.write(join(directory, 'release.json'), JSON.stringify({ formatVersion: 1, kind: 'plugin-author-kit',
    identity: await createReleaseIdentity(), bunVersion: Bun.version, generatedAt: new Date().toISOString() }, null, 2) + '\n');
  return directory;
}

if (import.meta.main) console.log(`Plugin author kit: ${await buildAuthorKit()}`);
