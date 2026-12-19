import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EVENTS, Joyride, type EventHandler, type Step } from 'react-joyride';
import { markTourSeen, readTourProgress, skipAllTours, tourDue, writeTourProgress, type TourId, type TourProgress } from './progress';
import { registerTour } from './registry';
import { TourActionsContext, TourTooltip, type TourStepData } from './TourTooltip';
import { tourSteps, tourTarget } from './tours';

/**
 * Joyride paints its backdrop and spotlight with inline styles (see the Renderer exceptions in docs/areas/ui.md), so its numbers
 * live here. Every colour is an Astryx token.
 */
const TOUR_Z_INDEX = 1000;
const SPOTLIGHT_PADDING = 8;
const SPOTLIGHT_RADIUS = 8;
const SPOTLIGHT_OUTLINE_WIDTH = 2;
const SCROLL_OFFSET = 80;

const visible = (element: Element | null) => !!element && element.getClientRects().length > 0;

async function updateProgress(change: (progress: TourProgress) => TourProgress) {
  try { await writeTourProgress(change(await readTourProgress())); } catch { /* storage unavailable: the tour just shows again */ }
}

/**
 * The page's onboarding tour. It starts by itself the first time `ready` is true and the tour has not been seen.
 * `empty` says the page has nothing to point at, in which case `examples` is true while the tour runs: render the
 * in-memory example content then. Render `element` once anywhere in the page.
 */
export function useTour(id: TourId, { ready, empty = false }: { ready: boolean; empty?: boolean }): { element: ReactNode; examples: boolean } {
  const [active, setActive] = useState(false);
  const [runKey, setRunKey] = useState(0);
  const [steps, setSteps] = useState<Step[]>([]);
  const started = useRef(false);
  const skippedAll = useRef(false);
  const examples = active && empty;

  const start = useCallback(() => {
    skippedAll.current = false;
    setRunKey((key) => key + 1);
    setActive(true);
  }, []);
  useEffect(() => registerTour(start), [start]);
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    let mounted = true;
    void readTourProgress().then((progress) => {
      if (!mounted) return;
      const due = tourDue(progress, id);
      // A readiness signal for E2E tests: "the tour decided" (shown or not) without guessing with a timer.
      document.documentElement.dataset.tourDecision = due ? 'shown' : 'hidden';
      if (due) start();
    });
    return () => { mounted = false; started.current = false; };
  }, [ready, id, start]);

  // After the examples (if any) are in the DOM, keep the steps whose target is on the page.
  useLayoutEffect(() => {
    if (!active) { setSteps([]); return; }
    const found = tourSteps[id].filter(({ target }) => visible(document.querySelector(tourTarget(target))));
    if (!found.length) { setActive(false); return; }
    setSteps(found.map(({ target, title, body }): Step => ({
      id: target, target: tourTarget(target), title, content: body, placement: 'auto', data: { examples } satisfies TourStepData,
    })));
  }, [active, id, examples]);

  const onEvent = useCallback<EventHandler>((data) => {
    if (data.type !== EVENTS.TOUR_END) return;
    setActive(false);
    if (!skippedAll.current) void updateProgress((progress) => markTourSeen(progress, id));
  }, [id]);
  const actions = useMemo(() => ({
    skipAll: () => { skippedAll.current = true; void updateProgress(skipAllTours); },
  }), []);

  const element = active && steps.length > 0 ? (
    <TourActionsContext value={actions}>
      <Joyride key={runKey} run continuous steps={steps} onEvent={onEvent} tooltipComponent={TourTooltip}
        floatingOptions={{ hideArrow: true }}
        options={{
          skipBeacon: true, overlayClickAction: false, dismissKeyAction: false, showProgress: false, buttons: [],
          zIndex: TOUR_Z_INDEX, overlayColor: 'var(--color-overlay)', spotlightPadding: SPOTLIGHT_PADDING,
          spotlightRadius: SPOTLIGHT_RADIUS, scrollOffset: SCROLL_OFFSET, targetWaitTimeout: 0,
        }}
        styles={{ spotlight: { stroke: 'var(--color-accent)', strokeWidth: SPOTLIGHT_OUTLINE_WIDTH } }} />
    </TourActionsContext>
  ) : null;
  return { element, examples };
}
