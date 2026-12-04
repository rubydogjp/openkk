const CLICKS_IN_A_SINGLE_CLICK = 1;

export function ignoringRepeatedClicks(
  handler: () => void,
): (event: { detail: number }) => void {
  return (event) => {
    if (event.detail > CLICKS_IN_A_SINGLE_CLICK) return;
    handler();
  };
}
