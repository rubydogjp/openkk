import { CliUsageError } from "./cli-output.js";
import type { CliOptions } from "./command-context.js";
import { requireJournalFileKind } from "./commands/entries.js";
import { assertFixedAssetOptions } from "./commands/fixed-assets.js";
import { parseCarryItems } from "./commands/opening.js";
import { parseReversalsOption } from "./commands/records.js";
import { assertFiscalPeriodInput } from "./commands/periods.js";
import { requireReportKind } from "./commands/report.js";

type CliArgumentSlot =
  "fiscalPeriodId" | "fixedAssetId" | "importFile" | "zipFile" | "reportKind";
type CliOptionName = keyof CliOptions;

type CliCommandShape = {
  slots: readonly CliArgumentSlot[];
  options: readonly CliOptionName[];
  takesMoreArguments: boolean;
};

const MISSING_ARGUMENT_MESSAGES: Record<CliArgumentSlot, string> = {
  fiscalPeriodId: "会計期間の ID を指定してください",
  fixedAssetId:
    "固定資産の ID を指定してください (fixed-assets list <期間id> で見られます)",
  importFile: "取り込むファイルを指定してください",
  zipFile: "取り込む zip ファイルを指定してください",
  reportKind:
    "report <期間id> のあとに journal / ledger / fs / details を指定してください",
};

const OPTION_FLAGS: Record<CliOptionName, string> = {
  name: "--name",
  start: "--start",
  end: "--end",
  date: "--date",
  debit: "--debit",
  credit: "--credit",
  amount: "--amount",
  description: "--description",
  businessRate: "--business-rate",
  format: "--format",
  out: "--out",
  from: "--from",
  fromPeriod: "--from-period",
  items: "--items",
  account: "--account",
  cost: "--cost",
  life: "--life",
  openingBookValue: "--opening-book-value",
  paidFrom: "--paid-from",
  price: "--price",
  proceedsTo: "--proceeds-to",
  reversals: "--reversals",
  json: "--json",
  yes: "--yes",
};

function shape(
  slots: readonly CliArgumentSlot[],
  options: readonly CliOptionName[],
): CliCommandShape {
  return { slots, options, takesMoreArguments: false };
}

function shapeTakingMoreArguments(
  slots: readonly CliArgumentSlot[],
  options: readonly CliOptionName[],
): CliCommandShape {
  return { slots, options, takesMoreArguments: true };
}

const FIXED_ASSET_EDIT_OPTIONS: readonly CliOptionName[] = [
  "name",
  "account",
  "date",
  "cost",
  "life",
  "openingBookValue",
  "businessRate",
  "paidFrom",
  "yes",
  "json",
];

const SUBCOMMAND_SHAPES = new Map<string, ReadonlyMap<string, CliCommandShape>>(
  [
    [
      "periods",
      new Map([
        ["list", shape([], ["json"])],
        ["show", shape(["fiscalPeriodId"], ["json"])],
        ["create", shape([], ["name", "start", "end", "json"])],
        [
          "update",
          shape(["fiscalPeriodId"], ["name", "start", "end", "yes", "json"]),
        ],
        ["delete", shape(["fiscalPeriodId"], ["yes", "json"])],
        ["start", shape(["fiscalPeriodId"], ["json"])],
        ["receive", shape(["fiscalPeriodId"], ["json"])],
        [
          "next",
          shape(
            ["fiscalPeriodId"],
            ["name", "start", "end", "out", "reversals", "json"],
          ),
        ],
        ["export", shape(["fiscalPeriodId"], ["out", "json"])],
      ]),
    ],
    [
      "opening",
      new Map([
        ["show", shape(["fiscalPeriodId"], ["json"])],
        ["set", shapeTakingMoreArguments(["fiscalPeriodId"], ["yes", "json"])],
        [
          "carry",
          shape(
            ["fiscalPeriodId"],
            ["from", "fromPeriod", "items", "reversals", "yes", "json"],
          ),
        ],
      ]),
    ],
    [
      "entries",
      new Map([
        ["list", shape(["fiscalPeriodId"], ["json"])],
        [
          "add",
          shape(
            ["fiscalPeriodId"],
            [
              "date",
              "debit",
              "credit",
              "amount",
              "description",
              "businessRate",
              "json",
            ],
          ),
        ],
        [
          "import",
          shape(["fiscalPeriodId", "importFile"], ["format", "yes", "json"]),
        ],
        ["export", shape(["fiscalPeriodId"], ["format", "out"])],
      ]),
    ],
    [
      "closing",
      new Map([
        ["pre", shape(["fiscalPeriodId"], ["yes"])],
        ["cancel", shape(["fiscalPeriodId"], [])],
        ["final", shape(["fiscalPeriodId"], ["yes"])],
      ]),
    ],
    [
      "fixed-assets",
      new Map([
        ["list", shape(["fiscalPeriodId"], ["json"])],
        ["add", shape(["fiscalPeriodId"], FIXED_ASSET_EDIT_OPTIONS)],
        [
          "update",
          shape(["fiscalPeriodId", "fixedAssetId"], FIXED_ASSET_EDIT_OPTIONS),
        ],
        [
          "sell",
          shape(
            ["fiscalPeriodId", "fixedAssetId"],
            ["date", "price", "proceedsTo", "json"],
          ),
        ],
        ["scrap", shape(["fiscalPeriodId", "fixedAssetId"], ["date", "json"])],
        [
          "cancel-disposal",
          shape(["fiscalPeriodId", "fixedAssetId"], ["json"]),
        ],
        ["delete", shape(["fiscalPeriodId", "fixedAssetId"], ["yes", "json"])],
      ]),
    ],
    ["archive", new Map([["import", shape(["zipFile"], ["json"])]])],
  ],
);

