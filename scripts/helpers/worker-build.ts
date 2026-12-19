/** Use the native nodejs_compat modules for both ESM imports and the tag reader's CommonJS dependencies. */
export const workerBuildOptions = {
  external: ['node:*', 'fs', 'path', 'os', 'buffer', 'stream', 'util', 'assert', 'child_process', 'events', 'string_decoder'],
  banner: 'import { createRequire as makeRequire } from "node:module"; const require = makeRequire("file:///musicfs-core.mjs");'
};
