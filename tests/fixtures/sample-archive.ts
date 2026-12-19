// Share the built sample. Host tests must never rewrite the ZIP used for packaging.
export const sampleArchive = new Uint8Array(await Bun.file('dist/plugins/org.musicfs.sample.zip').arrayBuffer());
