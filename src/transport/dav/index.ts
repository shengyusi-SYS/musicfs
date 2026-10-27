import { Hono, type Context } from 'hono';
import { basicAuth } from 'hono/basic-auth';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import parseRange from 'range-parser';
import { LibraryError, PendingRefreshError, type FileView } from '../../core/library';
import { SourceError } from '../../core/sources';
import { needsFileMetadata, parsePropfind, propfindResponse } from './xml';
import type { DavCredentials } from '../../contracts/dav-access';
import { reportRequestCancelled, reportPendingRead, reportRequestFailure, reportSourceFailure, requestDiagnostics } from '../diagnostics';
import { deadlineExceeded, observeAudio } from '../../infrastructure/io-diagnostics';

export type ReadCredentials = DavCredentials;
export type DavOptions = { fixedLength?: (size: number) => TransformStream<Uint8Array, Uint8Array> };
const allow = 'OPTIONS, PROPFIND, GET, HEAD';

export function davStatus(error: unknown): 400 | 403 | 404 | 409 | 412 | 429 | 500 | 501 | 502 | 503 {
  if (error instanceof LibraryError) {
    if (error.code === 'not_found' || error.code === 'not_directory') return 404;
    if (error.code === 'invalid_layout') return 400;
    if (error.code === 'conflict') return 409;
    if (error.code === 'content_changed') return 412;
    if (error.code === 'source_failed' && error.sourceFault) {
      switch (error.sourceFault.kind) {
        case 'not_found': return 404;
        case 'content_changed': return 412;
        // Source access is separate from DAV credentials: do not issue a Basic-auth challenge.
        case 'needs_auth': case 'unavailable': case 'invalid_config': return 403;
        case 'not_supported': return 501;
        case 'rate_limited': return 429;
        case 'temporary': return 503;
      }
    }
    if (error.code === 'stale_call' || error.code === 'source_failed' || error.code === 'refresh_pending') return 503;
    return 502;
  }
  return error instanceof SourceError ? error.code === 'missing_instance' ? 404 : 503 : 500;
}
function logicalPath(url: string): string {
  const encoded = new URL(url).pathname.slice('/dav'.length).split('/').filter(Boolean);
  try {
    const parts = encoded.map(decodeURIComponent);
    if (parts.some(part => part.includes('/') || part.includes('\\') || part === '.' || part === '..')) throw new Error('Invalid segment');
    return '/' + parts.join('/');
  } catch { throw new HTTPException(400, { message: 'Invalid export path encoding' }); }
}
const modifiedSeconds = (date: string) => Math.floor(Date.parse(date) / 1000) * 1000;

