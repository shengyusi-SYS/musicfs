import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Miniflare, Log, LogLevel } from 'miniflare';
import type { WorkerBundle } from '../build-worker';

export function workerRuntime(directory: string, description: WorkerBundle, persistence?: string, brokenModule?: string) {
  return new Miniflare({ modulesRoot: directory,
    modules: description.modules.map(module => ({ type: module.type === 'esm' ? 'ESModule' as const : module.type === 'text' ? 'Text' as const : 'Data' as const,
      path: resolve(directory, module.file), ...(module.name === brokenModule ? { contents: 'export default {};' } : {}) })),
    compatibilityDate: '2026-07-30', compatibilityFlags: ['nodejs_compat'],
    outboundService: () => new Response('Offline fixture', { status: 503 }),
    d1Databases: { DB: 'musicfs-product-probe' }, d1Persist: persistence,
    assets: { directory: resolve(directory, 'web'), binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } },
    bindings: { ADMIN_TOKEN: 'fixture-admin', DAV_USERNAME: 'reader', DAV_PASSWORD: 'fixture-password',
      CF_ACCOUNT_ID: '', CF_WORKER_NAME: '', CF_API_TOKEN: '' }, log: new Log(LogLevel.ERROR) });
}

export async function migrateWorkerFixture(mf: Miniflare) {
  const db = await mf.getD1Database('DB');
  for (const name of (await readdir('src/infrastructure/persistence/migrations')).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await Bun.file(`src/infrastructure/persistence/migrations/${name}`).text();
    await db.exec(sql.replace(/^\s*--.*$/gm, '').replaceAll('\n', ' '));
  }
  return db;
}

export async function activateWorkerFixture(db: Awaited<ReturnType<typeof migrateWorkerFixture>>, initial: WorkerBundle['plugins'][number]) {
  // Fixture setup is explicit. Loading code into a registry never activates an installation.
  await db.prepare("INSERT INTO installations (id, manifest, revision, generation, status) VALUES (?, ?, ?, 1, 'active')")
    .bind(initial.manifest.id, JSON.stringify(initial.manifest), initial.revision).run();
}
