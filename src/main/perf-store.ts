import { createWriteStream, type WriteStream } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  IpcPerfEvent,
  InteractionPerfEvent,
  LongTaskPerfEvent,
  PerfDumpOptions,
  PerfDurationStats,
  PerfEvent,
  PerfEventKind,
  PerfStoredEvent,
  PerfSummary
} from "../shared/perf.js";

interface PerfStoreInit {
  instance: string;
  enabled: boolean;
}

const ROOT = join(homedir(), "\.codingx", "perf");
const SUMMARY_TAIL_LIMIT = 50_000;

let store: PerfStore | null = null;

class PerfStore {
  readonly enabled: boolean;
  readonly instance: string;
  readonly filePath: string;
  private stream: WriteStream | null = null;
  private streamReady: Promise<WriteStream | null>;
  // Recent events held in-memory for fast dump/summary without re-reading the file.
  private ring: PerfStoredEvent[] = [];
  private maxRing = 5000;

  constructor(init: PerfStoreInit) {
    this.enabled = init.enabled;
    this.instance = init.instance;
    this.filePath = join(ROOT, `${sanitizeInstance(init.instance)}.jsonl`);
    this.streamReady = this.openStream();
  }

  private async openStream(): Promise<WriteStream | null> {
    if (!this.enabled) return null;
    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      const stream = createWriteStream(this.filePath, { flags: "a" });
      stream.on("error", (error) => {
        console.error(`[perf] write stream error: ${error.message}`);
      });
      this.stream = stream;
      return stream;
    } catch (error) {
      console.error(`[perf] failed to open ${this.filePath}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  async append(events: PerfEvent[]): Promise<void> {
    if (!this.enabled || events.length === 0) return;
    const stream = this.stream || (await this.streamReady);
    if (!stream) return;
    const lines: string[] = [];
    for (const event of events) {
      const stored: PerfStoredEvent = { ...event, instance: this.instance };
      this.ring.push(stored);
      if (this.ring.length > this.maxRing) this.ring.splice(0, this.ring.length - this.maxRing);
      lines.push(JSON.stringify(stored));
    }
    stream.write(lines.join("\n") + "\n");
  }

  async dump(options: PerfDumpOptions = {}): Promise<PerfStoredEvent[]> {
    const limit = options.limit ?? 500;
    const kinds = options.kinds ? new Set(options.kinds) : null;
    const sinceMs = options.sinceMs ?? null;
    const matches = (event: PerfStoredEvent): boolean => {
      if (kinds && !kinds.has(event.kind)) return false;
      if (sinceMs !== null && event.t < sinceMs) return false;
      return true;
    };

    if (this.ring.length >= limit || !this.enabled) {
      const filtered = this.ring.filter(matches);
      return filtered.slice(-limit);
    }

    const fromDisk = await this.readEvents(SUMMARY_TAIL_LIMIT);
    const filtered = fromDisk.filter(matches);
    return filtered.slice(-limit);
  }

  async summary(): Promise<PerfSummary> {
    const events = this.enabled ? await this.readEvents(SUMMARY_TAIL_LIMIT) : [...this.ring];
    return summarize(events, {
      instance: this.instance,
      filePath: this.enabled ? this.filePath : null
    });
  }

  private async readEvents(limit: number): Promise<PerfStoredEvent[]> {
    try {
      await stat(this.filePath);
    } catch {
      return [...this.ring];
    }
    try {
      const raw = await readFile(this.filePath, "utf-8");
      const lines = raw.split("\n");
      const start = Math.max(0, lines.length - limit - 1);
      const out: PerfStoredEvent[] = [];
      for (let i = start; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        try {
          out.push(JSON.parse(line) as PerfStoredEvent);
        } catch {
          // Skip partial trailing lines.
        }
      }
      return out;
    } catch (error) {
      console.error(`[perf] failed to read ${this.filePath}: ${error instanceof Error ? error.message : String(error)}`);
      return [...this.ring];
    }
  }

  // Wraps an ipcMain handler with main-side timing.
  wrapHandler<Args extends unknown[], Result>(channel: string, handler: (...args: Args) => Promise<Result> | Result): (...args: Args) => Promise<Result> {
    if (!this.enabled) return async (...args) => handler(...args);
    return async (...args: Args): Promise<Result> => {
      const start = performance.now();
      try {
        const result = await handler(...args);
        await this.append([
          {
            kind: "ipc",
            t: Date.now(),
            channel,
            side: "main",
            duration: roundMs(performance.now() - start),
            ok: true
          } satisfies IpcPerfEvent
        ]);
        return result;
      } catch (error) {
        await this.append([
          {
            kind: "ipc",
            t: Date.now(),
            channel,
            side: "main",
            duration: roundMs(performance.now() - start),
            ok: false,
            error: truncate(error instanceof Error ? error.message : String(error), 240)
          } satisfies IpcPerfEvent
        ]);
        throw error;
      }
    };
  }
}

export interface InitPerfStoreOptions {
  instance: string | null;
  enabled: boolean;
}

export function initPerfStore(options: InitPerfStoreOptions): PerfStore {
  if (store) return store;
  store = new PerfStore({
    instance: options.instance || "default",
    enabled: options.enabled && Boolean(options.instance)
  });
  return store;
}

export function getPerfStore(): PerfStore | null {
  return store;
}

function summarize(events: PerfStoredEvent[], context: { instance: string; filePath: string | null }): PerfSummary {
  if (events.length === 0) {
    return {
      instance: context.instance,
      filePath: context.filePath,
      totalEvents: 0,
      windowStart: null,
      windowEnd: null,
      ipc: {},
      interactions: {},
      longTasks: null,
      fps: null,
      memory: null,
      jankBursts: 0,
      slowest: { interactions: [], longTasks: [], ipc: [] }
    };
  }

  const ipcByChannel = new Map<string, { renderer: number[]; main: number[] }>();
  const interactionsByType = new Map<string, number[]>();
  const longTasks: LongTaskPerfEvent[] = [];
  const interactionEvents: InteractionPerfEvent[] = [];
  const ipcEvents: IpcPerfEvent[] = [];
  const fpsValues: { fps: number; minFps: number; drops: number }[] = [];
  const memorySamples: number[] = [];
  let memoryLimit = 0;
  let jankBursts = 0;
  let windowStart = events[0].t;
  let windowEnd = events[0].t;

  for (const event of events) {
    if (event.t < windowStart) windowStart = event.t;
    if (event.t > windowEnd) windowEnd = event.t;
    switch (event.kind) {
      case "ipc": {
        const ipc = event as IpcPerfEvent;
        ipcEvents.push(ipc);
        let bucket = ipcByChannel.get(ipc.channel);
        if (!bucket) {
          bucket = { renderer: [], main: [] };
          ipcByChannel.set(ipc.channel, bucket);
        }
        bucket[ipc.side].push(ipc.duration);
        break;
      }
      case "interaction": {
        const inter = event as InteractionPerfEvent;
        interactionEvents.push(inter);
        const key = inter.type || "unknown";
        const arr = interactionsByType.get(key) || [];
        arr.push(inter.duration);
        interactionsByType.set(key, arr);
        break;
      }
      case "longtask":
        longTasks.push(event as LongTaskPerfEvent);
        break;
      case "fps": {
        const fps = event as PerfStoredEvent & { fps: number; minFps: number; drops: number };
        fpsValues.push({ fps: fps.fps, minFps: fps.minFps, drops: fps.drops });
        break;
      }
      case "jank":
        jankBursts += 1;
        break;
      case "memory": {
        const mem = event as PerfStoredEvent & { usedHeapMB: number; limitMB: number };
        memorySamples.push(mem.usedHeapMB);
        if (mem.limitMB > memoryLimit) memoryLimit = mem.limitMB;
        break;
      }
      default:
        break;
    }
  }

  const ipcSummary: PerfSummary["ipc"] = {};
  for (const [channel, bucket] of ipcByChannel) {
    ipcSummary[channel] = {
      renderer: bucket.renderer.length ? statsFromDurations(bucket.renderer) : undefined,
      main: bucket.main.length ? statsFromDurations(bucket.main) : undefined
    };
  }

  const interactionSummary: PerfSummary["interactions"] = {};
  for (const [type, durations] of interactionsByType) {
    interactionSummary[type] = statsFromDurations(durations);
  }

  return {
    instance: context.instance,
    filePath: context.filePath,
    totalEvents: events.length,
    windowStart,
    windowEnd,
    ipc: ipcSummary,
    interactions: interactionSummary,
    longTasks: longTasks.length ? statsFromDurations(longTasks.map((event) => event.duration)) : null,
    fps: fpsValues.length
      ? {
          count: fpsValues.length,
          meanFps: roundMs(fpsValues.reduce((a, b) => a + b.fps, 0) / fpsValues.length),
          minFps: Math.min(...fpsValues.map((v) => v.minFps)),
          totalDrops: fpsValues.reduce((a, b) => a + b.drops, 0)
        }
      : null,
    memory: memorySamples.length
      ? {
          samples: memorySamples.length,
          meanUsedMB: roundMs(memorySamples.reduce((a, b) => a + b, 0) / memorySamples.length),
          maxUsedMB: Math.max(...memorySamples),
          limitMB: memoryLimit
        }
      : null,
    jankBursts,
    slowest: {
      interactions: topByDuration(interactionEvents, 10),
      longTasks: topByDuration(longTasks, 10),
      ipc: topByDuration(ipcEvents, 10)
    }
  };
}

function statsFromDurations(values: number[]): PerfDurationStats {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: sorted[Math.floor(sorted.length * 0.5)] ?? 0,
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? sorted[sorted.length - 1] ?? 0,
    p99: sorted[Math.floor(sorted.length * 0.99)] ?? sorted[sorted.length - 1] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
    mean: sorted.length ? roundMs(sorted.reduce((a, b) => a + b, 0) / sorted.length) : 0
  };
}

function topByDuration<T extends { duration: number }>(values: T[], n: number): T[] {
  return [...values].sort((a, b) => b.duration - a.duration).slice(0, n);
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function sanitizeInstance(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 80) || "default";
}

export type { PerfStore };
export type { PerfEventKind };
