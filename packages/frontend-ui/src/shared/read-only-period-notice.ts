import type {
  EditingPolicy,
  FiscalPeriodPhase,
} from "@rubydogjp/openkk-driver";

const PRE_CLOSED_READ_ONLY_NOTICE =
  "仮締めしたので編集できません。手順 4 の「取り消す」で仮締めを取り消すと直せます。";
const CLOSED_READ_ONLY_NOTICE = "本締めした期間は編集できません。";

export function readOnlyPeriodNotice(
  phase: FiscalPeriodPhase | null,
  editingPolicy: EditingPolicy,
): string | null {
  if (editingPolicy.locked) return editingPolicy.lockedNotice;
  if (phase === "pre_closing") return PRE_CLOSED_READ_ONLY_NOTICE;
  if (phase === "post_closing") return CLOSED_READ_ONLY_NOTICE;
  return null;
}
