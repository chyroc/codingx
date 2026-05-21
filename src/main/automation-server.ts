import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { BrowserWindow } from "electron";
import type { AutomationErrorCode, AutomationRequest, AutomationResponse, DOMSnapshot, ElementInfo, Rect } from "../shared/automation-protocol.js";
import { getPerfStore } from "./perf-store.js";
import type { PerfDumpOptions, PerfEventKind } from "../shared/perf.js";

interface AutomationServerOptions {
  port?: number;
  host?: string;
  autoPort?: boolean;
  cwd?: string;
  instanceId?: string | null;
  rendererUrl?: string | null;
}

interface AutomationServerState {
  host: string;
  port: number;
  cwd: string;
  instanceId: string | null;
  rendererUrl: string | null;
  pid: number;
}

export interface AutomationServerInfo extends AutomationServerState {
  url: string;
}

class AutomationError extends Error {
  constructor(public code: AutomationErrorCode, message: string) {
    super(message);
  }
}

let server: Server | null = null;
let serverState: AutomationServerState | null = null;

function normalizeSelector(input: string): { css: string; mode: "css" | "text" } {
  if (input.startsWith("aria=")) {
    return { css: `[aria-label="${input.slice(5)}"]`, mode: "css" };
  }
  if (input.startsWith("role=")) {
    return { css: `[role="${input.slice(5)}"]`, mode: "css" };
  }
  if (input.startsWith("text=")) {
    return { css: input.slice(5), mode: "text" };
  }
  return { css: input, mode: "css" };
}

function selectorJS(selector: string): string {
  const { css, mode } = normalizeSelector(selector);
  if (mode === "text") {
    const escaped = JSON.stringify(css);
    return `Array.from(document.querySelectorAll('*')).find(el => el.childNodes.length <= 3 && el.textContent && el.textContent.trim() === ${escaped})`;
  }
  return `document.querySelector(${JSON.stringify(css)})`;
}

function selectorAllJS(selector: string): string {
  const { css, mode } = normalizeSelector(selector);
  if (mode === "text") {
    const escaped = JSON.stringify(css);
    return `Array.from(document.querySelectorAll('*')).filter(el => el.childNodes.length <= 3 && el.textContent && el.textContent.trim() === ${escaped})`;
  }
  return `Array.from(document.querySelectorAll(${JSON.stringify(css)}))`;
}

async function execJS<T>(win: BrowserWindow, code: string): Promise<T> {
  try {
    return await win.webContents.executeJavaScript(code, true);
  } catch (error) {
    throw new AutomationError("EXECUTION_ERROR", error instanceof Error ? error.message : String(error));
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const ELEMENT_INFO_SNIPPET = `(function(el) {
  if (!el) return null;
  try {
    var rect = el.getBoundingClientRect();
    var cs = getComputedStyle(el);
    var attrs = {};
    for (var i = 0; i < el.attributes.length; i++) { var a = el.attributes[i]; attrs[a.name] = a.value; }
    return {
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className : (el.className && el.className.baseVal) || '',
      bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      visible: rect.width > 0 && rect.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
      text: (el.textContent || '').slice(0, 500),
      attributes: attrs,
      childCount: el.children.length
    };
  } catch(e) { return null; }
})`;

// --- Command Handlers ---

type CommandHandler = (win: BrowserWindow, params: Record<string, unknown>) => Promise<unknown>;

async function handleScreenshot(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const format = (params.format as string) === "jpeg" ? "jpeg" : "png";
  const quality = typeof params.quality === "number" ? params.quality : 80;
  const rectParam = params.rect as Rect | undefined;

  const image = rectParam
    ? await win.webContents.capturePage({
        x: Math.round(rectParam.x),
        y: Math.round(rectParam.y),
        width: Math.round(rectParam.width),
        height: Math.round(rectParam.height)
      })
    : await win.webContents.capturePage();

  const buffer = format === "jpeg" ? image.toJPEG(quality) : image.toPNG();
  const size = image.getSize();
  return { base64: buffer.toString("base64"), width: size.width, height: size.height };
}

async function handleScreenshotElement(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  const bounds = await execJS<Rect | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);

  if (!bounds) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);

  const image = await win.webContents.capturePage({
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height)
  });

  const format = (params.format as string) === "jpeg" ? "jpeg" : "png";
  const quality = typeof params.quality === "number" ? params.quality : 80;
  const buffer = format === "jpeg" ? image.toJPEG(quality) : image.toPNG();
  return { base64: buffer.toString("base64"), bounds };
}

