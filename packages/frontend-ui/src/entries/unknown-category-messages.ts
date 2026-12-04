import type { UnknownCategoryValues } from "@rubydogjp/openkk-driver";

import {
  NAMES_SHOWN_IN_A_MESSAGE,
  namesInAMessage,
} from "../shared/names-in-a-message.js";

export function unknownCategoryMessages(
  unknown: UnknownCategoryValues,
): string[] {
  return [
    ...(unknown.tax.length > 0
      ? [
          `未知の税区分があります。カスタム値(${namesInAMessage(unknown.tax, NAMES_SHOWN_IN_A_MESSAGE)})として取り込みますか？`,
        ]
      : []),
    ...(unknown.business.length > 0
      ? [
          `未知の事業区分があります。カスタム値(${namesInAMessage(unknown.business, NAMES_SHOWN_IN_A_MESSAGE)})として取り込みますか？`,
        ]
      : []),
  ];
}
