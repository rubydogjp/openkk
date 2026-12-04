export type AppErrorLike = {
  messageForDeveloper: string;
  messageForUser: string;
  originalMessage: string | null;
  statusCode: number | null;
  code: string | null;
};

export type AppErrorFromOptions = {
  fallbackUserMessage: string | null;
  fallbackDeveloperMessage: string | null;
  statusCode: number | null;
};

export class AppError extends Error implements AppErrorLike {
  readonly messageForDeveloper: string;
  readonly messageForUser: string;
  readonly originalMessage: string | null;
  readonly statusCode: number | null;
  readonly code: string | null;

  constructor(params: AppErrorLike) {
    super(params.messageForDeveloper);
    this.name = "AppError";
    this.messageForDeveloper = params.messageForDeveloper;
    this.messageForUser = params.messageForUser;
    this.originalMessage = params.originalMessage;
    this.statusCode = params.statusCode;
    this.code = params.code;
  }

  static from(error: unknown, options: AppErrorFromOptions): AppError {
    if (error instanceof AppError) return error;
    if (isAppErrorLike(error)) {
      return new AppError(error);
    }
    return new AppError({
      messageForDeveloper:
        options.fallbackDeveloperMessage ??
        "Engine AppError.from: non-AppError was wrapped",
      messageForUser:
        options.fallbackUserMessage ??
        "処理できませんでした。画面を再読み込みしてください。",
      originalMessage: stringifyOriginalMessage(error),
      statusCode: options.statusCode,
      code: null,
    });
  }
}

export const INVALID_REQUEST_ERROR_CODE = "invalid_request";

const INVALID_REQUEST_MESSAGE_FOR_USER = "入力内容を確認してください";

export function engineValidationError(
  messageForDeveloper: string,
  messageForUser: string | null,
): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser: messageForUser ?? INVALID_REQUEST_MESSAGE_FOR_USER,
    originalMessage: null,
    statusCode: 400,
    code: messageForUser == null ? INVALID_REQUEST_ERROR_CODE : null,
  });
}

export function engineNotFoundError(messageForDeveloper: string): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser:
      "対象のデータが見つかりませんでした。画面を読み込み直してください。",
    originalMessage: null,
    statusCode: 404,
    code: null,
  });
}

export function engineConflictError(
  messageForDeveloper: string,
  messageForUser: string,
): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser,
    originalMessage: null,
    statusCode: 409,
    code: null,
  });
}

function stringifyOriginalMessage(error: unknown): string | null {
  try {
    if (error == null) return null;
    if (typeof error === "string") return error.length === 0 ? null : error;
    if (error instanceof Error) return error.message || error.toString();
    if (Array.isArray(error) || isObject(error))
      return JSON.stringify(error) ?? null;
    return String(error);
  } catch {
    return "<unprintable>";
  }
}

function validStatusCode(value: unknown): value is number | null {
  return (
    value === null || (typeof value === "number" && Number.isFinite(value))
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAppErrorLike(value: unknown): value is AppErrorLike {
  if (!isObject(value)) return false;
  return (
    typeof value.messageForDeveloper === "string" &&
    typeof value.messageForUser === "string" &&
    (typeof value.originalMessage === "string" ||
      value.originalMessage === null) &&
    validStatusCode(value.statusCode) &&
    (value.code === null || typeof value.code === "string")
  );
}
