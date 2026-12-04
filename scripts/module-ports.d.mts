export type External = {
  name: string;
  label: string;
};
export type Port = {
  name: string;
  summary: string;
  definedBy: "driver" | "engine";
  interfaceName: string;
  implementedBy: readonly string[];
  alsoImplementedBy: string | null;
};
export const EXTERNALS: readonly External[];
export const PORTS: readonly Port[];
export function externalOfAdapter(moduleName: string): External | null;
export function portOfShared(moduleName: string): Port | null;
