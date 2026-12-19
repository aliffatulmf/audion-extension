export type Handler = (...args: unknown[]) => unknown;

// The subset of a chrome event a test needs: register handlers, fire them, and
// inspect or drop them between simulated worker restarts.
export interface FakeEvent {
  addListener: (handler: Handler) => void;
  fire: (...args: unknown[]) => unknown[];
  clear: () => void;
  listeners: () => number;
}

export const fakeEvent = (): FakeEvent => {
  const handlers = new Set<Handler>();
  return {
    addListener: (handler) => handlers.add(handler),
    fire: (...args) => Array.from(handlers, (handler) => handler(...args)),
    clear: () => handlers.clear(),
    listeners: () => handlers.size,
  };
};
