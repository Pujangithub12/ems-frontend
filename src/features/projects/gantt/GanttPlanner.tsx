import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { STATUS_META, type ScheduleStatus } from "../schema/schedule.types";
import { LINK_TYPE_LABELS, type ScheduleLinkType } from "../utils/predecessorTokens";
import {
  type Dep,
  type PTask,
  addDays,
  autoSchedule,
  childrenMap,
  createsCycle,
  daysBetween,
  descendants,
  flatten,
  fmtDate,
  hasDates,
  isMilestone,
  parseDate,
  plannedPct,
  renumber,
  rollup,
  toISO,
  today,
  violates,
  withAncestors,
} from "./planner";
import "./ganttPlanner.css";

const STATUS_KEYS = Object.keys(STATUS_META) as ScheduleStatus[];
/** Bar / dot colour for a task, by its status. */
const statusColor = (s: ScheduleStatus | undefined) => STATUS_META[s ?? "to_do"]?.bar ?? STATUS_META.to_do.bar;

type Zoom = "day" | "week" | "month" | "quarter";
const ZOOMS: { value: Zoom; label: string }[] = [
  { value: "day", label: "Days" },
  { value: "week", label: "Weeks" },
  { value: "month", label: "Months" },
  { value: "quarter", label: "Quarters" },
];
/** Pixels per day at each zoom level. */
const PX: Record<Zoom, number> = { day: 34, week: 15, month: 4.2, quarter: 1.5 };
const ROW = 32;
const HEAD = 56;

type Patch = Partial<PTask>;
type Changes = Record<string, Patch>;
type Col = "name" | "startDate" | "endDate" | "duration" | "progress" | "status";
type DragMode = "move" | "start" | "end" | "progress";
/** "next"/"prev" are Tab moves: they wrap onto the following/previous row at the end of a row. */
type Move = "up" | "down" | "left" | "right" | "next" | "prev" | null;
/** Where a dragged row will land: before / after row `index`, or inside it as a sub-task. */
type DropTarget = { index: number; mode: "before" | "after" | "inside" };

/** Spreadsheet columns, in order. The row-number column (#) sits before them. */
const COLUMNS: { key: Col; label: string; width: number; align?: "r" }[] = [
  { key: "name", label: "Task name", width: 230 },
  { key: "startDate", label: "Start", width: 92 },
  { key: "endDate", label: "Finish", width: 92 },
  { key: "duration", label: "Duration", width: 72, align: "r" },
  { key: "progress", label: "Done %", width: 66, align: "r" },
  { key: "status", label: "Status", width: 110 },
];
/** Columns hidden until the user turns them on from the Columns menu. */
const DEFAULT_HIDDEN: Col[] = ["endDate", "progress", "status"];
const NUM_W_PLAIN = 46;
/** The row-number column is wider when it also holds the select box. */
const NUM_W_CHECK = 66;
const MIN_W = 44;

type Props = {
  /** All tasks of the schedule, as stored. */
  tasks: PTask[];
  /** Show only tasks matching this (their groups are kept). */
  keep?: (t: PTask) => boolean;
  onSave: (changes: Changes) => Promise<unknown>;
  onCreate: (data: Patch) => Promise<PTask>;
  /** Delete these tasks (each with everything under it). */
  onDelete: (tasks: PTask[]) => void;
  onOpen: (task: PTask) => void;
  /** Critical tasks for the given schedule (shown when "Critical path" is ticked). */
  computeCritical?: (tasks: PTask[]) => Set<string>;
  /** View only: no editing, dragging or adding. */
  readOnly?: boolean;
  /** Extra controls placed at the end of the toolbar (upload / export / filter / save state). */
  toolbarExtra?: ReactNode;
};

function usePref<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem("ems.gantt." + key);
      return s == null ? initial : { ...initial, ...(JSON.parse(s) as T) };
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    localStorage.setItem("ems.gantt." + key, JSON.stringify(v));
  }, [key, v]);
  return [v, setV] as const;
}
function useFlag(key: string, initial: boolean) {
  const [v, setV] = useState<boolean>(() => {
    const s = localStorage.getItem("ems.gantt." + key);
    return s == null ? initial : s === "true";
  });
  useEffect(() => {
    localStorage.setItem("ems.gantt." + key, String(v));
  }, [key, v]);
  return [v, setV] as const;
}
function useZoom() {
  const [v, setV] = useState<Zoom>(() => (localStorage.getItem("ems.gantt.zoomLevel") as Zoom) || "week");
  useEffect(() => {
    localStorage.setItem("ems.gantt.zoomLevel", v);
  }, [v]);
  return [v, setV] as const;
}

/** Compact date for grid cells, e.g. 14 Oct 26. */
const shortDate = (s?: string) =>
  parseDate(s)?.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) ?? "—";

/** Read a typed or pasted date: 2026-12-13, 13 Dec 26, 13 Dec 2026, Dec 13 2026, 13/12/2026. */
function parseLooseDate(s: string): string | null {
  const v = s.trim();
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(v)) return parseDate(v) ? toISO(parseDate(v)!) : null;
  const dmy = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); // day first, as used in Nepal
  if (dmy) {
    const y = Number(dmy[3]) < 100 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    const d = new Date(y, Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(d.getTime()) ? null : toISO(d);
  }
  const named = v.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{2,4})$/);
  if (named) {
    const y = Number(named[3]) < 100 ? 2000 + Number(named[3]) : Number(named[3]);
    const d = new Date(`${named[2]} ${named[1]}, ${y}`);
    return Number.isNaN(d.getTime()) ? null : toISO(d);
  }
  const d = new Date(v);
  return v && !Number.isNaN(d.getTime()) ? toISO(d) : null;
}

const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const iso = toISO;

/** Header / grid units between start and end (end exclusive). */
function units(kind: "day" | "week" | "month" | "quarter" | "year", start: string, end: string) {
  const out: { from: string; to: string; label: string }[] = [];
  let d = parseDate(start)!;
  if (kind === "week") d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay()); // weeks start on Sunday
  if (kind === "month") d = monthStart(d);
  if (kind === "quarter") d = new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
  if (kind === "year") d = new Date(d.getFullYear(), 0, 1);
  const step = (x: Date) =>
    kind === "day"
      ? new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1)
      : kind === "week"
        ? new Date(x.getFullYear(), x.getMonth(), x.getDate() + 7)
        : kind === "month"
          ? new Date(x.getFullYear(), x.getMonth() + 1, 1)
          : kind === "quarter"
            ? new Date(x.getFullYear(), x.getMonth() + 3, 1)
            : new Date(x.getFullYear() + 1, 0, 1);
  for (let guard = 0; iso(d) < end && guard < 5000; guard++) {
    const n = step(d);
    const label =
      kind === "day"
        ? String(d.getDate())
        : kind === "week"
          ? d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })
          : kind === "month"
            ? d.toLocaleDateString("en-GB", { month: "short" })
            : kind === "quarter"
              ? `Q${Math.floor(d.getMonth() / 3) + 1}`
              : String(d.getFullYear());
    out.push({ from: iso(d) < start ? start : iso(d), to: iso(n) > end ? end : iso(n), label });
    d = n;
  }
  return out;
}

const monthsTier = (start: string, end: string) =>
  units("month", start, end).map((u) => ({
    ...u,
    label: parseDate(u.from)!.toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
  }));

