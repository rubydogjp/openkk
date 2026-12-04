"use client";

const ANNOUNCER_ID = "openkk-announcer";

function announcer(): HTMLElement {
  const existing = document.getElementById(ANNOUNCER_ID);
  if (existing != null) return existing;
  const region = document.createElement("div");
  region.id = ANNOUNCER_ID;
  region.setAttribute("aria-live", "polite");
  Object.assign(region.style, {
    position: "absolute",
    width: "1px",
    height: "1px",
    margin: "-1px",
    padding: "0",
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
    border: "0",
  });
  document.body.appendChild(region);
  return region;
}

export function prepareAnnouncer(): void {
  announcer();
}

export function announce(message: string): void {
  const region = announcer();
  region.textContent = "";
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}
