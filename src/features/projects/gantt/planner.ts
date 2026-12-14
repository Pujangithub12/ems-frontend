/**
 * Scheduling logic for the Schedule tab's Gantt planner: task tree (groups / sub-tasks), roll-ups,
 * dependencies (FS / SS / FF / SF with lag), auto-scheduling and the baseline.
 * Dates are yyyy-mm-dd; a task occupies every day from startDate to endDate inclusive.
 */
import type { ScheduleStatus } from "../schema/schedule.types";
import type { ScheduleLinkType } from "../utils/predecessorTokens";

export type Dep = { id: string; type: ScheduleLinkType; lag: number };

export interface PTask {
  id: string;
  name: string;
  kind: "task" | "milestone";
  status: ScheduleStatus;
  /** "" when the task has no dates of its own (a group's dates come from its sub-tasks). */
  startDate: string;
  endDate: string;
  progress: number;
  parentId: string;
  order: number;
  dependencies: Dep[];
  baselineStart?: string;
  baselineEnd?: string;
  notes?: string;
  /** Tie-breaker for ordering (position in the saved schedule). */
  createdAt: string;
}

export type GanttRow = { task: PTask; depth: number; wbs: string; hasChildren: boolean };

// ---------------------------------------------------------------- dates

export const toISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function parseDate(s?: string | null): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  if (!d) return s;
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  const da = parseDate(a);
  const db = parseDate(b);
  if (!da || !db) return 0;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

export const today = () => toISO(new Date());

export const fmtDate = (s?: string) =>
  parseDate(s)?.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) ?? "—";

export const isMilestone = (t: PTask) => t.kind === "milestone";
export const hasDates = (t: PTask) => !!parseDate(t.startDate) && !!parseDate(t.endDate);

/** How far through its planned dates a task should be today (0-100). */
export function plannedPct(t: PTask): number {
  if (!hasDates(t)) return 0;
  const t0 = today();
  if (isMilestone(t)) return t0 >= t.startDate ? 100 : 0;
  if (t0 < t.startDate) return 0;
  if (t0 > t.endDate) return 100;
  return ((daysBetween(t.startDate, t0) + 1) / (daysBetween(t.startDate, t.endDate) + 1)) * 100;
}

// ---------------------------------------------------------------- tree

const byOrder = (a: PTask, b: PTask) =>
  (a.order ?? 1e9) - (b.order ?? 1e9) || a.createdAt.localeCompare(b.createdAt);

/** Children of each task, sorted; key "" holds the top-level tasks. Orphans go to the top level. */
export function childrenMap(tasks: PTask[]) {
  const ids = new Set(tasks.map((t) => t.id));
  const map = new Map<string, PTask[]>();
  for (const t of tasks) {
    const p = t.parentId && ids.has(t.parentId) && t.parentId !== t.id ? t.parentId : "";
    if (!map.has(p)) map.set(p, []);
    map.get(p)!.push(t);
  }
  for (const list of map.values()) list.sort(byOrder);
  return map;
}

