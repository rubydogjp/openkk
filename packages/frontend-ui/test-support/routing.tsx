import type { ReactElement } from "react";

import {
  OpenkkRoutingProvider,
  type OpenkkRouter,
  type OpenkkRouting,
} from "../src/routing/routing.js";

const TEST_ROUTER: OpenkkRouter = {
  push: () => {},
  replace: () => {},
  replaceKeepingScroll: () => {},
  back: () => {},
  backOrCloseWindow: () => {},
  leaveBackStep: (then) => then(),
};

export const TEST_ROUTING: OpenkkRouting = {
  useRouter: () => TEST_ROUTER,
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  Link: (props) => (
    <a
      href={props.href}
      className={props.className ?? undefined}
      style={props.style}
      aria-current={props.ariaCurrent ?? undefined}
    >
      {props.children}
    </a>
  ),
  useBackStep: () => {},
};

export function withTestRouting(element: ReactElement): ReactElement {
  return (
    <OpenkkRoutingProvider routing={TEST_ROUTING}>
      {element}
    </OpenkkRoutingProvider>
  );
}
