import { Database } from 'bun:sqlite';
import type { Description, FileDescription, FileView, ViewEntry } from '../../core/library';

/** Cache-validation metadata for the private App mount endpoint, not source music dates.
 * Native VFS keys bytes by visible path and compares whole-second modification times.
 * Keep that clock stable until the final representation at that path changes.
 */
export function createMountFileView(input: { path: string; view: FileView; now?: () => number }): { files: FileView; close(): void } {
  const database = new Database(input.path, { create: true, strict: true });
  database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  database.exec(`CREATE TABLE IF NOT EXISTS mount_file_versions (
    path TEXT PRIMARY KEY, identity TEXT NOT NULL, modified_seconds INTEGER NOT NULL
  ) WITHOUT ROWID`);
  const lookup = database.query<{ identity: string; modified_seconds: number }, [string]>(
    'SELECT identity, modified_seconds FROM mount_file_versions WHERE path = ?');
  const save = database.query(`INSERT INTO mount_file_versions (path, identity, modified_seconds) VALUES (?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET identity = excluded.identity, modified_seconds = excluded.modified_seconds`);
  const now = input.now ?? Date.now;

  const describe = (file: FileDescription): FileDescription => {
    const { stamp, fileRef, content } = file.handle;
    const identity = new Bun.CryptoHasher('sha256').update(JSON.stringify([stamp.id, stamp.pluginId, stamp.epoch,
      stamp.pluginRevision, stamp.pluginGeneration, fileRef, content.contentId, content.size, content.mediaType])).digest('hex');
    const previous = lookup.get(file.path);
    let seconds = previous?.modified_seconds;
    if (!previous || previous.identity !== identity) {
      // Advance past the original date too, so existing native cache entries are
      // invalidated on adoption. A monotonic second prevents fast updates or a
      // clock adjustment from leaving different bytes with the same DAV mtime.
      const original = Math.floor(Date.parse(file.modifiedAt) / 1000);
      seconds = Math.max(Math.floor(now() / 1000), (previous?.modified_seconds ?? original) + 1);
      save.run(file.path, identity, seconds);
    }
    return { ...file, modifiedAt: new Date(seconds! * 1000).toISOString() };
  };
  const describeOne = database.transaction((description: Description): Description => description.kind === 'file' ? describe(description) : description);
  const describeMany = database.transaction((values: ReadonlyMap<ViewEntry, Description | Error>) => {
    const result = new Map<ViewEntry, Description | Error>();
    for (const [entry, value] of values) result.set(entry, !(value instanceof Error) && value.kind === 'file' ? describe(value) : value);
    return result;
  });
  const files: FileView = {
    ...input.view,
    // Names-only enumeration retains the original fast path. DAV requests for
    // complete file properties use stat/statMany and receive the native marker.
    async stat(entry, signal) {
      const value = await input.view.stat(entry, signal);
      signal.throwIfAborted();
      return describeOne(value);
    },
    async statMany(entries, signal) {
      const values = await input.view.statMany(entries, signal);
      signal.throwIfAborted();
      return describeMany(values);
    }
  };
  return { files, close: () => database.close() };
}