async function handleQueryElement(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  return execJS<ElementInfo | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    return ${ELEMENT_INFO_SNIPPET}(el);
  })()`);
}

async function handleQueryElements(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");
  const limit = typeof params.limit === "number" ? params.limit : 50;

  return execJS<ElementInfo[]>(win, `(function() {
    var els = ${selectorAllJS(selector)};
    return els.slice(0, ${limit}).map(function(el) { return ${ELEMENT_INFO_SNIPPET}(el); });
  })()`);
}

async function handleQueryBounds(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  const bounds = await execJS<Rect | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);

  if (!bounds) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);
  return bounds;
}

async function handleQueryStyles(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  const properties = params.properties as string[];
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");
  if (!Array.isArray(properties)) throw new AutomationError("INVALID_PARAMS", "properties must be an array");

  const result = await execJS<Record<string, string> | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    var cs = getComputedStyle(el);
    var props = ${JSON.stringify(properties)};
    var out = {};
    props.forEach(function(p) { out[p] = cs.getPropertyValue(p); });
    return out;
  })()`);

  if (!result) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);
  return result;
}

async function handleQueryText(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  const result = await execJS<{ text: string; innerText: string } | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    return { text: el.textContent || '', innerText: el.innerText || '' };
  })()`);

  if (!result) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);
  return result;
}

async function handleQueryExists(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  return execJS<{ exists: boolean; count: number }>(win, `(function() {
    var els = ${selectorAllJS(selector)};
    return { exists: els.length > 0, count: els.length };
  })()`);
}

async function handleQuerySnapshot(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const root = (params.root as string) || "body";
  const depth = typeof params.depth === "number" ? params.depth : 4;

  return execJS<DOMSnapshot | null>(win, `(function() {
    function snap(el, d) {
      if (!el || d <= 0) return null;
      var r = el.getBoundingClientRect();
      var node = {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        className: (typeof el.className === 'string' && el.className) || undefined,
        role: el.getAttribute('role') || undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        bounds: { x: r.x, y: r.y, width: r.width, height: r.height }
      };
      if (el.children.length === 0 && el.textContent) {
        node.text = el.textContent.slice(0, 200);
      }
      if (el.children.length > 0 && d > 1) {
        node.children = Array.from(el.children).slice(0, 50).map(function(c) { return snap(c, d - 1); }).filter(Boolean);
      }
      return node;
    }
    var rootEl = document.querySelector(${JSON.stringify(normalizeSelector(root).css)});
    return rootEl ? snap(rootEl, ${depth}) : null;
  })()`);
}

async function handleActionClick(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");
  const button = (params.button as string) === "right" ? "right" : "left";
  const offset = params.offset as { x: number; y: number } | undefined;

  const bounds = await execJS<Rect | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);

  if (!bounds) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);

  const x = Math.round(bounds.x + (offset?.x ?? bounds.width / 2));
  const y = Math.round(bounds.y + (offset?.y ?? bounds.height / 2));

  win.webContents.sendInputEvent({ type: "mouseDown", x, y, button, clickCount: 1 });
  win.webContents.sendInputEvent({ type: "mouseUp", x, y, button, clickCount: 1 });

  return { clicked: true, bounds };
}

async function handleActionDblclick(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  const bounds = await execJS<Rect | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);

  if (!bounds) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);

  const x = Math.round(bounds.x + bounds.width / 2);
  const y = Math.round(bounds.y + bounds.height / 2);

  win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
  win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 2 });
  win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 2 });

  return { clicked: true };
}

async function handleActionType(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  const text = params.text as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");
  if (typeof text !== "string") throw new AutomationError("INVALID_PARAMS", "text is required");
  const clear = params.clear === true;

  const found = await execJS<boolean>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return false;
    el.focus();
    return true;
  })()`);

  if (!found) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);

  if (clear) {
    await execJS<void>(win, `(function() {
      var el = ${selectorJS(selector)};
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        el.textContent = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
  }

  for (const char of text) {
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: char });
    win.webContents.sendInputEvent({ type: "char", keyCode: char });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: char });
  }

  return { typed: true };
}

async function handleActionFill(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  const text = params.text as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");
  if (typeof text !== "string") throw new AutomationError("INVALID_PARAMS", "text is required");

  const result = await execJS<ElementInfo | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    el.focus();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var setter = Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(text)});
    } else if (el.isContentEditable) {
      el.textContent = ${JSON.stringify(text)};
    } else {
      return null;
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ${JSON.stringify(text)} }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return ${ELEMENT_INFO_SNIPPET}(el);
  })()`);

  if (!result) throw new AutomationError("ELEMENT_NOT_FOUND", `No fillable element matches: ${selector}`);
  return { filled: true, element: result };
}

