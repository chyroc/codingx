// Renderer-side performance collector.
//
// Started only in dev mode from main.tsx. Buffers events in-process and pipes
// them through window.codingx.recordPerf, which forwards to the main process
// for JSONL persistence under ~/\.codingx/perf/<instance>.jsonl.

import {
  PERF_DEFAULTS,
  type FpsPerfEvent,
  type InteractionPerfEvent,
  type JankPerfEvent,
  type LongTaskPerfEvent,
  type MemoryPerfEvent,
  type NavigationPerfEvent,
  type PerfEvent
} from "../shared/perf";

interface PerformanceMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

interface PerformanceEventTimingEntry extends PerformanceEntry {
  duration: number;
  processingStart: number;
  processingEnd: number;
  target?: Element | null;
  interactionId?: number;
}

interface PerformanceLongTaskTimingEntry extends PerformanceEntry {
  attribution?: { containerType?: string }[];
}

interface PerformanceNavigationTimingEntry extends PerformanceEntry {
  domContentLoadedEventEnd: number;
  loadEventEnd: number;
  responseStart: number;
  startTime: number;
}

let started = false;
const observers: PerformanceObserver[] = [];
let rafHandle = 0;
let memoryTimer: ReturnType<typeof setInterval> | null = null;

// Maps the most recent input timestamps to the matching DOM event so we can
// resolve a selector for `event` PerformanceObserver entries (which only carry
// a target reference at dispatch time).
const recentInputs: Array<{ timeStamp: number; type: string; target: EventTarget | null }> = [];

export function startRendererPerf(): void {
  if (started) return;
  if (typeof window === "undefined") return;
  if (!window.codingx?.recordPerf) return;
  started = true;

  installInteractionTracker();
  installLongTaskObserver();
  installEventObserver();
  installFpsSampler();
  installMemorySampler();
  installNavigationReporter();

  window.addEventListener("beforeunload", () => {
    teardownRendererPerf();
  });
}

export function teardownRendererPerf(): void {
  for (const observer of observers) {
    try {
      observer.disconnect();
    } catch {
      // ignore
    }
  }
  observers.length = 0;
  if (rafHandle) cancelAnimationFrame(rafHandle);
  rafHandle = 0;
  if (memoryTimer) clearInterval(memoryTimer);
  memoryTimer = null;
  started = false;
}

function record(event: PerfEvent): void {
  try {
    window.codingx?.recordPerf?.([event]);
  } catch {
    // Drop on bridge failure; nothing else we can do from the renderer.
  }
}

function installInteractionTracker(): void {
  // Capture-phase listeners record the most recent target so the event
  // PerformanceObserver entries can be enriched with a CSS-style selector.
  const trackedTypes = ["click", "keydown", "pointerdown"] as const;
  const listener = (event: Event) => {
    recentInputs.push({ timeStamp: event.timeStamp, type: event.type, target: event.target });
    if (recentInputs.length > 32) recentInputs.shift();
  };
  for (const type of trackedTypes) {
    window.addEventListener(type, listener, { capture: true, passive: true });
  }
}

function installLongTaskObserver(): void {
  if (typeof PerformanceObserver === "undefined") return;
  if (!PerformanceObserver.supportedEntryTypes?.includes("longtask")) return;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceLongTaskTimingEntry[]) {
        const event: LongTaskPerfEvent = {
          kind: "longtask",
          t: Date.now(),
          duration: roundMs(entry.duration),
          name: entry.name,
          containerType: entry.attribution?.[0]?.containerType
        };
        record(event);
      }
    });
    observer.observe({ entryTypes: ["longtask"] });
    observers.push(observer);
  } catch {
    // Some Chromium contexts disallow longtask observation; ignore.
  }
}

function installEventObserver(): void {
  if (typeof PerformanceObserver === "undefined") return;
  if (!PerformanceObserver.supportedEntryTypes?.includes("event")) return;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTimingEntry[]) {
        if (entry.duration < PERF_DEFAULTS.interactionThresholdMs) continue;
        const matched = matchRecentInput(entry.startTime, entry.name);
        const target = (entry.target as Element | null) ?? (matched?.target as Element | null) ?? null;
        const event: InteractionPerfEvent = {
          kind: "interaction",
          t: Date.now(),
          type: entry.name,
          duration: roundMs(entry.duration),
          processingDuration: roundMs(entry.processingEnd - entry.processingStart),
          selector: target ? buildSelector(target) : undefined,
          targetText: target ? trimmedText(target) : undefined
        };
        record(event);
      }
    });
    observer.observe({ type: "event", durationThreshold: PERF_DEFAULTS.interactionThresholdMs, buffered: true } as PerformanceObserverInit);
    observers.push(observer);
  } catch {
    // ignore
  }
}

