import { AppError } from "../../../domain/index.js";
import type {
  OpenkkFiscalPeriodLabel,
  OpenkkInAppBookInFile,
  OpenkkInAppBooksPort,
} from "../../../ports/index.js";
import {
  OpenkkBookFileError,
  OpenkkBookImportStoppedError,
  type OpenkkBookImportItem,
  type OpenkkBookImportPlan,
  type OpenkkBookImportResult,
  type OpenkkBookSaveTracking,
  type OpenkkLegacyBookChanges,
  type OpenkkLegacyDatabaseSave,
  type OpenkkLegacySetAsideFiscalPeriod,
  type OpenkkLegacyUnmovedFiscalPeriod,
} from "../book-files.js";

import {
  BLOCKED_IMPORT_PLAN_APPLIED,
  bookFileError,
  expectationOf,
  isBlockedImportItem,
} from "../book-import.js";

export type LegacyDatabaseFilePeriod = {
  fiscalPeriodId: string;
  label: OpenkkFiscalPeriodLabel;
  bytes: Uint8Array;
  setAside: OpenkkLegacySetAsideFiscalPeriod | null;
};

export type LegacyDatabaseFileSplit = {
  periods: readonly LegacyDatabaseFilePeriod[];
  unmovedFiscalPeriods: readonly OpenkkLegacyUnmovedFiscalPeriod[];
  mergedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[];
};

export type LegacyBookChangedPeriod = LegacyDatabaseFilePeriod & {
  movedLastChangedAt: number | null;
};

export type LegacyBookChangeSet = {
  changed: readonly LegacyBookChangedPeriod[];
  removed: readonly OpenkkFiscalPeriodLabel[];
  unmovedFiscalPeriods: readonly OpenkkLegacyUnmovedFiscalPeriod[] | null;
  accept(movedLastChangedAt: ReadonlyMap<string, number>): void;
};

export type LegacyBookWatch = {
  detectChanges(): Promise<LegacyBookChangeSet | null>;
};

class LegacyPeriodInTheWayError extends Error {
  constructor(readonly fiscalPeriodId: string) {
    super(
      `a fiscal period in the app stands where ${fiscalPeriodId} of the previous version would go`,
    );
    this.name = "LegacyPeriodInTheWayError";
  }
}

type LegacyPeriodNotMoved = {
  period: LegacyBookChangedPeriod;
  error: unknown;
};

function legacyMoveFailure(
  notMoved: readonly LegacyPeriodNotMoved[],
): AppError {
  const [first] = notMoved;
  const target =
    notMoved.length === 1 && first?.period.label.name != null
      ? `「${first.period.label.name}」`
      : ` ${notMoved.length} 件の会計期間`;
  const inTheWay = notMoved.every(
    ({ error }) => error instanceof LegacyPeriodInTheWayError,
  );
  return new AppError({
    messageForDeveloper:
      "legacy: some fiscal periods of the previous version could not be moved",
    messageForUser: inTheWay
      ? `アプリの中に日付の重なる会計期間があるので、前の版の${target}は移せませんでした`
      : `前の版の${target}を移せませんでした`,
    originalMessage: notMoved
      .map(({ error }) =>
        error instanceof Error ? error.message : String(error),
      )
      .join("\n"),
    statusCode: null,
    code: null,
  });
}

function sameLabel(
  left: OpenkkFiscalPeriodLabel,
  right: OpenkkFiscalPeriodLabel,
): boolean {
  return (
    left.name === right.name &&
    left.startDate === right.startDate &&
    left.endDate === right.endDate
  );
}

function sameUnmovedFiscalPeriod(
  left: OpenkkLegacyUnmovedFiscalPeriod,
  right: OpenkkLegacyUnmovedFiscalPeriod,
): boolean {
  return left.fiscalPeriodId == null || right.fiscalPeriodId == null
    ? left.fiscalPeriodId === right.fiscalPeriodId && sameLabel(left, right)
    : left.fiscalPeriodId === right.fiscalPeriodId;
}

function mergedFiscalPeriodsNotYetKnown(
  known: readonly OpenkkFiscalPeriodLabel[],
  merged: readonly OpenkkFiscalPeriodLabel[],
): OpenkkFiscalPeriodLabel[] {
  const unmatched = [...known];
  return merged.filter((period) => {
    const at = unmatched.findIndex((other) => sameLabel(other, period));
    if (at < 0) return true;
    unmatched.splice(at, 1);
    return false;
  });
}

