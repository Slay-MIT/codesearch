/**
 * What went wrong, in words an operator can act on.
 *
 * When `fetch` cannot connect it throws a bare "fetch failed" and keeps the real reason (refused,
 * unknown host, untrusted certificate) in `cause`. If every address of a host refuses, that inner
 * error has no message either, only a code.
 */
export function errorReason(err: unknown): string {
  const { message = String(err), cause } = Object(err) as {
    message?: string;
    cause?: { message?: string; code?: string };
  };
  const detail = cause?.message || cause?.code;
  return detail ? `${message}: ${detail}` : message;
}
