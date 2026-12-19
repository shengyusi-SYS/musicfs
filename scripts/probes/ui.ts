import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import manifest from '../../plugins/sample/manifest.json';
import { createDesktopService } from '../../src/hosts/desktop/service';
import { sha256 } from '../../src/infrastructure/sha256';
import { buildSample } from '../build-sample';

const output = resolve('dist/ui-acceptance/sample');
const token = crypto.randomUUID();

async function walkthrough(page: Page, origin: string) {
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  let writes = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.method() === 'PUT' && request.url() === origin + '/api/layout') writes++;
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const screenshot = (name: string) => page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' });
  const source = page.locator('.music-content');
  const target = page.locator('.player-folder');
  const folder = target.locator('.music-folder-link').filter({ hasText: '随身音乐' });
  const item = (name: string) => source.locator('.music-folder-link').filter({ hasText: name });

  await page.goto(origin + '/#token=' + token);
  const plugin = page.getByRole('button', { name: new RegExp(manifest.name) });
  await plugin.waitFor();
  const importPlugin = page.getByRole('button', { name: /安装插件/ });
  assert(await importPlugin.isVisible());
  await screenshot('welcome');
  await plugin.click();
  await page.getByLabel('目录名称').fill('示例音频');
  await page.locator('.source-configuration').getByRole('button', { name: '添加来源' }).click();
  await item('示例音频').waitFor();
  await button('整理目录').click();
  await target.getByRole('button', { name: '新建文件夹' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('随身音乐');
  await page.getByRole('dialog').getByRole('button', { name: '新建', exact: true }).click();
  await folder.waitFor();
  await item('示例音频').dragTo(folder);
  await folder.click();
  const link = target.locator('.music-folder-link').filter({ hasText: '示例音频' });
  await link.waitFor();
  await button('撤销').click();
  await link.waitFor({ state: 'detached' });
  await button('重做').click();
  await link.waitFor();
  await page.mouse.move(0, 0);
  await screenshot('organize');
  assert.equal(writes, 0);
  await button('完成整理').click();
  await source.getByRole('heading', { name: '随身音乐' }).waitFor();
  assert.equal(writes, 1);
  await page.reload();
  await item('示例音频').click();
  await source.getByText('440 Hz.wav', { exact: true }).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  await button('打开导航').waitFor();
  await screenshot('mobile');
  assert.deepEqual(errors, []);
}

const root = await mkdtemp(join(tmpdir(), 'musicfs-ui-'));
try {
  const zip = await buildSample();
  const entry = { id: manifest.id, version: manifest.version, revision: sha256(zip) };
  await Bun.write(join(root, 'plugins', entry.id + '.zip'), zip);
  await Bun.write(join(root, 'release.json'), JSON.stringify({ identity: { plugins: [entry] } }));
  const service = await createDesktopService({ directory: join(root, 'data'), webRoot: resolve('dist/web'),
    resourcesDirectory: join(root, 'resources'), adminToken: token, dav: { username: 'player', password: crypto.randomUUID() } });
  try {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: service.app.fetch });
    try {
      const env = { ...process.env };
      if (process.platform === 'linux') delete env.DISPLAY;
      const browser = await chromium.launch({ env });
      try {
        const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1340, height: 830 } });
        try { await walkthrough(page, server.url.origin); }
        catch (error) {
          await page.screenshot({ path: join(output, 'failure.png'), timeout: 3000 }).catch(() => {});
          throw error;
        }
      } finally { await browser.close(); }
    } finally { await server.stop(true); }
  } finally { await service.close(); }
  console.log('UI walkthrough passed. Screenshots in ' + output);
} finally { await rm(root, { recursive: true, force: true }); }
