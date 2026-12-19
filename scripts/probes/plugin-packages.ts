/** Check the exact, externally built ZIPs without a platform account or a Cloudflare deployment. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PluginInspection, SourceConfiguration } from '../../src/contracts/management';
import { createDesktopService } from '../../src/hosts/desktop/service';
import { buildWorker } from '../build-worker';
import { activateWorkerFixture, migrateWorkerFixture, workerRuntime } from '../helpers/worker-runtime';

const pluginArchives = Bun.argv.slice(2);
assert(pluginArchives.length, 'Usage: bun run probe:plugins plugin.zip [plugin.zip …]');
assert(await Bun.file('dist/web/index.html').exists(), 'Run bun run build:web first');
const root = await mkdtemp(join(tmpdir(), 'musicfs-plugin-check-'));
const headers = { Authorization: 'Bearer fixture-admin' };
const boot = () => createDesktopService({ directory: join(root, 'desktop'), adminToken: 'fixture-admin',
  dav: { username: 'reader', password: 'fixture-password' } });

try {
  const directory = join(root, 'worker');
  const bundle = await buildWorker({ directory, pluginArchives });
  const desktop = await boot();
  try {
    for (const [i, path] of pluginArchives.entries()) {
      const post = (url: string) => desktop.app.request(url, { method: 'POST', headers, body: Bun.file(path) });
      const inspected = await post('/api/plugins/inspect');
      assert.equal(inspected.status, 200, path);
      const { manifest, revision, compatibility } = await inspected.json() as PluginInspection;
      assert(compatibility.apiCompatible && compatibility.hostCompatible, path);
      assert.deepEqual({ manifest, revision }, bundle.plugins[i], path);
      const install = await post('/api/plugins');
      assert.equal(install.status, 201, path);
      await install.body?.cancel();
    }
  } finally { await desktop.close(); }

  const restarted = await boot();
  const worker = workerRuntime(directory, bundle);
  try {
    const db = await migrateWorkerFixture(worker);
    for (const item of bundle.plugins) {
      const { id, version } = item.manifest;
      await activateWorkerFixture(db, item);
      const url = '/api/plugins/' + id + '/configuration';
      const local = await restarted.app.request(url, { headers });
      const remote = await worker.dispatchFetch('http://musicfs' + url, { headers });
      assert.equal(local.status, 200, id);
      assert.equal(remote.status, 200, id);
      const configuration = await local.json() as SourceConfiguration;
      assert(configuration.configuration.schema, id);
      assert.deepEqual(await remote.json(), configuration, id);
      console.log(`${id} ${version}: desktop install + restart, workerd load, matching configuration`);
    }
  } finally { await Promise.all([worker.dispose(), restarted.close()]); }
} finally { await rm(root, { recursive: true, force: true }); }