/** Gantt planner: spreadsheet-style task grid on the left, interactive timeline on the right. */
export default function GanttPlanner({ tasks, keep, onSave, onCreate, onDelete, onOpen, computeCritical, readOnly = false, toolbarExtra }: Props) {
  const [zoom, setZoom] = useZoom();
  const [colW, setColW] = usePref<Record<Col, number>>(
    "columns",
    Object.fromEntries(COLUMNS.map((c) => [c.key, c.width])) as Record<Col, number>,
  );
  const [hiddenCols, setHiddenCols] = useState<Col[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("ems.gantt.hiddenCols.v2") ?? JSON.stringify(DEFAULT_HIDDEN)) as Col[];
    } catch {
      return DEFAULT_HIDDEN;
    }
  });
  useEffect(() => {
    localStorage.setItem("ems.gantt.hiddenCols.v2", JSON.stringify(hiddenCols));
  }, [hiddenCols]);
  /** Columns currently shown; PTask name is always shown. */
  const shownCols = COLUMNS.filter((c) => c.key === "name" || !hiddenCols.includes(c.key));
  const COL_KEYS = shownCols.map((c) => c.key);
  const toggleCol = (key: Col) => setHiddenCols((h) => (h.includes(key) ? h.filter((k) => k !== key) : [...h, key]));
  const [showDeps, setShowDeps] = useFlag("deps", true);
  const [showBaseline, setShowBaseline] = useFlag("baseline", true);
  const [showCritical, setShowCritical] = useFlag("critical", false);
  const [autoSched, setAutoSched] = useFlag("auto", true);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<{ id: string; col: Col } | null>(null);
  const [edit, setEdit] = useState<{ id: string; col: Col; seed?: string; picker?: boolean } | null>(null);
  const [full, setFull] = useState(false);
  const [pending, setPending] = useState<Changes>({});
  const [draft, setDraft] = useState<{ id: string; patch: Patch } | null>(null);
  const [link, setLink] = useState<{ from: string; x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; content: ReactNode } | null>(null);
  const [notice, setNotice] = useState("");
  const [undoCount, setUndoCount] = useState(0);
  const undoStack = useRef<Changes[]>([]);
  const [rowDrag, setRowDrag] = useState<{ id: string; target: DropTarget | null } | null>(null);
  const [linkEdit, setLinkEdit] = useState<{ predId: string; succId: string; type: ScheduleLinkType; lag: number; x: number; y: number } | null>(null);
  const linkPopRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!linkEdit) return;
    const close = (e: MouseEvent) => !linkPopRef.current?.contains(e.target as Node) && setLinkEdit(null);
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setLinkEdit(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [linkEdit]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // The planner fills the window from where it starts down to the bottom edge, so the timeline's
  // horizontal scrollbar is always at the bottom of the screen. Re-measured whenever the window
  // resizes (which includes browser zoom) or anything above it changes height.
  const [fitHeight, setFitHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = rootRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      setFitHeight(Math.max(320, Math.floor(window.innerHeight - top)));
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => {
      window.removeEventListener("resize", measure);
      ro.disconnect();
    };
  }, []);
  const gridRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);
  const px = PX[zoom];
  const selected = active?.id ?? null;
  const NUM_W = readOnly ? NUM_W_PLAIN : NUM_W_CHECK;

  // Ticked rows, for deleting several tasks at once.
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const lastCheckedRef = useRef<string | null>(null);
  useEffect(() => {
    // Forget ticks on tasks that no longer exist (e.g. just deleted).
    setChecked((prev) => {
      if (!prev.size) return prev;
      const ids = new Set(tasks.map((t) => t.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [tasks]);

  // ---------------------------------------------------------------- data
  const merged = useMemo(
    () =>
      tasks.map((t) => {
        let m = pending[t.id] ? { ...t, ...pending[t.id] } : t;
        if (draft?.id === t.id) m = { ...m, ...draft.patch };
        return m;
      }),
    [tasks, pending, draft],
  );
  const rolled = useMemo(() => rollup(merged), [merged]);
  const byId = useMemo(() => new Map(rolled.map((t) => [t.id, t])), [rolled]);
  const kids = useMemo(() => childrenMap(merged), [merged]);
  const isGroup = (id: string) => (kids.get(id) ?? []).length > 0;
  const visible = useMemo(() => (keep ? withAncestors(rolled, keep) : rolled), [rolled, keep]);
  const rows = useMemo(() => flatten(visible, collapsed), [visible, collapsed]);
  const checkedShown = rows.filter((r) => checked.has(r.task.id)).length;
  const allChecked = rows.length > 0 && checkedShown === rows.length;
  /** Tick or untick a row; with Shift, apply the same to every row since the last one clicked. */
  const toggleChecked = (id: string, shift: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      const on = !prev.has(id);
      let ids = [id];
      const from = lastCheckedRef.current ? rows.findIndex((r) => r.task.id === lastCheckedRef.current) : -1;
      const to = rows.findIndex((r) => r.task.id === id);
      if (shift && from >= 0 && to >= 0) {
        ids = rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.task.id);
      }
      ids.forEach((x) => (on ? next.add(x) : next.delete(x)));
      return next;
    });
    lastCheckedRef.current = id;
  };
  const toggleAll = () => setChecked(allChecked ? new Set() : new Set(rows.map((r) => r.task.id)));
  /** What Delete acts on: the ticked tasks, or else the selected one. */
  const deleteTargets = (fallback?: PTask): PTask[] => {
    if (checked.size) return tasks.filter((t) => checked.has(t.id));
    return fallback ? [fallback] : [];
  };
  const rowIndex = useMemo(() => new Map(rows.map((r, i) => [r.task.id, i])), [rows]);
  const critical = useMemo(
    () => (showCritical && computeCritical ? computeCritical(merged) : new Set<string>()),
    [merged, showCritical, computeCritical],
  );
  const hasBaseline = merged.some((t) => t.baselineStart && t.baselineEnd);
  const baselineOn = showBaseline && hasBaseline;
  const t0 = today();

  // ---------------------------------------------------------------- time range
  const range = useMemo(() => {
    const ds: string[] = [t0];
    for (const t of visible) {
      if (hasDates(t)) ds.push(t.startDate, t.endDate);
      if (t.baselineStart && t.baselineEnd) ds.push(t.baselineStart, t.baselineEnd);
    }
    const min = ds.reduce((a, b) => (b < a ? b : a));
    const max = ds.reduce((a, b) => (b > a ? b : a));
    const pad = { day: 10, week: 30, month: 60, quarter: 120 }[zoom];
    let s = parseDate(addDays(min, -pad))!;
    s = zoom === "quarter" ? new Date(s.getFullYear(), Math.floor(s.getMonth() / 3) * 3, 1) : monthStart(s);
    const start = iso(s);
    const minDays = Math.ceil(1600 / PX[zoom]);
    let endD = parseDate(addDays(max, pad * 2))!;
    endD = new Date(endD.getFullYear(), endD.getMonth() + 1, 1);
    let end = iso(endD);
    if (daysBetween(start, end) < minDays) {
      const e2 = parseDate(addDays(start, minDays))!;
      end = iso(new Date(e2.getFullYear(), e2.getMonth() + 1, 1));
    }
    return { start, end, days: daysBetween(start, end) };
  }, [visible, zoom, t0]);

  const x = (d: string) => daysBetween(range.start, d) * px;
  const W = range.days * px;
  const H = Math.max(rows.length, 1) * ROW;
  const selRow = selected ? (rowIndex.get(selected) ?? -1) : -1;
  // The timeline's header units and background only depend on the date range and zoom, so they are
  // built once per change here rather than on every click (a long range has thousands of them).
  const { top, bottom } = useMemo(
    () => ({
      top: zoom === "day" || zoom === "week" ? monthsTier(range.start, range.end) : units("year", range.start, range.end),
      bottom: units(zoom, range.start, range.end),
    }),
    [zoom, range.start, range.end],
  );
  const weekendDays = useMemo(
    () =>
      zoom === "day" || zoom === "week"
        ? units("day", range.start, range.end).filter((u) => parseDate(u.from)!.getDay() === 6)
        : [],
    [zoom, range.start, range.end],
  );
  const xAt = (d: string, start: string, p: number) => daysBetween(start, d) * p;
  const headTiers = useMemo(
    () => (
      <>
        <div className="gp-tier">
          {top.map((u) => (
            <div key={u.from} style={{ left: xAt(u.from, range.start, px), width: xAt(u.to, range.start, px) - xAt(u.from, range.start, px) }}>
              <span>{u.label}</span>
            </div>
          ))}
        </div>
        <div className="gp-tier bottom">
          {bottom.map((u) => {
            const w = xAt(u.to, range.start, px) - xAt(u.from, range.start, px);
            const d = parseDate(u.from)!;
            return (
              <div
                key={u.from}
                className={zoom === "day" && d.getDay() === 6 ? "off" : u.from === t0 && zoom === "day" ? "now" : ""}
                style={{ left: xAt(u.from, range.start, px), width: w }}
                title={zoom === "day" ? d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : undefined}
              >
                {w >= 18 ? u.label : ""}
              </div>
            );
          })}
        </div>
      </>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [top, bottom, zoom, px, range.start, t0],
  );
  const bgWeekends = useMemo(
    () => (
      <svg className="gp-bg" width={W} height={H + ROW} aria-hidden="true">
        {weekendDays.map((u) => (
          <rect key={u.from} x={xAt(u.from, range.start, px)} y={0} width={px} height={H + ROW} className="off" />
        ))}
      </svg>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weekendDays, W, H, px, range.start],
  );
  const bgLines = useMemo(
    () => (
      <svg className="gp-bg" width={W} height={H + ROW} aria-hidden="true">
        {bottom.map((u) => {
          const lx = xAt(u.from, range.start, px);
          return <line key={u.from} x1={lx} x2={lx} y1={0} y2={H + ROW} className="minor" />;
        })}
        {top.map((u) => {
          const lx = xAt(u.from, range.start, px);
          return <line key={"t" + u.from} x1={lx} x2={lx} y1={0} y2={H + ROW} className="major" />;
        })}
        {Array.from({ length: Math.round(H / ROW) }, (_, i) => (
          <line key={"h" + i} x1={0} x2={W} y1={(i + 1) * ROW - 0.5} y2={(i + 1) * ROW - 0.5} className="row" />
        ))}
      </svg>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [top, bottom, W, H, px, range.start],
  );
  const gridTotal = NUM_W + shownCols.reduce((s, c) => s + (colW[c.key] ?? c.width), 0);

  // ---------------------------------------------------------------- scrolling
  const scrollToDate = (d: string, smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    const visibleW = el.clientWidth - gridTotal;
    el.scrollTo({ left: Math.max(x(d) - visibleW / 3, 0), behavior: smooth ? "smooth" : "auto" });
  };
  useLayoutEffect(() => {
    scrollToDate(t0, false);
    // re-centre only when the zoom or the start of the range changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, range.start]);

  /** Keep the active cell's row in view while moving around with the keyboard. */
  const revealRow = (id: string) => {
    const el = scrollRef.current;
    const i = rowIndex.get(id);
    if (!el || i == null) return;
    const y = HEAD + i * ROW;
    if (y < el.scrollTop + HEAD) el.scrollTop = y - HEAD;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  };

  useEffect(() => {
    if (!full) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && !edit && setFull(false);
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [full, edit]);

  // ---------------------------------------------------------------- saving
  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 4000);
  };

  const commit = async (patches: Changes, schedule = autoSched, record = true) => {
    const changes = schedule ? autoSchedule(merged, patches) : patches;
    if (!Object.keys(changes).length) return;
    if (record) {
      // remember the old values so Ctrl+Z can put them back
      const before: Changes = {};
      for (const [id, c] of Object.entries(changes)) {
        const t = merged.find((m) => m.id === id);
        if (!t) continue;
        before[id] = Object.fromEntries(
          Object.keys(c).map((k) => [k, t[k as keyof PTask] ?? (k === "dependencies" ? [] : k === "order" ? 0 : "")]),
        ) as Patch;
      }
      undoStack.current = [...undoStack.current.slice(-49), before];
      setUndoCount(undoStack.current.length);
    }
    const pushed = Object.keys(changes).filter((id) => !patches[id]);
    setPending((p) => {
      const next = { ...p };
      for (const [id, c] of Object.entries(changes)) next[id] = { ...(next[id] ?? {}), ...c };
      return next;
    });
    if (pushed.length) flash(`Auto-scheduled ${pushed.length} dependent task${pushed.length > 1 ? "s" : ""}.`);
    try {
      await onSave(changes);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Could not save");
    } finally {
      setPending((p) => {
        const next = { ...p };
        for (const id of Object.keys(changes)) delete next[id];
        return next;
      });
    }
  };

  const undo = () => {
    const last = undoStack.current.pop();
    setUndoCount(undoStack.current.length);
    if (!last) return;
    const alive = Object.fromEntries(Object.entries(last).filter(([id]) => byId.has(id)));
    commit(alive, false, false);
    flash("Undone.");
  };

  // ---------------------------------------------------------------- structure
  const addTask = async (parentId = "", kind: "task" | "milestone" = "task", name?: string) => {
    if (readOnly) throw new Error("Read only");
    const parent = parentId ? byId.get(parentId) : undefined;
    const siblings = kids.get(parentId) ?? [];
    // under an existing group start today; under a plain task, take over its dates (it becomes the group)
    const start = parent && !isGroup(parent.id) && hasDates(parent) ? parent.startDate : t0;
    const created = await onCreate({
      name: name ?? (kind === "milestone" ? "New milestone" : "New task"),
      kind,
      status: "to_do",
      startDate: start,
      endDate: kind === "milestone" ? start : parent && !isGroup(parent.id) ? parent.endDate : addDays(start, 4),
      progress: 0,
      parentId,
      order: siblings.length,
      dependencies: [],
    });
    if (parentId)
      setCollapsed((c) => {
        const n = new Set(c);
        n.delete(parentId);
        return n;
      });
    return created;
  };

  const addAndEdit = async (parentId = "", kind: "task" | "milestone" = "task") => {
    const created = await addTask(parentId, kind);
    setActive({ id: created.id, col: "name" });
    setEdit({ id: created.id, col: "name" });
    scrollToDate(created.startDate);
  };

  const siblingsOf = (t: PTask) => kids.get(t.parentId && byId.has(t.parentId) ? t.parentId : "") ?? [];

  const indent = (id: string) => {
    const t = byId.get(id);
    if (!t) return;
    const sibs = siblingsOf(t);
    const i = sibs.findIndex((s) => s.id === id);
    if (i <= 0) return flash("To indent, the task needs a task above it at the same level.");
    const newParent = sibs[i - 1];
    const rest = sibs.filter((s) => s.id !== id);
    setCollapsed((c) => {
      const n = new Set(c);
      n.delete(newParent.id);
      return n;
    });
    commit({ ...renumber(rest), [id]: { parentId: newParent.id, order: (kids.get(newParent.id) ?? []).length } }, false);
  };

  const outdent = (id: string) => {
    const t = byId.get(id);
    const parent = t?.parentId ? byId.get(t.parentId) : undefined;
    if (!t || !parent) return;
    const oldSibs = siblingsOf(t).filter((s) => s.id !== id);
    const grand = parent.parentId && byId.has(parent.parentId) ? parent.parentId : "";
    const newSibs = [...(kids.get(grand) ?? [])];
    newSibs.splice(newSibs.findIndex((s) => s.id === parent.id) + 1, 0, t);
    const changes: Changes = { ...renumber(oldSibs), ...renumber(newSibs) };
    changes[id] = { ...(changes[id] ?? {}), parentId: grand, order: newSibs.indexOf(t) };
    commit(changes, false);
  };

  const move = (id: string, dir: -1 | 1) => {
    const t = byId.get(id);
    if (!t) return;
    const sibs = [...siblingsOf(t)];
    const i = sibs.findIndex((s) => s.id === id);
    const j = i + dir;
    if (j < 0 || j >= sibs.length) return;
    [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
    commit(renumber(sibs), false);
  };

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const saveBaseline = () => {
    const work = merged.filter((t) => !isGroup(t.id) && hasDates(t));
    if (!work.length) return;
    if (hasBaseline && !window.confirm("Replace the saved baseline with today's schedule?")) return;
    const changes: Changes = {};
    for (const t of work) changes[t.id] = { baselineStart: t.startDate, baselineEnd: t.endDate };
    commit(changes, false).then(() => {
      setShowBaseline(true);
      flash(`Baseline saved for ${work.length} tasks.`);
    });
  };

  const openLink = (e: React.MouseEvent, pred: PTask, succ: PTask, dep: Dep) => {
    if (readOnly) return;
    setLinkEdit({ predId: pred.id, succId: succ.id, type: dep.type, lag: dep.lag, x: Math.min(e.clientX, window.innerWidth - 270), y: Math.min(e.clientY + 8, window.innerHeight - 220) });
  };
  const saveLink = (remove: boolean) => {
    if (!linkEdit) return;
    const succ = byId.get(linkEdit.succId);
    setLinkEdit(null);
    if (!succ) return;
    const deps = (succ.dependencies ?? []).flatMap((d) =>
      d.id !== linkEdit.predId ? [d] : remove ? [] : [{ ...d, type: linkEdit.type, lag: linkEdit.lag }],
    );
    commit({ [succ.id]: { dependencies: deps } }, !remove);
  };


  // ---------------------------------------------------------------- spreadsheet cells
  /** Can this cell be typed into? Group rows are calculated; milestones have no finish or duration. */
  const canEdit = (t: PTask, col: Col) => {
    if (readOnly) return false;
    if (col === "name") return true;
    if (isGroup(t.id)) return false;
    if (isMilestone(t) && (col === "endDate" || col === "duration")) return false;
    return true;
  };

  /** Raw value of a cell, used for editing and copying. */
  const rawValue = (t: PTask, col: Col) => {
    if (col === "duration") return isMilestone(t) ? "0" : String(daysBetween(t.startDate, t.endDate) + 1);
    if (col === "progress") return String(Math.round(t.progress || 0));
    if (col === "status") return STATUS_META[t.status]?.label ?? "";
    if (col === "startDate" || col === "endDate") return shortDate(t[col]);
    return t.name ?? "";
  };

  /** Turn typed/pasted text into a change for this cell, applied on top of `t`. */
  const patchFor = (t: PTask, col: Col, raw: string): Patch | string | null => {
    const v = raw.trim();
    const dur = hasDates(t) ? daysBetween(t.startDate, t.endDate) + 1 : 1;
    switch (col) {
      case "name":
        return v && v !== t.name ? { name: v } : null;
      case "status": {
        const key = STATUS_KEYS.find((k) => k === v || STATUS_META[k].label.toLowerCase() === v.toLowerCase());
        if (!key) return `"${v}" is not a status (To Do, In Progress, On Hold, Completed).`;
        if (key === t.status) return null;
        // keep % done in step with the status
        return key === "to_do" ? { status: key, progress: 0 } : key === "completed" ? { status: key, progress: 100 } : { status: key };
      }
      case "progress": {
        const n = Number(v.replace("%", ""));
        if (v === "" || Number.isNaN(n)) return "Done % must be a number from 0 to 100.";
        const p = Math.min(Math.max(Math.round(n), 0), 100);
        if (p === Math.round(t.progress || 0)) return null;
        // and the status in step with % done
        const status: ScheduleStatus = p <= 0 ? "to_do" : p >= 100 ? "completed" : t.status === "on_hold" ? "on_hold" : "in_progress";
        return { progress: p, status };
      }
      case "duration": {
        const n = Math.round(Number(v));
        if (!(n >= 1)) return "Duration must be 1 or more.";
        if (!hasDates(t)) {
          const start = t.startDate || today();
          return { startDate: start, endDate: addDays(start, n - 1), kind: "task" };
        }
        return n !== dur ? { endDate: addDays(t.startDate, n - 1) } : null;
      }
      case "startDate": {
        const d = parseLooseDate(v);
        if (!d) return `"${v}" is not a date.`;
        if (d === t.startDate) return null;
        return isMilestone(t) ? { startDate: d, endDate: d } : { startDate: d, endDate: addDays(d, dur - 1) };
      }
      case "endDate": {
        const d = parseLooseDate(v);
        if (!d) return `"${v}" is not a date.`;
        if (!t.startDate) return { startDate: d, endDate: d };
        if (d < t.startDate) return "Finish can't be before the start.";
        return d !== t.endDate ? { endDate: d } : null;
      }
    }
  };

  const focusGrid = () => scrollRef.current?.focus({ preventScroll: true });

  const moveActive = (dir: Move, from = active) => {
    if (!from || !dir) return;
    const i = rowIndex.get(from.id) ?? 0;
    const c = Math.max(COL_KEYS.indexOf(from.col), 0);
    let ni = i;
    let nc = c;
    if (dir === "up") ni = Math.max(i - 1, 0);
    if (dir === "down") ni = Math.min(i + 1, rows.length - 1);
    if (dir === "left") nc = Math.max(c - 1, 0);
    if (dir === "right") nc = Math.min(c + 1, COL_KEYS.length - 1);
    if (dir === "next") {
      if (c < COL_KEYS.length - 1) nc = c + 1;
      else if (i < rows.length - 1) {
        ni = i + 1;
        nc = 0;
      }
    }
    if (dir === "prev") {
      if (c > 0) nc = c - 1;
      else if (i > 0) {
        ni = i - 1;
        nc = COL_KEYS.length - 1;
      }
    }
    const row = rows[ni];
    if (!row) return;
    setActive({ id: row.task.id, col: COL_KEYS[nc] });
    revealRow(row.task.id);
  };

  const startEdit = (t: PTask, col: Col, seed?: string, picker = false) => {
    if (readOnly) return;
    if (!canEdit(t, col)) {
      flash(isGroup(t.id) ? "A group's dates and % come from its sub-tasks." : "A milestone is a single date: edit its Start.");
      return;
    }
    setActive({ id: t.id, col });
    setEdit({ id: t.id, col, seed, picker });
  };
  const isDateCol = (col: Col) => col === "startDate" || col === "endDate";

  const finishEdit = (t: PTask, col: Col, value: string | null, dir: Move) => {
    setEdit(null);
    focusGrid();
    if (value != null) {
      const p = patchFor(t, col, value);
      if (typeof p === "string") flash(p);
      else if (p) commit({ [t.id]: p });
    }
    moveActive(dir, { id: t.id, col });
  };

  // copy / paste blocks of cells, like a spreadsheet (works with Excel and Google Sheets)
  const onCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    if (edit || !active) return;
    const t = byId.get(active.id);
    if (!t) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", rawValue(t, active.col));
  };

  const onPaste = async (e: ClipboardEvent<HTMLDivElement>) => {
    if (edit || !active || readOnly) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
    const startRow = rowIndex.get(active.id) ?? 0;
    const startCol = COL_KEYS.indexOf(active.col);
    const changes: Changes = {};
    const errors: string[] = [];
    const extra: string[][] = [];
    lines.forEach((cells, li) => {
      const row = rows[startRow + li];
      if (!row) return extra.push(cells);
      let t: PTask = { ...row.task, ...(changes[row.task.id] ?? {}) };
      cells.forEach((val, ci) => {
        const col = COL_KEYS[startCol + ci];
        if (!col || !canEdit(t, col)) return;
        const p = patchFor(t, col, val);
        if (typeof p === "string") errors.push(p);
        else if (p) {
          changes[t.id] = { ...(changes[t.id] ?? {}), ...p };
          t = { ...t, ...p };
        }
      });
    });
    if (Object.keys(changes).length) await commit(changes);
    // more lines than rows: add them as new tasks at the same level as the last row
    if (extra.length) {
      const last = rows[rows.length - 1]?.task;
      const parentId = last?.parentId && byId.has(last.parentId) ? last.parentId : "";
      for (const cells of extra) {
        const created = await addTask(parentId, "task", startCol === 0 && cells[0]?.trim() ? cells[0].trim() : undefined);
        let t: PTask = created;
        const patch: Patch = {};
        cells.forEach((val, ci) => {
          const col = COL_KEYS[startCol + ci];
          if (!col || col === "name") return;
          const p = patchFor(t, col, val);
          if (p && typeof p !== "string") {
            Object.assign(patch, p);
            t = { ...t, ...p };
          }
        });
        if (Object.keys(patch).length) await onSave({ [created.id]: patch });
      }
    }
    flash(
      errors.length
        ? `Pasted, but skipped ${errors.length} cell${errors.length > 1 ? "s" : ""}: ${errors[0]}`
        : `Pasted ${lines.length} row${lines.length > 1 ? "s" : ""}${extra.length ? ` (${extra.length} new task${extra.length > 1 ? "s" : ""})` : ""}.`,
    );
  };

  const cellDisplay = (t: PTask, col: Col, group: boolean): ReactNode => {
    const ms = isMilestone(t);
    switch (col) {
      case "name":
        return t.name;
      case "startDate":
        return shortDate(t.startDate);
      case "endDate":
        return ms ? "—" : shortDate(t.endDate);
      case "duration":
        return ms ? "0" : daysBetween(t.startDate, t.endDate) + 1;
      case "progress":
        return `${Math.round(t.progress || 0)}%`;
      case "status":
        void group;
        return (
          <span className="xl-status" style={{ color: STATUS_META[t.status]?.pillText }}>
            {STATUS_META[t.status]?.label ?? ""}
          </span>
        );
    }
  };

  // ---------------------------------------------------------------- auto-scroll while dragging
  /**
   * While a drag is in progress, keeps scrolling the chart whenever the pointer is held near (or past) an edge of
   * the visible timeline, faster the closer it gets. `onScrolled` runs after each scroll step so the drag can
   * re-measure. Returns a function that stops it.
   */
  const startAutoScroll = (axes: { x?: boolean; y?: boolean }, onScrolled: () => void) => {
    let cx = -1;
    let cy = -1;
    let raf = 0;
    const ZONE = 56;
    const MAX = 24;
    const speed = (dist: number) => Math.ceil(Math.min(1, (ZONE - dist) / ZONE) * MAX);
    const track = (ev: PointerEvent) => {
      cx = ev.clientX;
      cy = ev.clientY;
    };
    const step = () => {
      const sc = scrollRef.current;
      if (sc && cx >= 0) {
        const box = sc.getBoundingClientRect();
        const left = box.left + gridTotal; // the task grid is pinned on the left; the timeline starts after it
        const top = box.top + HEAD; // the header is pinned at the top
        const right = box.left + sc.clientWidth;
        const bottom = box.top + sc.clientHeight; // excludes the horizontal scrollbar
        let dx = 0;
        let dy = 0;
        if (axes.x) {
          if (cx > right - ZONE) dx = speed(right - cx);
          else if (cx < left + ZONE && cx > box.left - ZONE) dx = -speed(cx - left);
        }
        if (axes.y) {
          if (cy > bottom - ZONE) dy = speed(bottom - cy);
          else if (cy < top + ZONE) dy = -speed(cy - top);
        }
        if (dx || dy) {
          const bl = sc.scrollLeft;
          const bt = sc.scrollTop;
          sc.scrollLeft += dx;
          sc.scrollTop += dy;
          if (sc.scrollLeft !== bl || sc.scrollTop !== bt) onScrolled();
        }
      }
      raf = requestAnimationFrame(step);
    };
    window.addEventListener("pointermove", track);
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", track);
    };
  };

  // ---------------------------------------------------------------- bar dragging
  const startDrag = (e: React.PointerEvent, t: PTask, mode: DragMode) => {
    if (e.button !== 0) return;
    if (readOnly) {
      setActive((a) => ({ id: t.id, col: a?.col ?? "name" }));
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setTip(null);
    const bar = (e.currentTarget as HTMLElement).closest(".gp-bar, .gp-milestone") as HTMLElement | null;
    const rect = bar?.getBoundingClientRect();
    const startX = e.clientX;
    const startScroll = scrollRef.current?.scrollLeft ?? 0;
    let moved = false;
    let last: Patch | null = null;
    let lastEv: PointerEvent | null = null;
    const onMove = (ev: PointerEvent) => {
      lastEv = ev;
      // include how far the chart has auto-scrolled since the drag began
      const dx = ev.clientX - startX + ((scrollRef.current?.scrollLeft ?? 0) - startScroll);
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      const days = Math.round(dx / px);
      let patch: Patch;
      if (mode === "move") patch = { startDate: addDays(t.startDate, days), endDate: addDays(t.endDate, days) };
      else if (mode === "start") {
        const s = addDays(t.startDate, days);
        patch = { startDate: s > t.endDate ? t.endDate : s };
      } else if (mode === "end") {
        const en = addDays(t.endDate, days);
        patch = { endDate: en < t.startDate ? t.startDate : en };
      } else {
        const pct = rect ? ((ev.clientX - rect.left + ((scrollRef.current?.scrollLeft ?? 0) - startScroll)) / rect.width) * 100 : t.progress;
        patch = { progress: Math.min(Math.max(Math.round(pct), 0), 100) };
      }
      last = patch;
      setDraft({ id: t.id, patch });
    };
    const stopScroll = startAutoScroll({ x: true }, () => lastEv && onMove(lastEv));
    const onUp = () => {
      stopScroll();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("gp-dragging");
      if (!moved) {
        setActive((a) => ({ id: t.id, col: a?.col ?? "name" }));
        setDraft(null);
        return;
      }
      const p = last as Patch | null;
      const changed = p && Object.entries(p).some(([k, v]) => t[k as keyof PTask] !== v);
      if (changed && p) commit({ [t.id]: p });
      setDraft(null);
    };
    document.body.classList.add("gp-dragging");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startLink = (e: React.PointerEvent, t: PTask) => {
    if (e.button !== 0 || readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    setTip(null);
    const r = rowIndex.get(t.id) ?? 0;
    const x1 = isMilestone(t) ? x(t.startDate) + px / 2 : x(addDays(t.endDate, 1));
    const y1 = r * ROW + ROW / 2;
    setLink({ from: t.id, x1, y1, x2: x1, y2: y1 });
    let lastEv: PointerEvent | null = null;
    const onMove = (ev: PointerEvent) => {
      lastEv = ev;
      // measured each time so the line still follows the pointer if the chart scrolls
      const box = timeRef.current!.getBoundingClientRect();
      setLink((l) => l && { ...l, x2: ev.clientX - box.left, y2: ev.clientY - box.top });
    };
    // Far-apart tasks: hold the line near an edge and the chart scrolls toward the other task.
    const stopScroll = startAutoScroll({ x: true, y: true }, () => lastEv && onMove(lastEv));
    const onUp = (ev: PointerEvent) => {
      stopScroll();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("gp-dragging");
      setLink(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-gp-task]");
      const toId = el?.getAttribute("data-gp-task");
      if (!toId || toId === t.id) return;
      const to = byId.get(toId);
      if (!to) return;
      if (isGroup(toId) || isGroup(t.id)) return flash("Link tasks and milestones, not groups.");
      if ((to.dependencies ?? []).some((d) => d.id === t.id)) return flash("Those tasks are already linked.");
      if (createsCycle(merged, t.id, toId)) return flash("That link would create a loop.");
      commit({ [toId]: { dependencies: [...(to.dependencies ?? []), { id: t.id, type: "FS", lag: 0 }] } });
    };
    document.body.classList.add("gp-dragging");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // ---------------------------------------------------------------- dragging rows up / down
  const parentOf = (x: PTask) => (x.parentId && byId.has(x.parentId) ? x.parentId : "");

  const dropRow = (t: PTask, target: DropTarget) => {
    let parentId = "";
    let beforeId: string | null = null;
    const row = rows[target.index]?.task;
    if (!row) {
      parentId = "";
    } else if (target.mode === "before") {
      parentId = parentOf(row);
      beforeId = row.id;
    } else if (target.mode === "inside") {
      parentId = row.id;
    } else {
      const children = kids.get(row.id) ?? [];
      if (children.length && !collapsed.has(row.id)) {
        // just under an open group = first sub-task of that group
        parentId = row.id;
        beforeId = children[0].id;
      } else {
        parentId = parentOf(row);
        const sibs = kids.get(parentId) ?? [];
        beforeId = sibs[sibs.findIndex((s) => s.id === row.id) + 1]?.id ?? null;
      }
    }
    if (parentId === t.id || descendants(merged, t.id).some((d) => d.id === parentId)) return;
    const oldParent = parentOf(t);
    const newSibs = (kids.get(parentId) ?? []).filter((s) => s.id !== t.id);
    let pos = beforeId ? newSibs.findIndex((s) => s.id === beforeId) : newSibs.length;
    if (pos < 0) pos = newSibs.length;
    newSibs.splice(pos, 0, t);
    const changes: Changes = { ...renumber(newSibs) };
    if (oldParent !== parentId) Object.assign(changes, renumber((kids.get(oldParent) ?? []).filter((s) => s.id !== t.id)));
    const order = newSibs.indexOf(t);
    if (oldParent === parentId && (t.order ?? -1) === order && Object.keys(changes).every((id) => id === t.id)) return;
    changes[t.id] = { ...(changes[t.id] ?? {}), parentId, order };
    if (target.mode === "inside")
      setCollapsed((c) => {
        const n = new Set(c);
        n.delete(parentId);
        return n;
      });
    commit(changes, false);
  };

  /** Drag a row up or down. From the name cell it only starts once the pointer moves, so a plain click still selects. */
  const startRowDrag = (e: React.PointerEvent, t: PTask, fromNameCell = false) => {
    if (e.button !== 0 || edit) return;
    if (!fromNameCell) e.preventDefault();
    setActive((a) => ({ id: t.id, col: fromNameCell ? "name" : a?.col ?? "name" }));
    focusGrid();
    if (readOnly) return;
    const sy = e.clientY;
    const blocked = new Set([t.id, ...descendants(merged, t.id).map((d) => d.id)]);
    let started = false;
    let target: DropTarget | null = null;
    let lastEv: PointerEvent | null = null;
    let stopScroll: (() => void) | null = null;
    const onMove = (ev: PointerEvent) => {
      lastEv = ev;
      if (!started && Math.abs(ev.clientY - sy) < 5) return;
      if (!started) {
        document.body.classList.add("gp-dragging", "gp-row-dragging");
        // keep scrolling while the row is held near the top or bottom edge
        stopScroll = startAutoScroll({ y: true }, () => lastEv && onMove(lastEv));
      }
      started = true;
      const g = gridRef.current!.getBoundingClientRect();
      const y = ev.clientY - g.top;
      const idx = Math.floor(y / ROW);
      const frac = y / ROW - idx;
      if (idx >= rows.length) target = { index: rows.length, mode: "before" };
      else if (idx < 0) target = { index: 0, mode: "before" };
      else if (blocked.has(rows[idx].task.id)) target = null;
      else {
        const canHold = !isMilestone(rows[idx].task);
        target = { index: idx, mode: frac < 0.3 || (!canHold && frac < 0.5) ? "before" : frac > 0.7 || !canHold ? "after" : "inside" };
      }
      setRowDrag({ id: t.id, target });
    };
    const onUp = () => {
      stopScroll?.();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("gp-dragging", "gp-row-dragging");
      setRowDrag(null);
      if (started && target) dropRow(t, target);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // ---------------------------------------------------------------- keyboard (spreadsheet style)
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (edit || (e.target as HTMLElement).closest("input, select, textarea, button")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z" && !readOnly) {
      e.preventDefault();
      return undo();
    }
    if (!active) {
      if (rows.length && ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "Tab"].includes(e.key)) {
        e.preventDefault();
        setActive({ id: rows[0].task.id, col: "name" });
      }
      return;
    }
    const t = byId.get(active.id);
    if (!t) return;
    const arrows: Record<string, Move> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (!readOnly && e.altKey && e.shiftKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      return e.key === "ArrowRight" ? indent(t.id) : outdent(t.id);
    }
    if (!readOnly && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      return move(t.id, e.key === "ArrowUp" ? -1 : 1);
    }
    if (arrows[e.key]) {
      e.preventDefault();
      return moveActive(arrows[e.key]);
    }
    if (e.key === "Tab") {
      e.preventDefault();
      return moveActive(e.shiftKey ? "prev" : "next");
    }
    if (e.key === "Enter") {
      e.preventDefault();
      return moveActive(e.shiftKey ? "up" : "down");
    }
    if (readOnly) return;
    if (e.key === "F2" || (e.key === " " && isDateCol(active.col))) {
      e.preventDefault();
      return startEdit(t, active.col, undefined, isDateCol(active.col));
    }
    if (mod && e.key === "Delete") {
      e.preventDefault();
      return onDelete(deleteTargets(t));
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      if (active.col === "status") return;
      if (active.col === "progress" && canEdit(t, "progress")) commit({ [t.id]: { progress: 0, status: "to_do" } });
      else if (e.key === "Backspace") startEdit(t, active.col, "");
      return;
    }
    // typing a character starts editing and replaces the cell, as in Excel
    if (e.key.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(t, active.col, e.key);
    }
  };

  // ---------------------------------------------------------------- column resizing
  const startResize = (e: React.PointerEvent, col: Col) => {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const w0 = colW[col] ?? MIN_W;
    const onMove = (ev: PointerEvent) => setColW((w) => ({ ...w, [col]: Math.min(Math.max(w0 + ev.clientX - sx, MIN_W), 600) }));
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("gp-dragging", "gp-resizing");
    };
    document.body.classList.add("gp-dragging", "gp-resizing");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const showTip = (e: React.MouseEvent, t: PTask) => {
    if (draft || link) return;
    const group = isGroup(t.id);
    const planned = plannedPct(t);
    const late = !group && !isMilestone(t) && t.progress < 100 && t.progress + 0.5 < planned;
    const dur = daysBetween(t.startDate, t.endDate) + 1;
    const preds = (t.dependencies ?? [])
      .map((d) => {
        const n = byId.get(d.id)?.name;
        return n ? `${n} (${d.type}${d.lag ? `${d.lag > 0 ? "+" : ""}${d.lag}d` : ""})` : null;
      })
      .filter(Boolean);
    const blVar = t.baselineEnd ? daysBetween(t.baselineEnd, t.endDate) : null;
    setTip({
      x: e.clientX,
      y: e.clientY,
      content: (
        <>
          <strong>{t.name}</strong>
          <div>
            {isMilestone(t) ? `Milestone · ${fmtDate(t.startDate)}` : `${fmtDate(t.startDate)} → ${fmtDate(t.endDate)} · ${dur} day${dur > 1 ? "s" : ""}`}
          </div>
          <div>
            {group ? "Group · " : ""}
            {STATUS_META[t.status]?.label} · {Math.round(t.progress)}% done
            {!isMilestone(t) && ` · ${Math.round(planned)}% planned`}
          </div>
          {t.notes && <div className="muted-tip">{t.notes}</div>}
          {preds.length > 0 && <div>After: {preds.join(", ")}</div>}
          {blVar != null && blVar !== 0 && (
            <div className={blVar > 0 ? "tip-warn" : ""}>
              {blVar > 0 ? `${blVar} days later than baseline` : `${-blVar} days ahead of baseline`}
            </div>
          )}
          {late && <div className="tip-warn">! Behind schedule</div>}
          {critical.has(t.id) && <div className="tip-warn">On the critical path</div>}
        </>
      ),
    });
  };

  // ---------------------------------------------------------------- render
  const sel = selected ? byId.get(selected) : undefined;
  const todayX = t0 >= range.start && t0 < range.end ? x(t0) : null;
  const barTop = baselineOn ? 5 : 7;
  const barH = baselineOn ? 16 : 18;

  const arrows = showDeps
    ? rows.flatMap((r, i) =>
        (r.task.dependencies ?? []).flatMap((dep) => {
          const j = rowIndex.get(dep.id);
          const pred = byId.get(dep.id);
          const succ = r.task;
          if (j == null || !pred || !hasDates(pred) || !hasDates(succ)) return [];
          // where the line leaves the predecessor (its start or finish) and enters the successor
          const fromEnd = dep.type === "FS" || dep.type === "FF";
          const toEnd = dep.type === "FF" || dep.type === "SF";
          const predStart = isMilestone(pred) ? x(pred.startDate) + px / 2 - 8 : x(pred.startDate);
          const predEnd = isMilestone(pred) ? x(pred.startDate) + px / 2 + 8 : x(addDays(pred.endDate, 1));
          const succStart = isMilestone(succ) ? x(succ.startDate) + px / 2 - 8 : x(succ.startDate);
          const succEnd = isMilestone(succ) ? x(succ.startDate) + px / 2 + 8 : x(addDays(succ.endDate, 1));
          const x1 = fromEnd ? predEnd : predStart;
          const x2 = toEnd ? succEnd : succStart;
          const y1 = j * ROW + ROW / 2;
          const y2 = i * ROW + ROW / 2;
          const out = fromEnd ? 1 : -1; // leave rightwards from a finish, leftwards from a start
          const inn = toEnd ? -1 : 1; // arrive moving right into a start, moving left into a finish
          const ex = x1 + 8 * out;
          const ax = x2 - 12 * inn;
          const direct = inn === 1 ? ex <= ax : ex >= ax;
          const mid = y2 > y1 ? y2 - ROW / 2 : y2 + ROW / 2;
          const d = direct
            ? `M${x1},${y1} H${ex} V${y2} H${x2 - inn}`
            : `M${x1},${y1} H${ex} V${mid} H${ax} V${y2} H${x2 - inn}`;
          return [{ key: `${dep.id}>${succ.id}`, d, bad: violates(pred, succ, dep), pred, succ, dep }];
        }),
      )
    : [];

  const activeRowIdx = active ? rowIndex.get(active.id) : undefined;

  return (
    <div className="gpx">
    <div
      ref={rootRef}
      className={`gp gp-card gp-fill ${full ? "gp-full" : ""} ${readOnly ? "gp-readonly" : ""}`}
      style={!full && fitHeight ? { height: fitHeight } : undefined}
    >
      {/* ---------- toolbar ---------- */}
      <div className="gp-toolbar">
        {!readOnly && (
          <>
        <div className="gp-group">
          <button className="btn small primary strong" onClick={() => addAndEdit("")}>
            + Task
          </button>
          <button className="btn small ghost" onClick={() => addAndEdit(sel && isGroup(sel.id) ? sel.id : sel?.parentId ?? "", "milestone")}>
            ◆ Milestone
          </button>
          <button className="btn small ghost" disabled={!sel} onClick={() => sel && addAndEdit(sel.id)} title="Add a sub-task under the selected task">
            + Sub-task
          </button>
        </div>
        <div className="gp-group" aria-label="Selected task">
          <button className="btn small ghost icon" disabled={!undoCount} onClick={undo} title="Undo (Ctrl+Z)">
            ↶
          </button>
          <button className="btn small ghost icon" disabled={!sel?.parentId} onClick={() => sel && outdent(sel.id)} title="Outdent (Alt+Shift+←)">
            ⇤
          </button>
          <button className="btn small ghost icon" disabled={!sel} onClick={() => sel && indent(sel.id)} title="Indent: make it a sub-task of the task above (Alt+Shift+→)">
            ⇥
          </button>
          <button className="btn small ghost icon" disabled={!sel} onClick={() => sel && move(sel.id, -1)} title="Move up (Alt+↑)">
            ↑
          </button>
          <button className="btn small ghost icon" disabled={!sel} onClick={() => sel && move(sel.id, 1)} title="Move down (Alt+↓)">
            ↓
          </button>
          <button className="btn small ghost" disabled={!sel} onClick={() => sel && onOpen(sel)}>
            Details
          </button>
          {checked.size > 0 && (
            <button className="btn small ghost" onClick={() => setChecked(new Set())} title="Untick all rows">
              Clear selection
            </button>
          )}
          <button
            className="btn small danger-ghost"
            disabled={!sel && !checked.size}
            onClick={() => onDelete(deleteTargets(sel))}
            title={checked.size ? "Delete the ticked tasks (Ctrl+Delete)" : "Delete task (Ctrl+Delete)"}
          >
            {checked.size ? `Delete ${checked.size} selected` : "Delete"}
          </button>
        </div>
          </>
        )}
        <ColumnMenu
          columns={COLUMNS.filter((c) => c.key !== "name")}
          hidden={hiddenCols}
          onToggle={toggleCol}
          onShowAll={() => setHiddenCols([])}
        />
        <div className="tabs gp-zoom" role="group" aria-label="Zoom">
          {ZOOMS.map((z) => (
            <button key={z.value} className={`tab ${zoom === z.value ? "active" : ""}`} onClick={() => setZoom(z.value)}>
              {z.label}
            </button>
          ))}
        </div>
        <div className="gp-group">
          <button className="btn small ghost" onClick={() => scrollToDate(t0)}>
            Today
          </button>
          {(() => {
            // one toggle: collapse everything if any group is open, otherwise expand everything
            const groupIds = [...kids.keys()].filter(Boolean);
            const anyOpen = groupIds.some((id) => !collapsed.has(id));
            return (
              <button
                className="btn small ghost"
                disabled={!groupIds.length}
                onClick={() => setCollapsed(anyOpen ? new Set(groupIds) : new Set())}
                title={anyOpen ? "Collapse every group" : "Expand every group"}
              >
                {anyOpen ? "▾ Collapse all" : "▸ Expand all"}
              </button>
            );
          })()}
        </div>
        <div className="gp-group gp-toggles">
          <label>
            <input type="checkbox" checked={showDeps} onChange={(e) => setShowDeps(e.target.checked)} /> Links
          </label>
          {!readOnly && (
            <label title="Push dependent tasks later automatically when a task moves">
              <input type="checkbox" checked={autoSched} onChange={(e) => setAutoSched(e.target.checked)} /> Auto-schedule
            </label>
          )}
          <label>
            <input type="checkbox" checked={showCritical} onChange={(e) => setShowCritical(e.target.checked)} /> Critical path
          </label>
          <label title={hasBaseline ? "" : "Save a baseline first"}>
            <input type="checkbox" checked={baselineOn} disabled={!hasBaseline} onChange={(e) => setShowBaseline(e.target.checked)} /> Baseline
          </label>
          {!readOnly && (
            <button className="btn small ghost strong" onClick={saveBaseline} title="Remember the current dates to compare against later">
              Save baseline
            </button>
          )}
          <button className="btn small ghost strong" onClick={() => setFull((f) => !f)} title="Full screen (Esc to exit)">
            {full ? "Exit full screen" : "⛶ Full screen"}
          </button>
        </div>
        {toolbarExtra}
      </div>

      <div className="gp-foot">
        <div className="legend">
          {STATUS_KEYS.filter((k) => merged.some((t) => t.status === k && !isGroup(t.id))).map((k) => (
            <span key={k} className="legend-item">
              <span className="legend-swatch" style={{ background: STATUS_META[k].bar }} />
              {STATUS_META[k].label}
            </span>
          ))}
          <span className="legend-item">
            <span className="legend-swatch gp-sw-group" /> Group
          </span>
          <span className="legend-item">
            <span className="gp-ms-icon">◆</span> Milestone
          </span>
          <span className="legend-item">
            <span className="gp-sw-flag" /> Behind schedule
          </span>
          {baselineOn && (
            <span className="legend-item">
              <span className="legend-swatch gp-sw-baseline" /> Baseline
            </span>
          )}
          {showCritical && (
            <span className="legend-item">
              <span className="legend-swatch gp-sw-critical" /> Critical path
            </span>
          )}
          <span className="legend-item">
            <span className="legend-swatch gp-sw-today" /> Today
          </span>
          {zoom !== "month" && zoom !== "quarter" && (
            <span className="legend-item">
              <span className="legend-swatch gp-sw-off" /> Saturday
            </span>
          )}
        </div>
      </div>


      {/* ---------- grid + timeline (one scroller so rows always line up) ---------- */}
      <div
        className="gp-scroll"
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onPaste={onPaste}
        onMouseLeave={() => setTip(null)}
        style={{ ["--gp-grid" as string]: `${gridTotal}px` }}
      >
        <div className="gp-inner" style={{ width: gridTotal + W }}>
          <div className="gp-head" style={{ height: HEAD }}>
            <div className="gp-grid-head xl" style={{ width: gridTotal }}>
              <div className="xl-corner" style={{ width: NUM_W }}>
                {!readOnly && (
                  <input
                    type="checkbox"
                    className="xl-check"
                    checked={allChecked}
                    ref={(el) => {
                      if (el) el.indeterminate = checkedShown > 0 && !allChecked;
                    }}
                    onChange={toggleAll}
                    disabled={!rows.length}
                    title={allChecked ? "Untick all tasks" : "Tick all tasks"}
                    aria-label="Select all tasks"
                  />
                )}
              </div>
              {shownCols.map((c) => (
                <div
                  key={c.key}
                  className={`xl-colhead ${c.align ?? ""} ${active?.col === c.key ? "on" : ""}`}
                  style={{ width: colW[c.key] ?? c.width }}
                >
                  <span>{c.label}</span>
                  <span className="xl-resize" onPointerDown={(e) => startResize(e, c.key)} title="Drag to resize" />
                </div>
              ))}
            </div>
            <div className="gp-time-head" style={{ width: W }}>
              {headTiers}
              {todayX != null && zoom !== "day" && (
                <div className="gp-today-flag" style={{ left: todayX }}>
                  Today
                </div>
              )}
            </div>
          </div>

          <div className="gp-body">
            {/* spreadsheet grid */}
            <div className="gp-grid xl" ref={gridRef} style={{ width: gridTotal }} role="grid" aria-label="Tasks">
              {rows.map(({ task: t, depth, wbs, hasChildren }, ri) => {
                const ms = isMilestone(t);
                const late = !hasChildren && !ms && t.progress < 100 && t.progress + 0.5 < plannedPct(t);
                return (
                  <div
                    key={t.id}
                    className={`xl-row ${selected === t.id ? "selected" : ""} ${checked.has(t.id) ? "checked" : ""} ${hasChildren ? "group" : ""} ${rowDrag?.id === t.id ? "dragged" : ""} ${
                      rowDrag?.target?.mode === "inside" && rowDrag.target.index === ri ? "drop-inside" : ""
                    }`}
                    style={{ height: ROW }}
                    role="row"
                  >
                    <div
                      className={`xl-num ${activeRowIdx === ri ? "on" : ""}`}
                      style={{ width: NUM_W }}
                      onPointerDown={(e) => startRowDrag(e, t)}
                      title="Drag up or down to move this task"
                    >
                      {!readOnly && (
                        <input
                          type="checkbox"
                          className="xl-check"
                          checked={checked.has(t.id)}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleChecked(t.id, e.shiftKey);
                          }}
                          onChange={() => {}}
                          title="Tick to select (Shift+click to tick a range)"
                          aria-label={`Select ${t.name}`}
                        />
                      )}
                      <span className="xl-grip" aria-hidden="true">
                        ⋮⋮
                      </span>
                      {wbs}
                    </div>
                    {shownCols.map((c) => {
                      const isActive = active?.id === t.id && active.col === c.key;
                      const editing = edit?.id === t.id && edit.col === c.key;
                      const editable = canEdit(t, c.key);
                      return (
                        <div
                          key={c.key}
                          role="gridcell"
                          aria-selected={isActive}
                          className={`xl-cell ${c.align ?? ""} ${isActive ? "active" : ""} ${editing ? "editing" : ""} ${editable ? "" : "calc"}`}
                          style={{ width: colW[c.key] ?? c.width }}
                          onMouseDown={(e) => {
                            if (editing) return;
                            if ((e.target as HTMLElement).closest(".gp-caret")) return;
                            setActive({ id: t.id, col: c.key });
                          }}
                          onClick={() => {
                            // one click on a Start / Finish cell opens the calendar
                            if (!editing && isDateCol(c.key) && editable) startEdit(t, c.key, undefined, true);
                          }}
                          onDoubleClick={() => !editing && !isDateCol(c.key) && startEdit(t, c.key)}
                          onPointerDown={(e) => {
                            // hold and drag the task name to move the row up or down
                            if (c.key !== "name" || editing) return;
                            if ((e.target as HTMLElement).closest(".gp-caret, .xl-add-sub")) return;
                            startRowDrag(e, t, true);
                          }}
                        >
                          {c.key === "name" && (
                            <>
                              <span className="xl-indent" style={{ width: depth * 16 }} />
                              {hasChildren ? (
                                <button className="gp-caret" onClick={() => toggle(t.id)} aria-label={collapsed.has(t.id) ? "Expand" : "Collapse"}>
                                  {collapsed.has(t.id) ? "▸" : "▾"}
                                </button>
                              ) : (
                                <span className="gp-caret-space" />
                              )}
                              {ms && (
                                <span className="gp-ms-icon" aria-label="Milestone">
                                  ◆
                                </span>
                              )}
                            </>
                          )}
                          {editing ? (
                            <CellEditor
                              col={c.key}
                              initial={edit.seed != null && c.key !== "status" ? edit.seed : (c.key === "startDate" || c.key === "endDate" ? t[c.key] || today() : c.key === "status" ? t.status : rawValue(t, c.key))}
                              replace={edit.seed != null && c.key !== "status"}
                              openPicker={!!edit.picker}
                              onDone={(v, dir) => finishEdit(t, c.key, v, dir)}
                            />
                          ) : (
                            <span className="xl-text" title={c.key === "name" ? t.name : undefined}>
                              {cellDisplay(t, c.key, hasChildren)}
                            </span>
                          )}
                          {c.key === "name" && late && <span className="xl-flag" title="Behind schedule" />}
                          {c.key === "name" && !ms && !editing && !readOnly && (
                            <button
                              className="xl-add-sub"
                              title="Add a sub-task below this task"
                              aria-label={`Add a sub-task to ${t.name}`}
                              onMouseDown={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                addAndEdit(t.id);
                              }}
                            >
                              +
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {rowDrag?.target && rowDrag.target.mode !== "inside" && (
                <div
                  className="xl-drop-line"
                  style={{
                    top: (rowDrag.target.index + (rowDrag.target.mode === "after" ? 1 : 0)) * ROW - 1,
                    left: NUM_W + 8 + (rows[rowDrag.target.index]?.depth ?? 0) * 16,
                  }}
                />
              )}
              {!readOnly && (
                <div className="xl-row xl-add" style={{ height: ROW }}>
                  <div className="xl-num" style={{ width: NUM_W }}>
                    +
                  </div>
                  <button className="xl-add-btn" onClick={() => addAndEdit("")}>
                    Add task
                  </button>
                </div>
              )}
            </div>

            {/* timeline */}
            <div className="gp-time" ref={timeRef} style={{ width: W, height: H + ROW }}>
              {bgWeekends}
              {selRow >= 0 && (
                <svg className="gp-bg" width={W} height={H + ROW} aria-hidden="true">
                  <rect x={0} y={selRow * ROW} width={W} height={ROW} className="sel" />
                </svg>
              )}
              {bgLines}

              {showDeps && (
                <svg className="gp-links" width={W} height={H + ROW}>
                  <defs>
                    <marker id="gp-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M0,0 L8,4 L0,8 z" fill="#6b7280" />
                    </marker>
                    <marker id="gp-arrow-bad" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M0,0 L8,4 L0,8 z" fill="#c2302f" />
                    </marker>
                  </defs>
                  {arrows.map((a) => (
                    <g key={a.key} className={`gp-link ${a.bad ? "bad" : ""}`} onClick={(e) => openLink(e, a.pred, a.succ, a.dep)}>
                      <title>
                        {a.pred.name} → {a.succ.name} ({LINK_TYPE_LABELS[a.dep.type]}
                        {a.dep.lag ? `, ${a.dep.lag > 0 ? "+" : ""}${a.dep.lag} days` : ""})
                        {a.bad ? " · not met yet" : ""}
                        {readOnly ? "" : " · click to edit"}
                      </title>
                      <path d={a.d} className="hit" />
                      <path d={a.d} className="line" markerEnd={`url(#${a.bad ? "gp-arrow-bad" : "gp-arrow"})`} />
                    </g>
                  ))}
                </svg>
              )}

              {rows.map(({ task: t, hasChildren }, i) => {
                if (!hasDates(t)) return null;
                const color = statusColor(t.status);
                const left = x(t.startDate);
                const width = Math.max((daysBetween(t.startDate, t.endDate) + 1) * px, 3);
                const y = i * ROW;
                const crit = critical.has(t.id);
                const pct = Math.min(Math.max(t.progress || 0, 0), 100);
                const late = !hasChildren && !isMilestone(t) && pct < 100 && pct + 0.5 < plannedPct(t);
                const bl =
                  baselineOn && t.baselineStart && t.baselineEnd ? (
                    <div
                      className="gp-baseline"
                      style={{ left: x(t.baselineStart), width: Math.max((daysBetween(t.baselineStart, t.baselineEnd) + 1) * px, 3), top: y + 24 }}
                    />
                  ) : null;
                const events = {
                  onMouseMove: (e: React.MouseEvent) => showTip(e, t),
                  onMouseLeave: () => setTip(null),
                  onDoubleClick: () => onOpen(t),
                };

                if (hasChildren)
                  return (
                    <div key={t.id}>
                      <div
                        className={`gp-summary ${crit ? "critical" : ""}`}
                        data-gp-task={t.id}
                        style={{ left, width, top: y + 10 }}
                        onMouseDown={() => setActive((a) => ({ id: t.id, col: a?.col ?? "name" }))}
                        {...events}
                      >
                        <div className="gp-summary-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="gp-label strong" style={{ left: left + width + 10, top: y }}>
                        {t.name} <span className="muted">{Math.round(pct)}%</span>
                      </span>
                    </div>
                  );

                if (isMilestone(t)) {
                  const cx = left + px / 2;
                  return (
                    <div key={t.id}>
                      {bl}
                      <div
                        className={`gp-milestone ${pct >= 100 ? "done" : ""} ${crit ? "critical" : ""}`}
                        data-gp-task={t.id}
                        style={{ left: cx - 9, top: y + 7 }}
                        onPointerDown={(e) => startDrag(e, t, "move")}
                        {...events}
                      >
                        <span className="gp-link-dot" onPointerDown={(e) => startLink(e, t)} title="Drag onto another task to link" />
                      </div>
                      <span className="gp-label" style={{ left: cx + 16, top: y }}>
                        {t.name} <span className="muted">{fmtDate(t.startDate)}</span>
                      </span>
                    </div>
                  );
                }

                return (
                  <div key={t.id}>
                    {bl}
                    <div
                      className={`gp-bar ${crit ? "critical" : ""} ${selected === t.id ? "selected" : ""} ${draft?.id === t.id ? "dragging" : ""}`}
                      data-gp-task={t.id}
                      style={{ left, width, top: y + barTop, height: barH, ["--c" as string]: color }}
                      onPointerDown={(e) => startDrag(e, t, "move")}
                      {...events}
                    >
                      <div className="gp-bar-fill" style={{ width: `${pct}%` }} />
                      {width > 46 && <span className="gp-bar-pct">{Math.round(pct)}%</span>}
                      <span className="gp-handle l" onPointerDown={(e) => startDrag(e, t, "start")} title="Drag to change start" />
                      <span className="gp-handle r" onPointerDown={(e) => startDrag(e, t, "end")} title="Drag to change finish" />
                      <span className="gp-prog" style={{ left: `${pct}%` }} onPointerDown={(e) => startDrag(e, t, "progress")} title="Drag to set progress" />
                      <span className="gp-link-dot" onPointerDown={(e) => startLink(e, t)} title="Drag onto another task to link" />
                    </div>
                    <span className="gp-label" style={{ left: left + width + 10, top: y }}>
                      {t.name}
                      {late && <span className="gp-late" title="Behind schedule: progress is less than planned for today">!</span>}
                    </span>
                  </div>
                );
              })}

              {todayX != null && <div className="gp-today" style={{ left: todayX + (zoom === "day" ? px / 2 : 0), height: H + ROW }} />}

              {link && (
                <svg className="gp-link-draft" width={W} height={H + ROW}>
                  <line x1={link.x1} y1={link.y1} x2={link.x2} y2={link.y2} />
                  <circle cx={link.x2} cy={link.y2} r={4} />
                </svg>
              )}
            </div>
          </div>
        </div>
      </div>

      {notice && (
        <div className="gp-notice" role="status">
          {notice}
        </div>
      )}
      {tip && (
        <div className="chart-tip" style={{ left: tip.x + 14, top: tip.y + 14 }} role="tooltip">
          {tip.content}
        </div>
      )}
      {linkEdit && (
        <div className="gp-linkpop" ref={linkPopRef} style={{ left: linkEdit.x, top: linkEdit.y }} role="dialog" aria-label="Edit dependency">
          <strong>
            {byId.get(linkEdit.predId)?.name} → {byId.get(linkEdit.succId)?.name}
          </strong>
          <label>
            Type
            <select value={linkEdit.type} onChange={(e) => setLinkEdit({ ...linkEdit, type: e.target.value as ScheduleLinkType })}>
              {(Object.keys(LINK_TYPE_LABELS) as ScheduleLinkType[]).map((k) => (
                <option key={k} value={k}>
                  {LINK_TYPE_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lag (days, negative = overlap)
            <input
              type="number"
              value={linkEdit.lag}
              onChange={(e) => setLinkEdit({ ...linkEdit, lag: Math.round(Number(e.target.value) || 0) })}
            />
          </label>
          <div className="gp-linkpop-actions">
            <button className="link small" style={{ color: "var(--critical)" }} onClick={() => saveLink(true)}>
              Remove link
            </button>
            <button className="btn small primary" onClick={() => saveLink(false)}>
              Save
            </button>
          </div>
        </div>
      )}
    </div>
    </div>
  );
}

/** In-cell editor. Enter saves and moves down, Tab saves and moves right, Esc cancels. */
function CellEditor({
  col,
  initial,
  replace,
  openPicker,
  onDone,
}: {
  col: Col;
  initial: string;
  /** Open the calendar straight away (date cells). */
  openPicker?: boolean;
  /** Started by typing a character: that character replaces the cell, and arrow keys leave the cell. */
  replace: boolean;
  onDone: (v: string | null, dir: Move) => void;
}) {
  const isDate = col === "startDate" || col === "endDate";
  // A date cell is a text box (type "15 Jan 27", "2027-01-15", "15/01/2027"...) with our own calendar under it.
  // Started by typing, the typed character replaces the date; otherwise the current date is shown, selected.
  const [v, setV] = useState(() => (isDate && !replace ? longDate(initial) : initial));
  const done = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  void openPicker; // the calendar always shows while a date cell is being edited
  const finish = (val: string | null, dir: Move = null) => {
    if (done.current) return;
    done.current = true;
    onDone(val, dir);
  };
  const keys = (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      finish(v, e.shiftKey ? "up" : "down");
    } else if (e.key === "Tab") {
      e.preventDefault();
      finish(v, e.shiftKey ? "prev" : "next");
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(null);
    } else if (replace && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      finish(v, e.key === "ArrowUp" ? "up" : "down");
    }
  };
  if (col === "status")
    return (
      <select
        className="xl-input"
        autoFocus
        value={v}
        onChange={(e) => {
          setV(e.target.value);
          finish(e.target.value);
        }}
        onBlur={() => finish(v)}
        onKeyDown={keys}
      >
        {STATUS_KEYS.map((k) => (
          <option key={k} value={k}>
            {STATUS_META[k].label}
          </option>
        ))}
      </select>
    );
  return (
    <>
      <input
        ref={inputRef}
        className="xl-input"
        autoFocus
        type="text"
        inputMode={col === "duration" || col === "progress" ? "numeric" : undefined}
        placeholder={isDate ? "e.g. 15 Jan 27" : undefined}
        value={v}
        onFocus={(e) => {
          if (replace) {
            const n = e.target.value.length;
            e.target.setSelectionRange(n, n);
          } else e.target.select();
        }}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => finish(v)}
        onKeyDown={keys}
      />
      {isDate && (
        <DatePopover
          anchor={inputRef}
          value={parseLooseDate(v) ?? (replace ? null : initial || null)}
          onPick={(d) => finish(d)}
        />
      )}
    </>
  );
}

/** "13 Dec 2026" — what a date cell shows while it is being edited (parseLooseDate reads it back). */
const longDate = (s?: string) =>
  parseDate(s)?.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) ?? (s || "");

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/**
 * Calendar under a date cell. Rendered into <body> (cells clip their contents) and positioned against the cell.
 * Pressing anywhere in it is cancelled so the text box keeps focus: changing month never ends the edit, and only
 * clicking a day (or Today) picks a date.
 */
function DatePopover({
  anchor,
  value,
  onPick,
}: {
  anchor: React.RefObject<HTMLInputElement>;
  value: string | null;
  onPick: (iso: string) => void;
}) {
  const sel = parseDate(value ?? undefined);
  const [view, setView] = useState(() => monthStart(sel ?? new Date()));
  // follow the typed date to its month
  useEffect(() => {
    if (sel) setView((cur) => (cur.getFullYear() === sel.getFullYear() && cur.getMonth() === sel.getMonth() ? cur : monthStart(sel)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const W = 236;
      const H = 270;
      const below = r.bottom + 4;
      const top = below + H > window.innerHeight && r.top - H - 4 > 0 ? r.top - H - 4 : below;
      setPos({ left: Math.min(Math.max(r.left, 4), window.innerWidth - W - 4), top });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true); // the chart scrolls inside its own box
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  const t0 = today();
  const first = new Date(view.getFullYear(), view.getMonth(), 1 - view.getDay()); // the Sunday on or before the 1st
  const days = Array.from({ length: 42 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
  const shift = (n: number) => setView((d) => new Date(d.getFullYear(), d.getMonth() + n, 1));
  // keep the focus in the text box and keep these events away from the grid underneath (React passes portal
  // events up through the component tree)
  const hold = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  if (!pos) return null;
  return createPortal(
    <div className="gpx">
      <div
        className="gp-cal"
        style={{ left: pos.left, top: pos.top }}
        onMouseDown={hold}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Choose a date"
      >
        <div className="gp-cal-head">
          <button type="button" className="gp-cal-nav" onClick={() => shift(-12)} title="Previous year" aria-label="Previous year">
            «
          </button>
          <button type="button" className="gp-cal-nav" onClick={() => shift(-1)} title="Previous month" aria-label="Previous month">
            ‹
          </button>
          <span className="gp-cal-title">{view.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</span>
          <button type="button" className="gp-cal-nav" onClick={() => shift(1)} title="Next month" aria-label="Next month">
            ›
          </button>
          <button type="button" className="gp-cal-nav" onClick={() => shift(12)} title="Next year" aria-label="Next year">
            »
          </button>
        </div>
        <div className="gp-cal-grid">
          {WEEKDAYS.map((w) => (
            <span key={w} className="gp-cal-wd">
              {w}
            </span>
          ))}
          {days.map((d) => {
            const k = toISO(d);
            const cls = [
              "gp-cal-day",
              d.getMonth() !== view.getMonth() ? "out" : "",
              k === t0 ? "today" : "",
              k === value ? "sel" : "",
              d.getDay() === 6 ? "sat" : "",
            ].join(" ");
            return (
              <button key={k} type="button" className={cls} onClick={() => onPick(k)}>
                {d.getDate()}
              </button>
            );
          })}
        </div>
        <div className="gp-cal-foot">
          <button type="button" className="link small" onClick={() => onPick(t0)}>
            Today
          </button>
          <span className="muted small">Type a date or pick one</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Toolbar dropdown with a show / hide switch for each grid column. */
function ColumnMenu({
  columns,
  hidden,
  onToggle,
  onShowAll,
}: {
  columns: { key: Col; label: string }[];
  hidden: Col[];
  onToggle: (key: Col) => void;
  onShowAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const shown = columns.length - hidden.filter((h) => columns.some((c) => c.key === h)).length;
  return (
    <div className="gp-colmenu" ref={ref}>
      <button className={`btn small ghost ${open ? "on" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true">
        Columns ({shown + 1}/{columns.length + 1}) ▾
      </button>
      {open && (
        <div className="gp-colmenu-pop" role="menu">
          <div className="gp-colmenu-row locked">
            <span>Task name</span>
            <span className="muted small">always shown</span>
          </div>
          {columns.map((c) => {
            const on = !hidden.includes(c.key);
            return (
              <label key={c.key} className="gp-colmenu-row">
                <span>{c.label}</span>
                <span className={`gp-switch ${on ? "on" : ""}`}>
                  <input type="checkbox" checked={on} onChange={() => onToggle(c.key)} aria-label={`Show ${c.label} column`} />
                  <span className="gp-switch-knob" />
                </span>
              </label>
            );
          })}
          <button className="link small gp-colmenu-all" onClick={onShowAll} disabled={!hidden.length}>
            Show all columns
          </button>
        </div>
      )}
    </div>
  );
}
