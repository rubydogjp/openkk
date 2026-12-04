"use client";

import { useEffect, useRef, type RefObject } from "react";

import {
  isMenuKey,
  MENU_ITEM_SELECTOR,
  menuItemIndexAfter,
} from "./menu-keys.js";

const focusableSelector = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const activeLayerStack: symbol[] = [];
const IME_PROCESS_KEY_CODE = 229;

let lastPressedFocusable: HTMLElement | null = null;

if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (event) => {
      lastPressedFocusable =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(focusableSelector)
          : null;
    },
    true,
  );
}

function elementToReturnFocusTo(): HTMLElement | null {
  const focused = document.activeElement;
  const pressed = lastPressedFocusable?.isConnected
    ? lastPressedFocusable
    : null;
  const focusStayedAroundThePressedControl =
    pressed != null &&
    focused instanceof HTMLElement &&
    focused !== pressed &&
    focused.contains(pressed);
  if (focusStayedAroundThePressedControl) return pressed;
  return focused instanceof HTMLElement ? focused : null;
}

export type LayerInitialFocus =
  "first-control" | "layer" | RefObject<HTMLElement | null>;

function initialFocusTarget(
  layer: HTMLElement | null,
  initialFocus: LayerInitialFocus,
): HTMLElement | null {
  if (initialFocus === "layer") return layer;
  if (initialFocus === "first-control") {
    return layer?.querySelector<HTMLElement>(focusableSelector) ?? layer;
  }
  return initialFocus.current ?? layer;
}

export function useDismissibleLayer<ElementType extends HTMLElement>(options: {
  open: boolean;
  onDismiss: () => void;
  initialFocus: LayerInitialFocus;
  restoreFocus: boolean;
  trapFocus: boolean;
}): RefObject<ElementType | null> {
  const layerRef = useRef<ElementType>(null);
  const layerId = useRef(Symbol("dismissible-layer"));
  const onDismissRef = useRef(options.onDismiss);
  onDismissRef.current = options.onDismiss;
  const { open, initialFocus, restoreFocus, trapFocus } = options;

  useEffect(() => {
    if (!open) return;
    const id = layerId.current;
    const previouslyFocused = elementToReturnFocusTo();
    activeLayerStack.push(id);

    initialFocusTarget(layerRef.current, initialFocus)?.focus({
      preventScroll: true,
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (activeLayerStack.at(-1) !== id) return;
      if (event.key === "Escape") {
        if (event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        onDismissRef.current();
        return;
      }
      if (event.key !== "Tab" || !trapFocus) return;
      const focusable = Array.from(
        layerRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ??
          [],
      );
      const first = focusable[0];
      const last = focusable.at(-1);
      if (first == null || last == null) {
        event.preventDefault();
        layerRef.current?.focus();
      } else if (!layerRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const layer = layerRef.current;
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const index = activeLayerStack.lastIndexOf(id);
      if (index >= 0) activeLayerStack.splice(index, 1);
      const focused = document.activeElement;
      const focusMovedElsewhere =
        !trapFocus &&
        focused instanceof HTMLElement &&
        focused !== document.body &&
        focused !== previouslyFocused &&
        !(layer?.contains(focused) ?? false);
      if (
        restoreFocus &&
        previouslyFocused?.isConnected &&
        !focusMovedElsewhere
      ) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [initialFocus, open, restoreFocus, trapFocus]);

  return layerRef;
}

function enabledMenuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(
    menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR),
  ).filter(
    (item) =>
      !item.hasAttribute("disabled") &&
      item.getAttribute("aria-disabled") !== "true",
  );
}

export function usePopoverLifecycle<
  ContainerType extends HTMLElement,
  PopupType extends HTMLElement,
>(options: {
  open: boolean;
  onDismiss: (cause: Element | null) => void;
}): {
  containerRef: RefObject<ContainerType | null>;
  popupRef: RefObject<PopupType | null>;
} {
  const containerRef = useRef<ContainerType>(null);
  const onDismissRef = useRef(options.onDismiss);
  onDismissRef.current = options.onDismiss;
  const popupRef = useDismissibleLayer<PopupType>({
    open: options.open,
    onDismiss: () => onDismissRef.current(null),
    initialFocus: "first-control",
    restoreFocus: true,
    trapFocus: false,
  });

  useEffect(() => {
    if (!options.open) return;
    const dismissOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        onDismissRef.current(
          event.target instanceof Element ? event.target : null,
        );
      }
    };
    const container = containerRef.current;
    const dismissals = new Set<ReturnType<typeof setTimeout>>();
    const dismissWhenFocusLeaves = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || containerRef.current?.contains(next)) {
        return;
      }
      const dismissal = setTimeout(() => {
        dismissals.delete(dismissal);
        onDismissRef.current(next instanceof Element ? next : null);
      }, 0);
      dismissals.add(dismissal);
    };
    const popup = popupRef.current;
    const moveBetweenMenuItems = (event: KeyboardEvent) => {
      if (popup?.getAttribute("role") !== "menu" || !isMenuKey(event.key)) {
        return;
      }
      const items = enabledMenuItems(popup);
      const focused = items.findIndex(
        (item) => item === document.activeElement,
      );
      const next = menuItemIndexAfter(
        event.key,
        focused < 0 ? null : focused,
        items.length,
      );
      if (next == null) return;
      event.preventDefault();
      items[next]?.focus();
    };
    document.addEventListener("mousedown", dismissOutside);
    container?.addEventListener("focusout", dismissWhenFocusLeaves);
    popup?.addEventListener("keydown", moveBetweenMenuItems);
    return () => {
      document.removeEventListener("mousedown", dismissOutside);
      container?.removeEventListener("focusout", dismissWhenFocusLeaves);
      popup?.removeEventListener("keydown", moveBetweenMenuItems);
      for (const dismissal of dismissals) clearTimeout(dismissal);
    };
  }, [options.open, popupRef]);

  return { containerRef, popupRef };
}

export function useModalLifecycle<ElementType extends HTMLElement>(
  onDismiss: () => void,
  initialFocus: LayerInitialFocus,
): RefObject<ElementType | null> {
  return useDismissibleLayer<ElementType>({
    open: true,
    onDismiss,
    initialFocus,
    restoreFocus: true,
    trapFocus: true,
  });
}