async function handleActionPress(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const key = params.key as string;
  if (!key) throw new AutomationError("INVALID_PARAMS", "key is required");
  const modifiers = (params.modifiers as string[]) || [];

  const electronModifiers: Array<"shift" | "control" | "alt" | "meta"> = [];
  for (const mod of modifiers) {
    const lower = mod.toLowerCase();
    if (lower === "shift" || lower === "control" || lower === "alt" || lower === "meta" || lower === "cmd" || lower === "command") {
      electronModifiers.push(lower === "cmd" || lower === "command" ? "meta" : lower as "shift" | "control" | "alt" | "meta");
    }
  }

  win.webContents.sendInputEvent({ type: "keyDown", keyCode: key, modifiers: electronModifiers });
  win.webContents.sendInputEvent({ type: "keyUp", keyCode: key, modifiers: electronModifiers });

  return { pressed: true };
}

async function handleActionScroll(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string | undefined;
  const deltaX = typeof params.deltaX === "number" ? params.deltaX : 0;
  const deltaY = typeof params.deltaY === "number" ? params.deltaY : 0;

  if (selector) {
    const found = await execJS<boolean>(win, `(function() {
      var el = ${selectorJS(selector)};
      if (!el) return false;
      el.scrollBy(${deltaX}, ${deltaY});
      return true;
    })()`);
    if (!found) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);
  } else {
    await execJS<void>(win, `window.scrollBy(${deltaX}, ${deltaY})`);
  }

  return { scrolled: true };
}

async function handleActionDrag(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const from = params.from as string | { x: number; y: number };
  const to = params.to as string | { x: number; y: number };
  if (!from || !to) throw new AutomationError("INVALID_PARAMS", "from and to are required");

  async function resolvePoint(point: string | { x: number; y: number }): Promise<{ x: number; y: number }> {
    if (typeof point === "object") return point;
    const bounds = await execJS<Rect | null>(win, `(function() {
      var el = ${selectorJS(point)};
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    if (!bounds) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${point}`);
    return { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) };
  }

  const fromPt = await resolvePoint(from);
  const toPt = await resolvePoint(to);

  win.webContents.sendInputEvent({ type: "mouseDown", x: fromPt.x, y: fromPt.y, button: "left", clickCount: 1 });

  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    const ratio = i / steps;
    const mx = Math.round(fromPt.x + (toPt.x - fromPt.x) * ratio);
    const my = Math.round(fromPt.y + (toPt.y - fromPt.y) * ratio);
    win.webContents.sendInputEvent({ type: "mouseMove", x: mx, y: my, button: "left" });
    await sleep(16);
  }

  win.webContents.sendInputEvent({ type: "mouseUp", x: toPt.x, y: toPt.y, button: "left", clickCount: 1 });

  return { dragged: true };
}

