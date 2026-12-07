import { CliUsageError } from "./cli-output.js";
import type { CliOptions } from "./command-context.js";
import { requireJournalFileKind } from "./commands/entries.js";
import { parseCarryItems } from "./commands/opening.js";
import { assertFiscalPeriodInput } from "./commands/periods.js";
import { requireReportKind } from "./commands/report.js";

type CliArgumentSlot =
  "fiscalPeriodId" | "importFile" | "zipFile" | "reportKind";
type CliOptionName = keyof CliOptions;

type CliCommandShape = {
  slots: readonly CliArgumentSlot[];
  options: readonly CliOptionName[];
  takesMoreArguments: boolean;
};

const MISSING_ARGUMENT_MESSAGES: Record<CliArgumentSlot, string> = {
  fiscalPeriodId: "会計期間の ID を指定してください",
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
          shape(["fiscalPeriodId"], ["name", "start", "end", "out", "json"]),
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
            ["from", "fromPeriod", "items", "yes", "json"],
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
      if (options.from == null) {
        throw new CliUsageError(
          "引き継ぎ元の帳簿ファイルを --from で指定してください",
        );
      }
      parseCarryItems(options.items);
    },
  ],
  [
    "report",
    (positionals) => {
      requireReportKind(positionals[1] ?? null);
    },
  ],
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
