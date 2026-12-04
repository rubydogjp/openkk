import {
  PRINT_HEADING_ROW_HEIGHT,
  printHeadingRowHtml,
  printTitleHtml,
  type PrintHeading,
} from "./print-heading.js";

const PAGE_WIDTH = 1123;
const PAGE_HEIGHT = 794;
const SIDE_PADDING = 37;
const TOP_PADDING = 11;
const BOTTOM_PADDING = 16;
const TITLE_FONT_SIZE = 16;
const TITLE_GAP = 19;
const TITLE_TOP = TOP_PADDING + PRINT_HEADING_ROW_HEIGHT;
const BODY_TOP = TITLE_TOP + TITLE_FONT_SIZE + TITLE_GAP;
const PAGE_NUMBER_FONT_SIZE = 12;
const PAGE_NUMBER_GAP = 12;
const BODY_BOTTOM = BOTTOM_PADDING + PAGE_NUMBER_FONT_SIZE + PAGE_NUMBER_GAP;
const BLUE = "#1D4ED8";

export const LANDSCAPE_PAGE_BODY_WIDTH = PAGE_WIDTH - 2 * SIDE_PADDING;
export const LANDSCAPE_PAGE_BODY_HEIGHT = PAGE_HEIGHT - BODY_TOP - BODY_BOTTOM;

export function buildLandscapePage(
  title: string,
  heading: PrintHeading,
  bodyHtml: string,
  pageNumber: number,
): string {
  return `<div class="bk-page" style="position:relative;width:${PAGE_WIDTH}px;min-height:${PAGE_HEIGHT}px;height:auto;overflow:visible;padding:${BODY_TOP}px ${SIDE_PADDING}px ${BODY_BOTTOM}px;">
${printHeadingRowHtml(heading, TOP_PADDING, SIDE_PADDING)}
<div style="position:absolute;top:${TITLE_TOP}px;left:${SIDE_PADDING}px;right:${SIDE_PADDING}px;text-align:center;color:${BLUE};font-weight:700;font-size:${TITLE_FONT_SIZE}px;line-height:1;">${printTitleHtml(title, heading)}</div>
<div>
${bodyHtml}
</div>
<div style="position:absolute;bottom:${BOTTOM_PADDING}px;left:${SIDE_PADDING}px;right:${SIDE_PADDING}px;text-align:center;color:${BLUE};font-size:${PAGE_NUMBER_FONT_SIZE}px;line-height:1;">− ${pageNumber} −</div>
</div>`;
}
