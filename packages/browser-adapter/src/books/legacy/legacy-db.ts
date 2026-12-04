import { isNotFoundError } from "../file-system-errors.js";

type LegacyDbExportOptions = {
  vfsName: string;
  dbFileName: string;
  onWaitingForAnotherTab: (() => void) | null;
};

type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

type WorkerEvent = { event: "waiting_for_another_tab" };

function isWorkerEvent(data: unknown): data is WorkerEvent {
  return (
    typeof data === "object" &&
    data != null &&
    "event" in data &&
    data.event === "waiting_for_another_tab"
  );
}

type SendToWorker = (type: string, payload: unknown) => Promise<unknown>;

function connectSqliteWorker(
  worker: Worker,
  onFatal: (error: Error) => void,
  onWaitingForAnotherTab: (() => void) | null,
): SendToWorker {
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let fatalError: Error | null = null;

  worker.onmessage = (event: MessageEvent<WorkerResponse | WorkerEvent>) => {
    if (isWorkerEvent(event.data)) {
      onWaitingForAnotherTab?.();
      return;
    }
    const response = event.data;
    const { id } = response;
    const entry = pending.get(id);
    if (entry == null) return;
    pending.delete(id);
    if (response.ok) entry.resolve(response.result);
    else entry.reject(new Error(response.error));
  };

  function failWorker(reason: string): void {
    if (fatalError != null) return;
    const error = new Error(reason);
    fatalError = error;
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(error);
    }
    onFatal(error);
  }
  worker.onerror = (event) => {
    failWorker(event.message || "sqlite worker crashed");
  };
  worker.onmessageerror = () => {
    failWorker("sqlite worker message deserialization failed");
  };

  function send(type: string, payload: unknown): Promise<unknown> {
    if (fatalError != null) return Promise.reject(fatalError);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ id, type, payload });
      } catch (error) {
        pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  return send;
}

function createSqliteWorker(): Worker {
  return new Worker(new URL("./legacy-db.worker.js", import.meta.url), {
    type: "module",
  });
}

function dbLocation(options: LegacyDbExportOptions) {
  return { vfsName: options.vfsName, dbFileName: options.dbFileName };
}

type PoolFileEntry =
  { kind: "file"; getFile(): Promise<Blob> } | { kind: "directory" };

type PoolDirectory = {
  getDirectoryHandle(
    name: string,
    options: { create: false },
  ): Promise<PoolDirectory>;
  values(): AsyncIterable<PoolFileEntry>;
};

const POOL_FILES_DIRECTORY = ".opaque";
const POOL_FILE_PATH_BYTES = 512;
const POOL_FILE_DATA_OFFSET = 4096;

async function storageRoot(): Promise<PoolDirectory | null> {
  const storage: unknown =
    typeof navigator === "object" ? navigator.storage : null;
  if (
    typeof storage !== "object" ||
    storage == null ||
    !("getDirectory" in storage) ||
    typeof storage.getDirectory !== "function"
  ) {
    return null;
  }
  return (await storage.getDirectory()) as PoolDirectory;
}

export async function hasLegacyDbStorage(vfsName: string): Promise<boolean> {
  const root = await storageRoot();
  if (root == null) return false;
  try {
    await root.getDirectoryHandle(`.${vfsName}`, { create: false });
    return true;
  } catch (error) {
    if (isNotFoundError(error)) return false;
    throw error;
  }
}

export async function readLegacyDbFileAsStored(location: {
  vfsName: string;
  dbFileName: string;
}): Promise<Uint8Array | null> {
  const root = await storageRoot();
  if (root == null) return null;
  let poolFiles: PoolDirectory;
  try {
    poolFiles = await (
      await root.getDirectoryHandle(`.${location.vfsName}`, { create: false })
    ).getDirectoryHandle(POOL_FILES_DIRECTORY, { create: false });
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
  const storedNames = new Set([location.dbFileName, `/${location.dbFileName}`]);
  for await (const entry of poolFiles.values()) {
    if (entry.kind !== "file") continue;
    const file = await entry.getFile();
    const header = new Uint8Array(
      await file.slice(0, POOL_FILE_PATH_BYTES).arrayBuffer(),
    );
    const pathEnd = header.indexOf(0);
    const storedPath = new TextDecoder().decode(
      pathEnd < 0 ? header : header.subarray(0, pathEnd),
    );
    if (storedNames.has(storedPath)) {
      return new Uint8Array(
        await file.slice(POOL_FILE_DATA_OFFSET).arrayBuffer(),
      );
    }
  }
  return null;
}

export async function exportLegacyDbBytes(
  options: LegacyDbExportOptions,
): Promise<Uint8Array | null> {
  if (!(await hasLegacyDbStorage(options.vfsName))) return null;
  const worker = createSqliteWorker();
  try {
    const send = connectSqliteWorker(
      worker,
      () => {},
      options.onWaitingForAnotherTab,
    );
    const bytes = await send("export", dbLocation(options));
    return bytes instanceof Uint8Array ? bytes : null;
  } finally {
    worker.terminate();
  }
}
