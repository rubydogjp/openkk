import {
  BACKUP_LARGER_THAN_A_BOOK_MESSAGE,
  MAX_BOOK_FILE_BYTES,
} from "@rubydogjp/openkk-driver";
import type {
  FiscalPeriodApiRecord,
  OpenkkBackendPort,
} from "@rubydogjp/openkk-driver";

import { CliUsageError, cliRefusal, type CliOutput } from "./cli-output.js";

export const CLI_STRING_OPTIONS = [
  "name",
  "start",
  "end",
  "date",
  "debit",
  "credit",
  "amount",
  "description",
  "business-rate",
  "format",
  "out",
  "from",
  "from-period",
  "items",
  "account",
  "cost",
  "life",
  "opening-book-value",
  "paid-from",
  "price",
  "proceeds-to",
  "reversals",
] as const;

export const CLI_FLAG_OPTIONS = ["json", "yes"] as const;

export type CliStringOption = (typeof CLI_STRING_OPTIONS)[number];
export type CliFlagOption = (typeof CLI_FLAG_OPTIONS)[number];

export type CliOptions = {
  name: string | null;
  start: string | null;
  end: string | null;
  date: string | null;
  debit: string | null;
  credit: string | null;
  amount: string | null;
  description: string | null;
  businessRate: string | null;
  format: string | null;
  out: string | null;
  from: string | null;
  fromPeriod: string | null;
  items: string | null;
  account: string | null;
  cost: string | null;
  life: string | null;
  openingBookValue: string | null;
  paidFrom: string | null;
  price: string | null;
  proceedsTo: string | null;
  reversals: string | null;
  json: boolean;
  yes: boolean;
};

export function readCliOptions(
  text: (option: CliStringOption) => string | null,
  flag: (option: CliFlagOption) => boolean,
): CliOptions {
  return {
    name: text("name"),
    start: text("start"),
    end: text("end"),
    date: text("date"),
    debit: text("debit"),
    credit: text("credit"),
    amount: text("amount"),
    description: text("description"),
    businessRate: text("business-rate"),
    format: text("format"),
    out: text("out"),
    from: text("from"),
    fromPeriod: text("from-period"),
    items: text("items"),
    account: text("account"),
    cost: text("cost"),
    life: text("life"),
    openingBookValue: text("opening-book-value"),
    paidFrom: text("paid-from"),
    price: text("price"),
    proceedsTo: text("proceeds-to"),
    reversals: text("reversals"),
    json: flag("json"),
    yes: flag("yes"),
  };
}

export type CliFiles = {
  resolve(target: string): string;
  exists(filePath: string): boolean;
  isFolder(filePath: string): boolean;
  size(filePath: string): number;
  readBytes(filePath: string): Uint8Array;
  writeText(filePath: string, text: string): void;
  claimNewFile(filePath: string): void;
  rename(fromPath: string, toPath: string): void;
  removeBook(filePath: string): void;
  removeIfInterrupted(filePath: string): () => void;
};

export type CliBook = {
  backend: OpenkkBackendPort;
  copyFiscalPeriodInto(
    fiscalPeriodId: string,
    targetPath: string,
  ): Promise<void>;
  readAtOneMoment<Result>(read: () => Promise<Result>): Promise<Result>;
  close(): void;
};

export type CliBookAccess = "read" | "write" | "create";

export type CliBooks = {
  open(filePath: string, access: CliBookAccess): Promise<CliBook>;
};

export type CliCommandContext = {
  backend: OpenkkBackendPort;
  bookPath: string;
  userOption: string | null;
  output: CliOutput;
  files: CliFiles;
  books: CliBooks;
  args: string[];
  options: CliOptions;
  copyFiscalPeriodInto(
    fiscalPeriodId: string,
    targetPath: string,
  ): Promise<void>;
  today(): Date;
};

export async function requireFiscalPeriod(
  backend: OpenkkBackendPort,
  id: string | null,
): Promise<FiscalPeriodApiRecord> {
  if (id == null || id === "") {
    throw new CliUsageError("会計期間の ID を指定してください");
  }
  const period = (await backend.fiscalPeriods.getAll()).find(
    (candidate) => candidate.id === id,
  );
  if (period == null) {
    throw cliRefusal(`会計期間 ${id} はありません`);
  }
  return period;
}

function assertNoFileAt(context: CliCommandContext, filePath: string): void {
  if (context.files.exists(filePath)) {
    throw cliRefusal(`すでにファイルがあります: ${filePath}`);
  }
}

const UNFINISHED_BOOK_SUFFIX = ".unfinished";

async function writeBookUnderWorkingName<Written>(
  context: CliCommandContext,
  filePath: string,
  build: (workingPath: string) => Promise<Written>,
): Promise<Written> {
  assertNoFileAt(context, filePath);
  const workingPath = `${filePath}${UNFINISHED_BOOK_SUFFIX}`;
  context.files.claimNewFile(filePath);
  const stopWatchingFile = context.files.removeIfInterrupted(filePath);
  const stopWatchingWorkingFile =
    context.files.removeIfInterrupted(workingPath);
  let finished = false;
  try {
    context.files.removeBook(workingPath);
    const written = await build(workingPath);
    context.files.rename(workingPath, filePath);
    finished = true;
    return written;
  } finally {
    if (!finished) {
      context.files.removeBook(workingPath);
      context.files.removeBook(filePath);
    }
    stopWatchingWorkingFile();
    stopWatchingFile();
  }
}

export async function writeNewBook<Written>(
  context: CliCommandContext,
  filePath: string,
  write: (book: CliBook) => Promise<Written>,
): Promise<Written> {
  return writeBookUnderWorkingName(context, filePath, async (workingPath) => {
    context.files.claimNewFile(workingPath);
    const book = await context.books.open(workingPath, "create");
    try {
      return await write(book);
    } finally {
      book.close();
    }
  });
}

export async function writeCopiedBook(
  context: CliCommandContext,
  filePath: string,
  copy: (workingPath: string) => Promise<void>,
): Promise<void> {
  await writeBookUnderWorkingName(context, filePath, async (workingPath) => {
    await copy(workingPath);
    if (context.files.size(workingPath) > MAX_BOOK_FILE_BYTES) {
      throw cliRefusal(BACKUP_LARGER_THAN_A_BOOK_MESSAGE);
    }
  });
}

export function writeNewTextFile(
  context: CliCommandContext,
  filePath: string,
  text: string,
): void {
  assertNoFileAt(context, filePath);
  context.files.writeText(filePath, text);
}

export async function openExistingBook(
  context: CliCommandContext,
  filePath: string,
): Promise<CliBook> {
  if (!context.files.exists(filePath)) {
    throw cliRefusal(`帳簿ファイルがありません: ${filePath}`);
  }
  if (context.files.isFolder(filePath)) {
    throw cliRefusal(
      `帳簿ファイルの場所にフォルダが指定されています: ${filePath}`,
    );
  }
  return context.books.open(filePath, "read");
}
