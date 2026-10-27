import { expect, test } from 'bun:test';
import type { PluginFault } from '@musicfs/plugin-api';
import { LibraryError, PendingRefreshError, type FileDescription, type FileView } from '../src/core/library';
import { SourceError } from '../src/core/sources';
import { createDav } from '../src/transport/dav';

const credentials = { username: 'reader', password: 'fixture-password' };
const authorization = 'Basic ' + btoa(`${credentials.username}:${credentials.password}`);
const file: FileDescription = { kind: 'file', path: '/song.mp3', name: 'song.mp3', etag: 'song', modifiedAt: '2026-01-01T00:00:00Z',
  handle: { stamp: { id: 'source', epoch: 1, pluginId: 'fixture', pluginRevision: '1', pluginGeneration: 1 }, fileRef: 'song',
    content: { contentId: 'song', size: 4, mediaType: 'audio/mpeg' } } };
function failingRead(error: Error) {
  return createDav({ stat: async () => file, list: async () => [], statMany: async () => new Map(),
    open: async () => { throw error; } }, credentials);
}

test('DAV preserves source fault actions instead of inviting retries for every failure', async () => {
  const statuses: Record<PluginFault['kind'], number> = {
    invalid_config: 403, needs_auth: 403, unavailable: 403, not_found: 404,
    content_changed: 412, not_supported: 501, rate_limited: 429, temporary: 503
  };
  for (const kind of Object.keys(statuses) as PluginFault['kind'][]) {
    const app = failingRead(new LibraryError('source_failed', 'private provider message', { kind, message: 'private provider message', retryAfterSeconds: 3.2 }));
    const response = await app.request('/dav/song.mp3', { headers: { Authorization: authorization } });
    expect(response.status).toBe(statuses[kind]);
    expect(response.headers.get('WWW-Authenticate')).toBeNull();
    expect(response.headers.get('Retry-After')).toBe(kind === 'temporary' || kind === 'rate_limited' ? '4' : null);
    expect(await response.text()).not.toContain('private provider message');
  }
  const rejected = await failingRead(new Error('unused')).request('/dav/song.mp3');
  expect(rejected.status).toBe(401);
  expect(rejected.headers.get('WWW-Authenticate')).not.toBeNull();
});

test('DAV retains preparation and stale-call behavior without inventing source cooldowns', async () => {
  const cases = [
    { error: new PendingRefreshError('fixture-job'), status: 503, retry: '2' },
    { error: new LibraryError('stale_call', 'changed'), status: 503, retry: null },
    { error: new LibraryError('source_failed', 'unknown failure'), status: 503, retry: null },
    { error: new LibraryError('source_failed', 'temporary', { kind: 'temporary', message: 'temporary' }), status: 503, retry: null },
    { error: new SourceError('missing_instance', 'removed source'), status: 404, retry: null }
  ];
  for (const { error, status, retry } of cases) {
    const response = await failingRead(error).request('/dav/song.mp3', { headers: { Authorization: authorization } });
    expect(response.status).toBe(status);
    expect(response.headers.get('Retry-After')).toBe(retry);
    expect(response.headers.get('X-MusicFS-Refresh')).toBe(error instanceof PendingRefreshError ? 'fixture-job' : null);
  }
});

test('PROPFIND child failures use the same source status mapping while retaining the directory response', async () => {
  const view: FileView = { stat: async () => ({ kind: 'directory', path: '/', name: '', modifiedAt: file.modifiedAt, etag: 'root' }),
    list: async () => [file], statMany: async entries => new Map(entries.map(entry => [entry,
      new LibraryError('source_failed', 'source file removed', { kind: 'not_found', message: 'source file removed' })])),
    open: async () => { throw new Error('PROPFIND must not read audio'); } };
  const response = await createDav(view, credentials).request('/dav/', {
    method: 'PROPFIND', headers: { Authorization: authorization, Depth: '1' }
  });
  expect(response.status).toBe(207);
  expect(await response.text()).toContain('HTTP/1.1 404 Resource unavailable');
});
