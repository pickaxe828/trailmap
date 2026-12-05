# @xyflow/react + elkjs: left-to-right layered trail view

Applies to: `@xyflow/react` **12.12.1** (v12 as requested), `elkjs` **0.12.1**, React 19.3.1, Vite 8 / `@vitejs/plugin-react` (build), Bun 1.4.2, Chrome for Testing 156.
Layout, custom node, dashed edges and fit-view were all run in headless Chrome (scratch app); the layout function was also run under `bun test`.
**Heads-up:** `@xyflow/react` **13.0.0 shipped 2026-11-16** (`latest` = 13.0.3 on 2026-11-25). If PLAN/package.json pins v12, `bun add @xyflow/react@12`. v13 breaking changes are in §7.

## 1. Layout function (headless-testable, no React/DOM)

```ts
// layout.ts
import ELK from "elkjs/lib/elk.bundled.js";   // runs in the main thread / Bun; no worker file needed
import type { Node, Edge } from "@xyflow/react";
const elk = new ELK();

export async function layoutTrail<N extends Node>(nodes: N[], edges: Edge[]): Promise<N[]> {
  const out = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",                                   // left → right
      "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      "elk.spacing.nodeNode": "28",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES", // keep trail (visit) order stable between re-layouts
    },
    children: nodes.map((n) => ({ id: n.id, width: n.measured?.width ?? n.width ?? 220, height: n.measured?.height ?? n.height ?? 72 })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  const pos = new Map(out.children!.map((c) => [c.id, c]));
  return nodes.map((n) => ({ ...n, position: { x: pos.get(n.id)!.x!, y: pos.get(n.id)!.y! } })); // ELK x/y = top-left = React Flow default origin
}
```
- Sizes: v12 puts DOM-measured size in `node.measured` (set after first render); `node.width/height` are *fixed* sizes you set yourself. Use measured size, with a default for the first pass/tests.
- Edges whose endpoints are missing from `nodes` make ELK throw (`Referenced shape does not exist`) → filter edges first.
- Disconnected components are stacked by ELK; fine for multiple parallel expeditions. For very large graphs (>~500 nodes) run in a worker (§5).

Headless test (verified): 5 nodes a→b, a→c, b→d, c→d, d→e, each 200×60 →
`a(0,12) b(293.7,12) c(293.7,100) d(575.4,56) e(855.4,56)`. `bun test` assertions: `a.x<b.x<d.x<e.x`, `b.x==c.x`, `b.y!=c.y`. Layer gap is a bit larger than the 80 you configure (edge/port spacing); assert ordering and non-overlap, never exact pixels (they change between ELK versions). ELK is deterministic for identical input and options.

## 2. Custom node + handles (must be Left/Right for LTR)

```tsx
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
type PageNode = Node<{ title: string; engagement: "read" | "skimmed" | "bounced" }, "page">;
const PageNodeView = memo(({ data, selected }: NodeProps<PageNode>) => (
  <div className={/* Tailwind/Astryx tokens */ ""} style={{ width: 220 }}>
    <Handle type="target" position={Position.Left} />
    {data.title}
    <Handle type="source" position={Position.Right} />
  </div>));
const nodeTypes = { page: PageNodeView };   // MODULE scope (or useMemo): a new object per render re-mounts every node
```
Pitfall: default handle positions are Top/Bottom, so edges leave from the wrong side after an LTR layout (the React Flow ELK example sets `sourcePosition/targetPosition` per node; declaring the `Handle`s in the custom node is simpler).
Fixed width in the card keeps measured width stable across layouts. Add the `nodrag` class on interactive children (buttons, inputs) inside a draggable node. Import `@xyflow/react/dist/style.css` (or `base.css` if you restyle fully).

## 3. Edge styles (dashed)

```ts
const solid: Edge  = { id: "a-b", source: "a", target: "b", type: "smoothstep" };            // "default" = bezier, "straight", "step", "smoothstep"
const dashed: Edge = { ...solid, id: "c-d", style: { strokeDasharray: "6 4" } };             // verified: DOM style "6, 4"
```
- `animated: true` also produces a dash animation (uses its own `strokeDasharray: 5`); don't combine with a custom dash.
- Colours: use CSS variables in `style.stroke` (`var(--…)`), never hex (PLAN §6: no hard-coded colours). `markerEnd: { type: MarkerType.ArrowClosed }` takes a colour string (set `color` explicitly or it uses the default grey).
- Per-kind edges (lineage vs. "reopened later") → custom edge type with `getSmoothStepPath` + `BaseEdge` only if you need labels/custom hit areas; plain `style` is enough for dashed.
- Edge `style` objects recreated every render cause re-renders; build the edge array in a `useMemo`.

