# Architecture

[简体中文](../architecture/README.md)

MusicFS is a plugin-based, read-only file service. Desktop and Worker are independent deployments sharing the core, management interface and DAV protocol. The host ships a minimal audio sample. Provider plugins have separate repositories and release cycles.

## Ownership

| Owner | Responsibility |
|---|---|
| `extensions` | Packages, compatibility, installed revisions and installation generations |
| `sources` | Instance config, authorization, private state, generation checks and plugin calls |
| `library` | Complete snapshots, exported paths, layout, refresh and update rules |
| Source plugin | Provider protocol, authentication, categories, available qualities, source metadata and media location |
| [Music helpers](music-plugin.md) | Quality form, fallback, pagination, counters and naming facts, bundled by the author |
| [Host audio service](../../packages/audio-tags/README.md) | Shared assets, tag layouts and final byte ranges, available through `ctx.audio` |
| Management authentication | One administrator, browser sessions and one-time entry links |
| Desktop host | Listeners, processes, tray, mounts, restore and byte-cache lifecycle |
| Worker host | D1 adapter, executable module registry, publishing and bounded continuation |

```mermaid
flowchart LR
    Browser[Management browser] -->|Session| HTTP[Management API]
    HTTP --> Library[library]
    Library --> Sources[sources]
    Sources --> Extensions[extensions]
    Sources --> Plugin[Source plugin]
    Plugin --> Provider[Provider API and audio]
    Player[Player or mounted drive] -->|Reader credentials| DAV[Read-only DAV]
    DAV --> Library
    Library --> Store[SQLite or D1]
    Plugin --> API[Public plugin contract]
    Plugin -->|Optional| Audio[Host audio service]
    Audio -->|Source ranges| Provider
```

The core does not import provider SDKs, React, HTTP frameworks or tagging tools. Plugins use the public API rather than private core modules. Host adapters implement interfaces owned by their consumers. `dependency-cruiser` checks import directions.

Hosts and adapters own [IO diagnostics](logging.md), including WebDAV request correlation, source connections, stream failures and log limits. Domains do not depend on the logging library.

## Files and persistence

The library exposes list/stat/statMany/open. A file's `contentId`, size, media type and range describe its final exported bytes, including any plugin-added tags. Song occurrences, actual audio and final representations have distinct identities.

Directory pages are staged. Only a complete successful page sequence publishes a directory; failures retain its last successful contents. No-change refreshes preserve the content version, indexes and timestamps. User layouts are independent of provider refreshes.

Network work runs outside SQL transactions. SQLite transactions and D1 batches condition commits on captured generations, revisions and operation identity. An installation update prepares candidates before switching all affected instances together.

Desktop continues persistent tasks in the background. Worker advances bounded work in fresh HTTP/scheduled invocations. The shared algorithm can adapt to cache hits and available budget.

## Access, cache and language

Desktop management and WebDAV use independent ports and access scopes. Management sessions, player credentials and music-provider authorization are separate. App-local mounts acquire an internal loopback read connection on restore; remote mounts retain their configured URL.

Directory snapshots, metadata, immutable representation plans, temporary media URLs and read audio fragments are different caches. Desktop direct DAV and app mounts use rclone VFS with separate ownership, avoiding double disk caching for a local mount. Worker streams audio without a server disk cache.

Desktop source reads share a per-instance admission queue backed by p-queue. Slots remain occupied until streams finish or cancellation cleanup completes. Short file-scoped cooldowns suppress repeated transient failures; explicit provider rate limits apply to the source generation. Direct DAV tracks shared consumers so the last cancellation stops source IO without interrupting another reader. App mounts retain their native handle lifecycle. Their private metadata view persists a version timestamp per visible path, allowing rclone to invalidate changed bytes while retaining unchanged files. Public music metadata is unchanged.

Each browser remembers its display language. Terminal and tray language belongs to the running machine. i18next/react-i18next, component locale packs and ajv-i18n handle presentation. Plugins may provide display dictionaries; config values, songs, paths and cache identities remain unchanged.

## Management UI

The shell keeps the layout editor alive while the user switches pages. Pages compose the library, source setup, plugin installation and device features. Shared components handle navigation, language and feedback. The layout model is independent of React and HTTP.

```mermaid
flowchart LR
  Account["Music source"] --> Snapshot["Published listing"]
  Snapshot --> View["Shared tree and browser queries"]
  View --> Daily["Direct edits"]
  View --> Batch["Organize in two panes"]
  Daily -->|Autosave| Layout["Revision-checked player layout"]
  Batch -->|Done| Layout
  Layout --> Players["WebDAV and mounts"]
```

The library identifies entries by node ID and resolves original music through an account, a root ID and an optional directory reference. Shortcuts share source data while keeping separate paths. Daily edits are saved after 800 ms of inactivity. A batch has its own undo history and becomes one undoable change when saved. Switching accounts clears selections for the old account. See the [UI design](../architecture/web-ui.md) and [browser walkthrough](development.md#check-changes).

## Extend or change

For a provider, use the [plugin author guide](plugin-authoring.md) and [public contract](plugin-interface.md). For application changes and releases, use [development](development.md). Management automation uses the [HTTP API](management-api.md).

Detailed topic diagrams and implementation decisions are maintained in the [Chinese architecture index](../architecture/README.md), including tagging, refresh, cache, desktop mounts, access and UI. See [compatibility and verification scope](verification.md) for platform and format evidence.
