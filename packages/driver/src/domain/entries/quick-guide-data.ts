export type QuickGuidePage =
  | "top"
  | "incoming"
  | "outgoing"
  | "transfer"
  | "salesAccrual"
  | "receivableCollection"
  | "ownerDeposit"
  | "expensePayable"
  | "expenseImmediateCash"
  | "expenseOwnerBorrow"
  | "liabilityRepayment"
  | "ownerWithdrawal"
  | "cashToBank"
  | "bankToCash"
  | "otherIncoming"
  | "otherSales"
  | "otherReceivableCollection"
  | "adjustment"
  | "prepaidPayment"
  | "prepaidDeferral"
  | "borrowing"
  | "lending"
  | "inventory";

export type QuickGuideTemplate = {
  debitAccountName: string;
  creditAccountName: string;
  description: string | null;
  businessRatePercent: number | null;
  withheldTaxAccountName: string | null;
};

export type QuickGuideOption =
  | {
      title: string;
      subtitle: string | null;
      nextPage: QuickGuidePage;
      template: null;
      close: false;
    }
  | {
      title: string;
      subtitle: string | null;
      nextPage: null;
      template: QuickGuideTemplate;
      close: false;
    }
  | {
      title: string;
      subtitle: string | null;
      nextPage: null;
      template: null;
      close: true;
    };

export function guideTitle(page: QuickGuidePage): string {
  switch (page) {
    case "top":
      return "簡単入力ガイド";
    case "incoming":
      return "簡単入力ガイド - 入金";
    case "outgoing":
      return "簡単入力ガイド - 出金";
    case "transfer":
      return "簡単入力ガイド - 資金移動";
    case "salesAccrual":
      return "売上の発生";
    case "receivableCollection":
      return "債権の回収";
    case "ownerDeposit":
      return "自己資金の入金";
    case "expensePayable":
      return "あと払い費用の発生";
    case "expenseImmediateCash":
      return "即払い費用の発生";
    case "expenseOwnerBorrow":
      return "事業主借り費用の発生";
    case "liabilityRepayment":
      return "負債の返済";
    case "ownerWithdrawal":
      return "自己資金の出金";
    case "cashToBank":
      return "現金を預金へ交換";
    case "bankToCash":
      return "預金を現金へ交換";
    case "otherIncoming":
      return "その他の入金";
    case "otherSales":
      return "その他の売上";
    case "otherReceivableCollection":
      return "その他の回収";
    case "adjustment":
      return "簡単入力ガイド - 決算・その他";
    case "prepaidPayment":
      return "1年分などのまとめ払い";
    case "prepaidDeferral":
      return "まとめ払いの来年以降の分";
    case "borrowing":
      return "借入と利息";
    case "lending":
      return "貸付と利息";
    case "inventory":
      return "仕入と在庫 (しーくりくりしー)";
  }
}

export function guideDescription(page: QuickGuidePage): string | null {
  switch (page) {
    case "top":
      return "入金 / 出金 / 資金移動 / 決算・その他 から近いケースを選んでください。";
    case "incoming":
      return "事業口座へ資金が入ってくるときの取引。";
    case "outgoing":
      return "事業口座から資金が出ていくときの取引。";
    case "transfer":
      return "事業資金・プライベート資金の移動に関する取引。";
    case "otherIncoming":
      return "売上以外の入金や、先に受け取ったお金を選びます。";
    case "otherSales":
      return "売掛金以外で売上を計上するケースを選びます。";
    case "otherReceivableCollection":
      return "売掛金以外の債権回収や現金回収を選びます。";
    case "adjustment":
      return "まとめ払い・借入・貸付・在庫など、期末の調整が要る取引。";
    case "prepaidPayment":
      return "払ったときは全額を経費にします。来年以降の分がある場合は、期末に「まとめ払いの来年以降の分」で前払費用へ移します。";
    case "prepaidDeferral":
      return "期末に、来年以降の分の金額だけを経費から前払費用へ移します。払ったときに事業割合を入れていたら、同じ事業割合にしてください (違うと経費がマイナスになります)。次の期間を作るときに再振替で選ぶと、翌期首に経費へ戻ります。";
    case "borrowing":
      return "返済額は元本と利息に分けて入力します。元本は借入金、利息は支払利息です。期末の未払の利息は、払った利息と同じ事業割合にしてください。";
    case "lending":
      return "返してもらった額は元本と利息に分けて入力します。元本は貸付金、利息は受取利息です。";
    case "inventory":
      return "期末に、期首の在庫を売上原価に入れ (しーくり)、期末に残った在庫を売上原価から除きます (くりしー)。金額は商品などの在庫だけにし、貯蔵品は入れません (貯蔵品は、期首の再振替か、使った分を経費へ振り替える仕訳で扱います)。\n期末の在庫の仕訳は、次の期間の再振替には選ばず、翌年も「期首の在庫を売上原価に入れる」で入力します。";
    default:
      return null;
  }
}

