import type {
  MasterBookAccountApiRecord,
  MasterBookAccountApiBalanceSheetSection,
} from "../../ports/index.js";
import {
  BALANCE_SHEET_SECTION_LABELS,
  type BookAccountType,
} from "../../domain/index.js";

export type EntryMasterAccountOption = {
  id: string;
  name: string;
  selectionLabel: string;
  searchKana: string;
  accountType: BookAccountType;
  balanceSheetSection: MasterBookAccountApiBalanceSheetSection;
};

const HIRAGANA = /[\u3041-\u3096]/g;
const HIRAGANA_TO_KATAKANA = 0x60;
const VOICED_SOUND_MARKS = /[\u3099\u309A]/g;

function searchableKana(text: string): string {
  return text
    .normalize("NFKC")
    .replace(HIRAGANA, (letter) =>
      String.fromCharCode(letter.charCodeAt(0) + HIRAGANA_TO_KATAKANA),
    )
    .trim();
}

function withoutVoicedSoundMarks(kana: string): string {
  return kana.normalize("NFD").replace(VOICED_SOUND_MARKS, "");
}

export function accountMatchesQuery(
  option: EntryMasterAccountOption,
  query: string,
): boolean {
  const text = query.trim();
  if (text === "") return true;
  if (option.selectionLabel.toLowerCase().includes(text.toLowerCase())) {
    return true;
  }
  const kana = withoutVoicedSoundMarks(searchableKana(text));
  const key = withoutVoicedSoundMarks(option.searchKana);
  return (
    kana !== "" && key !== "" && (key.startsWith(kana) || kana.startsWith(key))
  );
}

export function buildEntryMasterAccountOptions(
  accounts: ReadonlyArray<MasterBookAccountApiRecord>,
): EntryMasterAccountOption[] {
  const groupedAccounts = new Map<string, MasterBookAccountApiRecord[]>();
  for (const account of accounts) {
    const key = `${account.accountType}:${account.name}`;
    const group = groupedAccounts.get(key) ?? [];
    group.push(account);
    groupedAccounts.set(key, group);
  }
  return accounts.map((account) => {
    const key = `${account.accountType}:${account.name}`;
    const group = groupedAccounts.get(key) ?? [];
    return {
      id: account.id,
      name: account.name,
      selectionLabel: `${account.name}${accountDisambiguation(account, group)}`,
      searchKana: searchableKana(account.kana),
      accountType: account.accountType,
      balanceSheetSection: account.balanceSheetSection,
    };
  });
}

function accountDisambiguation(
  account: MasterBookAccountApiRecord,
  group: ReadonlyArray<MasterBookAccountApiRecord>,
): string {
  if (group.length <= 1) return "";
  const sectionLabel =
    BALANCE_SHEET_SECTION_LABELS[account.balanceSheetSection];
  const sameSectionCount = group.filter(
    (candidate) =>
      candidate.balanceSheetSection === account.balanceSheetSection,
  ).length;
  if (sectionLabel !== "" && sameSectionCount === 1) {
    return `（${sectionLabel}）`;
  }
  const identifier =
    sectionLabel === "" ? account.id : `${sectionLabel}・${account.id}`;
  return `（${identifier}）`;
}
