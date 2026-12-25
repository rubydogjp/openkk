import { formatIsoLocalDate, type OpenkkClock } from "../../domain/index.js";
import { createWritableState, type ReadableState } from "./observable-state.js";

const CHECK_INTERVAL_MS = 10_000;

export type TodayState = ReadableState<Date> & {
  start(): () => void;
};

export function createTodayState(clock: OpenkkClock): TodayState {
  const today = createWritableState(clock.today());
  const showToday = () => {
    const next = clock.today();
    if (formatIsoLocalDate(next) === formatIsoLocalDate(today.getState())) {
      return;
    }
    today.setState(next);
  };
  return {
    getState: today.getState,
    subscribe: today.subscribe,
    start() {
      showToday();
      if (clock.kind === "fixed") return () => {};

      const timer = setInterval(showToday, CHECK_INTERVAL_MS);
      return () => clearInterval(timer);
    },
  };
}