async function handleActionHover(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  const bounds = await execJS<Rect | null>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return null;
    var r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);

  if (!bounds) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);

  const x = Math.round(bounds.x + bounds.width / 2);
  const y = Math.round(bounds.y + bounds.height / 2);
  win.webContents.sendInputEvent({ type: "mouseMove", x, y });

  return { hovered: true };
}

async function handleActionFocus(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");

  const found = await execJS<boolean>(win, `(function() {
    var el = ${selectorJS(selector)};
    if (!el) return false;
    el.focus();
    return true;
  })()`);

  if (!found) throw new AutomationError("ELEMENT_NOT_FOUND", `No element matches: ${selector}`);
  return { focused: true };
}

async function handleWaitElement(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const selector = params.selector as string;
  if (!selector) throw new AutomationError("INVALID_PARAMS", "selector is required");
  const state = (params.state as string) || "visible";
  const timeout = typeof params.timeout === "number" ? Math.min(params.timeout, 30000) : 5000;
  const pollInterval = typeof params.pollInterval === "number" ? params.pollInterval : 100;

  const start = Date.now();
  const deadline = start + timeout;

  while (Date.now() < deadline) {
    const match = await execJS<boolean>(win, `(function() {
      var el = ${selectorJS(selector)};
      if (${JSON.stringify(state)} === 'hidden') return !el || el.getBoundingClientRect().width === 0;
      if (!el) return false;
      if (${JSON.stringify(state)} === 'visible') {
        var r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }
      return true;
    })()`);
    if (match) return { found: true, elapsed: Date.now() - start };
    await sleep(pollInterval);
  }

  throw new AutomationError("TIMEOUT", `wait.element timed out after ${timeout}ms: ${selector}`);
}

async function handleWaitText(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const text = params.text as string;
  if (!text) throw new AutomationError("INVALID_PARAMS", "text is required");
  const selector = params.selector as string | undefined;
  const timeout = typeof params.timeout === "number" ? Math.min(params.timeout, 30000) : 5000;

  const start = Date.now();
  const deadline = start + timeout;
  const escaped = JSON.stringify(text);

  while (Date.now() < deadline) {
    const found = await execJS<string | null>(win, `(function() {
      var scope = ${selector ? selectorJS(selector) : "document.body"};
      if (!scope) return null;
      var content = scope.textContent || '';
      var idx = content.indexOf(${escaped});
      if (idx >= 0) return content.slice(idx, idx + ${text.length});
      return null;
    })()`);
    if (found) return { found: true, elapsed: Date.now() - start, matchedText: found };
    await sleep(100);
  }

  throw new AutomationError("TIMEOUT", `wait.text timed out after ${timeout}ms: ${text}`);
}

async function handleWaitIdle(win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const timeout = typeof params.timeout === "number" ? Math.min(params.timeout, 30000) : 5000;
  const start = Date.now();

  await sleep(Math.min(200, timeout));

  const idle = await execJS<boolean>(win, `(function() {
    var spinners = document.querySelectorAll('.conversation-status-spinner, [aria-label="运行中"]');
    return spinners.length === 0;
  })()`);

  if (!idle && Date.now() - start < timeout) {
    const deadline = start + timeout;
    while (Date.now() < deadline) {
      await sleep(200);
      const done = await execJS<boolean>(win, `(function() {
        var spinners = document.querySelectorAll('.conversation-status-spinner, [aria-label="运行中"]');
        return spinners.length === 0;
      })()`);
      if (done) return { idle: true, elapsed: Date.now() - start };
    }
    throw new AutomationError("TIMEOUT", `wait.idle timed out after ${timeout}ms`);
  }

  return { idle: true, elapsed: Date.now() - start };
}

async function handleAppWindow(win: BrowserWindow): Promise<unknown> {
  const winBounds = win.getBounds();
  return {
    bounds: { x: winBounds.x, y: winBounds.y, width: winBounds.width, height: winBounds.height },
    title: win.getTitle(),
    focused: win.isFocused()
  };
}

