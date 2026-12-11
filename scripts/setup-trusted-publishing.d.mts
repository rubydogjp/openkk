export type TrustedPublisher = {
  id?: string;
  type?: string;
  file?: string;
  repository?: string;
};

export const WORKFLOW_FILE: string;

export function repositoryOf(packageJson: {
  repository?: { url?: string } | null;
}): string | null;

export function trustedPublishersIn(listJsonOutput: string): TrustedPublisher[];

export function publisherIdsToRecreate(
  publishers: ReadonlyArray<TrustedPublisher>,
  repository: string,
  workflowFile: string,
): string[];
