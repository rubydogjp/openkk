export type StateListener = () => void;

export type ReadableState<Value> = {
  getState(): Value;
  subscribe(listener: StateListener): () => void;
};

export type WritableState<Value> = ReadableState<Value> & {
  setState(next: Value): void;
};

export function createWritableState<Value>(
  initial: Value,
): WritableState<Value> {
  let current = initial;
  const listeners = new Set<StateListener>();
  return {
    getState: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setState(next) {
      if (Object.is(current, next)) return;
      current = next;
      notifyListeners(listeners);
    },
  };
}

export function notifyListeners(listeners: Iterable<StateListener>): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      reportAfterTheChange(error);
    }
  }
}

export function changesState<Value extends object>(
  current: Value,
  patch: Partial<Value>,
): boolean {
  return (Object.keys(patch) as (keyof Value)[]).some(
    (key) => !Object.is(current[key], patch[key]),
  );
}

export function patchState<Value extends object>(
  state: WritableState<Value>,
  patch: Partial<Value>,
): void {
  const current = state.getState();
  if (!changesState(current, patch)) return;
  state.setState({ ...current, ...patch });
}

function reportAfterTheChange(error: unknown): void {
  queueMicrotask(() => {
    throw error;
  });
}

export function deriveState<Source, Value>(
  source: ReadableState<Source>,
  derive: (source: Source) => Value,
): ReadableState<Value> {
  let derivedFrom: { source: Source; value: Value } | null = null;
  return {
    getState() {
      const current = source.getState();
      if (derivedFrom == null || !Object.is(derivedFrom.source, current)) {
        derivedFrom = { source: current, value: derive(current) };
      }
      return derivedFrom.value;
    },
    subscribe: (listener) => source.subscribe(listener),
  };
}
