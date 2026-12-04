import type {
  VirtualEntrySource,
  VirtualEntrySourceKind,
} from "@rubydogjp/openkk-driver";

const VIRTUAL_ENTRY_NOTES: Record<VirtualEntrySourceKind, string> = {
  fixed_asset:
    "この仕訳は、補助の画面に入れた内容から作られる見込みの仕訳です。本締めのときに仕訳として記録されます。",
  opening_carryover:
    "この仕訳は、前の期間から引き継いだ再振替です。本締めのときに仕訳として記録されます。",
  business_rate_transfer:
    "この仕訳は、各仕訳の事業割合から作られる見込みの仕訳です。本締めのときに仕訳として記録されます。",
};

export function virtualEntryTitle(virtual: VirtualEntrySource): string {
  return virtual.assistHref == null ? virtual.label : `補助 / ${virtual.label}`;
}

export function virtualEntryNote(virtual: VirtualEntrySource): string {
  return VIRTUAL_ENTRY_NOTES[virtual.kind];
}
