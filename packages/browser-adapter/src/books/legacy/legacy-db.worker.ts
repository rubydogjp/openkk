import sqlite3InitModule, { type Sqlite3Static } from "@sqlite.org/sqlite-wasm";

type DbLocation = { vfsName: string; dbFileName: string };

type Incoming = { id: number; type: "export"; payload: DbLocation };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<Incoming>) => void) | null;
  postMessage(message: unknown): void;
};

function holdUntilWorkerEnds(): Promise<void> {
  return new Promise<void>(() => {});
}

async function acquireSingleTabLock(name: string): Promise<void> {
  if (typeof navigator === "undefined" || navigator.locks == null) return;
  const locks = navigator.locks;
  const acquiredImmediately = await new Promise<boolean>((resolve) => {
    void locks.request(
      name,
      { mode: "exclusive", ifAvailable: true },
      (lock) => {
        resolve(lock != null);
        return lock != null ? holdUntilWorkerEnds() : null;
      },
    );
  });
  if (acquiredImmediately) return;
  workerScope.postMessage({ event: "waiting_for_another_tab" });
  await new Promise<void>((resolve) => {
    void locks.request(name, { mode: "exclusive" }, () => {
      resolve();
      return holdUntilWorkerEnds();
    });
  });
}

const SQLITE_CONFIG_WITHOUT_THE_VFS_THIS_WORKER_DOES_NOT_USE = {
  disable: { vfs: { opfs: true, "opfs-wl": true } },
};

async function openPool(location: DbLocation) {
  await acquireSingleTabLock(`openkk-db:${location.dbFileName}`);
  Object.assign(globalThis, {
    sqlite3ApiConfig: SQLITE_CONFIG_WITHOUT_THE_VFS_THIS_WORKER_DOES_NOT_USE,
  });
  const sqlite3 = await sqlite3InitModule();
  const pool = await sqlite3.installOpfsSAHPoolVfs({ name: location.vfsName });
  return { sqlite3, pool };
}

const ROLLBACK_JOURNAL_SUFFIX = "-journal";
const ROLLBACK_COPY_NAME = "/openkk-legacy-rollback-copy.sqlite3";
const VFS_THAT_ROLLS_BACK_AN_UNFINISHED_WRITE = "unix-none";

function exportCopyAfterRollback(
  sqlite3: Sqlite3Static,
  database: Uint8Array,
  journal: Uint8Array,
): Uint8Array | null {
  try {
    sqlite3.capi.sqlite3_js_posix_create_file(ROLLBACK_COPY_NAME, database);
    sqlite3.capi.sqlite3_js_posix_create_file(
      `${ROLLBACK_COPY_NAME}${ROLLBACK_JOURNAL_SUFFIX}`,
      journal,
    );
    const copy = new sqlite3.oo1.DB(
      ROLLBACK_COPY_NAME,
      "w",
      VFS_THAT_ROLLS_BACK_AN_UNFINISHED_WRITE,
    );
    try {
      copy.exec("SELECT count(*) FROM sqlite_master");
      return sqlite3.capi.sqlite3_js_db_export(copy);
    } finally {
      copy.close();
    }
  } catch (error) {
    console.error(
      "[openkk] the unfinished write of the previous version's database could not be rolled back, so the database is read as it is:",
      error,
    );
    return null;
  }
}

async function exportDb(location: DbLocation): Promise<Uint8Array | null> {
  const { sqlite3, pool } = await openPool(location);
  const storedNames = [location.dbFileName, `/${location.dbFileName}`];
  const storedName = pool
    .getFileNames()
    .find((name) => storedNames.includes(name));
  if (storedName == null) return null;
  const journalName = pool
    .getFileNames()
    .find((name) => name === `${storedName}${ROLLBACK_JOURNAL_SUFFIX}`);
  if (journalName != null) {
    const rolledBack = exportCopyAfterRollback(
      sqlite3,
      await pool.exportFile(storedName),
      await pool.exportFile(journalName),
    );
    if (rolledBack != null) return rolledBack;
  }
  try {
    const opfsDb = new pool.OpfsSAHPoolDb(location.dbFileName);
    try {
      return sqlite3.capi.sqlite3_js_db_export(opfsDb);
    } finally {
      opfsDb.close();
    }
  } catch (error) {
    console.error(
      "[openkk] the previous version's database could not be read as a database, so its file is read as it is:",
      error,
    );
    return await pool.exportFile(storedName);
  }
}

async function handle(message: Incoming): Promise<unknown> {
  switch (message.type) {
    case "export":
      return exportDb(message.payload);
  }
}

workerScope.onmessage = async (event) => {
  const message = event.data;
  try {
    const result = await handle(message);
    workerScope.postMessage({ id: message.id, ok: true, result });
  } catch (error) {
    workerScope.postMessage({
      id: message.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
