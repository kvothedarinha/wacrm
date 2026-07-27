// ============================================================
// SendMessageError — its own module so both send-core.ts and
// transport/resolve.ts can import it without a cycle:
// send-message.ts (adapter) → send-core.ts → transport/ → this file.
// (send-message.ts still re-exports it, so `SendMessageError` keeps
// its original public import path for existing callers.)
// ============================================================

/**
 * Typed failure with a machine `code` and a suggested HTTP `status`.
 * Callers map it to their own response shape (`toErrorResponse` for
 * the dashboard route, the v1 envelope for the public endpoint).
 */
export class SendMessageError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'SendMessageError';
    this.code = code;
    this.status = status;
  }
}
