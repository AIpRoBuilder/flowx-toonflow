export const ERROR_CODES = [
  "TOONFLOW_CONTEXT_UNAVAILABLE",
  "INVALID_ARTIFACT_REF",
  "WORKSPACE_PATH_DENIED",
  "MEDIA_MODEL_REQUIRED",
  "MEDIA_MODEL_NOT_FOUND",
  "MEDIA_MODEL_CAPABILITY_MISMATCH",
  "MEDIA_TYPE_DISABLED",
  "MEDIA_ACTION_CONFLICT",
  "MEDIA_ACTION_UNKNOWN",
  "MEDIA_ACTION_NOT_FOUND",
  "MEDIA_PROVIDER_ERROR",
  "MEDIA_NOT_SUBMITTED",
  "CANVAS_NOT_AVAILABLE",
  "CANVAS_NODE_TYPE_MISSING",
  "CANVAS_SYNC_DISABLED",
  "NODE_TOOL_UNAVAILABLE",
  "PROJECTION_CONFLICT",
  "PROJECTION_PARTIAL_FAILURE",
  "PROJECTION_INVALID_MANIFEST",
  "FFMPEG_DISABLED",
  "FFMPEG_UNAVAILABLE",
  "PROCESS_INPUT_INVALID",
  "PROCESS_OUTPUT_EXISTS",
  "FLOWX_SESSION_MISMATCH",
] as const;

export type BridgeErrorCode = (typeof ERROR_CODES)[number];

export interface BridgeErrorOptions {
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export class BridgeError extends Error {
  readonly code: BridgeErrorCode;
  readonly retryable: boolean;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: BridgeErrorCode, message: string, options: BridgeErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "BridgeError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }

  toJSON(): Record<string, unknown> {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function asBridgeError(error: unknown, fallbackCode: BridgeErrorCode = "MEDIA_PROVIDER_ERROR"): BridgeError {
  if (error instanceof BridgeError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
  const status = typeof error === "object" && error && "status" in error ? Number(error.status) : 0;
  const retryable = code === "ETIMEDOUT" || code === "ECONNRESET" || status >= 500;
  return new BridgeError(fallbackCode, message || "Unknown error", { retryable, cause: error });
}

/** Convert a thrown value into a tool error whose message carries a stable code. */
export function toolError(error: unknown, fallbackCode: BridgeErrorCode = "MEDIA_PROVIDER_ERROR"): Error {
  const bridgeError = asBridgeError(error, fallbackCode);
  return Object.assign(new Error(`[${bridgeError.code}] ${bridgeError.message}`), {
    code: bridgeError.code,
    retryable: bridgeError.retryable,
    ...(bridgeError.details ? { details: bridgeError.details } : {}),
  });
}
