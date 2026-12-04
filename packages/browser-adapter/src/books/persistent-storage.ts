export type PersistentStorage = Pick<StorageManager, "persist" | "persisted">;

function isPersistentStorage(value: unknown): value is PersistentStorage {
  return (
    typeof value === "object" &&
    value != null &&
    "persist" in value &&
    typeof value.persist === "function" &&
    "persisted" in value &&
    typeof value.persisted === "function"
  );
}

export function browserPersistentStorage(): PersistentStorage | null {
  const storage: unknown =
    typeof navigator === "object" ? navigator.storage : null;
  return isPersistentStorage(storage) ? storage : null;
}

export async function requestPersistentStorage(
  storage: PersistentStorage | null,
): Promise<void> {
  if (storage == null) return;
  try {
    if (!(await storage.persisted())) await storage.persist();
  } catch (error) {
    console.warn(
      "[openkk] the browser did not take the request to keep the books:",
      error,
    );
  }
}

export function requestBrowserPersistentStorage(): Promise<void> {
  return requestPersistentStorage(browserPersistentStorage());
}
