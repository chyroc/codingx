// Shared performance instrumentation types.
//
// Events flow renderer -> preload -> main -> ~/\.codingx/perf/<instance>.jsonl.
// Main also synthesizes its own ipc events when wrapping handlers.

export type PerfEventKind =
  | "interaction"
  | "longtask"
  | "fps"
  | "jank"
  | "memory"
  | "ipc"
  | "navigation";

export interface PerfEventBase {
  kind: PerfEventKind;
  // Wall-clock timestamp in ms since epoch when the event was finalized.
  t: number;
}

export interface InteractionPerfEvent extends PerfEventBase {
  kind: "interaction";
  // "click" | "keydown" | "pointerdown" | other input event name.
  type: string;
  // Total duration from input -> next paint (ms). PerformanceEventTiming.duration is rounded to 8ms in Chromium.
  duration: number;
  // Time the browser spent processing the event handler synchronously.
  processingDuration?: number;
  // Optional CSS-style identifier for the target element to help locate slow handlers.
  selector?: string;
  // Trimmed visible text of the target, useful when selector is generic.
  targetText?: string;
}

export interface LongTaskPerfEvent extends PerfEventBase {
  kind: "longtask";
  duration: number;
  // PerformanceLongTaskTiming.name is "self" / "same-origin-descendant" etc.
  name: string;
  // Coarse attribution if any task attribution entry is present.
  containerType?: string;
}

export interface FpsPerfEvent extends PerfEventBase {
  kind: "fps";
  // Average FPS during the sampled window.
  fps: number;
  // Smallest instantaneous fps observed in the window (worst frame).
  minFps: number;
  // Window length in ms.
  windowMs: number;
  // Number of frames whose interval exceeded ~32ms.
  drops: number;
}

export interface JankPerfEvent extends PerfEventBase {
  kind: "jank";
  // Worst frame interval in this jank burst (ms).
  worstFrameMs: number;
  // Number of consecutive frames over budget.
  consecutiveLongFrames: number;
}

export interface MemoryPerfEvent extends PerfEventBase {
  kind: "memory";
  usedHeapMB: number;
  totalHeapMB: number;
  limitMB: number;
}

export interface IpcPerfEvent extends PerfEventBase {
  kind: "ipc";
  channel: string;
  // "renderer" = measured around ipcRenderer.invoke; "main" = measured around ipcMain.handle.
  side: "renderer" | "main";
  duration: number;
  ok: boolean;
  // Optional error short message (truncated).
  error?: string;
}

export interface NavigationPerfEvent extends PerfEventBase {
  kind: "navigation";
  // From PerformanceNavigationTiming.
  domContentLoaded: number;
  loadEvent: number;
  ttfb: number;
}

export type PerfEvent =
  | InteractionPerfEvent
  | LongTaskPerfEvent
  | FpsPerfEvent
  | JankPerfEvent
  | MemoryPerfEvent
  | IpcPerfEvent
  | NavigationPerfEvent;

export interface PerfStoredEvent extends PerfEventBase {
  // Filled in by main when persisting; renderer events arrive without it.
  instance?: string;
}

export interface PerfDumpOptions {
  // Tail the most recent N events. Default 500.
  limit?: number;
  // Only return events of these kinds.
  kinds?: PerfEventKind[];
  // Only events with t >= sinceMs.
  sinceMs?: number;
}

export interface PerfDurationStats {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

export interface PerfSummary {
  instance: string | null;
  filePath: string | null;
  totalEvents: number;
  windowStart: number | null;
  windowEnd: number | null;
  // Aggregates per IPC channel and side.
  ipc: Record<string, { renderer?: PerfDurationStats; main?: PerfDurationStats }>;
  // Aggregated interaction lag by event type.
  interactions: Record<string, PerfDurationStats>;
  longTasks: PerfDurationStats | null;
  fps: { count: number; meanFps: number; minFps: number; totalDrops: number } | null;
  memory: { samples: number; meanUsedMB: number; maxUsedMB: number; limitMB: number } | null;
  jankBursts: number;
  // Top slowest interactions and long tasks for quick triage.
  slowest: {
    interactions: InteractionPerfEvent[];
    longTasks: LongTaskPerfEvent[];
    ipc: IpcPerfEvent[];
  };
}

// Renderer thresholds. Long-task is fixed at 50ms by the spec, but interaction
// lag is configurable through PerformanceObserver.observe({ durationThreshold }).
export const PERF_DEFAULTS = {
  // Interaction durations under this are not reported (ms).
  interactionThresholdMs: 40,
  // FPS sample window (ms).
  fpsWindowMs: 1000,
  // Memory sample interval (ms).
  memoryIntervalMs: 5000,
  // Frame interval considered "dropped" (ms; >32 ~ missing one 60Hz frame).
  jankFrameMs: 32,
  // Consecutive frames over budget that constitute a jank burst.
  jankConsecutive: 3,
  // Renderer batches events at this cadence before posting to main.
  flushIntervalMs: 1000,
  // Drop oldest events from in-renderer buffer beyond this size.
  maxBufferedEvents: 500
} as const;
