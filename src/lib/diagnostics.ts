const MAX_SIGNATURE_LENGTH = 160;

function signature(message: string): string {
  const safe = message.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
  return safe.length > MAX_SIGNATURE_LENGTH ? `${safe.slice(0, MAX_SIGNATURE_LENGTH)}…` : safe;
}

/** Deduplicates by a small, fixed set of operation names for one owner lifetime. */
export class RepeatedDiagnosticLogger {
  private readonly lastByOperation = new Map<string, string>();

  constructor(private readonly emit: (message: string) => void = message => console.warn(message)) {}

  warn(operation: string, message: string): void {
    const next = signature(message);
    if (this.lastByOperation.get(operation) === next)
      return;
    this.lastByOperation.set(operation, next);
    this.emit(`[uupd-indicator] ${operation}: ${next}`);
  }

  recovered(operation: string): void {
    this.lastByOperation.delete(operation);
  }
}
