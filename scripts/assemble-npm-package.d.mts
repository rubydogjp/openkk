export const NPM_PACKAGE_NAME: string;
export const DEFAULT_NPM_PACKAGE_DIRECTORY: string;
export function npmPackageModules(): Array<{
  module: string;
  packageJson: Record<string, unknown>;
}>;
export function assembleNpmPackage(outDirectory?: string): {
  outDirectory: string;
  packageJson: Record<string, unknown>;
};
