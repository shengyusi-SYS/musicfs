import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const upstream = 'v1.75.2';
const revision = 'be8d6044eacb843b74d335db0c5fbe09222031fe';
const source = `https://codeload.github.com/rclone/rclone/tar.gz/${revision}`;
const sha256 = 'df4670e174b0de36ca877a66935bf91db5f05a6ff019ac1b540b9bf575317434';
const patch = resolve('third-party/rclone-windows/notify.patch');
const goVersion = '1.26.0';
export const windowsRcloneVersion = `${upstream}-musicfs.1`;
const buildTags = 'cmount,noselfupdate';
const binary = 'rclone.exe';
const metadata = 'rclone-release.json';
const license = 'RCLONE-COPYING.txt';
const readme = 'RCLONE-README.md';
const hash = async (path: string) => new Bun.CryptoHasher('sha256').update(await Bun.file(path).arrayBuffer()).digest('hex');

async function run(cmd: string[], cwd: string, env?: NodeJS.ProcessEnv) {
  const result = Bun.spawn(cmd, { cwd, ...(env ? { env } : {}), stdout: 'inherit', stderr: 'inherit' });
  if (await result.exited !== 0) throw new Error(`${cmd[0]} failed while building the Windows rclone dependency`);
}

/** Build the pinned Windows fork; other targets get the unmodified release archives. */
export async function copyWindowsRclone(resources: string) {
  const patchSha256 = await hash(patch);
  const tools = resolve('dist/tools');
  const cache = join(tools, `rclone-${windowsRcloneVersion}-windows-amd64-${patchSha256.slice(0, 12)}`);
  const output = join(cache, binary);
  const identity = { version: windowsRcloneVersion, upstream, revision, platform: 'windows-amd64', url: source,
    sha256, patchSha256, goVersion, buildTags };
  const existing = await Bun.file(join(cache, metadata)).exists()
    ? JSON.parse(await readFile(join(cache, metadata), 'utf8')) as typeof identity & { binarySha256: string } : undefined;
  const reusable = existing && (Object.keys(identity) as (keyof typeof identity)[]).every(key => existing[key] === identity[key])
    && (await Promise.all([output, join(cache, license), join(cache, readme)].map(file => Bun.file(file).exists()))).every(Boolean)
    && await hash(output) === existing.binarySha256;
  if (!reusable) {
    await mkdir(tools, { recursive: true });
    const work = await mkdtemp(join(tools, 'rclone-build-'));
    try {
      const env = { ...process.env, GOENV: 'off', GOFLAGS: '', GOEXPERIMENT: '', GOTOOLCHAIN: 'local', GOWORK: 'off',
        GOOS: 'windows', GOARCH: 'amd64', GOAMD64: 'v1', CGO_ENABLED: '0' };
      const go = Bun.spawn(['go', 'version'], { env, stdout: 'pipe', stderr: 'inherit' });
      const version = await new Response(go.stdout).text();
      if (await go.exited !== 0 || !version.startsWith(`go version go${goVersion} `)) throw new Error(`Windows rclone builds require Go ${goVersion}`);
      const archive = resolve(process.env.MUSICFS_RCLONE_SOURCE ?? join(tools, `rclone-source-${revision}.tar.gz`));
      if (!await Bun.file(archive).exists()) {
        if (process.env.MUSICFS_RCLONE_SOURCE) throw new Error('MUSICFS_RCLONE_SOURCE does not exist');
        const response = await fetch(source, { signal: AbortSignal.timeout(120_000) });
        if (!response.ok) throw new Error(`Pinned rclone source fetch failed (${response.status})`);
        const bytes = await response.arrayBuffer();
        if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Pinned rclone source checksum mismatch');
        await writeFile(archive, new Uint8Array(bytes));
      }
      if (await hash(archive) !== sha256) throw new Error('Pinned rclone source checksum mismatch');
      await run(['tar', '-xzf', archive, '--strip-components=1', '-C', work], tools);
      // The unpacked tree sits below this checkout but is not part of it.
      await run(['git', 'apply', '--whitespace=error', patch], work, { ...process.env, GIT_CEILING_DIRECTORIES: tools });
      await run(['go', 'build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-tags', buildTags, '-ldflags',
        `-s -w -X github.com/rclone/rclone/fs.Version=${windowsRcloneVersion}`, '-o', join(work, binary), '.'], work, env);
      await mkdir(cache, { recursive: true });
      await cp(join(work, binary), output);
      await cp(join(work, 'COPYING'), join(cache, license));
      await cp(join(work, 'README.md'), join(cache, readme));
      await writeFile(join(cache, metadata), JSON.stringify({ ...identity, binarySha256: await hash(output) }, null, 2) + '\n');
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
  for (const file of [binary, metadata, license, readme]) await cp(join(cache, file), join(resources, file));
}
