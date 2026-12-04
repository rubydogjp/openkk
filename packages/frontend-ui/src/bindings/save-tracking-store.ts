import type { OpenkkBookSaveTracking } from "@rubydogjp/openkk-driver";

export type SaveTrackingStore<Value> = {
  subscribe(listener: () => void): () => void;
  getSnapshot(): Value;
};

export function saveTrackingStore<
  Tracking extends Pick<OpenkkBookSaveTracking, "subscribe">,
  Value,
>(
  saveTracking: Tracking | null,
  read: (saveTracking: Tracking) => Value,
  fallback: Value,
): SaveTrackingStore<Value> {
  if (saveTracking == null) {
    return { subscribe: () => () => {}, getSnapshot: () => fallback };
  }
  let last: { content: string; value: Value } | null = null;
  return {
    subscribe: (listener) => saveTracking.subscribe(listener),
    getSnapshot() {
      const value = read(saveTracking);
      const content = JSON.stringify(value);
      if (last != null && last.content === content) return last.value;
      last = { content, value };
      return value;
    },
  };
}
