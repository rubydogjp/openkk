export const EXTERNALS = [
  { name: "browser", label: "ブラウザ" },
  { name: "embedded-backend", label: "同じプロセスのバックエンド側" },
  { name: "remote-backend", label: "別のプロセスのバックエンド側" },
  { name: "file", label: "ファイル" },
];

export const PORTS = [
  {
    name: "platform",
    summary: "実行環境の機能 (保存・印刷・インストールなど)",
    definedBy: "driver",
    interfaceName: "PlatformPort",
    implementedBy: ["browser-adapter"],
    alsoImplementedBy: null,
  },
  {
    name: "backend",
    summary: "バックエンド側の呼び出し",
    definedBy: "driver",
    interfaceName: "OpenkkBackendPort",
    implementedBy: ["embedded-backend-adapter", "remote-backend-adapter"],
    alsoImplementedBy: null,
  },
  {
    name: "in-app-books",
    summary: "アプリ内の帳簿 (バックアップと取り込み)",
    definedBy: "driver",
    interfaceName: "OpenkkInAppBooksPort",
    implementedBy: ["browser-adapter/books", "db-shared/memory"],
    alsoImplementedBy: null,
  },
  {
    name: "book-format",
    summary: "帳簿ファイルの形式",
    definedBy: "driver",
    interfaceName: "OpenkkBookFormatPort",
    implementedBy: ["db-shared/memory"],
    alsoImplementedBy: null,
  },
  {
    name: "db",
    summary: "帳簿の読み書き",
    definedBy: "engine",
    interfaceName: "OpenkkDbPort",
    implementedBy: [
      "browser-adapter/books",
      "db-shared/memory",
      "file-adapter",
    ],
    alsoImplementedBy: null,
  },
];

export function externalOfAdapter(moduleName) {
  return (
    EXTERNALS.find((external) => moduleName === `${external.name}-adapter`) ??
    null
  );
}

export function portOfShared(moduleName) {
  return PORTS.find((port) => moduleName === `${port.name}-shared`) ?? null;
}
