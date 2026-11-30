import { useSyncExternalStore } from 'react';

/** The page's tour, registered while it is mounted, so the "?" button can restart it from any header. */
const restarters = new Set<() => void>();
const listeners = new Set<() => void>();
let snapshot = false;

function publish() {
  const next = restarters.size > 0;
  if (next === snapshot) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export function registerTour(restart: () => void) {
  restarters.add(restart);
  publish();
  return () => { restarters.delete(restart); publish(); };
}

export function restartCurrentTour() {
  for (const restart of restarters) restart();
}

export function useHasTour() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => snapshot, () => false);
}