async function handleAppState(win: BrowserWindow): Promise<unknown> {
  return execJS<Record<string, unknown>>(win, `(function() {
    var shell = document.querySelector('.codex-shell');
    return {
      sidebarCollapsed: shell ? shell.classList.contains('sidebar-collapsed') : false,
      settingsOpen: !!document.querySelector('.settings-only-shell'),
      hasSelectedSession: !!document.querySelector('.chat-detail-shell'),
      hasMessages: !!document.querySelector('.conversation-layout'),
      sidebarWidth: (function() {
        var sb = document.querySelector('.codex-sidebar');
        return sb ? sb.getBoundingClientRect().width : 0;
      })()
    };
  })()`);
}

async function handlePerfDump(_win: BrowserWindow, params: Record<string, unknown>): Promise<unknown> {
  const store = getPerfStore();
  if (!store) throw new AutomationError("INTERNAL_ERROR", "perf store not initialized");
  const options: PerfDumpOptions = {};
  if (typeof params.limit === "number") options.limit = params.limit;
  if (typeof params.sinceMs === "number") options.sinceMs = params.sinceMs;
  if (Array.isArray(params.kinds)) {
    options.kinds = params.kinds.filter((k): k is PerfEventKind => typeof k === "string") as PerfEventKind[];
  }
  const events = await store.dump(options);
  return { events, count: events.length, instance: store.instance, filePath: store.filePath, enabled: store.enabled };
}

async function handlePerfSummary(_win: BrowserWindow): Promise<unknown> {
  const store = getPerfStore();
  if (!store) throw new AutomationError("INTERNAL_ERROR", "perf store not initialized");
  return store.summary();
}

// --- Command Dispatcher ---

const commands: Record<string, CommandHandler> = {
  "screenshot": handleScreenshot,
  "screenshot.element": handleScreenshotElement,
  "query.element": handleQueryElement,
  "query.elements": handleQueryElements,
  "query.bounds": handleQueryBounds,
  "query.styles": handleQueryStyles,
  "query.text": handleQueryText,
  "query.exists": handleQueryExists,
  "query.snapshot": handleQuerySnapshot,
  "action.click": handleActionClick,
  "action.dblclick": handleActionDblclick,
  "action.type": handleActionType,
  "action.fill": handleActionFill,
  "action.press": handleActionPress,
  "action.scroll": handleActionScroll,
  "action.drag": handleActionDrag,
  "action.hover": handleActionHover,
  "action.focus": handleActionFocus,
  "wait.element": handleWaitElement,
  "wait.text": handleWaitText,
  "wait.idle": handleWaitIdle,
  "app.window": handleAppWindow,
  "app.state": handleAppState,
  "perf.dump": handlePerfDump,
  "perf.summary": handlePerfSummary
};

// --- HTTP Server ---

function parseBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

function sendJSON(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(json) });
  res.end(json);
}

