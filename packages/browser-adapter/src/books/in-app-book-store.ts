import type { BookStore } from "@rubydogjp/openkk-db-shared/memory";

import { isNotFoundError } from "./file-system-errors.js";
import {
  IN_APP_BOOK_EXTENSION,
  IN_APP_BOOKS_DIRECTORY,
  PENDING_COPY_SUFFIX,
  READY_MARK_SUFFIX,
  type BookRequest,
} from "./in-app-book-protocol.js";

function isBookFileName(name: string): boolean {
  return name.endsWith(IN_APP_BOOK_EXTENSION);
}

export type InAppBookDirectory = {
  values(): AsyncIterable<{ kind: string; name: string }>;
  getFileHandle(
    name: string,
    options: { create: boolean },
  ): Promise<{ getFile(): Promise<File> }>;
};

export type InAppBookWriter = {
  send(request: BookRequest): Promise<void>;
};

export type InAppBookStoreDependencies = {
  openDirectory(): Promise<InAppBookDirectory>;
  writer: InAppBookWriter;
};

type WorkerFailure = { name: string; message: string };

type WorkerAnswer = { id: number; ok: boolean; error: WorkerFailure | null };

function workerFailure(failure: WorkerFailure | null): Error {
  const error = new Error(failure?.message ?? "in-app book failed");
  if (failure != null) error.name = failure.name;
  return error;
}

type DirectoryScan = {
  books: string[];
  interrupted: string[];
  finishedCopies: string[];
};

function interruptedBookName(fileName: string): string | null {
  for (const suffix of [PENDING_COPY_SUFFIX, READY_MARK_SUFFIX]) {
    if (!fileName.endsWith(suffix)) continue;
    const bookName = fileName.slice(0, -suffix.length);
    if (isBookFileName(bookName)) return bookName;
  }
  return null;
}

export function createInAppBookStore(
  dependencies: InAppBookStoreDependencies,
): BookStore {
  async function scan(): Promise<DirectoryScan> {
    const directory = await dependencies.openDirectory();
    const books: string[] = [];
    const interrupted = new Set<string>();
    const fileNames = new Set<string>();
    for await (const entry of directory.values()) {
      if (entry.kind !== "file") continue;
      fileNames.add(entry.name);
      if (isBookFileName(entry.name)) {
        books.push(entry.name);
        continue;
      }
      const bookName = interruptedBookName(entry.name);
      if (bookName != null) interrupted.add(bookName);
    }
    const finishedCopies = [...interrupted].filter(
      (name) =>
        fileNames.has(`${name}${READY_MARK_SUFFIX}`) &&
        fileNames.has(`${name}${PENDING_COPY_SUFFIX}`),
    );
    return {
      books: books.sort(),
      interrupted: [...interrupted],
      finishedCopies,
    };
  }

  async function recoverBestEffort(name: string): Promise<boolean> {
    try {
      await dependencies.writer.send({ type: "recover", name });
      return true;
    } catch (error) {
      console.error(
        `[openkk] the interrupted write of ${name} could not be finished; reading what was last written in full:`,
        error,
      );
      return false;
    }
  }

  async function exists(name: string): Promise<boolean> {
    return (await readFile(name)) != null;
  }

  async function readBytes(name: string): Promise<Uint8Array | null> {
    if (await exists(`${name}${READY_MARK_SUFFIX}`)) {
      const finishedCopy = await readFile(`${name}${PENDING_COPY_SUFFIX}`);
      if (finishedCopy != null) return finishedCopy;
    }
    return readFile(name);
  }

  async function readFile(name: string): Promise<Uint8Array | null> {
    const directory = await dependencies.openDirectory();
    try {
      const file = await (
        await directory.getFileHandle(name, { create: false })
      ).getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  }

  return {
    async list() {
      const first = await scan();
      if (first.interrupted.length === 0) return first.books;
      for (const name of first.interrupted) {
        if (!(await recoverBestEffort(name))) break;
      }
      const second = await scan();
      return [...new Set([...second.books, ...second.finishedCopies])].sort();
    },
    async read(name) {
      await recoverBestEffort(name);
      return readBytes(name);
    },
    async write(name, bytes) {
      await dependencies.writer.send({ type: "write", name, bytes });
    },
    async remove(name) {
      await dependencies.writer.send({ type: "remove", name });
    },
  };
}

export function createWorkerBookWriter(
  createWorker: () => Worker,
): InAppBookWriter {
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<
    number,
    { worker: Worker; resolve: () => void; reject: (error: Error) => void }
  >();

  function failAll(failed: Worker, reason: string): void {
    failed.terminate();
    if (worker === failed) worker = null;
    for (const [id, entry] of pending) {
      if (entry.worker !== failed) continue;
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  }

  function ensureWorker(): Worker {
    if (worker != null) return worker;
    const created = createWorker();
    created.onmessage = (event: MessageEvent<WorkerAnswer>) => {
      const entry = pending.get(event.data.id);
      if (entry == null) return;
      pending.delete(event.data.id);
      if (event.data.ok) entry.resolve();
      else entry.reject(workerFailure(event.data.error));
    };
    created.onerror = (event) => {
      failAll(created, event.message || "in-app book worker crashed");
    };
    created.onmessageerror = () => {
      failAll(created, "in-app book worker answer could not be read");
    };
    worker = created;
    return created;
  }

  return {
    send(request) {
      const id = nextId++;
      return new Promise<void>((resolve, reject) => {
        const target = ensureWorker();
        pending.set(id, { worker: target, resolve, reject });
        try {
          target.postMessage({ id, ...request });
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
  };
}

export function newInAppBookName(): string {
  return `${crypto.randomUUID()}${IN_APP_BOOK_EXTENSION}`;
}

export const inAppBookStore = createInAppBookStore({
  async openDirectory() {
    const root = await navigator.storage.getDirectory();
    return (await root.getDirectoryHandle(IN_APP_BOOKS_DIRECTORY, {
      create: true,
    })) as unknown as InAppBookDirectory;
  },
  writer: createWorkerBookWriter(
    () =>
      new Worker(new URL("./in-app-books.worker.js", import.meta.url), {
        type: "module",
      }),
  ),
});
