import { engineConflictError } from "@rubydogjp/openkk-engine";

import type { SqlDb } from "./sql-db.js";

export const LAST_CHANGED_AT_META_KEY = "last_changed_at";

export const LAST_CHANGED_AT_QUERY = `SELECT value FROM openkk_meta WHERE key = '${LAST_CHANGED_AT_META_KEY}'`;

export const RESTORE_LAST_CHANGED_AT_SQL = `INSERT OR REPLACE INTO openkk_meta(key, value) VALUES('${LAST_CHANGED_AT_META_KEY}', ?)`;

const TOTAL_CHANGES_QUERY = "SELECT total_changes()";

export const LARGEST_LAST_CHANGED_AT_IN_A_BOOK_FILE = 8_640_000_000_000_000;

const STAMP_CHANGE_SQL = `
INSERT INTO openkk_meta(key, value) VALUES('${LAST_CHANGED_AT_META_KEY}', ?)
ON CONFLICT(key) DO UPDATE SET value = CAST(
  MIN(
    MAX(CAST(openkk_meta.value AS INTEGER) + 1, CAST(excluded.value AS INTEGER)),
    ${LARGEST_LAST_CHANGED_AT_IN_A_BOOK_FILE}
  )
  AS TEXT
)`.trim();

const WHOLE_NUMBER_TEXT = /^(0|[1-9]\d*)$/;

export function parseLastChangedAt(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  if (!WHOLE_NUMBER_TEXT.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export async function totalChanges(db: SqlDb): Promise<number> {
  const rows = (await db.exec({
    sql: TOTAL_CHANGES_QUERY,
    returnValue: "resultRows",
    rowMode: "array",
  })) as Array<[number]>;
  return Number(rows[0]?.[0] ?? 0);
}

export const CHANGE_STAMP_AT_ITS_LARGEST_MESSAGE =
  "この帳簿は最後に変えた時刻が上限に達しているため、変更できません";

export async function stampChange(db: SqlDb, now: number): Promise<void> {
  const rows = (await db.exec({
    sql: LAST_CHANGED_AT_QUERY,
    returnValue: "resultRows",
    rowMode: "array",
  })) as Array<[unknown]>;
  const stamp = parseLastChangedAt(rows[0]?.[0] ?? null);
  if (stamp != null && stamp >= LARGEST_LAST_CHANGED_AT_IN_A_BOOK_FILE) {
    throw engineConflictError(
      "book change stamp is at its largest value, so a change could not be told apart",
      CHANGE_STAMP_AT_ITS_LARGEST_MESSAGE,
    );
  }
  await db.exec({ sql: STAMP_CHANGE_SQL, bind: [String(now)] });
}