/** One read-only Fetch path shared by Bun and Workers; XML/Range mechanisms come from libraries. */
export function createDav(view: FileView, credentials: ReadCredentials | (() => ReadCredentials | Promise<ReadCredentials>), options: DavOptions = {}) {
  if (typeof credentials !== 'function' && (!credentials.username || credentials.username.includes(':') || !credentials.password)) throw new Error('DAV credentials are required');
  const app = new Hono();
  const auth = typeof credentials === 'function'
    ? async (c: Context, next: () => Promise<void>) => basicAuth(await credentials())(c, next)
    : basicAuth(credentials);
  const limit = bodyLimit({ maxSize: 64 * 1024 });
  app.onError((error, c) => {
    if (c.req.raw.signal.aborted && !deadlineExceeded(c.req.raw.signal)) {
      reportRequestCancelled(c);
      return new Response(null, { status: 499 });
    }
    if (error instanceof HTTPException) {
      if (error.status >= 500) reportSourceFailure(c, error, error.status);
      return error.getResponse();
    }
    const status = davStatus(error);
    if (error instanceof PendingRefreshError) {
      c.header('Retry-After', '2'); c.header('X-MusicFS-Refresh', error.operationId);
      reportPendingRead(c, error);
    } else if (error instanceof LibraryError && (status === 429 || status === 503)) {
      const seconds = error.sourceFault?.retryAfterSeconds;
      if (seconds !== undefined && Number.isFinite(seconds) && seconds >= 0) c.header('Retry-After', String(Math.ceil(seconds)));
    }
    if (status === 500) reportRequestFailure(c, error);
    else if (!(error instanceof PendingRefreshError) && (status >= 500 || status === 429)) reportSourceFailure(c, error, status);
    return c.text(`MusicFS request failed (${status})`, status);
  });
  const handler = async (c: Context) => {
    const method = c.req.method;
    if (method === 'OPTIONS') return new Response(null, { headers: { Allow: allow, DAV: '1', 'Content-Length': '0' } });
    if (!['GET', 'HEAD', 'PROPFIND'].includes(method)) return new Response(null, { status: 405, headers: { Allow: allow } });
    const signal = c.req.raw.signal; const path = logicalPath(c.req.url);
    c.set('ioStage', 'stat');
    const description = await view.stat(path, signal);
    if (method === 'PROPFIND') {
      const depth = c.req.header('Depth') ?? 'infinity';
      if (depth === 'infinity') return new Response('<D:error xmlns:D="DAV:"><D:propfind-finite-depth/></D:error>', { status: 403, headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
      if (depth !== '0' && depth !== '1') throw new HTTPException(400, { message: 'Depth must be 0 or 1' });
      const request = parsePropfind(await c.req.text());
      c.set('ioStage', 'list');
      const entries = description.kind === 'directory' && depth === '1' ? await view.list(path, signal) : [];
      // A deferred bulk preparation belongs to the whole request (503 + retry
      // headers), not a misleading successful XML list of unavailable files.
      c.set('ioStage', 'statMany');
      let descriptions = entries.length && needsFileMetadata(request) ? await view.statMany(entries, signal) : undefined;
      const xml = await propfindResponse(description, entries, request, async entry => {
        const values = descriptions ??= await view.statMany(entries, signal);
        const value = values.get(entry);
        if (value instanceof Error) throw value;
        if (!value) throw new Error('Listed entry has no metadata result');
        return value;
      }, davStatus);
      return new Response(xml, { status: 207, headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'private, no-cache' } });
    }
    if (description.kind !== 'file') return new Response(null, { status: 204 });
    const content = description.handle.content; const etag = `"${description.etag}"`;
    const headers = new Headers({ 'Content-Type': content.mediaType, 'Accept-Ranges': 'bytes', ETag: etag,
      'Last-Modified': new Date(description.modifiedAt).toUTCString(), 'Cache-Control': 'private, no-cache' });
    const ifMatch = c.req.header('If-Match');
    if (ifMatch && ifMatch !== '*' && !ifMatch.split(',').map(value => value.trim()).includes(etag)) return new Response(null, { status: 412, headers });
    const ifNoneMatch = c.req.header('If-None-Match');
    if (ifNoneMatch && (ifNoneMatch === '*' || ifNoneMatch.split(',').some(value => value.trim().replace(/^W\//, '') === etag))) return new Response(null, { status: 304, headers });
    if (!ifNoneMatch && c.req.header('If-Modified-Since') && Date.parse(c.req.header('If-Modified-Since')!) >= modifiedSeconds(description.modifiedAt)) return new Response(null, { status: 304, headers });
    let range: { start: number; end: number } | undefined;
    let header = method === 'GET' ? c.req.header('Range') : undefined;
    const ifRange = c.req.header('If-Range');
    if (ifRange && (ifRange.startsWith('"') ? ifRange !== etag : ifRange.startsWith('W/') || !(Date.parse(ifRange) >= modifiedSeconds(description.modifiedAt)))) header = undefined;
    if (header && /^bytes=/i.test(header) && !header.includes(',')) {
      // The library rejects oversized suffixes. Normalize this valid HTTP case before parsing.
      const suffix = /^bytes=-(\d+)$/i.exec(header);
      if (suffix?.[1] && content.size > 0 && BigInt(suffix[1]) > BigInt(content.size)) header = `bytes=0-${content.size - 1}`;
      const ranges = parseRange(content.size, header, { combine: true });
      if (ranges === -1) { headers.set('Content-Range', `bytes */${content.size}`); return new Response(null, { status: 416, headers }); }
      if (ranges === -2) throw new HTTPException(400, { message: 'Invalid Range header' });
      if (ranges.type.toLowerCase() === 'bytes' && ranges.length === 1) range = ranges[0];
    }
    const length = range ? range.end - range.start + 1 : content.size;
    headers.set('Content-Length', String(length));
    if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${content.size}`);
    if (method === 'HEAD') return new Response(null, { headers });
    c.set('ioStage', 'open');
    const result = await view.open(description, range, signal);
    let body = observeAudio(result.body, { requestId: c.get('requestId'), expectedBytes: length, ranged: !!range,
      contentId: description.etag, rangeStart: range?.start ?? 0, rangeEnd: range?.end ?? content.size - 1 }, signal);
    if (options.fixedLength) {
      const fixed = options.fixedLength(length);
      // pipeTo propagates cancellation and errors to both ends; the response owns the pipeline lifetime.
      void body.pipeTo(fixed.writable, { signal }).catch(() => {});
      body = fixed.readable;
    }
    return new Response(body, { status: range ? 206 : 200, headers });
  };
  app.all('/dav', requestDiagnostics, auth, limit, handler);
  app.all('/dav/*', requestDiagnostics, auth, limit, handler);
  return app;
}
