import type { UsageEvent } from '../lib/events';
import type { WireEvent } from '../lib/telemetry';

/**
 * The debrief's events go into the participant's usage log (`POST /api/events`), with the same
 * envelope as the app's (`visit`, `seq`, `design`, `prototype`), so `/logs` shows the debrief as a
 * visit of its own (design `debrief`). Sent at once; a failed send stays queued and is retried
 * (the backend stores each event id once, so a repeat is harmless).
 */

export type SaveStatus = 'saved' | 'saving' | 'failed';

type Payload<T extends UsageEvent['type']> = Extract<UsageEvent, { type: T }>['payload'];

export interface LogOptions {
  post: (events: WireEvent[]) => Promise<unknown>;
  /** Read at every event, so it can change once the backend has said who this is. */
  envelope: () => { visit: string; design: string; prototype: string | null };
  onStatus?: (s: SaveStatus) => void;
  now?: () => Date;
  newId?: () => string;
  /** ms before a failed send is tried again; 0: only by `flush()`. */
  retryMs?: number;
}

const BATCH = 50;

export class DebriefLog {
  private queue: WireEvent[] = [];
  private seq = 0;
  private sending: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly o: LogOptions) {}

  add<T extends UsageEvent['type']>(type: T, payload: Payload<T>): void {
    const now = this.o.now?.() ?? new Date();
    const id = this.o.newId?.() ?? crypto.randomUUID();
    this.queue.push({ id, type, payload: { ...payload, ...this.o.envelope(), seq: ++this.seq }, clientTs: now.toISOString() });
    void this.flush();
  }

  get unsent(): number {
    return this.queue.length;
  }

  /** Send what is queued; resolves when the queue is empty or a send failed. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.sending ??= this.drain().finally(() => (this.sending = null));
    return this.sending;
  }

  private async drain(): Promise<void> {
    while (this.queue.length) {
      this.o.onStatus?.('saving');
      const batch = this.queue.slice(0, BATCH);
      try {
        await this.o.post(batch);
      } catch {
        this.o.onStatus?.('failed');
        const wait = this.o.retryMs ?? 5000;
        if (wait > 0) this.timer = setTimeout(() => void this.flush(), wait);
        return;
      }
      this.queue.splice(0, batch.length);
    }
    this.o.onStatus?.('saved');
  }
}
