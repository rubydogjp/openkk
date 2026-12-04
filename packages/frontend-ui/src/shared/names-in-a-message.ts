export const NAMES_SHOWN_IN_A_MESSAGE = 3;

const CLOSING_BRACKET_AT_THE_END = /[」』）]$/;

export function namesInAMessage(
  names: readonly string[],
  shownCount: number,
): string {
  const shown = names.slice(0, shownCount).join("、");
  const more = names.length - shownCount;
  if (more <= 0) return shown;
  const space = CLOSING_BRACKET_AT_THE_END.test(shown) ? "" : " ";
  return `${shown}${space}ほか ${more} 件`;
}
