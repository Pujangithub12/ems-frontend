/**
 * Converts between the stored schedule rows (start date + duration in days, string fields, array
 * order = display order) and the Gantt planner's tasks (inclusive start/finish dates, sibling
 * `order`). Converting back only rewrites the fields that actually changed, so a row with no start
 * date, a fractional duration from an import, etc. is left exactly as it was unless edited.
 */
import { emptyScheduleRow, type ScheduleRow, type ScheduleStatus } from "../schema/schedule.types";
import { formatPredecessorList, parsePredecessorList } from "../utils/predecessorTokens";
import { addDays, childrenMap, daysBetween, parseDate, toISO, type PTask } from "./planner";

const STATUSES = new Set<ScheduleStatus>(["to_do", "in_progress", "on_hold", "completed"]);

export function normalizeStatus(raw: string | undefined | null): ScheduleStatus {
  const key = (raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return STATUSES.has(key as ScheduleStatus) ? (key as ScheduleStatus) : "to_do";
}

/** What a task looked like when it was made from its row — used to tell what changed. */
type Src = { start: string; end: string; kind: PTask["kind"]; progress: number; status: ScheduleStatus; deps: string };
type WithSrc = PTask & { __src?: Src };

export function rowsToTasks(rows: ScheduleRow[]): PTask[] {
  const ids = new Set(rows.map((r) => r.id));
  const counters = new Map<string, number>();
  return rows.map((row, index) => {
    const parentId = row.parentId && ids.has(row.parentId) && row.parentId !== row.id ? row.parentId : "";
    const order = counters.get(parentId) ?? 0;
    counters.set(parentId, order + 1);

    const startD = parseDate(row.startDate?.trim());
    const start = startD ? toISO(startD) : "";
    const durRaw = row.duration?.trim() ?? "";
    const dur = durRaw === "" ? NaN : Number(durRaw);
    let kind: PTask["kind"] = "task";
    let end = "";
    if (start && !Number.isNaN(dur)) {
      if (dur === 0) {
        kind = "milestone";
        end = start;
      } else end = addDays(start, Math.max(1, Math.round(dur)) - 1);
    } else if (start) end = start;
    else if (dur === 0) kind = "milestone";

    const status = normalizeStatus(row.status);
    const progressNum = Number(row.progress);
    const progress = Number.isNaN(progressNum) ? 0 : Math.max(0, Math.min(100, progressNum));
    const dependencies = parsePredecessorList(row.predecessorId);

    const task: WithSrc = {
      id: row.id,
      name: row.taskName,
      kind,
      status,
      startDate: start,
      endDate: end,
      progress,
      parentId,
      order,
      dependencies,
      baselineStart: row.baselineStart || undefined,
      baselineEnd: row.baselineEnd || undefined,
      notes: row.notes || undefined,
      createdAt: String(index).padStart(6, "0"),
      __src: { start, end, kind, progress, status, deps: formatPredecessorList(dependencies) },
    };
    return task;
  });
}

/** Tasks (possibly edited) back to rows, in tree order. `prevRows` supplies untouched fields. */
export function tasksToRows(tasks: PTask[], prevRows: ScheduleRow[]): ScheduleRow[] {
  const prevById = new Map(prevRows.map((r) => [r.id, r]));

  // display order: each task followed by its sub-tasks, siblings by `order`
  const kids = childrenMap(tasks);
  const ordered: PTask[] = [];
  const seen = new Set<string>();
  const walk = (pid: string) => {
    for (const t of kids.get(pid) ?? []) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      ordered.push(t);
      walk(t.id);
    }
  };
  walk("");
  for (const t of tasks) if (!seen.has(t.id)) ordered.push(t);

  return ordered.map((task) => {
    const t = task as WithSrc;
    const src = t.__src;
    const prev = prevById.get(t.id) ?? emptyScheduleRow();
    const row: ScheduleRow = {
      ...prev,
      id: t.id,
      taskName: t.name,
      parentId: t.parentId ?? "",
      baselineStart: t.baselineStart ?? "",
      baselineEnd: t.baselineEnd ?? "",
      notes: t.notes ?? "",
    };

    const deps = formatPredecessorList(t.dependencies ?? []);
    if (!src || deps !== src.deps) row.predecessorId = deps;

    if (!src || t.startDate !== src.start || t.endDate !== src.end || t.kind !== src.kind) {
      if (t.startDate) {
        row.startDate = t.startDate;
        row.duration =
          t.kind === "milestone" ? "0" : String(Math.max(1, daysBetween(t.startDate, t.endDate || t.startDate) + 1));
      } else {
        row.startDate = "";
        row.duration = t.kind === "milestone" ? "0" : prev.duration;
      }
    }

    if (!src || t.status !== src.status) {
      row.status = t.status;
      row.progress = t.status === "to_do" ? "0" : t.status === "completed" ? "100" : String(Math.round(t.progress));
    } else if (t.progress !== src.progress) {
      const p = Math.max(0, Math.min(100, Math.round(t.progress)));
      row.progress = String(p);
      row.status = p <= 0 ? "to_do" : p >= 100 ? "completed" : t.status === "on_hold" ? "on_hold" : "in_progress";
    }
    return row;
  });
}

/** Apply planner changes (id -> partial task) to the rows. */
export function applyChanges(rows: ScheduleRow[], changes: Record<string, Partial<PTask>>): ScheduleRow[] {
  const tasks = rowsToTasks(rows).map((t) => (changes[t.id] ? { ...t, ...changes[t.id] } : t));
  return tasksToRows(tasks, rows);
}

/** Add a new task (from the planner) to the rows. */
export function addTaskToRows(rows: ScheduleRow[], task: PTask): ScheduleRow[] {
  return tasksToRows([...rowsToTasks(rows), task], rows);
}

/** Next free id for a new row: one above the highest numeric id. */
export function nextRowId(rows: ScheduleRow[], taken: Set<string> = new Set()): string {
  const used = new Set([...rows.map((r) => r.id), ...taken]);
  let n = rows.reduce((max, r) => (/^\d+$/.test(r.id) ? Math.max(max, Number(r.id)) : max), 0) + 1;
  while (used.has(String(n))) n++;
  return String(n);
}
