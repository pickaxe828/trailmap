# Extension-page requests

1. Define the request's Zod schema and page-facing types beside the feature. Use `@trailmap/shared` only for the Native Messaging protocol.
2. Add its sender policy to `packages/extension/src/page-messages/routes.ts`. Name the allowed pages and any per-action restrictions. The router requires this extension's ID and frame `0` by default. A page path permits query/fragment suffixes; use `{ exact: ... }` to require a bare URL. Use `allowMissingFrame` only for views that may not report a frame, never to admit a child frame.
3. Call `router.register` in the feature's synchronous background setup. Pass the typed handler, its safe error reply, and a `ready` callback if work must wait. `entrypoints/background.ts` binds the one listener on startup; handlers return a value instead of sending replies themselves.
4. Add a row to `page-messages/router.test.ts` for each distinct sender policy. Keep content-script/tab admission, offscreen worker requests and streaming Ports separate.