async function handleRequest(win: BrowserWindow, state: AutomationServerState, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const requestPath = req.url?.split("?")[0] ?? "/";

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && requestPath === "/automation/health") {
    sendJSON(res, 200, {
      status: "ok",
      cwd: state.cwd,
      instanceId: state.instanceId,
      rendererUrl: state.rendererUrl || win.webContents.getURL() || null,
      automationPort: state.port,
      pid: state.pid,
      commands: Object.keys(commands)
    });
    return;
  }

  if (req.method !== "POST" || requestPath !== "/automation") {
    sendJSON(res, 404, { error: "Not found. Use POST /automation or GET /automation/health" });
    return;
  }

  let request: AutomationRequest;
  try {
    const body = await parseBody(req);
    request = JSON.parse(body) as AutomationRequest;
  } catch {
    sendJSON(res, 400, { id: "", success: false, error: { code: "INVALID_PARAMS", message: "Invalid JSON body" } });
    return;
  }

  if (!request.id || !request.command) {
    sendJSON(res, 400, {
      id: request.id || "",
      success: false,
      error: { code: "INVALID_PARAMS", message: "id and command are required" }
    });
    return;
  }

  const handler = commands[request.command];
  if (!handler) {
    sendJSON(res, 400, {
      id: request.id,
      success: false,
      error: { code: "INVALID_COMMAND", message: `Unknown command: ${request.command}` }
    });
    return;
  }

  if (win.isDestroyed() || !win.webContents) {
    sendJSON(res, 503, {
      id: request.id,
      success: false,
      error: { code: "WINDOW_NOT_READY", message: "BrowserWindow is not available" }
    });
    return;
  }

  const startTime = Date.now();
  try {
    const data = await handler(win, request.params || {});
    const response: AutomationResponse = {
      id: request.id,
      success: true,
      data,
      durationMs: Date.now() - startTime
    };
    sendJSON(res, 200, response);
  } catch (error) {
    const automationError = error instanceof AutomationError ? error : new AutomationError("INTERNAL_ERROR", error instanceof Error ? error.message : String(error));
    const response: AutomationResponse = {
      id: request.id,
      success: false,
      error: { code: automationError.code, message: automationError.message },
      durationMs: Date.now() - startTime
    };
    sendJSON(res, automationError.code === "INTERNAL_ERROR" ? 500 : 400, response);
  }
}

export async function startAutomationServer(win: BrowserWindow, options: number | AutomationServerOptions = 47321): Promise<AutomationServerInfo> {
  if (server && serverState) return toServerInfo(serverState);

  const normalized = typeof options === "number" ? { port: options } : options;
  const host = normalized.host || "127.0.0.1";
  let port = normalized.port ?? 47321;
  validatePort(port);

  while (port < 65536) {
    try {
      return await listenAutomationServer(win, {
        host,
        port,
        cwd: normalized.cwd || process.cwd(),
        instanceId: normalized.instanceId || null,
        rendererUrl: normalized.rendererUrl || null,
        pid: process.pid
      });
    } catch (error) {
      if (normalized.autoPort === true && isPortConflict(error) && port < 65535) {
        const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";
        console.warn(`[automation] port ${port} is unavailable (${code}); trying ${port + 1}`);
        port += 1;
        continue;
      }

      const message = error instanceof Error ? error.message : String(error);
      console.error(`[automation] failed to listen on http://${host}:${port}: ${message}`);
      throw error;
    }
  }

  throw new Error("No automation port is available below 65536");
}

function listenAutomationServer(win: BrowserWindow, state: AutomationServerState): Promise<AutomationServerInfo> {
  return new Promise((resolve, reject) => {
    const candidate = createServer((req, res) => {
      handleRequest(win, state, req, res).catch((error) => {
        if (!res.headersSent) {
          sendJSON(res, 500, { id: "", success: false, error: { code: "INTERNAL_ERROR", message: String(error) } });
        }
      });
    });

    const onError = (error: NodeJS.ErrnoException) => {
      candidate.off("listening", onListening);
      reject(error);
    };

    const onListening = () => {
      candidate.off("error", onError);
      server = candidate;
      serverState = state;
      console.log(`[automation] server listening on ${toServerInfo(state).url} cwd=${state.cwd} instanceId=${state.instanceId ?? "none"} rendererUrl=${state.rendererUrl ?? "unknown"} pid=${state.pid}`);
      resolve(toServerInfo(state));
    };

    candidate.once("error", onError);
    candidate.once("listening", onListening);
    candidate.listen(state.port, state.host);
  });
}

function toServerInfo(state: AutomationServerState): AutomationServerInfo {
  return { ...state, url: `http://${state.host}:${state.port}` };
}

function validatePort(port: number): void {
  if (!Number.isInteger(port) || port <= 0 || port >= 65536) {
    throw new Error(`Invalid automation port: ${port}`);
  }
}

function isPortConflict(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return error.code === "EADDRINUSE" || error.code === "EACCES";
}

export function stopAutomationServer(): void {
  if (server) {
    server.close();
    server = null;
    serverState = null;
  }
}
