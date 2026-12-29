/** Structured logs. Only these fields: never the coordinates or anything else a user asked about. */
export interface LogFields {
  event: string;
  tool?: string;
  status?: string | number;
  code?: string;
  latency_ms?: number;
  events?: number;
  unreadable?: number;
}

export function log({ event, tool, status, code, latency_ms, events, unreadable }: LogFields): void {
  console.log(JSON.stringify({ event, tool, status, code, latency_ms, events, unreadable }));
}