## 4. Layout trigger and fitting the view (verified in Chrome)

```tsx
const [nodes, setNodes, onNodesChange] = useNodesState(initial);
const { fitView } = useReactFlow();                 // needs <ReactFlowProvider> above, or being inside <ReactFlow>
const initialized = useNodesInitialized();          // true once ALL nodes have `measured`
const [laidOut, setLaidOut] = useState(false);
useEffect(() => { if (initialized && !laidOut) layoutTrail(nodes, edges).then((ns) => { setNodes(ns); setLaidOut(true); }); }, [initialized, laidOut]);
useEffect(() => { if (laidOut) fitView({ padding: 0.15, duration: 0 }); }, [laidOut, fitView]);   // separate effect!
<ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} minZoom={0.05} />
```
Pitfalls (each hit during testing):
1. Calling `fitView()` right after `setNodes(...)` (even inside `requestAnimationFrame`) fitted the **old** positions: viewport stayed `translate(0,0) scale(1)` and the last node was off screen (x=909 in a 900 px box). Fit in an effect that runs after the layout state is committed. Result: `translate(50.6px, 206.4px) scale(0.703)`.
2. The `fitView` prop only fits on first render, before the layout exists → don't rely on it for async layouts.
3. `useNodesInitialized` is `false` while any node is unmeasured; with 0 nodes it is `false` too (don't wait forever on an empty trail).
4. `minZoom` default is 0.5: long trails need `minZoom={0.05}` or `fitView` can't fit them.
5. Re-layout on add/remove: after the first layout, new nodes have no `measured` until rendered; re-run the effect keyed on a node-id signature, not on `nodes` (feedback loop through `setNodes`).
6. Render-time cost: pass `onlyRenderVisibleElements` for >300 nodes.

## 5. ELK in a worker (optional)
`elk.bundled.js` is ~1.5 MB, so the test bundle was 1.8 MB. To keep the UI thread free: `import ELK from "elkjs/lib/elk-api.js"; new ELK({ workerUrl: new URL("elkjs/lib/elk-worker.min.js", import.meta.url).href })` (Vite: import the worker with `?url`). Extension pages allow same-origin workers under `script-src 'self'`. *Not tested here.* `elk.bundled.js` is fine up to a few hundred nodes.

## 6. Headless testing summary
- Unit: `layoutTrail` under `bun test` (works, ~0.8 s including ELK init). No jsdom needed because nothing in it touches DOM.
- Component: Playwright (Chromium) + a built page; React Flow needs real layout/measurement (jsdom reports 0×0 sizes → `useNodesInitialized` never true). Read positions via `document.querySelectorAll(".react-flow__node")` + `getBoundingClientRect()` and the viewport via `.react-flow__viewport` `style.transform`; mark readiness with a `data-*` attribute rather than sleeping.

## 7. If you move to v13 (released 2026-11-16)
From the 13.0.0 changelog: `fitView`/`fitBounds` default padding is now 5% and **numeric `padding` = pixels** (use `"15%"`-style strings for relative); `useStore` replaced by `useNodesStore/useEdgesStore/useViewportStore/…` (no equality fn; use `useShallow`); system colour mode is the default (`forceColorMode` to opt out; relevant to Astryx dark mode); `getHandleConnections`/`useHandleConnections` removed (`getNodeConnections`); `nodeClickDistance` removed, `paneClickDistance` → `paneDragThreshold`; parent nodes no longer need to precede children; `elevateEdgesOnSelect` defaults true; React ≥18, no UMD. The §4 code needs only the padding change. Not run on v13.

## Sources
- React Flow ELK example: https://reactflow.dev/examples/layout/elkjs ; layouting overview: https://reactflow.dev/learn/layouting/layouting
- Edge type reference: https://reactflow.dev/api-reference/types/edge ; v12 migration: https://reactflow.dev/learn/troubleshooting/migrate-to-v12
- v13.0.0 changelog: `gh release view '@xyflow/react@13.0.0' -R xyflow/xyflow` (https://github.com/xyflow/xyflow/releases)
- elkjs README / options: https://github.com/kieler/elkjs ; ELK layered options: https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html