function installFpsSampler(): void {
  let frameCount = 0;
  let consecutiveLong = 0;
  let worstFrame = 0;
  let lastFrame = performance.now();
  let windowStart = lastFrame;
  let drops = 0;
  let minFps = Infinity;

  const tick = (now: number) => {
    rafHandle = requestAnimationFrame(tick);
    const frameMs = now - lastFrame;
    lastFrame = now;
    frameCount += 1;

    if (frameMs >= PERF_DEFAULTS.jankFrameMs) {
      drops += 1;
      consecutiveLong += 1;
      if (frameMs > worstFrame) worstFrame = frameMs;
      const fpsThisFrame = 1000 / Math.max(frameMs, 1);
      if (fpsThisFrame < minFps) minFps = fpsThisFrame;
      if (consecutiveLong >= PERF_DEFAULTS.jankConsecutive) {
        const jank: JankPerfEvent = {
          kind: "jank",
          t: Date.now(),
          worstFrameMs: roundMs(worstFrame),
          consecutiveLongFrames: consecutiveLong
        };
        record(jank);
        consecutiveLong = 0;
        worstFrame = 0;
      }
    } else {
      consecutiveLong = 0;
      worstFrame = 0;
      const fpsThisFrame = 1000 / Math.max(frameMs, 1);
      if (fpsThisFrame < minFps) minFps = fpsThisFrame;
    }

    const elapsed = now - windowStart;
    if (elapsed >= PERF_DEFAULTS.fpsWindowMs) {
      const fps = (frameCount / elapsed) * 1000;
      const event: FpsPerfEvent = {
        kind: "fps",
        t: Date.now(),
        fps: roundMs(fps),
        minFps: roundMs(minFps === Infinity ? fps : minFps),
        windowMs: Math.round(elapsed),
        drops
      };
      record(event);
      windowStart = now;
      frameCount = 0;
      drops = 0;
      minFps = Infinity;
    }
  };
  rafHandle = requestAnimationFrame(tick);
}

function installMemorySampler(): void {
  const memory = (performance as Performance & { memory?: PerformanceMemory }).memory;
  if (!memory) return;
  const sample = () => {
    const { usedJSHeapSize, totalJSHeapSize, jsHeapSizeLimit } = memory;
    const event: MemoryPerfEvent = {
      kind: "memory",
      t: Date.now(),
      usedHeapMB: bytesToMB(usedJSHeapSize),
      totalHeapMB: bytesToMB(totalJSHeapSize),
      limitMB: bytesToMB(jsHeapSizeLimit)
    };
    record(event);
  };
  sample();
  memoryTimer = setInterval(sample, PERF_DEFAULTS.memoryIntervalMs);
}

function installNavigationReporter(): void {
  // Run after the next macrotask so timing entries are populated.
  setTimeout(() => {
    const entries = performance.getEntriesByType("navigation") as PerformanceNavigationTimingEntry[];
    const nav = entries[0];
    if (!nav) return;
    const event: NavigationPerfEvent = {
      kind: "navigation",
      t: Date.now(),
      domContentLoaded: roundMs(nav.domContentLoadedEventEnd - nav.startTime),
      loadEvent: roundMs(nav.loadEventEnd - nav.startTime),
      ttfb: roundMs(nav.responseStart - nav.startTime)
    };
    record(event);
  }, 0);
}

function matchRecentInput(startTime: number, eventName: string): { target: EventTarget | null } | null {
  // PerformanceEventTiming.startTime is in DOMHighResTimeStamp (page-relative)
  // and matches event.timeStamp for trusted user input events. We allow a small
  // tolerance because rounding can shift values slightly.
  for (let i = recentInputs.length - 1; i >= 0; i -= 1) {
    const candidate = recentInputs[i];
    if (candidate.type !== eventName) continue;
    if (Math.abs(candidate.timeStamp - startTime) < 4) return { target: candidate.target };
  }
  return null;
}

function buildSelector(node: Element | EventTarget | null): string | undefined {
  const el = node instanceof Element ? node : null;
  if (!el) return undefined;
  const parts: string[] = [];
  let current: Element | null = el;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const tag = current.tagName.toLowerCase();
    const id = current.id ? `#${current.id}` : "";
    const className = typeof current.className === "string" ? current.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    const seg = `${tag}${id}${className ? `.${className}` : ""}`;
    parts.unshift(seg);
    if (id) break;
    current = current.parentElement;
  }
  return parts.join(" > ");
}

function trimmedText(node: Element | EventTarget): string | undefined {
  if (!(node instanceof Element)) return undefined;
  const text = (node.textContent || "").trim();
  if (!text) return undefined;
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function bytesToMB(value: number): number {
  return Math.round((value / 1024 / 1024) * 100) / 100;
}
