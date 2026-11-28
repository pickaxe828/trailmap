# Building Trailmap from this source archive

This archive holds the Bun workspace Trailmap is built from:

- `packages/extension`: the WebExtension (WXT + React).
- `packages/shared`: schemas the extension imports as `@trailmap/shared`.
- `packages/companion`: the optional local Native Messaging host. It is not part of the add-on package.

Requirements: Bun 1.4.2 (https://bun.sh), on macOS or Linux. No other tools or network services are needed beyond the npm registry.

```sh
bun install --frozen-lockfile
bun run build:firefox
```

The add-on is written to `packages/extension/.output/firefox-mv3`. Its files match the submitted package.

Code you may want to look at first:

- `packages/extension/wxt.config.ts`: the manifest.
- `packages/extension/src/privacy/`: the default skip list and recording controls.
- `packages/extension/src/companion/`: the Native Messaging client. Model calls go through the companion, never directly from the add-on.
- `packages/extension/src/embeddings/minilm.ts`: the local embedding model. Its weights are downloaded from Hugging Face on first use. They are data, not code.
