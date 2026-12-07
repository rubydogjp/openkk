import { createOpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import {
  openBookFile,
  openBookFileToRead,
  openBookFileToWrite,
} from "@rubydogjp/openkk-file-adapter";
import { createOpenkkEmbeddedBackendAdapter } from "@rubydogjp/openkk-embedded-backend-adapter";
import type { CliBook, CliBookAccess } from "@rubydogjp/openkk-frontend-cli";

export async function openCliBook(
  filePath: string,
  userId: string,
  access: CliBookAccess,
  reportUnexpectedFailure: (error: unknown) => void,
): Promise<CliBook> {
  const adapter =
    access === "read"
      ? await openBookFileToRead(filePath)
      : access === "write"
        ? await openBookFileToWrite(filePath)
        : await openBookFile(filePath, null);
  const backendApi = createOpenkkBackendApi(adapter.db, { userId });
  return {
    backend: createOpenkkEmbeddedBackendAdapter(
      backendApi,
      reportUnexpectedFailure,
    ),
    copyFiscalPeriodInto: (fiscalPeriodId, targetPath) =>
      adapter.copyFiscalPeriodInto(fiscalPeriodId, targetPath),
    readAtOneMoment: (read) => adapter.readAtOneMoment(read),
    close: () => adapter.close(),
  };
}
