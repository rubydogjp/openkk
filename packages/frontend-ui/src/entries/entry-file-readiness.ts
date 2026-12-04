export type EntriesNotReadyNotice = {
  tone: "warning" | "danger";
  message: string;
};

export const ENTRIES_LOADING_FOR_FILE_MESSAGE =
  "仕訳を読み込んでいます。読み込みが済んでから、もう一度お試しください。";
export const ENTRIES_NOT_LOADED_FOR_FILE_MESSAGE =
  "仕訳を読み込めていないので、ファイルを扱えません。画面を再読み込みしてください。";

export function entriesNotReadyForFileNotice(state: {
  loadFailed: boolean;
  loaded: boolean;
}): EntriesNotReadyNotice | null {
  if (state.loadFailed) {
    return { tone: "danger", message: ENTRIES_NOT_LOADED_FOR_FILE_MESSAGE };
  }
  if (!state.loaded) {
    return { tone: "warning", message: ENTRIES_LOADING_FOR_FILE_MESSAGE };
  }
  return null;
}
