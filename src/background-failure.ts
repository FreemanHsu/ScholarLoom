const REPORT_INTERVAL_MS = 60_000;
const lastReports = new Map<string, { at: number; suppressed: number }>();

type FailureSink = (line: string) => void;
let sink: FailureSink = (line) => console.error(line);

export function setBackgroundFailureSink(next: FailureSink | null): void {
  sink = next ?? ((line) => console.error(line));
  lastReports.clear();
}

export function describeFailure(error: unknown): string {
  if (error instanceof Error) return (error.stack ?? `${error.name}: ${error.message}`).slice(0, 2_000);
  return String(error).slice(0, 2_000);
}

// Background ticks and timers must not turn one bad row or a transient SQLITE_BUSY into a process crash.
// Repeated failures of the same label are summarized at most once per interval so the journal stays readable.
export function reportBackgroundFailure(label: string, error: unknown): void {
  const now = Date.now();
  const previous = lastReports.get(label);
  if (previous && now - previous.at < REPORT_INTERVAL_MS) {
    previous.suppressed += 1;
    return;
  }
  const suppressed = previous?.suppressed ?? 0;
  lastReports.set(label, { at: now, suppressed: 0 });
  sink(`[scholarloom] background-failure ${label}${suppressed ? ` (suppressed ${suppressed})` : ""}: ` +
    describeFailure(error));
}

export function runGuarded(label: string, task: () => void): void {
  try { task(); } catch (error) { reportBackgroundFailure(label, error); }
}

export function reportRequestFailure(method: string, url: string, error: unknown): void {
  sink(`[scholarloom] request-failure ${method} ${url.split("?")[0]}: ${describeFailure(error)}`);
}
