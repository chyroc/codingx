export type AutomationErrorCode =
  | "ELEMENT_NOT_FOUND"
  | "TIMEOUT"
  | "INVALID_COMMAND"
  | "INVALID_PARAMS"
  | "EXECUTION_ERROR"
  | "WINDOW_NOT_READY"
  | "INTERNAL_ERROR";

export interface AutomationRequest {
  id: string;
  command: string;
  params: Record<string, unknown>;
  timeout?: number;
}

export interface AutomationResponse {
  id: string;
  success: boolean;
  data?: unknown;
  error?: { code: AutomationErrorCode; message: string };
  durationMs?: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementInfo {
  tag: string;
  id: string;
  className: string;
  bounds: Rect;
  visible: boolean;
  text: string;
  attributes: Record<string, string>;
  childCount: number;
}

export interface DOMSnapshot {
  tag: string;
  id?: string;
  className?: string;
  role?: string;
  ariaLabel?: string;
  text?: string;
  bounds?: Rect;
  children?: DOMSnapshot[];
}
