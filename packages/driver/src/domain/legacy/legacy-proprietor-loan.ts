import type { BookAccountType } from "../entries/book-account.js";

const PROPRIETOR_LOAN_ACCOUNT_NAME = "事業主借";

export function withLegacyProprietorLoanAsEquity(
  accountName: string,
  accountType: BookAccountType,
): BookAccountType {
  return accountName.trim() === PROPRIETOR_LOAN_ACCOUNT_NAME &&
    accountType === "liability"
    ? "equity"
    : accountType;
}
