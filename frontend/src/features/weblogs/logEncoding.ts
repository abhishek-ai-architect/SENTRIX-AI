import type { WebLogLevel, WebLogRecord } from '@/types';

/** Reference status palette (dataviz): meaning-bearing, always paired with a label or icon. */
export const STATUS_COLORS = {
  good: '#0aac23',
  warning: '#fbb315',
  serious: '#f18a59',
  critical: '#dc3c3d',
  neutral: '#7c8597',
} as const;

export type StatusClass = '2xx' | '3xx' | '4xx' | '5xx';
export const STATUS_CLASSES: StatusClass[] = ['2xx', '3xx', '4xx', '5xx'];

export const STATUS_CLASS_META: Record<StatusClass, { label: string; color: string }> = {
  '2xx': { label: 'Success', color: STATUS_COLORS.good },
  '3xx': { label: 'Redirect / cached', color: STATUS_COLORS.neutral },
  '4xx': { label: 'Client error', color: STATUS_COLORS.warning },
  '5xx': { label: 'Server error', color: STATUS_COLORS.critical },
};

export const LEVELS: WebLogLevel[] = ['INFO', 'WARN', 'ERROR', 'CRITICAL'];

export const LEVEL_META: Record<
  WebLogLevel,
  { color: string; badge: string; row: string; label: string }
> = {
  INFO: {
    color: STATUS_COLORS.neutral,
    label: 'Info',
    badge: 'text-neutral-300 bg-white/[0.06] border-white/[0.1]',
    row: 'border-l-transparent',
  },
  WARN: {
    color: STATUS_COLORS.warning,
    label: 'Warning',
    badge: 'text-[#fbb315] bg-[#fbb315]/10 border-[#fbb315]/30',
    row: 'border-l-[#fbb315] bg-[#fbb315]/[0.04]',
  },
  ERROR: {
    color: STATUS_COLORS.serious,
    label: 'Error',
    badge: 'text-[#f18a59] bg-[#f18a59]/10 border-[#f18a59]/35',
    row: 'border-l-[#f18a59] bg-[#f18a59]/[0.06]',
  },
  CRITICAL: {
    color: STATUS_COLORS.critical,
    label: 'Critical',
    badge: 'text-on-accent bg-[#dc3c3d] border-[#dc3c3d]',
    row: 'border-l-[#dc3c3d] bg-[#dc3c3d]/[0.10]',
  },
};

export const statusClass = (status: number): StatusClass =>
  status >= 500 ? '5xx' : status >= 400 ? '4xx' : status >= 300 ? '3xx' : '2xx';

export function statusTextClass(status: number): string {
  const c = statusClass(status);
  return c === '2xx' ? 'text-[#3fcf55]' : c === '3xx' ? 'text-neutral-400' : c === '4xx' ? 'text-[#fbb315]' : 'text-[#ff6b6b]';
}

export const METHOD_CLASS: Record<string, string> = {
  GET: 'text-sky-300',
  HEAD: 'text-sky-300/70',
  POST: 'text-violet-300',
  PUT: 'text-violet-300',
  PATCH: 'text-violet-300',
  DELETE: 'text-rose-300',
};

export function formatTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Apache combined log format, for copying into other tools. */
export function combinedLogLine(r: WebLogRecord): string {
  const d = new Date(r.timestamp);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n: number) => String(n).padStart(2, '0');
  const ts = `${pad(d.getUTCDate())}/${months[d.getUTCMonth()]}/${d.getUTCFullYear()}:${pad(d.getUTCHours())}:${pad(
    d.getUTCMinutes()
  )}:${pad(d.getUTCSeconds())} +0000`;
  const target = r.query ? `${r.path}?${r.query}` : r.path;
  return `${r.client_ip} - - [${ts}] "${r.method} ${target} HTTP/1.1" ${r.status} ${r.bytes} "${r.referer}" "${r.user_agent}"`;
}

export interface LogFilter {
  levels: Set<WebLogLevel>;
  classes: Set<StatusClass>;
  threatsOnly: boolean;
  search: string;
}

export function matchesFilter(r: WebLogRecord, f: LogFilter): boolean {
  if (!f.levels.has(r.level)) return false;
  if (!f.classes.has(statusClass(r.status))) return false;
  // "Detected" = a learned SENTRIX pattern fired (not the simulator's ground-truth label).
  if (f.threatsOnly && !r.detections?.length) return false;
  const q = f.search.trim().toLowerCase();
  if (!q) return true;
  return (
    r.path.toLowerCase().includes(q) ||
    r.query.toLowerCase().includes(q) ||
    r.client_ip.includes(q) ||
    String(r.status) === q ||
    r.method.toLowerCase() === q ||
    r.message.toLowerCase().includes(q) ||
    r.user_agent.toLowerCase().includes(q) ||
    (r.threat?.signature.toLowerCase().includes(q) ?? false) ||
    (r.threat?.scenario.toLowerCase().includes(q) ?? false) ||
    (r.detections?.some((d) => d.name.toLowerCase().includes(q) || (d.mitre_technique ?? '').toLowerCase().includes(q)) ?? false)
  );
}