const COMMAND_SHAPES = new Map<string, CliCommandShape>([
  ["init", shape([], [])],
  ["report", shape(["fiscalPeriodId", "reportKind"], ["out"])],
]);

const CHECKS_BEFORE_OPENING_THE_BOOK = new Map<
  string,
  (positionals: readonly string[], options: CliOptions) => void
>([
  [
    "periods create",
    (_, options) => {
      if (
        options.name == null ||
        options.start == null ||
        options.end == null
      ) {
        throw new CliUsageError(
          "periods create には --name と --start と --end が要ります",
        );
      }
      assertFiscalPeriodInput(options.name, options.start, options.end, null);
    },
  ],
  [
    "entries add",
    (_, options) => {
      if (
        options.date == null ||
        options.debit == null ||
        options.credit == null ||
        options.amount == null ||
        options.description == null ||
        options.description.trim() === ""
      ) {
        throw new CliUsageError(
          "entries add には --date と --debit と --credit と --amount と --description が要ります",
        );
      }
    },
  ],
  [
    "entries import",
    (_, options) => {
      if (options.format != null) requireJournalFileKind(options.format);
    },
  ],
  [
    "entries export",
    (_, options) => {
      if (options.format != null) requireJournalFileKind(options.format);
    },
  ],
  [
    "opening carry",
    (_, options) => {
      parseCarryItems(options.items, options.reversals);
    },
  ],
  [
    "periods next",
    (_, options) => {
      if (options.reversals != null) parseReversalsOption(options.reversals);
    },
  ],
  [
    "report",
    (positionals) => {
      requireReportKind(positionals[1] ?? null);
    },
  ],
  ...["add", "update", "sell", "scrap"].map(
    (subcommand) =>
      [
        `fixed-assets ${subcommand}`,
        (_: readonly string[], options: CliOptions) =>
          assertFixedAssetOptions(subcommand, options),
      ] as const,
  ),
]);

export function assertCliCommandShape(
  command: string,
  args: readonly string[],
  options: CliOptions,
): void {
  const subcommands = SUBCOMMAND_SHAPES.get(command) ?? null;
  const commandShape = COMMAND_SHAPES.get(command) ?? null;
  let name: string;
  let found: CliCommandShape;
  let positionals: readonly string[];
  if (subcommands != null) {
    const [subcommand, ...rest] = args;
    if (subcommand == null) {
      throw new CliUsageError(
        `${command} のあとに ${[...subcommands.keys()].join(" / ")} を指定してください`,
      );
    }
    const subcommandShape = subcommands.get(subcommand) ?? null;
    if (subcommandShape == null) {
      throw new CliUsageError(
        `${command} ${subcommand} というコマンドはありません`,
      );
    }
    name = `${command} ${subcommand}`;
    found = subcommandShape;
    positionals = rest;
  } else if (commandShape != null) {
    name = command;
    found = commandShape;
    positionals = args;
  } else {
    throw new CliUsageError(`${command} というコマンドはありません`);
  }
  const missing = found.slots[positionals.length] ?? null;
  if (missing != null) {
    throw new CliUsageError(MISSING_ARGUMENT_MESSAGES[missing]);
  }
  if (!found.takesMoreArguments && positionals.length > found.slots.length) {
    throw new CliUsageError(
      `余分な引数があります: ${positionals.slice(found.slots.length).join(" ")}`,
    );
  }
  const unusable = (Object.keys(OPTION_FLAGS) as CliOptionName[]).find(
    (option) => {
      const value = options[option];
      return (
        value !== null && value !== false && !found.options.includes(option)
      );
    },
  );
  if (unusable != null) {
    throw new CliUsageError(
      `${OPTION_FLAGS[unusable]} は ${name} では使えません`,
    );
  }
  const checkBeforeOpening = CHECKS_BEFORE_OPENING_THE_BOOK.get(name) ?? null;
  if (checkBeforeOpening != null) checkBeforeOpening(positionals, options);
}