/** Every task below `id` (children, grandchildren…). */
export function descendants(tasks: PTask[], id: string): PTask[] {
  const kids = childrenMap(tasks);
  const out: PTask[] = [];
  const seen = new Set<string>();
  const walk = (pid: string) => {
    for (const c of kids.get(pid) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

/**
 * Groups take their dates and progress from their sub-tasks:
 * start = earliest child start, finish = latest child finish, progress = duration-weighted.
 */
export function rollup(tasks: PTask[]): PTask[] {
  const kids = childrenMap(tasks);
  const out = new Map<string, PTask>();
  const visiting = new Set<string>();

  const calc = (t: PTask): { t: PTask; work: number; done: number } => {
    const children = kids.get(t.id) ?? [];
    if (!children.length || visiting.has(t.id)) {
      const work = isMilestone(t) || !hasDates(t) ? 0 : daysBetween(t.startDate, t.endDate) + 1;
      out.set(t.id, t);
      return { t, work, done: (work * Number(t.progress || 0)) / 100 };
    }
    visiting.add(t.id);
    const parts = children.map(calc);
    visiting.delete(t.id);
    const dated = parts.filter((p) => hasDates(p.t));
    const work = parts.reduce((s, p) => s + p.work, 0);
    const done = parts.reduce((s, p) => s + p.done, 0);
    const allDone = parts.every((p) => Number(p.t.progress || 0) >= 100);
    const progress = work ? Math.round((done / work) * 1000) / 10 : allDone ? 100 : 0;
    const rolled: PTask = {
      ...t,
      kind: "task",
      startDate: dated.length ? dated.reduce((m, p) => (p.t.startDate < m ? p.t.startDate : m), dated[0].t.startDate) : t.startDate,
      endDate: dated.length ? dated.reduce((m, p) => (p.t.endDate > m ? p.t.endDate : m), dated[0].t.endDate) : t.endDate,
      progress,
      status:
        t.status === "on_hold"
          ? "on_hold"
          : parts.every((p) => p.t.status === "completed")
            ? "completed"
            : progress > 0
              ? "in_progress"
              : "to_do",
    };
    out.set(t.id, rolled);
    return { t: rolled, work, done };
  };

  for (const t of kids.get("") ?? []) calc(t);
  return tasks.map((t) => out.get(t.id) ?? t);
}

/** Rows in display order, skipping the insides of collapsed groups. */
export function flatten(tasks: PTask[], collapsed: Set<string> = new Set()): GanttRow[] {
  const kids = childrenMap(tasks);
  const rows: GanttRow[] = [];
  const seen = new Set<string>();
  const walk = (pid: string, depth: number, prefix: string) => {
    (kids.get(pid) ?? []).forEach((t, i) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      const wbs = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      const hasChildren = (kids.get(t.id) ?? []).length > 0;
      rows.push({ task: t, depth, wbs, hasChildren });
      if (hasChildren && !collapsed.has(t.id)) walk(t.id, depth + 1, wbs);
    });
  };
  walk("", 0, "");
  return rows;
}

/** Tasks matching `keep`, plus the groups they sit in (so the tree still makes sense). */
export function withAncestors(tasks: PTask[], keep: (t: PTask) => boolean): PTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ids = new Set<string>();
  for (const t of tasks) {
    if (!keep(t)) continue;
    let cur: PTask | undefined = t;
    while (cur && !ids.has(cur.id)) {
      ids.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
  }
  return tasks.filter((t) => ids.has(t.id));
}

// ---------------------------------------------------------------- dependencies

/**
 * Earliest start `succ` may have because of one dependency on `pred`:
 *   FS  starts after pred finishes      SS  starts when pred starts
 *   FF  finishes when pred finishes     SF  finishes when pred starts
 * plus `lag` days (negative = overlap).
 */
export function earliestFor(pred: PTask, succ: PTask, dep: Dep): string | undefined {
  if (!hasDates(pred)) return undefined;
  const span = isMilestone(succ) || !hasDates(succ) ? 0 : daysBetween(succ.startDate, succ.endDate);
  const lag = dep.lag || 0;
  switch (dep.type) {
    case "SS":
      return addDays(pred.startDate, lag);
    case "FF":
      return addDays(pred.endDate, lag - span);
    case "SF":
      return addDays(pred.startDate, lag - 1 - span);
    case "FS":
    default:
      return addDays(isMilestone(pred) ? pred.startDate : addDays(pred.endDate, 1), lag);
  }
}

function earliestStart(t: PTask, byId: Map<string, PTask>) {
  let min: string | undefined;
  for (const dep of t.dependencies ?? []) {
    const p = byId.get(dep.id);
    if (!p) continue;
    const s = earliestFor(p, t, dep);
    if (s && (!min || s > min)) min = s;
  }
  return min;
}

/** True when the successor starts before the dependency allows. */
export function violates(pred: PTask, succ: PTask, dep: Dep) {
  if (!hasDates(pred) || !hasDates(succ)) return false;
  const s = earliestFor(pred, succ, dep);
  return !!s && succ.startDate < s;
}

/** Would making `to` depend on `from` create a loop? */
export function createsCycle(tasks: PTask[], from: string, to: string) {
  if (from === to) return true;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const stack = [from];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.dependencies ?? []).map((d) => d.id));
  }
  return false;
}

/**
 * Apply `patches`, then push any dependent task that now starts too early forward,
 * keeping its duration. Returns every change to save (the given ones plus the pushes).
 */
export function autoSchedule(tasks: PTask[], patches: Record<string, Partial<PTask>>): Record<string, Partial<PTask>> {
  const byId = new Map(tasks.map((t) => [t.id, { ...t, ...(patches[t.id] ?? {}) }]));
  const changes: Record<string, Partial<PTask>> = { ...patches };
  const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean));
  for (let pass = 0; pass < tasks.length + 1; pass++) {
    let moved = false;
    for (const t of byId.values()) {
      if (parents.has(t.id) || !hasDates(t) || !t.dependencies?.length) continue;
      const min = earliestStart(t, byId);
      if (!min || t.startDate >= min) continue;
      const shift = daysBetween(t.startDate, min);
      const next = { ...t, startDate: min, endDate: addDays(t.endDate, shift) };
      byId.set(t.id, next);
      changes[t.id] = { ...(changes[t.id] ?? {}), startDate: next.startDate, endDate: next.endDate };
      moved = true;
    }
    if (!moved) break;
  }
  return changes;
}

/** New `order` values so `list` keeps its current sequence; returns only rows that change. */
export function renumber(list: PTask[]): Record<string, Partial<PTask>> {
  const out: Record<string, Partial<PTask>> = {};
  list.forEach((t, i) => {
    if (t.order !== i) out[t.id] = { order: i };
  });
  return out;
}
