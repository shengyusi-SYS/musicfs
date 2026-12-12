import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDesktopService } from '../src/hosts/desktop/service';
import { desktopMigrationFixture } from './fixtures/desktop-migration';
import { sha256 } from '../src/infrastructure/sha256';

test('a desktop release offers only verified plugins and installs the selected revision on request', async () => {
  const root = await mkdtemp(join(tmpdir(), 'musicfs-release-'));
  const { manifest, archive } = desktopMigrationFixture(1);
  const item = { id: manifest.id, version: manifest.version, revision: sha256(archive) };
  const resourcesDirectory = join(root, 'MusicFS.app', 'Contents', 'Resources');
  const service = await createDesktopService({ directory: join(root, 'data'), resourcesDirectory,
    adminToken: 'fixture-admin', dav: { username: 'reader', password: 'fixture-password' } });
  const headers = { Authorization: 'Bearer fixture-admin', 'Content-Type': 'application/json' };
  const list = async () => (await service.app.request('/api/plugins/bundled', { headers })).json();
  const install = () => service.app.request('/api/plugins/bundled', { headers, method: 'POST', body: JSON.stringify({ revision: item.revision }) });
  try {
    expect(await list()).toEqual([]);
    const path = join(root, 'plugins', item.id + '.zip');
    await Bun.write(path, archive);
    await Bun.write(join(root, 'release.json'), JSON.stringify({ identity: { plugins: [item, { ...item, id: 'absent' }] } }));
    expect(await list()).toMatchObject([{ revision: item.revision, manifest, compatibility: { hostCompatible: true, apiCompatible: true } }]);
    expect(service.store.installations()).toEqual([]);
    await Bun.write(path, desktopMigrationFixture(2).archive);
    expect((await install()).status).toBe(404);
    expect(service.store.installations()).toEqual([]);
    await Bun.write(path, archive);
    expect((await install()).status).toBe(201);
    expect(service.store.installations()).toMatchObject([{ revision: item.revision, manifest, status: 'active' }]);
  } finally { await service.close(); await rm(root, { recursive: true, force: true }); }
});
