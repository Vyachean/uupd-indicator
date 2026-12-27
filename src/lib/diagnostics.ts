const MAX_SIGNATURE_LENGTH = 160;

function signature(message: string): string {
  const safe = message.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
  return safe.length > MAX_SIGNATURE_LENGTH ? `${safe.slice(0, MAX_SIGNATURE_LENGTH)}…` : safe;
}

const MAX_CAUSES_PER_OPERATION = 4;

function causeCategory(message: string): string {
  const remoteName = message.match(/org\.[A-Za-z0-9_.]+\.[A-Za-z0-9_.]+/u)?.[0];
  if (remoteName)
    return remoteName;
  const localName = message.match(/(?:Gio|GLib)\.[A-Za-z0-9_.]+/u)?.[0];
  if (localName)
    return localName;
  return message.trim().split(/[\s:]/u, 1)[0] || "unspecified";
}

/** Bounds diagnostics by a small cause set for each operation. */
export class RepeatedDiagnosticLogger {
  private readonly causesByOperation = new Map<string, Set<string>>();

  constructor(private readonly emit: (message: string) => void = message => console.warn(message)) {}

  warn(operation: string, message: string): void {
    const category = causeCategory(message);
    let causes = this.causesByOperation.get(operation);
    if (!causes) {
      causes = new Set<string>();
      this.causesByOperation.set(operation, causes);
    }
    if (causes.has(category) || causes.size >= MAX_CAUSES_PER_OPERATION)
      return;
    causes.add(category);
    this.emit(`[uupd-indicator] ${operation} (${category}): ${signature(message)}`);
  }

  recovered(operation: string): void {
    this.causesByOperation.delete(operation);
  }
}
