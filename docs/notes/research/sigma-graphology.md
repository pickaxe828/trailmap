# Sigma.js v3 + graphology (Louvain, ForceAtlas2) for the Atlas view

Applies to: `sigma` **3.0.3**, `graphology` 0.26.0, `graphology-communities-louvain` 2.0.2, `graphology-layout-forceatlas2` 0.10.1, `@react-sigma/core` **5.0.6** (peer `sigma ^3.0.2`), React 19.3.1, Chrome for Testing 156 (headless), Bun 1.4.2.
Everything marked *verified* ran in a scratch app loaded **as an MV3 extension page** (so CSP effects are real) or under `bun test`.
**Heads-up:** `sigma` **4.0.0 shipped 2026-10-08** (`latest` 4.0.6) and `@react-sigma/core` **6.0.0** (peer `sigma ^4`) shipped 2026-10-14. Pairing matters: `@react-sigma/core@5` ⇄ `sigma@3`, `@react-sigma/core@6` ⇄ `sigma@4`. v4 notes in §7.

## 1. Louvain (communities)
```ts
import louvain from "graphology-communities-louvain";
louvain.assign(graph, { resolution: 1, getEdgeWeight: "weight", rng });          // writes node attr `community` (0..k-1)
const d = louvain.detailed(graph, { resolution: 1, getEdgeWeight: "weight", rng }); // { communities, count, modularity, ... }
```
- Verified (planted 6×50-node clusters, p_in .12 / p_out .002): `count=6`, modularity 0.761, 5 ms for 300 nodes; recovers the planted clusters in Bun and in the browser.
- **Pass a seeded `rng`** (default `Math.random`) → reproducible community ids in tests and stable colours between sessions. Even so, ids can permute when the graph changes: colour by a stable key (e.g. hash of the community's top concept), not by raw id.
- Works on undirected, directed and mixed graphs; `getEdgeWeight: null` ignores weights. Multigraphs are not supported (use `multi: false` and merge parallel evidence into one weighted edge; not re-verified here).
- Resolution < 1 → fewer/larger communities; > 1 → more/smaller. Decide Atlas "regions" from `resolution` ≈ 1 and show a slider only if needed.

## 2. ForceAtlas2
```ts
import forceAtlas2 from "graphology-layout-forceatlas2";
import FA2Layout from "graphology-layout-forceatlas2/worker";          // supervisor that runs FA2 in a Web Worker
const settings = { ...forceAtlas2.inferSettings(graph), slowDown: 2, barnesHutOptimize: graph.order > 500 };
// seed positions first (node attrs x,y must exist; random in [0,1] is fine; identical positions → NaN)
const layout = new FA2Layout(graph, { settings });
layout.start();  setTimeout(() => layout.stop(), 1500);   // or stop when `graph` positions stop moving
// on unmount:  layout.kill();                              // otherwise the worker leaks
// sync fallback / tests / SSR:  forceAtlas2.assign(graph, { iterations: 200, settings });
```
- Verified: `inferSettings` for 300 nodes → `{ gravity: .05, scalingRatio: 10, strongGravityMode: true }`; the **worker works inside an MV3 extension page with the default CSP** (it is created from a Blob URL; node `x` changed, no CSP error). If a future manifest tightens `worker-src`, use the sync `assign` fallback in a chunked loop (e.g. 20 iterations per `requestAnimationFrame`).
- Worker mutates the graph's `x/y` directly; Sigma redraws automatically on each frame while the layout runs (no manual `refresh`). Dragging a node while running fights the layout → `stop()` first.
- `barnesHutOptimize` helps from ~500+ nodes; `adjustSizes: true` avoids overlap but is slower; `linLogMode: true` separates clusters more.
- Persist final positions (x,y per concept in Dexie) so the Atlas doesn't re-layout/jump on every open; run FA2 only for newly added nodes, seeded near their neighbours' centroid.
- `@react-sigma/layout-forceatlas2` 6.0.0 is a thin hook wrapper (`useWorkerLayoutForceAtlas2`) for `@react-sigma/core@6`; for v5 use the library directly as above.

## 3. Sigma instance (plain) — label culling, reducers
```ts
const sigma = new Sigma(graph, container, {
  labelRenderedSizeThreshold: 8,   // default 6: only nodes drawn >= N px get a label (zoom ↑ → more labels)
  labelDensity: 0.5,               // default 1
  labelGridCellSize: 100,          // default 100: at most ~1 label per grid cell of this px size
  labelSize: 12, labelFont: "system-ui, sans-serif", labelWeight: "normal",
  labelColor: { color: "#222" },   // or { attribute: "labelColor" }
  defaultEdgeColor: "#ccc", zIndex: true, renderEdgeLabels: false,
  minCameraRatio: 0.05, maxCameraRatio: 10,
  nodeReducer: (n, d) => ..., edgeReducer: (e, d) => ...,
});
```
Verified sweep (300 nodes, 900×600 px, `sigma.displayedNodeLabels.size`; internal field, test-only): thr 0 → 32 labels; thr 8 → 28; thr 14 → 0; thr 30 → 0. In this graph `labelDensity` (1 / .5 / .1) made no difference at thr 8: **`labelRenderedSizeThreshold` and the grid dominate**; node `size` attribute is what the threshold compares against (scaled by zoom), so map node `size` to importance (e.g. evidence count) and labels follow importance automatically. Always-on labels for chosen nodes: node attr `forceLabel: true`; never: `label: ""`.

Highlight on hover (verified via emitted events: non-neighbours → dim colour + empty label, `highlighted: true` on hovered; restored after leave):
```ts
let hovered: string | null = null;
nodeReducer: (n, d) => {
  const base = { ...d, color: colors[graph.getNodeAttribute(n, "community") % colors.length] };
  if (hovered && n !== hovered && !graph.areNeighbors(n, hovered)) return { ...base, color: dim, label: "", zIndex: 0 };
  return hovered ? { ...base, highlighted: true, zIndex: 1 } : base;
},
edgeReducer: (e, d) => (hovered && !graph.hasExtremity(e, hovered) ? { ...d, hidden: true } : d),
sigma.on("enterNode", ({ node }) => { hovered = node; sigma.refresh({ skipIndexation: true }); });
sigma.on("leaveNode", () => { hovered = null; sigma.refresh({ skipIndexation: true }); });
```
Filtering (e.g. hide errands / unseen concepts): reducer returns `{ ...d, hidden: true }`. Reducers run on every refresh for every node: keep them O(1) (precompute sets, cache palette in an array, never call `getComputedStyle` inside).
`zIndex: true` is needed for `highlighted`/`zIndex` ordering. Reducers must return new objects, not mutate `d`.

## 4. Colours from CSS custom properties (dark mode) — verified
Sigma 3 colour parsing (`colors-*.esm.js`, `parseColor`) accepts **only** `#rgb`, `#rrggbb[aa]`, `rgb()/rgba()` with *comma-separated integers*, and the HTML named colours. `oklch()`, `hsl()`, `color-mix()`, `rgb(0 0 0 / .5)` and `var()` silently become **black**. Astryx/Tailwind v4 tokens are typically `oklch`/`color-mix`, so normalise first:
```ts
let probe: HTMLElement, ctx: CanvasRenderingContext2D;
export function cssColorToHex(varName: string, scope = document.documentElement) {
  probe ??= Object.assign(document.createElement("span"), { hidden: true });
  ctx ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  scope.appendChild(probe); probe.style.color = `var(${varName})`;
  const computed = getComputedStyle(probe).color; probe.remove();          // resolves var(), light-dark(), color-mix()
  ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = computed; ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("") + (a < 255 ? a.toString(16).padStart(2, "0") : "");
}
```
Verified results: `oklch(0.7 0.15 30)` → `#ed7665`, `color-mix(in oklab, red 50%, blue)` → `#8c53a2`, `hsl(120 100% 25%)` → `#008000`, `var()` chains resolve; `light-dark(#112233,#ddeeff)` resolves **only if `:root { color-scheme: light dark }`** is set (otherwise it stays the light value even under `prefers-color-scheme: dark`; fixed by adding it; Astryx sets its own colour scheme, check which element carries it and pass that as `scope`).
Re-read on theme change and refresh:
```ts
const mq = matchMedia("(prefers-color-scheme: dark)");
mq.addEventListener("change", () => { colors.splice(0, colors.length, ...tokens.map((t) => cssColorToHex(t)));
  sigma.setSetting("labelColor", { color: cssColorToHex("--label") }); sigma.setSetting("defaultEdgeColor", cssColorToHex("--edge")); sigma.refresh(); });
```
Verified: dark emulation changed palette `#d62728→#ff6b6b`. If the app also has a manual theme toggle (class/`data-theme` on `<html>`), observe it with a `MutationObserver` on `documentElement` attributes in addition to the media query. WebGL canvas never repaints by itself on CSS change — the `refresh()` is mandatory. Cache the hex values; don't call this per node.

## 5. React
- Plain sigma in an effect is the least surprising: create in `useEffect`, `return () => { layout.kill(); sigma.kill(); }` (React StrictMode double-invokes; `kill()` is required or two canvases stack). Keep `graph` in a `useRef`/store, not state.
- `@react-sigma/core@5` (not run here): `<SigmaContainer style={{height}} settings={settings}>` + children using `useSigma()`, `useLoadGraph()`, `useRegisterEvents()`, `useSetSettings()`, `useCamera()`; import `@react-sigma/core/lib/style.css`. Memoise `settings` and call `useSetSettings` for reducer changes. The container needs an explicit height.

## 6. Testing
- Headless: Louvain + sync FA2 under `bun test` (verified, 0.8 s): assert `count`, `modularity > 0.6`, positions change; seed the RNG. No DOM, no Sigma.
- Rendering: Playwright with extension loaded; Chromium headless has WebGL (SwiftShader/Metal). Poll `window.__sigma`; test hit-testing via `sigma.emit("enterNode", …)` rather than pixel-hover.

## 7. If you move to sigma 4 (2026-10-08)
Per the 4.0.0 release notes: full rewrite of programs → "primitives" + declarative "styles" (replace most reducers); labels rendered in WebGL (SDF); **WebGL 2 only**; `hidden`/`forceLabel` attrs replaced by `visibility`/`labelVisibility` style props; `itemSizesReference` default `screen → positions` (node sizes change look); built-in dashed edge layer (`layerDashed`), node opacity, built-in node dragging; `@sigma/edge-curve`/`@sigma/node-square` removed. Re-check §3–§4 against the migration guide; §4 (CSS→hex) likely still needed. Not run on v4.

## Sources
- sigma 3.0.3 source as installed (`parseColor`, settings); docs https://www.sigmajs.org/ ; v3→v4 guide https://www.sigmajs.org/how-to/technical/migration-v3-v4/ ; release notes `gh release view sigma@4.0.0 -R jacomyal/sigma.js`
- graphology Louvain: https://graphology.github.io/standard-library/communities-louvain.html ; FA2: https://graphology.github.io/standard-library/layout-forceatlas2.html
- @react-sigma docs: https://sim51.github.io/react-sigma/