export function guideOptions(page: QuickGuidePage): QuickGuideOption[] {
  switch (page) {
    case "top":
      return [
        {
          title: "入金",
          subtitle: "売上、プライベート口座からの入金など",
          nextPage: "incoming",
          template: null,
          close: false,
        },
        {
          title: "出金",
          subtitle: "経費、プライベート口座への出金など",
          nextPage: "outgoing",
          template: null,
          close: false,
        },
        {
          title: "資金移動",
          subtitle: "現金と預金の交換、自己資金の出し入れ",
          nextPage: "transfer",
          template: null,
          close: false,
        },
        {
          title: "決算・その他",
          subtitle: "まとめ払い、借入・貸付と利息、仕入と在庫",
          nextPage: "adjustment",
          template: null,
          close: false,
        },
      ];

    case "adjustment":
      return [
        {
          title: "1年分などの料金をまとめて払った",
          subtitle: "保険料・サーバー代・年会費など",
          nextPage: "prepaidPayment",
          template: null,
          close: false,
        },
        {
          title: "期末: まとめ払いのうち来年以降の分を前払費用にする",
          subtitle: null,
          nextPage: "prepaidDeferral",
          template: null,
          close: false,
        },
        {
          title: "お金を借りた・返した・利息を払った",
          subtitle: null,
          nextPage: "borrowing",
          template: null,
          close: false,
        },
        {
          title: "お金を貸した・返してもらった・利息を受け取った",
          subtitle: null,
          nextPage: "lending",
          template: null,
          close: false,
        },
        {
          title: "商品の仕入と期末の在庫 (しーくりくりしー)",
          subtitle: null,
          nextPage: "inventory",
          template: null,
          close: false,
        },
      ];

    case "prepaidPayment":
      return [
        ...PREPAID_EXPENSES.map(([title, account]) =>
          pairOption(title, account, "普通預金", `まとめ払い: ${title}`),
        ),
        CHOOSE_ACCOUNTS_OPTION,
      ];

    case "prepaidDeferral":
      return [
        ...PREPAID_EXPENSES.map(([title, account]) =>
          pairOption(
            title,
            "前払費用",
            account,
            `まとめ払いの来年以降の分: ${title}`,
          ),
        ),
        CHOOSE_ACCOUNTS_OPTION,
      ];

    case "borrowing":
      return [
        pairOption("事業用にお金を借りた", "普通預金", "借入金", "借入"),
        pairOption(
          "借入金を返した (元本)",
          "借入金",
          "普通預金",
          "借入金の返済",
        ),
        pairOption(
          "借入金の利息を払った",
          "支払利息",
          "普通預金",
          "借入金の利息",
        ),
        pairOption(
          "期末: まだ払っていない今年分の利息を計上する",
          "支払利息",
          "未払費用",
          "借入金の利息 (未払分)",
        ),
      ];

    case "lending":
      return [
        pairOption("お金を貸した", "貸付金", "普通預金", "貸付"),
        pairOption(
          "貸したお金を返してもらった (元本)",
          "普通預金",
          "貸付金",
          "貸付金の回収",
        ),
        pairOption(
          "貸付金の利息を受け取った",
          "普通預金",
          "受取利息",
          "貸付金の利息",
        ),
        pairOption(
          "期末: まだ受け取っていない今年分の利息を計上する",
          "未収収益",
          "受取利息",
          "貸付金の利息 (未収分)",
        ),
      ];

    case "inventory":
      return [
        pairOption("商品を仕入れた (あと払い)", "仕入", "買掛金", "商品の仕入"),
        pairOption(
          "商品を仕入れた (口座払い)",
          "仕入",
          "普通預金",
          "商品の仕入",
        ),
        pairOption(
          "期末: 期首の在庫を売上原価に入れる (しーくり)",
          "期首商品棚卸高",
          "棚卸資産",
          "期首商品棚卸高への振替",
        ),
        pairOption(
          "期末: 期末に残った在庫を売上原価から除く (くりしー)",
          "棚卸資産",
          "期末商品棚卸高",
          "期末商品棚卸高への振替",
        ),
      ];

    case "incoming":
      return [
        {
          title: "報酬が確定した・請求書を送った",
          subtitle: null,
          nextPage: "salesAccrual",
          template: null,
          close: false,
        },
        {
          title: "入金待ちだった報酬が口座に振り込まれた",
          nextPage: "receivableCollection",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "その他の入金",
          subtitle: null,
          nextPage: "otherIncoming",
          template: null,
          close: false,
        },
      ];

    case "outgoing":
      return [
        {
          title: "請求書を受け取った・カードで費用を支払った",
          nextPage: "expensePayable",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "費用をその場で事業サイフから現金払いした",
          nextPage: "expenseImmediateCash",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "費用をその場でプライベートサイフから支払った",
          nextPage: "expenseOwnerBorrow",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "カード利用分が口座から引き落とされた",
          nextPage: "liabilityRepayment",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "その他の出金",
          subtitle: null,
          nextPage: null,
          template: null,
          close: true,
        },
      ];

    case "transfer":
      return [
        {
          title: "事業口座から事業サイフへ現金を引き出した",
          nextPage: "bankToCash",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "事業サイフから事業口座へ現金を預け入れた",
          nextPage: "cashToBank",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "事業口座からプライベート資金を引き出した",
          nextPage: "ownerWithdrawal",
          subtitle: null,
          template: null,
          close: false,
        },
        {
          title: "プライベート資金から事業口座に入金した",
          nextPage: "ownerDeposit",
          subtitle: null,
          template: null,
          close: false,
        },
      ];

    case "salesAccrual":
      return [
        {
          title: "後日入金",
          subtitle: "売掛金 | 売上",
          template: {
            debitAccountName: "売掛金",
            creditAccountName: "売上",
            description: "売上の発生",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "即日入金",
          subtitle: "普通預金 | 売上",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "売上",
            description: "売上の入金",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "即日入金 (源泉徴収あり)",
          subtitle: "普通預金・事業主貸 | 売上",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "売上",
            description: "売上の入金 (源泉徴収あり)",
            businessRatePercent: null,
            withheldTaxAccountName: "事業主貸",
          },
          nextPage: null,
          close: false,
        },
        {
          title: "その他の売上",
          subtitle: null,
          nextPage: "otherSales",
          template: null,
          close: false,
        },
      ];

    case "receivableCollection":
      return [
        {
          title: "口座振り込み",
          subtitle: "普通預金 | 売掛金",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "売掛金",
            description: "売掛金の回収",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "源泉徴収されて振り込まれた",
          subtitle: "普通預金・事業主貸 | 売掛金",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "売掛金",
            description: "売掛金の回収 (源泉徴収あり)",
            businessRatePercent: null,
            withheldTaxAccountName: "事業主貸",
          },
          nextPage: null,
          close: false,
        },
        {
          title: "その他の回収",
          subtitle: null,
          nextPage: "otherReceivableCollection",
          template: null,
          close: false,
        },
      ];

    case "ownerDeposit":
      return [
        {
          title: "プライベート資金を入金した",
          subtitle: "普通預金 | 事業主借",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "事業主借",
            description: "自己資金の入金",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
      ];

    case "expensePayable":
      return expenseOptions("未払金", "あと払い費用");
    case "expenseImmediateCash":
      return expenseOptions("現金", "即払い費用");
    case "expenseOwnerBorrow":
      return expenseOptions(OWNER_LOAN_ACCOUNT_NAME, "事業主借り費用");

    case "liabilityRepayment":
      return [
        {
          title: "カード利用分の引き落とし",
          subtitle: "未払金 | 普通預金",
          template: {
            debitAccountName: "未払金",
            creditAccountName: "普通預金",
            description: "カード利用分の引き落とし",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
      ];

    case "ownerWithdrawal":
      return [
        {
          title: "プライベート資金を引き出した",
          subtitle: "事業主貸 | 普通預金",
          template: {
            debitAccountName: "事業主貸",
            creditAccountName: "普通預金",
            description: "自己資金の出金",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
      ];

    case "cashToBank":
      return [
        {
          title: "事業サイフから事業口座へ現金を預け入れた",
          subtitle: "普通預金 | 現金",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "現金",
            description: "現金を預金へ交換",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
      ];

    case "bankToCash":
      return [
        {
          title: "事業口座から事業サイフへ現金を引き出した",
          subtitle: "現金 | 普通預金",
          template: {
            debitAccountName: "現金",
            creditAccountName: "普通預金",
            description: "預金を現金へ交換",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
      ];

    case "otherIncoming":
      return [
        {
          title: "雑収入が口座に入った",
          subtitle: "普通預金 | 雑収入",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "雑収入",
            description: "雑収入の入金",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "雑収入を現金で受け取った",
          subtitle: "現金 | 雑収入",
          template: {
            debitAccountName: "現金",
            creditAccountName: "雑収入",
            description: "雑収入の受取",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "前受金として受け取った",
          subtitle: "普通預金 | 前受金",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "前受金",
            description: "前受金の入金",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "科目を自分で選ぶ",
          subtitle: null,
          nextPage: null,
          template: null,
          close: true,
        },
      ];

    case "otherSales":
      return [
        {
          title: "現金で売上を受け取った",
          subtitle: "現金 | 売上",
          template: {
            debitAccountName: "現金",
            creditAccountName: "売上",
            description: "売上の受取",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "科目を自分で選ぶ",
          subtitle: null,
          nextPage: null,
          template: null,
          close: true,
        },
      ];

    case "otherReceivableCollection":
      return [
        {
          title: "売掛金を現金で回収した",
          subtitle: "現金 | 売掛金",
          template: {
            debitAccountName: "現金",
            creditAccountName: "売掛金",
            description: "売掛金の現金回収",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "未収入金を口座で回収した",
          subtitle: "普通預金 | 未収入金",
          template: {
            debitAccountName: "普通預金",
            creditAccountName: "未収入金",
            description: "未収入金の回収",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "未収入金を現金で回収した",
          subtitle: "現金 | 未収入金",
          template: {
            debitAccountName: "現金",
            creditAccountName: "未収入金",
            description: "未収入金の現金回収",
            businessRatePercent: null,
            withheldTaxAccountName: null,
          },
          nextPage: null,
          close: false,
        },
        {
          title: "科目を自分で選ぶ",
          subtitle: null,
          nextPage: null,
          template: null,
          close: true,
        },
      ];
  }
}

const PREPAID_EXPENSES: ReadonlyArray<readonly [string, string]> = [
  ["保険料", "保険料"],
  ["家賃・地代", "地代家賃"],
  ["サーバー・ドメイン・ソフトの利用料", "通信費"],
  ["年会費", "諸会費"],
];

const CHOOSE_ACCOUNTS_OPTION: QuickGuideOption = {
  title: "科目を自分で選ぶ",
  subtitle: null,
  nextPage: null,
  template: null,
  close: true,
};

function pairOption(
  title: string,
  debitAccountName: string,
  creditAccountName: string,
  description: string,
): QuickGuideOption {
  return {
    title,
    subtitle: `${debitAccountName} | ${creditAccountName}`,
    template: {
      debitAccountName,
      creditAccountName,
      description,
      businessRatePercent: null,
      withheldTaxAccountName: null,
    },
    nextPage: null,
    close: false,
  };
}

const OWNER_LOAN_ACCOUNT_NAME = "事業主借";

function expenseOptions(
  creditAccount: string,
  prefix: string,
): QuickGuideOption[] {
  return [
    {
      title: "家賃・月額コワーキング",
      subtitle: `地代家賃 | ${creditAccount}`,
      template: {
        debitAccountName: "地代家賃",
        creditAccountName: creditAccount,
        description: `${prefix}: 家賃・月額コワーキング`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "電気・ガス・水道料金",
      subtitle: `水道光熱費 | ${creditAccount}`,
      template: {
        debitAccountName: "水道光熱費",
        creditAccountName: creditAccount,
        description: `${prefix}: 電気・ガス・水道料金`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "インターネット料金",
      subtitle: `通信費 | ${creditAccount}`,
      template: {
        debitAccountName: "通信費",
        creditAccountName: creditAccount,
        description: `${prefix}: インターネット料金`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "移動・宿泊",
      subtitle: `旅費交通費 | ${creditAccount}`,
      template: {
        debitAccountName: "旅費交通費",
        creditAccountName: creditAccount,
        description: `${prefix}: 移動・宿泊`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "会食・お土産",
      subtitle: `接待交際費 | ${creditAccount}`,
      template: {
        debitAccountName: "接待交際費",
        creditAccountName: creditAccount,
        description: `${prefix}: 会食・お土産`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "面談・会議室代",
      subtitle: `会議費 | ${creditAccount}`,
      template: {
        debitAccountName: "会議費",
        creditAccountName: creditAccount,
        description: `${prefix}: 面談・会議室代`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "文房具・事務用品・消耗品",
      subtitle: `消耗品費 | ${creditAccount}`,
      template: {
        debitAccountName: "消耗品費",
        creditAccountName: creditAccount,
        description: `${prefix}: 文房具・事務用品・消耗品`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "広告・宣伝",
      subtitle: `広告宣伝費 | ${creditAccount}`,
      template: {
        debitAccountName: "広告宣伝費",
        creditAccountName: creditAccount,
        description: `${prefix}: 広告・宣伝`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "配送・送料",
      subtitle: `荷造運賃 | ${creditAccount}`,
      template: {
        debitAccountName: "荷造運賃",
        creditAccountName: creditAccount,
        description: `${prefix}: 配送・送料`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "手数料",
      subtitle: `支払手数料 | ${creditAccount}`,
      template: {
        debitAccountName: "支払手数料",
        creditAccountName: creditAccount,
        description: `${prefix}: 手数料`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "事業の税金・証明書",
      subtitle: `租税公課 | ${creditAccount}`,
      template: {
        debitAccountName: "租税公課",
        creditAccountName: creditAccount,
        description: `${prefix}: 事業の税金・証明書`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    ...(creditAccount === OWNER_LOAN_ACCOUNT_NAME
      ? []
      : [
          {
            title: "所得税・住民税・国民健康保険",
            subtitle: `事業主貸 | ${creditAccount}`,
            template: {
              debitAccountName: "事業主貸",
              creditAccountName: creditAccount,
              description: `${prefix}: 所得税・住民税など`,
              businessRatePercent: null,
              withheldTaxAccountName: null,
            },
            nextPage: null,
            close: false as const,
          },
        ]),
    {
      title: "本・資料",
      subtitle: `新聞図書費 | ${creditAccount}`,
      template: {
        debitAccountName: "新聞図書費",
        creditAccountName: creditAccount,
        description: `${prefix}: 本・資料`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "修理・保守",
      subtitle: `修繕費 | ${creditAccount}`,
      template: {
        debitAccountName: "修繕費",
        creditAccountName: creditAccount,
        description: `${prefix}: 修理・保守`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "従業員の福利厚生",
      subtitle: `福利厚生費 | ${creditAccount}`,
      template: {
        debitAccountName: "福利厚生費",
        creditAccountName: creditAccount,
        description: `${prefix}: 従業員の福利厚生`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "その他・雑費",
      subtitle: `雑費 | ${creditAccount}`,
      template: {
        debitAccountName: "雑費",
        creditAccountName: creditAccount,
        description: `${prefix}: その他・雑費`,
        businessRatePercent: null,
        withheldTaxAccountName: null,
      },
      nextPage: null,
      close: false,
    },
    {
      title: "科目を自分で選ぶ",
      subtitle: null,
      nextPage: null,
      template: null,
      close: true,
    },
  ];
}

const ACCOUNT_ALIASES: Record<string, string[]> = {
  売上: ["売上", "売上高"],
  消耗品費: ["消耗品費", "消耗品"],
};

function normalizeAccountName(name: string): string {
  return name.replace(/\s+/g, "").trim();
}

export function resolveGuideBookAccount<
  T extends { name: string; accountType: string | null },
>(name: string, accounts: readonly T[]): T | null {
  const aliases = ACCOUNT_ALIASES[name] ?? [name];
  const prefer = (matches: T[]): T | null =>
    matches.find((account) => account.accountType !== "cost_of_sales") ??
    matches[0] ??
    null;

  for (const alias of aliases) {
    const normalizedAlias = normalizeAccountName(alias);
    const chosen = prefer(
      accounts.filter(
        (account) => normalizeAccountName(account.name) === normalizedAlias,
      ),
    );
    if (chosen != null) return chosen;
  }
  for (const alias of aliases) {
    const normalizedAlias = normalizeAccountName(alias);
    const chosen = prefer(
      accounts.filter((account) =>
        normalizeAccountName(account.name).includes(normalizedAlias),
      ),
    );
    if (chosen != null) return chosen;
  }
  return null;
}