type LegacyDatabaseFileImport = {
  planLegacyDatabaseFileImport(input: {
    split: LegacyDatabaseFileSplit;
    itemOf(period: OpenkkInAppBookInFile): OpenkkBookImportItem;
    rememberWhenMoved(fiscalPeriodIds: readonly string[]): void;
  }): Promise<OpenkkBookImportPlan>;
};

type LegacyBookTracking = Pick<
  OpenkkBookSaveTracking,
  | "getLegacyUnmovedFiscalPeriods"
  | "forgetLegacyUnmovedFiscalPeriod"
  | "getLegacySetAsideFiscalPeriods"
  | "closeLegacySetAsideNotice"
  | "forgetLegacySetAsideFiscalPeriod"
  | "getLegacyMergedFiscalPeriods"
  | "legacyDatabaseSave"
  | "getLegacyBookChanges"
  | "legacyChangesOverwritingApp"
  | "moveLegacyBookChanges"
>;

export function createLegacyBookTracking(input: {
  books: Pick<
    OpenkkInAppBooksPort,
    | "flush"
    | "importBookFile"
    | "inspectBookFile"
    | "lastChangedAt"
    | "problemOf"
  >;
  userId: string;
  unmovedFiscalPeriods: readonly OpenkkLegacyUnmovedFiscalPeriod[];
  rememberUnmovedFiscalPeriods:
    ((periods: readonly OpenkkLegacyUnmovedFiscalPeriod[]) => void) | null;
  setAsideFiscalPeriods: readonly OpenkkLegacySetAsideFiscalPeriod[];
  rememberSetAsideFiscalPeriods:
    ((periods: readonly OpenkkLegacySetAsideFiscalPeriod[]) => void) | null;
  mergedFiscalPeriods: readonly OpenkkFiscalPeriodLabel[];
  rememberMergedFiscalPeriods:
    ((periods: readonly OpenkkFiscalPeriodLabel[]) => void) | null;
  saveDatabaseFile:
    ((onWaitingForAnotherTab: () => void) => Promise<boolean>) | null;
  watch: LegacyBookWatch | null;
  notify(): void;
}): LegacyBookTracking & LegacyDatabaseFileImport {
  const saveLegacyDatabaseFile = input.saveDatabaseFile;
  let savingLegacyDatabase = false;
  let waitingToSaveLegacyDatabase = false;
  const legacyDatabaseSave: OpenkkLegacyDatabaseSave | null =
    saveLegacyDatabaseFile == null
      ? null
      : {
          isWaitingForAnotherTab: () => waitingToSaveLegacyDatabase,
          async save() {
            if (savingLegacyDatabase) return "already_saving";
            savingLegacyDatabase = true;
            try {
              const saved = await saveLegacyDatabaseFile(() => {
                waitingToSaveLegacyDatabase = true;
                input.notify();
              });
              return saved ? "saved" : "nothing_to_save";
            } finally {
              savingLegacyDatabase = false;
              if (waitingToSaveLegacyDatabase) {
                waitingToSaveLegacyDatabase = false;
                input.notify();
              }
            }
          },
        };

  let legacyChangeSet: LegacyBookChangeSet | null = null;
  let legacyChanges: OpenkkLegacyBookChanges | null = null;
  const legacyMovedInSession = new Map<string, number>();
  let legacyUnmovedFiscalPeriods = input.unmovedFiscalPeriods;
  let legacySetAsideFiscalPeriods = input.setAsideFiscalPeriods;
  let legacyMergedFiscalPeriods = input.mergedFiscalPeriods;

  function rememberLegacySetAsideFiscalPeriods(
    periods: readonly OpenkkLegacySetAsideFiscalPeriod[],
  ): void {
    input.rememberSetAsideFiscalPeriods?.(periods);
    legacySetAsideFiscalPeriods = periods;
  }

  function rememberLegacySetAsideFiscalPeriodsQuietly(
    periods: readonly OpenkkLegacySetAsideFiscalPeriod[],
  ): void {
    try {
      rememberLegacySetAsideFiscalPeriods(periods);
    } catch (error) {
      console.error(
        "[openkk] the entries set aside from the previous version could not be remembered:",
        error,
      );
      legacySetAsideFiscalPeriods = periods;
    }
  }

  function setAsideWith(
    fiscalPeriodId: string,
    setAside: OpenkkLegacySetAsideFiscalPeriod | null,
  ): OpenkkLegacySetAsideFiscalPeriod[] {
    return [
      ...legacySetAsideFiscalPeriods.filter(
        (period) => period.fiscalPeriodId !== fiscalPeriodId,
      ),
      ...(setAside == null ? [] : [setAside]),
    ];
  }

  function forgetSetAsideOf(fiscalPeriodIds: readonly string[]): void {
    const forgotten = new Set(fiscalPeriodIds);
    if (
      !legacySetAsideFiscalPeriods.some((period) =>
        forgotten.has(period.fiscalPeriodId),
      )
    ) {
      return;
    }
    rememberLegacySetAsideFiscalPeriodsQuietly(
      legacySetAsideFiscalPeriods.filter(
        (period) => !forgotten.has(period.fiscalPeriodId),
      ),
    );
  }

  function rememberLegacyUnmovedFiscalPeriods(
    periods: readonly OpenkkLegacyUnmovedFiscalPeriod[],
  ): void {
    legacyUnmovedFiscalPeriods = periods;
    input.rememberUnmovedFiscalPeriods?.(periods);
  }
  input.watch?.detectChanges().then(
    (changeSet) => {
      if (changeSet == null) return;
      if (changeSet.unmovedFiscalPeriods != null) {
        legacyUnmovedFiscalPeriods = changeSet.unmovedFiscalPeriods;
      }
      legacyChangeSet = changeSet;
      legacyChanges = {
        changedFiscalPeriods: changeSet.changed.map((period) => period.label),
        removedFiscalPeriods: changeSet.removed,
      };
      input.notify();
    },
    (error: unknown) => {
      console.error(
        "[openkk] the previous version's data could not be checked:",
        error,
      );
    },
  );

  function changedInAppSinceMoved(period: LegacyBookChangedPeriod): boolean {
    const current = input.books.lastChangedAt(period.fiscalPeriodId);
    return current != null && current !== period.movedLastChangedAt;
  }

  async function inspectLegacyPeriod(
    period: LegacyDatabaseFilePeriod,
  ): Promise<OpenkkInAppBookInFile> {
    let inspected: OpenkkInAppBookInFile[];
    try {
      inspected = await input.books.inspectBookFile(period.bytes, input.userId);
    } catch (error) {
      throw bookFileError(input.books, error);
    }
    const target = inspected.find(
      (candidate) => candidate.fiscalPeriod.id === period.fiscalPeriodId,
    );
    if (target == null) throw new OpenkkBookFileError("no_fiscal_period");
    return target;
  }

  async function moveLegacyPeriod(
    period: LegacyBookChangedPeriod,
  ): Promise<string> {
    const target = await inspectLegacyPeriod(period);
    if (
      target.relation.kind !== "new" &&
      target.relation.kind !== "same_period"
    ) {
      throw new LegacyPeriodInTheWayError(period.fiscalPeriodId);
    }
    try {
      await input.books.importBookFile(period.bytes, input.userId, [
        expectationOf(target),
      ]);
    } catch (error) {
      throw bookFileError(input.books, error);
    }
    return period.fiscalPeriodId;
  }

  async function moveLegacyBookChanges(): Promise<OpenkkBookImportResult> {
    const changeSet = legacyChangeSet;
    if (changeSet == null) {
      return { fiscalPeriodIds: [], allBooksStored: true };
    }
    const fiscalPeriodIds: string[] = [];
    const notMoved: LegacyPeriodNotMoved[] = [];
    for (const period of changeSet.changed) {
      if (legacyMovedInSession.has(period.fiscalPeriodId)) continue;
      const setAsideBefore = legacySetAsideFiscalPeriods;
      try {
        if (period.setAside != null) {
          rememberLegacySetAsideFiscalPeriods(
            setAsideWith(period.fiscalPeriodId, period.setAside),
          );
        }
        fiscalPeriodIds.push(await moveLegacyPeriod(period));
      } catch (error) {
        if (legacySetAsideFiscalPeriods !== setAsideBefore) {
          rememberLegacySetAsideFiscalPeriodsQuietly(setAsideBefore);
        }
        console.error(
          `[openkk] fiscal period ${period.fiscalPeriodId} of the previous version could not be moved:`,
          error,
        );
        notMoved.push({ period, error });
      }
    }
    for (const fiscalPeriodId of fiscalPeriodIds) {
      const lastChangedAt = input.books.lastChangedAt(fiscalPeriodId);
      if (lastChangedAt != null) {
        legacyMovedInSession.set(fiscalPeriodId, lastChangedAt);
      }
    }
    const movedAgain = new Set(fiscalPeriodIds);
    forgetSetAsideOf(
      changeSet.changed
        .filter(
          (period) =>
            movedAgain.has(period.fiscalPeriodId) && period.setAside == null,
        )
        .map((period) => period.fiscalPeriodId),
    );
    if (
      legacyUnmovedFiscalPeriods.some(
        (period) =>
          period.fiscalPeriodId != null &&
          movedAgain.has(period.fiscalPeriodId),
      )
    ) {
      rememberLegacyUnmovedFiscalPeriods(
        legacyUnmovedFiscalPeriods.filter(
          (period) =>
            period.fiscalPeriodId == null ||
            !movedAgain.has(period.fiscalPeriodId),
        ),
      );
    }
    try {
      if (legacyMovedInSession.size > 0) changeSet.accept(legacyMovedInSession);
    } catch (error) {
      console.error(
        "[openkk] the moved data of the previous version could not be remembered:",
        error,
      );
    }
    const remaining = notMoved.map(({ period }) => period);
    legacyChangeSet =
      remaining.length === 0 ? null : { ...changeSet, changed: remaining };
    legacyChanges =
      remaining.length === 0 && changeSet.removed.length === 0
        ? null
        : {
            changedFiscalPeriods: remaining.map((period) => period.label),
            removedFiscalPeriods: changeSet.removed,
          };
    const allBooksStored = await input.books.flush().then(
      () => true,
      () => false,
    );
    input.notify();
    if (notMoved.length > 0) throw legacyMoveFailure(notMoved);
    return { fiscalPeriodIds, allBooksStored };
  }

  function heldByTheApp(period: OpenkkLegacyUnmovedFiscalPeriod): boolean {
    return (
      period.fiscalPeriodId != null &&
      input.books.lastChangedAt(period.fiscalPeriodId) != null
    );
  }

  function rememberWhatTheFileDidNotGive(
    unmoved: readonly OpenkkLegacyUnmovedFiscalPeriod[],
    importedFiscalPeriodIds: ReadonlySet<string>,
  ): void {
    const stillUnmoved = legacyUnmovedFiscalPeriods.filter(
      (period) =>
        period.fiscalPeriodId == null ||
        !importedFiscalPeriodIds.has(period.fiscalPeriodId),
    );
    const notListed = unmoved.filter(
      (period) =>
        !heldByTheApp(period) &&
        !stillUnmoved.some((listed) => sameUnmovedFiscalPeriod(listed, period)),
    );
    if (
      notListed.length === 0 &&
      stillUnmoved.length === legacyUnmovedFiscalPeriods.length
    ) {
      return;
    }
    rememberLegacyUnmovedFiscalPeriods([...stillUnmoved, ...notListed]);
  }

  function rememberWhatTheFileMerged(
    merged: readonly OpenkkFiscalPeriodLabel[],
  ): void {
    const notYetKnown = mergedFiscalPeriodsNotYetKnown(
      legacyMergedFiscalPeriods,
      merged,
    );
    if (notYetKnown.length === 0) return;
    legacyMergedFiscalPeriods = [...legacyMergedFiscalPeriods, ...notYetKnown];
    try {
      input.rememberMergedFiscalPeriods?.(legacyMergedFiscalPeriods);
    } catch (error) {
      console.error(
        "[openkk] the fiscal periods merged from the file of the previous version could not be remembered:",
        error,
      );
    }
  }

  async function planLegacyDatabaseFileImport(plan: {
    split: LegacyDatabaseFileSplit;
    itemOf(period: OpenkkInAppBookInFile): OpenkkBookImportItem;
    rememberWhenMoved(fiscalPeriodIds: readonly string[]): void;
  }): Promise<OpenkkBookImportPlan> {
    const { split } = plan;
    const taken: Array<{
      period: LegacyDatabaseFilePeriod;
      inFile: OpenkkInAppBookInFile;
    }> = [];
    for (const period of split.periods) {
      taken.push({ period, inFile: await inspectLegacyPeriod(period) });
    }
    if (taken.length === 0) {
      throw new OpenkkBookFileError(
        split.unmovedFiscalPeriods.length > 0
          ? "not_a_book"
          : "no_fiscal_period",
      );
    }
    const items = taken.map(({ inFile }) => plan.itemOf(inFile));
    return {
      items,
      async apply() {
        if (items.some(isBlockedImportItem)) {
          throw new Error(BLOCKED_IMPORT_PLAN_APPLIED);
        }
        const incoming = taken.filter(
          (_, index) => items[index]!.case !== "same",
        );
        if (incoming.length === 0) {
          rememberWhatTheFileDidNotGive(split.unmovedFiscalPeriods, new Set());
          rememberWhatTheFileMerged(split.mergedFiscalPeriods);
          input.notify();
          return { fiscalPeriodIds: [], allBooksStored: true };
        }
        const fiscalPeriodIds: string[] = [];
        let stopped: { fiscalPeriodName: string; reason: unknown } | null =
          null;
        for (const { period, inFile } of incoming) {
          const setAsideBefore = legacySetAsideFiscalPeriods;
          try {
            if (period.setAside != null) {
              rememberLegacySetAsideFiscalPeriods(
                setAsideWith(period.fiscalPeriodId, period.setAside),
              );
            }
            await input.books.importBookFile(period.bytes, input.userId, [
              expectationOf(inFile),
            ]);
            fiscalPeriodIds.push(period.fiscalPeriodId);
          } catch (error) {
            if (legacySetAsideFiscalPeriods !== setAsideBefore) {
              rememberLegacySetAsideFiscalPeriodsQuietly(setAsideBefore);
            }
            stopped = {
              fiscalPeriodName: inFile.fiscalPeriod.name,
              reason: bookFileError(input.books, error),
            };
            break;
          }
        }
        if (stopped != null && fiscalPeriodIds.length === 0) {
          input.notify();
          throw stopped.reason;
        }
        const imported = new Set(fiscalPeriodIds);
        forgetSetAsideOf(
          incoming
            .filter(
              ({ period }) =>
                imported.has(period.fiscalPeriodId) && period.setAside == null,
            )
            .map(({ period }) => period.fiscalPeriodId),
        );
        rememberWhatTheFileDidNotGive(split.unmovedFiscalPeriods, imported);
        rememberWhatTheFileMerged(split.mergedFiscalPeriods);
        plan.rememberWhenMoved(fiscalPeriodIds);
        const allBooksStored = await input.books.flush().then(
          () => true,
          () => false,
        );
        input.notify();
        if (stopped != null) {
          throw new OpenkkBookImportStoppedError(
            fiscalPeriodIds.length,
            incoming.length,
            stopped.fiscalPeriodName,
            stopped.reason,
          );
        }
        return { fiscalPeriodIds, allBooksStored };
      },
    };
  }

  return {
    getLegacyUnmovedFiscalPeriods: () => legacyUnmovedFiscalPeriods,
    forgetLegacyUnmovedFiscalPeriod(period) {
      const index = legacyUnmovedFiscalPeriods.findIndex(
        (candidate) =>
          candidate.fiscalPeriodId === period.fiscalPeriodId &&
          candidate.name === period.name &&
          candidate.startDate === period.startDate &&
          candidate.endDate === period.endDate,
      );
      if (index < 0) return;
      rememberLegacyUnmovedFiscalPeriods(
        legacyUnmovedFiscalPeriods.filter((_, at) => at !== index),
      );
      input.notify();
    },
    getLegacySetAsideFiscalPeriods: () => legacySetAsideFiscalPeriods,
    closeLegacySetAsideNotice(fiscalPeriodId) {
      if (
        !legacySetAsideFiscalPeriods.some(
          (period) =>
            period.fiscalPeriodId === fiscalPeriodId && !period.noticeClosed,
        )
      ) {
        return;
      }
      rememberLegacySetAsideFiscalPeriodsQuietly(
        legacySetAsideFiscalPeriods.map((period) =>
          period.fiscalPeriodId === fiscalPeriodId
            ? { ...period, noticeClosed: true }
            : period,
        ),
      );
      input.notify();
    },
    forgetLegacySetAsideFiscalPeriod(fiscalPeriodId) {
      if (
        !legacySetAsideFiscalPeriods.some(
          (period) => period.fiscalPeriodId === fiscalPeriodId,
        )
      ) {
        return;
      }
      rememberLegacySetAsideFiscalPeriodsQuietly(
        setAsideWith(fiscalPeriodId, null),
      );
      input.notify();
    },
    getLegacyMergedFiscalPeriods: () => legacyMergedFiscalPeriods,
    planLegacyDatabaseFileImport,
    legacyDatabaseSave,
    getLegacyBookChanges: () => legacyChanges,
    legacyChangesOverwritingApp: () =>
      (legacyChangeSet?.changed ?? [])
        .filter(changedInAppSinceMoved)
        .map((period) => period.label),
    moveLegacyBookChanges,
  };
}
