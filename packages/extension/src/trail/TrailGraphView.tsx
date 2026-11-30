import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Center } from '@astryxdesign/core/Center';
import { HStack } from '@astryxdesign/core/HStack';
import { Icon } from '@astryxdesign/core/Icon';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import {
  Background, Handle, MarkerType, Panel, Position, ReactFlow, useReactFlow,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import type { Visit } from '@trailmap/shared';
import { memo, useMemo, type DragEvent } from 'react';
import { expeditionHref } from '../expeditions/links';
import { trailFavicon } from '../platform/browser';
import { webUrl } from '../ui/web-url';
import { formatActiveTime } from './format';
import type { TrailGraph, TrailGraphEdge, TrailGraphNode } from './graph';
import { TRAIL_CARD, useTrailLayout } from './useTrailLayout';

type ReviewActions = {
  summaries: ReadonlyMap<string, string | null>;
  /** Trail node ids that have a note of the user's own. */
  noted?: ReadonlyMap<string, string>;
  onSelect: (id: string) => void;
  onDragVisit?: (event: DragEvent, visit: Visit) => void;
};
type CardNode = Node<{ stop: TrailGraphNode; review?: ReviewActions }, 'trailCard'>;

// SVG geometry is in canvas units; the favicon request is bitmap pixels, not UI sizing.
const EDGE_STROKE_WIDTH = 1.5;
const SKIPPED_EDGE_DASH = '6 4';
const FAVICON_BITMAP_PX = 32;

const interactive = 'pointer-events-auto block size-full rounded-lg text-start hover:outline focus-visible:outline outline-accent';

/** A stop with a note of the user's own. A marker, not a dashed outline: dashes already mean skipped pages. */
function NoteMarker() {
  return (
    <HStack as="span" gap={1} align="center" className="shrink-0 text-accent" role="img" aria-label="Has my note">
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 fill-current">
        <path d="M3 1.5h10A1.5 1.5 0 0 1 14.5 3v7a1.5 1.5 0 0 1-1.5 1.5H7.4L4 14.5v-3A1.5 1.5 0 0 1 1.5 10V3A1.5 1.5 0 0 1 3 1.5Zm2 3.75v1.2h6v-1.2H5Zm0 2.4v1.2h4v-1.2H5Z" />
      </svg>
    </HStack>
  );
}

const TrailCard = memo(function TrailCard({ data: { stop, review } }: NodeProps<CardNode>) {
  const visit = stop.kind === 'skipped' ? null : stop.visit;
  const url = visit && webUrl(visit.url);
  const favicon = url && trailFavicon(url.href, FAVICON_BITMAP_PX, visit?.favicon);
  const title = stop.kind === 'question' ? stop.query.q : stop.kind === 'skipped' ? `+${stop.visits.length} skipped`
    : stop.visit.title || url?.hostname || 'Untitled Visit';
  const summary = visit && review?.summaries.get(visit.canonicalUrl);
  const href = visit?.aiConversation ? (visit.expeditionId ? expeditionHref(visit.expeditionId, visit.id) : undefined) : url?.href;
  const caption = stop.kind === 'question' ? 'Search question' : stop.kind === 'skipped' ? 'Pages you didn’t read'
    : stop.kind === 'ai-conversation' ? 'AI conversation' : summary || url?.hostname || 'Page';
  const content = (
    <VStack as="span" height="100%" padding={3} gap={1} vAlign="center">
      <HStack as="span" gap={2} align="center">
        {stop.kind === 'question' ? <Icon icon="search" size="sm" /> : favicon && (
          <img src={favicon} alt="" draggable={false} className="size-4 shrink-0" />
        )}
        <Text type="label" maxLines={2} className="min-w-0 grow" hasTruncateTooltip={false}>{title}</Text>
        {review?.noted?.has(stop.id) && <NoteMarker />}
      </HStack>
      <HStack as="span" gap={2} justify="between" align="center">
        <Text type="supporting" maxLines={1} hasTruncateTooltip={false}>{caption}</Text>
        {visit?.imported ? <Text type="supporting">Imported</Text>
          : visit && !summary && <Text type="supporting" hasTabularNumbers>{formatActiveTime(visit.activeMs)}</Text>}
      </HStack>
    </VStack>
  );
  const drag = visit && review?.onDragVisit;
  return (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} className="opacity-0" />
      <VStack height="100%" className={stop.emphasis === 'muted' ? 'opacity-75 hover:opacity-100 focus-within:opacity-100' : undefined}>
        <Card height="100%" padding={0} variant={stop.kind === 'question' ? 'blue' : 'default'} elevation="low">
          {review ? (
            <button type="button" title={title} aria-label={title} className={`${interactive} nopan`}
              onClick={() => review.onSelect(stop.id)} draggable={!!drag}
              onDragStart={drag ? (event) => drag(event, visit) : undefined}>
              {content}
            </button>
          ) : href ? (
            <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={interactive}>{content}</a>
          ) : content}
        </Card>
      </VStack>
      <Handle type="source" position={Position.Right} isConnectable={false} className="opacity-0" />
    </>
  );
});

const nodeTypes = { trailCard: TrailCard };
const fitOptions = { maxZoom: 1.15, padding: '12%' } as const;

function GraphControls() {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  return (
    <Panel position="bottom-right">
      <Card padding={1} elevation="low">
        <HStack gap={1}>
          <Button size="sm" label="Zoom out" onClick={() => void zoomOut()} />
          <Button size="sm" label="Fit trail" onClick={() => void fitView(fitOptions)} />
          <Button size="sm" label="Zoom in" onClick={() => void zoomIn()} />
        </HStack>
      </Card>
    </Panel>
  );
}

/** Shared canvas; raw Trail cards open URLs, Expedition cards select a stop for review. */
export function TrailGraphView({ graph, review }: { graph: TrailGraph; review?: ReviewActions }) {
  const layout = useTrailLayout(graph);
  const nodes = useMemo(() => graph.nodes.flatMap((stop): CardNode[] => {
    const position = layout && 'positions' in layout ? layout.positions.get(stop.id) : undefined;
    return position ? [{ id: stop.id, type: 'trailCard', position, data: { stop, review }, ...TRAIL_CARD }] : [];
  }), [graph.nodes, layout, review]);
  const edges = useMemo(() => graph.edges.map((edge): Edge<{ lineage: TrailGraphEdge }> => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    data: { lineage: edge },
    type: 'smoothstep',
    style: { strokeWidth: EDGE_STROKE_WIDTH, strokeDasharray: edge.dashed ? SKIPPED_EDGE_DASH : undefined },
    markerEnd: { type: MarkerType.ArrowClosed },
  })), [graph.edges]);

  if (!layout || 'error' in layout) return (
    <Center height="100%">
      <Text type="supporting" as="p">
        {layout ? 'Could not lay out this trail. Try reloading the page.' : 'Laying out your trail…'}
      </Text>
    </Center>
  );

  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes}
      className="[--xy-edge-stroke:var(--color-icon-secondary)]"
      defaultMarkerColor="var(--color-icon-secondary)"
      fitView fitViewOptions={fitOptions} minZoom={0.01} maxZoom={2}
      nodesDraggable={false} nodesConnectable={false} nodesFocusable={false}
      edgesFocusable={false} elementsSelectable={false} zoomOnDoubleClick={false}
      onlyRenderVisibleElements={nodes.length > 200}
      proOptions={{ hideAttribution: true }}
    >
      <Background color="var(--color-border)" />
      <GraphControls />
    </ReactFlow>
  );
}
