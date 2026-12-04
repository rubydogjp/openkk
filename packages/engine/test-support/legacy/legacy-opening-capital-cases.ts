type BalanceLine = readonly [accountId: string, amount: number];

export type LegacyOpeningCapitalCase = {
  opening: string;
  completed: boolean;
  stored: readonly BalanceLine[];
  read: readonly BalanceLine[];
};

export const LEGACY_OPENING_CAPITAL_CASES: readonly LegacyOpeningCapitalCase[] =
  [
    {
      opening: "carried by 26.1 without the capital",
      completed: true,
      stored: [
        ["a:その他の預金", 426_000],
        ["l:未払金", 70_000],
      ],
      read: [
        ["a:その他の預金", 426_000],
        ["l:未払金", 70_000],
        ["l:元入金", 356_000],
      ],
    },
    {
      opening: "carried again by 26.1 with the capital of the year before",
      completed: true,
      stored: [
        ["a:その他の預金", 356_000],
        ["l:元入金", 150_000],
        ["a:売掛金", 140_000],
      ],
      read: [
        ["a:その他の預金", 356_000],
        ["a:売掛金", 140_000],
        ["l:元入金", 496_000],
      ],
    },
    {
      opening: "owing more than it owns",
      completed: true,
      stored: [
        ["a:現金", 20_000],
        ["l:元入金", 500],
        ["l:借入金", 50_000],
      ],
      read: [
        ["a:現金", 20_000],
        ["l:借入金", 50_000],
        ["a:元入金", 30_000],
      ],
    },
    {
      opening: "holding a negative capital on the asset side that is wrong",
      completed: true,
      stored: [
        ["a:現金", 20_000],
        ["a:元入金", 10_000],
        ["l:借入金", 50_000],
      ],
      read: [
        ["a:現金", 20_000],
        ["l:借入金", 50_000],
        ["a:元入金", 30_000],
      ],
    },
    {
      opening:
        "out of balance only by its capital, as assets equal liabilities",
      completed: true,
      stored: [
        ["a:現金", 1_000],
        ["l:元入金", 300],
        ["l:借入金", 1_000],
      ],
      read: [
        ["a:現金", 1_000],
        ["l:借入金", 1_000],
      ],
    },
    {
      opening: "not completed",
      completed: false,
      stored: [["a:現金", 1_000]],
      read: [["a:現金", 1_000]],
    },
    {
      opening: "in balance",
      completed: true,
      stored: [
        ["a:現金", 1_000],
        ["l:元入金", 1_000],
      ],
      read: [
        ["a:現金", 1_000],
        ["l:元入金", 1_000],
      ],
    },
  ];
