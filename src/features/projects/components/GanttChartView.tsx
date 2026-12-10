import React, { useEffect, useRef, useState } from "react";
import { gantt } from "dhtmlx-gantt";
import "dhtmlx-gantt/codebase/dhtmlxgantt.css";

import { GanttLink, GanttTask } from "../schema/schedule.types";

export interface ScheduleColumnDef {
  id: string;
  header: string;
  width?: number;
  align?: "left" | "center" | "right";
  tree?: boolean;
  /** When true, `width` is used as a literal pixel value in Gantt view too,
   * instead of being treated as a relative weight normalized against the
   * grid's ~35%-of-container width (see the columns effect below). Meant for
   * small fixed-size utility columns (e.g. the trailing "+" button column)
   * where a couple-pixel weight change gets diluted away to nothing once
   * it's rescaled alongside a 400px-weight Task Name column. */
  fixedWidth?: boolean;

  render?: (task: GanttTask) => string;
}

export interface ScheduleScale {
  unit: string;
  step: number;
  format?: string;
  /** Renders the cell's HTML directly instead of a plain date format string —
   * used for the day scale to stack the day number over its weekday letter. */
  template?: (date: Date) => string;
}

interface GanttChartViewProps {
  tasks: GanttTask[];
  links: GanttLink[];
  columns: ScheduleColumnDef[];
  scales: ScheduleScale[];
  
  showChart: boolean;
  
  editable: boolean;

  /** Fires when a link is drawn by dragging between two bars' connector dots — `type` is dhtmlx's own inference of FS/SS/FF/SF from which dots were used (e.g. right-dot-to-left-dot = e2s/FS). */
  onLinkCreate?: (sourceId: string, targetId: string, type: GanttLink["type"]) => void;
  onLinkDelete?: (sourceId: string, targetId: string) => void;
  /** Fires on double-clicking an existing link — callers render their own edit popover (type/lag/delete) at the given viewport position instead of this component doing anything itself beyond reporting the click. */
  onLinkEdit?: (info: LinkEditInfo) => void;
  onTaskChange?: (
    id: string,
    changes: { text?: string; start?: Date; duration?: number },
  ) => void;

  onAddChildTask?: (parentId: string) => void;
  /** Fires when a row's hover "+" (gantt-row-add-btn, trailing column) is
   * clicked — adds a new sibling task directly below this row. */
  onAddTaskBelow?: (id: string) => void;
  onDeleteTask?: (id: string) => void;
  onDuplicateTask?: (id: string) => void;
  /** Fires when the status <select> embedded in the "status" column (see
   * ProjectScheduleTab's `columns` memo) is changed. */
  onStatusChange?: (id: string, status: string) => void;
  /** Fires when the progress <input> embedded in the "progress" column is
   * changed (rendered editable for every status except "on_hold", which
   * freezes it — see ProjectScheduleTab's `columns` memo). */
  onProgressChange?: (id: string, progress: number) => void;
  /** Fires when the checkbox embedded in the "selectCheckbox" column (see
   * ProjectScheduleTab's `columns` memo, only present in bulk-select mode)
   * is toggled. */
  onSelectToggle?: (id: string) => void;
  /** Fires after a row is dragged to a new position (and/or a new parent) in
   * the grid — every task's id + current parent id (null at root), in the
   * new top-to-bottom order. */
  onReorder?: (order: { id: string; parentId: string | null }[]) => void;
  /** Fires when any grid header cell is clicked — lets callers embed raw
   * HTML (e.g. a button) in a column's `header` string and react to clicks
   * on it, the same way row-level buttons are embedded via `render`. */
  onGridHeaderClick?: (columnId: string, target: HTMLElement) => void;
  /** Set (e.g. right after adding a task) to scroll that task into view and open its Task Name
   * cell's inline editor automatically, as if it had just been clicked — used by
   * ProjectScheduleTab's Ctrl+Enter "add task" shortcut so the name is immediately typeable. */
  focusTaskId?: string | null;
  /** Fires once the focusTaskId request above has been acted on (or found not actionable, e.g.
   * the task no longer exists) — callers clear their focusTaskId state here so the same id can be
   * requested again later (React won't re-fire an effect for an unchanged prop value). */
  onTaskFocusHandled?: () => void;
  /** Fires right after a Task Name inline edit is confirmed with Enter (new task or
   * rename) — NOT on every edit (e.g. clicking away doesn't fire this). Callers use
   * it to save immediately instead of waiting for an explicit Save action. */
  onCommitTaskName?: () => void;
  /** Fires when a Duration cell's inline editor is committed (blur/Enter) with a new whole-day value. */
  onDurationChange?: (id: string, days: number) => void;
  /** Fires when a Start cell's inline editor is committed (blur/Enter) with a new "YYYY-MM-DD" date. */
  onStartChange?: (id: string, startDate: string) => void;
}

/** Payload for onLinkEdit — everything a caller needs to render a type/lag edit popover anchored at the click position. */
export interface LinkEditInfo {
  linkId: string;
  sourceId: string;
  targetId: string;
  type: GanttLink["type"];
  lag: number;
  top: number;
  left: number;
}


const GRID_WIDTH_RATIO = 0.35;

// Row/scale-header pixel sizes, kept as named constants (instead of the
// previous inline literals) since the chart-height calculation below has to
// stay in exact sync with whatever gantt.config.row_height/scale_height are
// set to at init time.
const ROW_HEIGHT = 32;
const SCALE_HEIGHT = 50;

const LINK_TYPE_MAP: Record<GanttLink["type"], string> = {
  e2s: "0", // finish_to_start
  s2s: "1", // start_to_start
  e2e: "2", // finish_to_finish
  s2e: "3", // start_to_finish
};

/** Reverse of LINK_TYPE_MAP — used to translate dhtmlx's own inferred link type (from which connector dots were dragged) back into our vocabulary. */
const DHTMLX_TYPE_TO_LINK_TYPE: Record<string, GanttLink["type"]> = {
  "0": "e2s",
  "1": "s2s",
  "2": "e2e",
  "3": "s2e",
};

const TYPE_MAP: Record<GanttTask["type"], string> = {
  task: "task",
  summary: "project",
  milestone: "milestone",
};

/** Opens the hand-rolled inline text editor on a Task Name grid cell (replacing its
 * `.gantt_tree_content` with an `<input>`, committing on blur/Enter, canceling on Escape) — shared
 * by onTaskClick's click-to-edit path and GanttChartView's focusTaskId prop (the Ctrl+Enter
 * "add task" shortcut, which wants the new row's name focused with no click involved). Returns
 * false (and does nothing) if the cell isn't a valid, not-already-editing Task Name cell. */
function openTaskNameEditor(cell: HTMLElement | null, id: string | number, onEnterCommit?: () => void): boolean {
  if (!cell || cell.querySelector("input")) return false;
  const contentEl = cell.querySelector<HTMLElement>(".gantt_tree_content");
  if (!contentEl) return false;

  const originalText = String(gantt.getTask(id).text ?? "");
  const input = document.createElement("input");
  input.type = "text";
  input.value = originalText;
  input.className = "gantt-inline-text-editor";
  contentEl.replaceWith(input);
  input.focus();
  input.select();

  let settled = false;
  let committedViaEnter = false;
  const commit = () => {
    if (settled) return;
    settled = true;
    const nextText = input.value.trim() || originalText;
    if (nextText !== originalText) {
      gantt.getTask(id).text = nextText;
      gantt.updateTask(id);
    } else {
      gantt.render();
    }
    if (committedViaEnter) {
      // gantt.updateTask above synchronously fired onAfterTaskUpdate, which
      // queues a React state update (the schedule row's new text) — not yet
      // applied to this closure's state. Deferring one tick lets that state
      // update (and the save callback's own ref, kept fresh off it) settle
      // first, so saving here persists this edit instead of the schedule as
      // it was just before it.
      setTimeout(() => onEnterCommit?.(), 0);
    }
  };
  const cancel = () => {
    if (settled) return;
    settled = true;
    gantt.render();
  };

  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      committedViaEnter = true;
      input.blur();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      input.removeEventListener("blur", commit);
      cancel();
    }
  });

  return true;
}

/** Opens a spreadsheet-style inline editor (number or date input) over a Duration/Start grid
 * cell. Commits once — on blur or Enter — never per keystroke; Escape cancels. `onCommit` only
 * fires when the value actually changed and passes `isValid`. */
function openValueEditor(
  cell: HTMLElement | null,
  kind: "number" | "date",
  initial: string,
  isValid: (value: string) => boolean,
  onCommit: (value: string) => void,
): boolean {
  if (!cell || cell.querySelector("input")) return false;
  const input = document.createElement("input");
  input.type = kind;
  if (kind === "number") {
    input.min = "0";
    input.step = "1";
  }
  input.value = initial;
  input.className = "gantt-inline-text-editor gantt-inline-value-editor";
  const host = cell.querySelector<HTMLElement>(".gantt_tree_content");
  if (host) host.replaceWith(input);
  else {
    cell.innerHTML = "";
    cell.appendChild(input);
  }
  input.focus();
  if (kind === "number") input.select();
  // Date cells open the calendar straight away. Runs inside the click, so the browser allows it.
  if (kind === "date") {
    try {
      input.showPicker?.();
    } catch {
      /* older browsers: the user can still type or click the calendar icon */
    }
  }

  let settled = false;
  // A date picked from the calendar saves at once; a date being typed waits for blur/Enter, so
  // half-typed years ("0002", "0020", ...) are never saved. `typing` tells the two apart.
  let typing = false;
  const commit = () => {
    if (settled) return;
    settled = true;
    const value = input.value.trim();
    gantt.render();
    if (value !== initial && isValid(value)) onCommit(value);
  };
  input.addEventListener("blur", commit);
  if (kind === "date") {
    input.addEventListener("change", () => {
      if (!typing) commit();
    });
  }
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      input.blur();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      settled = true;
      input.removeEventListener("blur", commit);
      gantt.render();
    } else if (ev.key !== "Tab") {
      typing = true;
    }
  });
  return true;
}

/** "YYYY-MM-DD" for a Date — the value format of <input type="date">. */
function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "YYYY-MM-DD 00:00" — matches gantt.config.date_format below. */
function toDhtmlxDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d} 00:00`;
}


const MIN_DAY_COLUMNS = 90;


function applyDayRangePadding(tasks: GanttTask[], isDayZoom: boolean) {
  if (!isDayZoom || tasks.length === 0) {
    gantt.config.start_date = undefined;
    gantt.config.end_date = undefined;
    return;
  }
  const starts = tasks.map((t) => t.start.getTime());
  const ends = tasks.map((t) => t.end.getTime());
  const start = new Date(Math.min(...starts));
  start.setDate(start.getDate() - 3);
  const minEnd = new Date(start);
  minEnd.setDate(minEnd.getDate() + MIN_DAY_COLUMNS);
  const naturalEnd = new Date(Math.max(...ends));
  naturalEnd.setDate(naturalEnd.getDate() + 3);
  gantt.config.start_date = start;
  gantt.config.end_date = naturalEnd.getTime() > minEnd.getTime() ? naturalEnd : minEnd;
}


function renderTodayLine(container: HTMLElement | null, showChart: boolean) {
  if (!container) return;
  const dataArea = container.querySelector<HTMLElement>(".gantt_data_area");
  if (!dataArea) return;

  let line = dataArea.querySelector<HTMLDivElement>(
    ":scope > .gantt-today-line",
  );
  const todayCell = dataArea.querySelector<HTMLElement>(
    ".gantt_task_cell.gantt-today-cell",
  );
  if (!showChart || !todayCell) {
    line?.remove();
    return;
  }
  if (!line) {
    line = document.createElement("div");
    line.className = "gantt-today-line";
    // "Today" flag — a small pill anchored to the line's top, matching the
    // reference design's marker (in place of a plain unlabeled line).
    const flag = document.createElement("span");
    flag.className = "gantt-today-flag";
    flag.textContent = "Today";
    line.appendChild(flag);
    dataArea.appendChild(line);
  }

  const left =
    todayCell.getBoundingClientRect().left -
    dataArea.getBoundingClientRect().left;
  line.style.left = `${Math.round(left)}px`;
  // CSS height:100% only tracks dataArea's own box height, which dhtmlx caps
  // to the visible viewport under row virtualization — it doesn't grow with
  // the full task list. scrollHeight always reflects the true full-content
  // extent, so the line reaches the bottom of the chart even when scrolled.
  line.style.height = `${Math.max(dataArea.scrollHeight, dataArea.clientHeight)}px`;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}


function cellContainsToday(
  cellStart: Date,
  unit: string,
  today: Date,
): boolean {
  if (unit === "week") {
    const weekEnd = new Date(cellStart);
    weekEnd.setDate(weekEnd.getDate() + 7);
    return today >= cellStart && today < weekEnd;
  }
  if (unit === "month") {
    return (
      cellStart.getFullYear() === today.getFullYear() &&
      cellStart.getMonth() === today.getMonth()
    );
  }
  return isSameCalendarDay(cellStart, today);
}

let activeGanttEventIds: string[] = [];


let openRowMenuEl: HTMLDivElement | null = null;

function closeRowMenu() {
  openRowMenuEl?.remove();
  openRowMenuEl = null;
}

function openRowMenu(
  anchor: HTMLElement,
  taskId: string,
  onAddChild: (id: string) => void,
  onDuplicate: (id: string) => void,
  onDelete: (id: string) => void,
) {
  closeRowMenu();

  const menu = document.createElement("div");
  menu.className = "gantt-row-menu";
  menu.innerHTML = `
    <button type="button" class="gantt-row-menu-item" data-action="add">Add subtask</button>
    <button type="button" class="gantt-row-menu-item" data-action="duplicate">Duplicate</button>
    <button type="button" class="gantt-row-menu-item gantt-row-menu-item-danger" data-action="delete">Delete task</button>
  `;
  document.body.appendChild(menu);

  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const left = Math.min(
    rect.right - menuRect.width,
    window.innerWidth - menuRect.width - 8,
  );
  menu.style.top = `${rect.bottom + 4}px`;
  menu.style.left = `${Math.max(8, left)}px`;

  menu.querySelector('[data-action="add"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeRowMenu();
    onAddChild(taskId);
  });
  menu.querySelector('[data-action="duplicate"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeRowMenu();
    onDuplicate(taskId);
  });
  menu.querySelector('[data-action="delete"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeRowMenu();
    // Confirmation is handled by the caller (a styled ConfirmationModal in
    // ProjectScheduleTab), not here — window.confirm would be a jarring
    // native browser dialog inconsistent with the rest of the app's UI.
    onDelete(taskId);
  });

  openRowMenuEl = menu;
}

const GanttChartView: React.FC<GanttChartViewProps> = ({
  tasks,
  links,
  columns,
  scales,
  showChart,
  editable,
  onLinkCreate,
  onLinkDelete,
  onLinkEdit,
  onTaskChange,
  onAddChildTask,
  onAddTaskBelow,
  onDeleteTask,
  onDuplicateTask,
  onStatusChange,
  onProgressChange,
  onSelectToggle,
  onReorder,
  onGridHeaderClick,
  focusTaskId,
  onTaskFocusHandled,
  onCommitTaskName,
  onDurationChange,
  onStartChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const readyRef = useRef(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);

  const finestScaleUnitRef = useRef<string>("day");
  // Scrolls the chart to today (with a few days of lead-in) exactly once per
  // mount, so entering the Schedule tab always lands near "now" instead of
  // wherever dhtmlx's own default happens to land — see the tasks-parse
  // effect below.
  const didAutoScrollToTodayRef = useRef(false);

  const onLinkCreateRef = useRef(onLinkCreate);
  const onLinkDeleteRef = useRef(onLinkDelete);
  const onLinkEditRef = useRef(onLinkEdit);
  const onTaskChangeRef = useRef(onTaskChange);
  const onAddChildTaskRef = useRef(onAddChildTask);
  const onAddTaskBelowRef = useRef(onAddTaskBelow);
  const onDeleteTaskRef = useRef(onDeleteTask);
  const onDuplicateTaskRef = useRef(onDuplicateTask);
  const onStatusChangeRef = useRef(onStatusChange);
  const onProgressChangeRef = useRef(onProgressChange);
  const onSelectToggleRef = useRef(onSelectToggle);
  const onReorderRef = useRef(onReorder);
  const onGridHeaderClickRef = useRef(onGridHeaderClick);
  const onTaskFocusHandledRef = useRef(onTaskFocusHandled);
  const onCommitTaskNameRef = useRef(onCommitTaskName);
  const onDurationChangeRef = useRef(onDurationChange);
  const onStartChangeRef = useRef(onStartChange);
  const editableRef = useRef(editable);
  useEffect(() => {
    onLinkCreateRef.current = onLinkCreate;
    onLinkDeleteRef.current = onLinkDelete;
    onLinkEditRef.current = onLinkEdit;
    onTaskChangeRef.current = onTaskChange;
    onAddChildTaskRef.current = onAddChildTask;
    onAddTaskBelowRef.current = onAddTaskBelow;
    onDeleteTaskRef.current = onDeleteTask;
    onDuplicateTaskRef.current = onDuplicateTask;
    onStatusChangeRef.current = onStatusChange;
    onProgressChangeRef.current = onProgressChange;
    onSelectToggleRef.current = onSelectToggle;
    onReorderRef.current = onReorder;
    onGridHeaderClickRef.current = onGridHeaderClick;
    onTaskFocusHandledRef.current = onTaskFocusHandled;
    onCommitTaskNameRef.current = onCommitTaskName;
    onDurationChangeRef.current = onDurationChange;
    onStartChangeRef.current = onStartChange;
    editableRef.current = editable;
  }, [onLinkCreate, onLinkDelete, onLinkEdit, onTaskChange, onAddChildTask, onAddTaskBelow, onDeleteTask, onDuplicateTask, onStatusChange, onProgressChange, onSelectToggle, onReorder, onGridHeaderClick, onTaskFocusHandled, onCommitTaskName, onDurationChange, onStartChange, editable]);


  // Row-options menu is dismissed by clicking outside it, scrolling, or Escape.
  useEffect(() => {
    const handleDocMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (
        openRowMenuEl &&
        !openRowMenuEl.contains(target) &&
        !target.closest(".gantt-row-menu-btn")
      ) {
        closeRowMenu();
      }
    };
    const handleScroll = () => closeRowMenu();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRowMenu();
    };
    // The status <select> embedded in the "status" column (see
    // ProjectScheduleTab's `columns` memo) is a plain, uncontrolled DOM node
    // — not part of React's tree, so its change is picked up via delegation
    // here rather than a per-element listener, the same way row-menu clicks
    // and the inline task-name editor are wired up outside React elsewhere
    // in this file.
    const handleDocChange = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target instanceof HTMLSelectElement && target.classList.contains("gantt-status-select")) {
        const rowId = target.dataset.rowId;
        if (rowId) onStatusChangeRef.current?.(rowId, target.value);
        return;
      }
      // The progress <input> embedded in the "progress" column (see
      // ProjectScheduleTab's `columns` memo) — same delegation pattern as
      // the status <select> above, since it's also raw HTML outside React's
      // tree. Only rendered non-disabled while status is "in_progress".
      if (target instanceof HTMLInputElement && target.classList.contains("gantt-progress-input")) {
        const rowId = target.dataset.rowId;
        const value = Math.max(0, Math.min(100, Math.round(Number(target.value) || 0)));
        if (rowId) onProgressChangeRef.current?.(rowId, value);
        return;
      }
      // The checkbox embedded in the "selectCheckbox" column (see
      // ProjectScheduleTab's `columns` memo, only present in bulk-select
      // mode) — same delegation pattern as status/progress above.
      if (target instanceof HTMLInputElement && target.classList.contains("gantt-select-checkbox")) {
        const rowId = target.dataset.rowId;
        if (rowId) onSelectToggleRef.current?.(rowId);
      }
    };
    document.addEventListener("mousedown", handleDocMouseDown, true);
    document.addEventListener("change", handleDocChange, true);
    document.addEventListener("scroll", handleScroll, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleDocMouseDown, true);
      document.removeEventListener("change", handleDocChange, true);
      document.removeEventListener("scroll", handleScroll, true);
      document.removeEventListener("keydown", handleKeyDown);
      closeRowMenu();
    };
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      if (rect.width) setContainerWidth(rect.width);
      if (rect.height) setContainerHeight(rect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Container now fills its parent's available height (set via CSS, not a computed pixel
  // number — see the containerRef div's style below) rather than sizing itself to fit the
  // task count, so dhtmlx needs an explicit nudge to re-measure and relayout whenever that
  // available height (or width) actually changes.
  useEffect(() => {
    if (!readyRef.current) return;
    gantt.setSizes();
  }, [containerWidth, containerHeight]);

  useEffect(() => {
    if (!containerRef.current) return;

    gantt.config.date_format = "%Y-%m-%d %H:%i";
    
    gantt.config.readonly = true;
    gantt.config.drag_links = false;
    gantt.config.drag_move = false;
    gantt.config.drag_resize = false;
    gantt.config.drag_progress = false;
    gantt.config.select_task = false;
    
    gantt.config.order_branch = true;
    gantt.config.order_branch_free = true;
    gantt.config.show_progress = true;
    gantt.config.row_height = ROW_HEIGHT;
    gantt.config.bar_height = 20;
    gantt.config.scale_height = SCALE_HEIGHT;
    gantt.config.min_column_width = 34;
    

    gantt.templates.task_class = (_start: Date, _end: Date, task: unknown) => {
      const t = task as GanttTask;

      const draggingClass = draggingTaskId === String(t.id) ? " gantt-dragging-bar" : "";
      const criticalClass = t.isCritical ? " gantt-critical-task" : "";
      return `gantt-status-${t.status}${draggingClass}${criticalClass}`;
    };

    gantt.templates.link_class = (link: unknown) => {
      const l = link as GanttLink;
      return l.isCritical ? "gantt-critical-link" : "";
    };


    gantt.templates.timeline_cell_class = (_item: unknown, date: Date) => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const classes: string[] = [];
      if (cellContainsToday(date, finestScaleUnitRef.current, today)) {
        classes.push("gantt-today-cell");
      }
      // Light weekend shading, day-scale only — at week/month scale a
      // single cell spans more than one day, so "is this cell a weekend"
      // stops being a meaningful question.
      if (finestScaleUnitRef.current === "day" && (date.getDay() === 0 || date.getDay() === 6)) {
        classes.push("gantt-weekend-cell");
      }
      return classes.join(" ");
    };


    activeGanttEventIds.forEach((eid) => gantt.detachEvent(eid));
    activeGanttEventIds = [];

    const eventIds: string[] = [];

    eventIds.push(gantt.attachEvent("onBeforeLightbox", () => false));

    eventIds.push(
      gantt.attachEvent("onTaskClick", (id: string | number, e: MouseEvent) => {
        if (!editableRef.current) return true;
        const target = e.target as HTMLElement;
        const addBtn = target.closest<HTMLElement>(".gantt-row-add-btn");
        if (addBtn) {
          const rowId = addBtn.dataset.rowAddId ?? String(id);
          onAddTaskBelowRef.current?.(rowId);
          return false;
        }
        const menuBtn = target.closest<HTMLElement>(".gantt-row-menu-btn");
        if (menuBtn) {
          const rowId = menuBtn.dataset.rowMenuId ?? String(id);
          if (openRowMenuEl && openRowMenuEl.dataset.forId === rowId) {
            closeRowMenu();
          } else {
            openRowMenu(
              menuBtn,
              rowId,
              (tid) => onAddChildTaskRef.current?.(tid),
              (tid) => onDuplicateTaskRef.current?.(tid),
              (tid) => onDeleteTaskRef.current?.(tid),
            );
            if (openRowMenuEl) openRowMenuEl.dataset.forId = rowId;
          }
          return false;
        }
        if (target.closest(".gantt_tree_icon")) return true; // expand/collapse arrow
        // Duration / Start cells — click to edit in place. Works on parent rows too: giving a
        // parent its own start/duration turns its rolled-up dates into real ones.
        const valueCell = target.closest<HTMLElement>(
          ".gantt_cell[data-column-name='durationLabel'], .gantt_cell[data-column-name='startLabel']",
        );
        if (valueCell) {
          const task = gantt.getTask(id);
          const rowId = String(id);
          if (valueCell.dataset.columnName === "durationLabel") {
            const days = task.type === "milestone" ? 0 : Number(task.duration) || 0;
            openValueEditor(
              valueCell,
              "number",
              String(days),
              (v) => /^\d+$/.test(v),
              (v) => onDurationChangeRef.current?.(rowId, Number(v)),
            );
          } else {
            openValueEditor(
              valueCell,
              "date",
              toDateInputValue(task.start_date as Date),
              (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
              (v) => onStartChangeRef.current?.(rowId, v),
            );
          }
          return false;
        }
        const cell = target.closest<HTMLElement>(
          ".gantt_cell[data-column-name='text']",
        );
        if (!openTaskNameEditor(cell, id, () => onCommitTaskNameRef.current?.())) return true;
        return false;
      }),
    );

    eventIds.push(
      gantt.attachEvent("onBeforeTaskDrag", (id: string | number) => {
        return gantt.getTask(id).type !== "project";
      }),
    );

   
    eventIds.push(
      gantt.attachEvent(
        "onTaskDrag",
        (
          _id: string | number,
          mode: string,
          task: { start_date?: Date; duration?: number; end_date?: Date },
        ) => {
          if (mode === "resize" && task.start_date && (task.duration ?? 0) < 1) {
            task.duration = 1;
            task.end_date = gantt.calculateEndDate(task.start_date, task.duration);
          }
          return true;
        },
      ),
    );

    
    let draggingTaskId: string | null = null;
    
    let draggingOriginalParentId: string | null = null;
    
    let lastHoveredTaskId: string | null = null;
    let dragHighlightEl: HTMLElement | null = null;
    const clearDragHighlight = () => {
      dragHighlightEl?.classList.remove("gantt-drop-target-row");
      dragHighlightEl = null;
    };
    const handleDragMouseMove = (e: MouseEvent) => {
      const hoveredId = gantt.locate(e);
      if (hoveredId == null || String(hoveredId) === draggingTaskId) {
        lastHoveredTaskId = null;
        clearDragHighlight();
        return;
      }
      lastHoveredTaskId = String(hoveredId);
      const rowEl = gantt.getTaskRowNode(hoveredId);
      if (rowEl === dragHighlightEl) return;
      clearDragHighlight();
      if (rowEl) {
        rowEl.classList.add("gantt-drop-target-row");
        dragHighlightEl = rowEl;
      }
    };

    eventIds.push(
      gantt.attachEvent("onRowDragStart", (id: string | number) => {
        draggingTaskId = String(id);
        const parent = gantt.getTask(id).parent;
        const parentStr = parent != null ? String(parent) : "0";
        draggingOriginalParentId = parentStr === "0" ? null : parentStr;
        // Re-render just this task's bar so its "lifted" look (driven by
        // draggingTaskId, read in the task_class template above) shows up
        // immediately rather than waiting for whatever next triggers a
        // redraw.
        gantt.refreshTask(id);
        document.addEventListener("mousemove", handleDragMouseMove);
        return true;
      }),
    );

    
    eventIds.push(
      gantt.attachEvent("onRowDragEnd", () => {
        document.removeEventListener("mousemove", handleDragMouseMove);
        clearDragHighlight();

        const order: { id: string; parentId: string | null }[] = [];
        gantt.eachTask((task: { id: string | number; parent?: string | number }) => {
          const parentStr = task.parent != null ? String(task.parent) : "0";
          order.push({ id: String(task.id), parentId: parentStr === "0" ? null : parentStr });
        });

      
        if (draggingTaskId) {
          const entry = order.find((o) => o.id === draggingTaskId);
          if (entry) {
            if (draggingOriginalParentId === null) {
              entry.parentId = null;
            } else {
              const parentById = new Map(order.map((o) => [o.id, o.parentId]));
              
              const hoveredIsTopLevelTask =
                lastHoveredTaskId != null &&
                lastHoveredTaskId !== draggingTaskId &&
                parentById.get(lastHoveredTaskId) == null;
              if (hoveredIsTopLevelTask) {
                entry.parentId = lastHoveredTaskId;
              } else {
                const dhtmlxParentIsTopLevelTask =
                  entry.parentId != null && parentById.get(entry.parentId) == null;
                entry.parentId = dhtmlxParentIsTopLevelTask
                  ? entry.parentId
                  : draggingOriginalParentId;
              }
            }
          }
        }

        const draggedId = draggingTaskId;
        draggingTaskId = null;
        draggingOriginalParentId = null;
        lastHoveredTaskId = null;
        // Clear the "lifted" look immediately (task_class now sees
        // draggingTaskId as null again) rather than waiting for the next
        // incidental re-render.
        if (draggedId) gantt.refreshTask(draggedId);
        onReorderRef.current?.(order);
      }),
    );

    eventIds.push(
      gantt.attachEvent(
        "onAfterTaskUpdate",
        (
          id: string | number,
          task: { text?: string; start_date?: Date; duration?: number },
        ) => {
          onTaskChangeRef.current?.(String(id), {
            text: task.text,
            start: task.start_date,
            duration: task.duration,
          });
        },
      ),
    );

    // A dependency can't link a task to itself.
    eventIds.push(
      gantt.attachEvent(
        "onBeforeLinkAdd",
        (_id: string | number, link: { source: unknown; target: unknown }) => {
          return link.source !== link.target;
        },
      ),
    );
    
    eventIds.push(
      gantt.attachEvent(
        "onAfterLinkAdd",
        (_id: string | number, link: { source: unknown; target: unknown; type: unknown }) => {
          const type = DHTMLX_TYPE_TO_LINK_TYPE[String(link.type)] ?? "e2s";
          onLinkCreateRef.current?.(String(link.source), String(link.target), type);
        },
      ),
    );
    eventIds.push(
      gantt.attachEvent(
        "onAfterLinkDelete",
        (_id: string | number, link: { source: unknown; target: unknown }) => {
          onLinkDeleteRef.current?.(String(link.source), String(link.target));
        },
      ),
    );

    // Double-click no longer deletes directly (a native window.confirm was
    // jarring and couldn't expose lag at all) — it reports the link's current
    // info + click position so the caller can render its own type/lag/delete
    // popover (see ProjectScheduleTab's link-editor state).
    eventIds.push(
      gantt.attachEvent("onLinkDblClick", (id: string | number, e: MouseEvent) => {
        const link = gantt.getLink(id);
        if (link) {
          const type = DHTMLX_TYPE_TO_LINK_TYPE[String(link.type)] ?? "e2s";
          onLinkEditRef.current?.({
            linkId: String(id),
            sourceId: String(link.source),
            targetId: String(link.target),
            type,
            lag: typeof link.lag === "number" ? link.lag : 0,
            top: e.clientY,
            left: e.clientX,
          });
        }
        return false;
      }),
    );

    eventIds.push(
      gantt.attachEvent("onGridHeaderClick", (name: string, e: Event) => {
        onGridHeaderClickRef.current?.(name, e.target as HTMLElement);
        return true;
      }),
    );

    activeGanttEventIds = eventIds;

    gantt.init(containerRef.current);
    readyRef.current = true;

    return () => {
      readyRef.current = false;
      eventIds.forEach((eid) => gantt.detachEvent(eid));
      if (activeGanttEventIds === eventIds) activeGanttEventIds = [];
      document.removeEventListener("mousemove", handleDragMouseMove);
      clearDragHighlight();
      gantt.clearAll();
    };
  }, []);

  useEffect(() => {
    gantt.config.readonly = !editable;
    gantt.config.drag_links = editable;
    gantt.config.drag_resize = editable;
    // Lets a bar be dragged left/right to change its start date (kept off
    // outside edit mode, same as the other drag_* flags) — this is what
    // feeds the MS-Project-style auto-scheduling cascade in
    // ProjectScheduleTab (see recalcAfterTaskEdit): moving a task here fires
    // the same onAfterTaskUpdate/onTaskChange path drag-resize already used,
    // which now also recomputes dependent tasks' dates.
    gantt.config.drag_move = editable;
    gantt.config.order_branch = editable;
    gantt.config.order_branch_free = editable;
    if (readyRef.current) gantt.render();
  }, [editable]);

  useEffect(() => {
    const gridWidthPx = Math.round(containerWidth * GRID_WIDTH_RATIO);
    const fixedWidthPx = columns.reduce(
      (sum, c) => sum + (c.fixedWidth ? c.width ?? 0 : 0),
      0,
    );
    const remainingWidthPx = Math.max(0, gridWidthPx - fixedWidthPx);
    const totalWeight = columns.reduce(
      (sum, c) => sum + (c.fixedWidth ? 0 : c.width ?? 100),
      0,
    );

    const resolvedColumns = columns.map((col) => ({
      name: col.id,
      label: col.header,
      width: showChart
        ? col.fixedWidth
          ? col.width ?? 28
          : Math.max(
              28,
              Math.round(((col.width ?? 100) / totalWeight) * remainingWidthPx),
            )
        : col.width,
      align: col.align,
      tree: col.tree,
      template: col.render
        ? (task: unknown) => col.render!(task as GanttTask)
        : undefined,
    }));
    gantt.config.columns = resolvedColumns;
    gantt.config.show_chart = showChart;
    gantt.config.autofit = !showChart;
    // Sum of the actual per-column pixel widths just computed above, not the original
    // containerWidth*ratio estimate — rounding each column's share independently (Math.round,
    // per column) means that sum can come out a few px short of gridWidthPx, and a grid_width
    // set to the (too-small) estimate clips the rightmost column's content against the grid's
    // own edge (seen as the trailing "..." row-menu button or a Progress value losing its last
    // digit). Sizing grid_width to match what was actually allocated guarantees nothing is cut.
    const resolvedGridWidthPx = resolvedColumns.reduce((sum, c) => sum + (c.width ?? 0), 0);
    if (showChart && resolvedGridWidthPx > 0) gantt.config.grid_width = resolvedGridWidthPx;
    if (readyRef.current) gantt.render();
    renderTodayLine(containerRef.current, showChart);
  }, [columns, showChart, containerWidth]);

  useEffect(() => {
    
    gantt.config.scales = scales as unknown as typeof gantt.config.scales;
    finestScaleUnitRef.current = scales[scales.length - 1]?.unit ?? "day";
    // Week/month columns get a bit more breathing room than day ones.
    gantt.config.min_column_width =
      finestScaleUnitRef.current === "week"
        ? 120
        : finestScaleUnitRef.current === "month"
          ? 70
          : 34;
    applyDayRangePadding(tasks, finestScaleUnitRef.current === "day");
    if (readyRef.current) gantt.render();
    renderTodayLine(containerRef.current, showChart);
  }, [scales, showChart, tasks]);

  useEffect(() => {
    // gantt.clearAll()+parse() below rebuilds the whole dataset from scratch
    // — every time it runs (e.g. after editing a task's duration or adding a
    // dependency triggers a tasks-prop update), dhtmlx would otherwise reset
    // scroll back to the top-left. Capture wherever the user currently has
    // the chart scrolled to so it can be restored after the reload, instead
    // of yanking the view away from whatever task was just being edited.
    const scrollState = readyRef.current ? gantt.getScrollState() : null;

    applyDayRangePadding(tasks, finestScaleUnitRef.current === "day");
    const data = tasks.map((t) => ({
      id: t.id,
      text: t.text,
      start_date: toDhtmlxDate(t.start),
      duration:
        t.type === "milestone"
          ? 0
          : Math.max(
              1,
              Math.round((t.end.getTime() - t.start.getTime()) / 86400000),
            ),
      // dhtmlx's own built-in "progress" field is a 0-1 fraction (used to
      // fill the task bar) — it collides with our percent value, so the
      // Progress column reads progressPercent (0-100) instead, added purely
      // as an extra custom field alongside it.
      progress: Math.max(0, Math.min(1, (t.progress || 0) / 100)),
      progressPercent: Math.max(0, Math.min(100, Math.round(t.progress || 0))),
      parent: t.parent,
      // Same collision issue for "type": dhtmlx's own built-in field only
      // ever holds its own vocabulary ("task"/"project"/"milestone", set via
      // TYPE_MAP below), not our "summary" label — isSummaryRow is the
      // custom, unambiguous field column renders should check instead.
      type: TYPE_MAP[t.type],
      isSummaryRow: t.type === "summary",
      open: t.open,
      status: t.status,
      wbs: t.wbs,
      durationLabel: t.durationLabel,
      startLabel: t.startLabel,
      endLabel: t.endLabel,
      isCritical: t.isCritical,
    }));
    const linkData = links.map((l) => ({
      id: l.id,
      source: l.source,
      target: l.target,
      type: LINK_TYPE_MAP[l.type],
      lag: l.lag ?? 0,
      isCritical: l.isCritical,
    }));

    gantt.clearAll();
    gantt.parse({ data, links: linkData });
    renderTodayLine(containerRef.current, showChart);

    // Land the initial view on today (with a few days of lead-in) instead of
    // wherever dhtmlx defaults to — also what makes the today-line reliably
    // show up in day mode, since dhtmlx only renders DOM cells near the
    // current scroll position and otherwise today's cell may simply never
    // get created.
    if (!didAutoScrollToTodayRef.current && readyRef.current) {
      didAutoScrollToTodayRef.current = true;
      const leadIn = new Date();
      leadIn.setHours(0, 0, 0, 0);
      leadIn.setDate(leadIn.getDate() - 5);
      gantt.showDate(leadIn);
      renderTodayLine(containerRef.current, showChart);
    } else if (scrollState) {
      gantt.scrollTo(scrollState.x, scrollState.y);
      renderTodayLine(containerRef.current, showChart);
    }
  }, [tasks, links, showChart]);

  // Handles a focusTaskId request (set by ProjectScheduleTab right after adding a task via
  // Ctrl+Enter) — scrolls the task into view and opens its Task Name cell's inline editor, as if
  // it had just been clicked. Runs after the data-parse effect above (declared later, so React
  // fires it after — both respond to the same `tasks` change), since the newly added task has to
  // actually exist in gantt's dataset first. The grid virtualizes rows, so the target row's DOM
  // cell may not exist until showTask has scrolled it into view — hence the rAF before querying
  // for it.
  useEffect(() => {
    if (!focusTaskId) return;
    if (!readyRef.current || !gantt.isTaskExists(focusTaskId)) {
      onTaskFocusHandledRef.current?.();
      return;
    }
    gantt.showTask(focusTaskId);
    const raf = requestAnimationFrame(() => {
      const cell = containerRef.current?.querySelector<HTMLElement>(
        `.gantt_grid_data .gantt_row[data-task-id="${CSS.escape(String(focusTaskId))}"] .gantt_cell[data-column-name='text']`,
      );
      openTaskNameEditor(cell ?? null, focusTaskId, () => onCommitTaskNameRef.current?.());
      onTaskFocusHandledRef.current?.();
    });
    return () => cancelAnimationFrame(raf);
  }, [focusTaskId, tasks]);

  return (
    <>
      <style>{`
        
        .gantt_task_line {
          border-radius: 6px !important;
        }
        /* Each bar is two-toned: a pale tint of the status color for the
           whole duration, with the completed-percent portion (dhtmlx's own
           .gantt_task_progress fill, sized off task.progress) drawn in the
           full, solid status color on top — so how much of a task is done
           reads at a glance directly on its bar, not just from the Progress
           column. */
        .gantt_task_line.gantt-status-to_do { background: rgba(96, 165, 250, 0.65) !important; border: none !important; }
        .gantt_task_line.gantt-status-in_progress { background: rgba(139, 92, 246, 0.65) !important; border: none !important; }
        .gantt_task_line.gantt-status-on_hold { background: rgba(245, 158, 11, 0.65) !important; border: none !important; }
        .gantt_task_line.gantt-status-completed { background: rgba(16, 185, 129, 0.65) !important; border: none !important; }
        .gantt_task_line .gantt_task_progress { border-radius: 6px 0 0 6px !important; }
        .gantt_task_line.gantt-status-to_do .gantt_task_progress { background: #60a5fa !important; }
        .gantt_task_line.gantt-status-in_progress .gantt_task_progress { background: #8b5cf6 !important; }
        .gantt_task_line.gantt-status-on_hold .gantt_task_progress { background: #f59e0b !important; }
        .gantt_task_line.gantt-status-completed .gantt_task_progress { background: #10b981 !important; }
        
        /* Summary (project) bars used to render as a thin 10px bracket-style pill, offset from
           the row's own vertical centering via an extra margin-top stacked on dhtmlx's own
           inline positioning — next to every other full-height bar in the chart, that just read
           as "this bar is cut in half", not as a deliberate bracket marker. Summary bars are now
           full-height, same as every other bar — no special-casing needed. */
        .gantt_milestone.gantt-status-to_do .gantt_task_content { background: rgba(96, 165, 250, 0.7) !important; border-color: #3b82f6 !important; }
        .gantt_milestone.gantt-status-in_progress .gantt_task_content { background: #8b5cf6 !important; border-color: #7c3aed !important; }
        .gantt_milestone.gantt-status-on_hold .gantt_task_content { background: #f59e0b !important; border-color: #d97706 !important; }
        .gantt_milestone.gantt-status-completed .gantt_task_content { background: #10b981 !important; border-color: #059669 !important; }

        /* Critical path overlay — the whole bar turns red (replacing the
           status tint while highlighted, same two-tone progress-fill
           treatment as the status colors above), plus red link arrows, so
           the critical chain reads unmistakably at a glance. Higher
           specificity + later in the stylesheet than the status rules
           above, so this wins over their background/border. */
        .gantt_task_line.gantt_task_line.gantt-critical-task {
          background: rgba(220, 38, 38, 0.65) !important;
          border: 2px solid #dc2626 !important;
        }
        .gantt_task_line.gantt_task_line.gantt-critical-task .gantt_task_progress {
          background: #dc2626 !important;
          border-radius: 4px 0 0 4px !important;
        }
        .gantt_milestone.gantt-critical-task .gantt_task_content {
          background: #dc2626 !important;
          border: 2px solid #b91c1c !important;
        }
        .gantt_task_link.gantt-critical-link .gantt_line_wrapper div {
          background: #dc2626 !important;
        }
        .gantt_task_link.gantt-critical-link .gantt_link_arrow_right,
        .gantt_task_link.gantt-critical-link .gantt_link_arrow_left,
        .gantt_task_link.gantt-critical-link .gantt_link_arrow_top,
        .gantt_task_link.gantt-critical-link .gantt_link_arrow_bottom {
          border-color: transparent #dc2626;
        }

        /* Timeline (right side, where the bars live) reads as a slightly darker plane than the
           white grid on the left — a subtle visual split between the two halves. Weekend columns
           get a touch darker still, on top of that base tint. */
        .gantt_task_bg {
          background: #fbfcfd;
        }
        .gantt_task_cell.gantt-weekend-cell {
          background: #f5f8fa;
        }
        .gantt-today-line {
          position: absolute;
          top: 0;
          width: 1px;
          height: 100%;
          background: #f43f5e;
          pointer-events: none;
          z-index: 1;
        }

        .gantt-today-flag {
          position: absolute;
          top: 0;
          left: 0;
          transform: translateX(-50%);
          padding: 2px 8px;
          border-radius: 4px 4px 4px 0;
          background: #f43f5e;
          color: #fff;
          font-size: 10px;
          font-weight: 600;
          white-space: nowrap;
          pointer-events: none;
        }
        /* Grid header/row polish — lighter borders, roomier rows, a subtle
           hover highlight — matching the reference design's clean, airy
           table look instead of dhtmlx's tighter default grid chrome. */
        /* Spreadsheet-style grid (left side): solid gridlines on every cell, a grey header band,
           dark compact text, and a blue "active cell" outline while a cell is being edited. */
        .gantt_grid_scale {
          background: #f1f5f9 !important;
        }
        .gantt_grid_head_cell {
          font-size: 12px;
          font-weight: 600;
          color: #1e293b;
          background: #f1f5f9;
          border-right: 1px solid #cbd5e1 !important;
          border-bottom: 1px solid #cbd5e1 !important;
        }
        
        .gantt-day-scale-cell {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          line-height: 1.15;
        }
        .gantt-day-scale-num {
          font-size: 12px;
          font-weight: 600;
          color: #334155;
        }
        .gantt-day-scale-dow {
          font-size: 10px;
          font-weight: 500;
          color: #94a3b8;
        }
        .gantt_grid_data .gantt_row {
          border-bottom: 1px solid #e2e8f0 !important;
        }
        .gantt_grid_data .gantt_row.odd:not(.gantt-drop-target-row) {
          background: #fafbfc;
        }
        .gantt_grid_data .gantt_cell {
          border-right: 1px solid #e2e8f0 !important;
          font-size: 12.5px;
          color: #0f172a;
        }
        .gantt_grid_data .gantt_row:not(.gantt-drop-target-row):hover {
          background: #f1f5f9;
        }
        .gantt_grid_data .gantt_row.gantt_selected,
        .gantt_grid_data .gantt_row.gantt_selected .gantt_cell {
          background: transparent;
        }
        .gantt_grid_data .gantt_cell:focus-within {
          box-shadow: inset 0 0 0 2px #2563eb;
          background: #fff;
        }
        /* Click-to-edit cells (edit mode only) get a text cursor so they read as editable. */
        .gantt-editable .gantt_grid_data .gantt_cell[data-column-name='text'],
        .gantt-editable .gantt_grid_data .gantt_cell[data-column-name='durationLabel'],
        .gantt-editable .gantt_grid_data .gantt_cell[data-column-name='startLabel'],
        .gantt-editable .gantt_grid_data .gantt_cell[data-column-name='progress'] {
          cursor: pointer;
        }
        .gantt_task_row {
          border-color: #eef1f6 !important;
        }
        

        .gantt_link_control {
          --dhx-gantt-link-handle-background: #2563eb;
          --dhx-gantt-link-handle-border: #2563eb;
          --dhx-gantt-link-handle-background-hover: #1d4ed8;
          --dhx-gantt-link-handle-border-hover: #1d4ed8;
        }
        /* Hand-rolled inline task-name editor (see onTaskClick) — sized to
           fill the cell it replaces. */
        .gantt-inline-text-editor {
          width: 100%;
          height: 100%;
          padding: 0 4px;
          border: none;
          border-radius: 0;
          outline: none;
          font: inherit;
          text-align: inherit;
          background: #fff;
        }
        .gantt-inline-value-editor {
          text-align: center;
          font-size: 12px;
          min-width: 0;
        }
        .gantt-wbs-label {
          margin-right: 18px;
          color: #000;
          font-weight: 500;
        }
        .gantt-wbs-label-sub {
          font-weight: 400;
        }

        /* dhtmlx's own .gantt_tree_content wrapper (around the Task Name
           column's render() output) is shrink-to-fit, so a flex/width:100%
           child inside it can't reach the column's actual right edge — it
           only ever hugs the end of the task text. position:relative here
           gives .gantt-row-add-btn (position:absolute, see below) a fixed
           frame — the grid cell itself, which does have the column's real
           width — to pin itself against instead. No offset values are set
           on .gantt_cell, so this has zero effect on any other column's
           layout. */
        .gantt_cell {
          position: relative;
        }
        /* Always reserves the add-button's width at the end of the Task
           Name column's text, regardless of hover state, so a long task
           name's ellipsis truncation point never lands underneath it. */
        .gantt_grid_data .gantt_tree_content {
          padding-right: 22px;
        }
        /* Sized against .gantt_cell above (not .gantt_tree_content, which is
           shrink-to-fit) so the task-name tooltip fires anywhere in the
           column's real box — the WBS number, the padding after a short
           name, everywhere — not just directly over the visible text
           letters. Purely a hover/title target: no fill, no border. Explicit
           z-index:0 (lowest) so it never intercepts hover/clicks meant for
           .gantt-row-add-btn (z-index:1) or the expand/collapse arrow
           (.gantt_tree_icon, promoted to z-index:1 below) — both of which
           it geometrically overlaps, since it spans the cell's full box. */
        .gantt-task-tooltip-area {
          position: absolute;
          inset: 0;
          z-index: 0;
        }
        /* Promoted above .gantt-task-tooltip-area (see there) purely so the
           expand/collapse arrow — which dhtmlx renders to the left of this
           column's own content, inside the same cell — stays clickable
           through the tooltip overlay. position:relative with no offsets
           has zero effect on its layout/geometry, only paint/hit-test order. */
        .gantt_tree_icon {
          position: relative;
          z-index: 1;
        }

        /* Absolutely centered against .gantt_cell (position:relative, see above) rather than
           width:100% + flex-centering — the cell's own padding isn't perfectly symmetric, which
           left width:100%'s centered content a few px off from the cell's true visual center. */
        .gantt-row-menu-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 20px;
          padding: 0;
          box-sizing: border-box;
          line-height: 1;
          font-size: 15px;
          font-weight: 700;
          letter-spacing: -1px;
          border-radius: 4px;
          border: none;
          outline: none;
          background: transparent;
          color: #64748b;
          cursor: pointer;
          position: absolute;
          left: 50%;
          top: 50%;
          transform: translate(-50%, -50%);
        }
        .gantt-row-menu-btn:hover {
          background: #eff6ff;
          color: #2563eb;
        }
        .gantt-row-menu-btn:focus,
        .gantt-row-menu-btn:focus-visible {
          outline: none;
        }
        /* Mirrors gantt-row-menu-btn's look — always visible, same as the
           "..." menu, rather than only revealing itself on row hover. */
        .gantt-row-add-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          padding: 0;
          line-height: 1;
          font-size: 19px;
          font-weight: 300;
          border-radius: 4px;
          border: none;
          outline: none;
          background: #fff;
          color: #64748b;
          cursor: pointer;
          position: absolute;
          right: 4px;
          top: 50%;
          transform: translateY(-50%);
          z-index: 1;
        }
        .gantt-row-add-btn:hover {
          background: #eff6ff;
          color: #2563eb;
        }
        .gantt-row-add-btn:focus,
        .gantt-row-add-btn:focus-visible {
          outline: none;
        }

        .gantt-status-text {
          display: inline-block;
          font-size: 12px;
          font-weight: 600;
          line-height: 1.4;
          white-space: nowrap;
        }
        .gantt-status-select {
          appearance: none;
          -webkit-appearance: none;
          width: 100%;
          max-width: 100%;
          box-sizing: border-box;
          background: transparent;
          padding: 2px 0;
          border: none;
          font-size: 12px;
          font-weight: 600;
          line-height: 1.4;
          text-align: center;
          text-align-last: center;
          outline: none;
          cursor: pointer;
        }
        .gantt-status-select::-ms-expand {
          display: none;
        }
        .gantt_cell[data-column-name='status'] {
          padding-left: 4px !important;
          padding-right: 4px !important;
        }
        
        .gantt-progress-value {
          font-size: 11px;
          font-weight: 600;
          color: #475569;
        }
        .gantt-progress-input {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
          padding: 2px 0;
          -moz-appearance: textfield;
          appearance: textfield;
          font-size: 12px;
          font-weight: 500;
          text-align: center;
          border: none;
          border-radius: 0;
          background: transparent;
          color: #0f172a;
          cursor: pointer;
        }
        /* No spin arrows — they ate most of the narrow column and hid the number. */
        .gantt-progress-input::-webkit-outer-spin-button,
        .gantt-progress-input::-webkit-inner-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input[type="number"].gantt-inline-value-editor {
          -moz-appearance: textfield;
          appearance: textfield;
          padding: 0;
        }
        input[type="number"].gantt-inline-value-editor::-webkit-outer-spin-button,
        input[type="number"].gantt-inline-value-editor::-webkit-inner-spin-button {
          -webkit-appearance: none;
          margin: 0;
        }
        input[type="date"].gantt-inline-value-editor {
          padding: 0;
          font-size: 11.5px;
        }
        input[type="date"].gantt-inline-value-editor::-webkit-calendar-picker-indicator {
          margin: 0;
          padding: 0;
          width: 12px;
        }
        .gantt_cell[data-column-name='startLabel'],
        .gantt_cell[data-column-name='endLabel'],
        .gantt_cell[data-column-name='durationLabel'],
        .gantt_cell[data-column-name='progress'] {
          padding-left: 4px !important;
          padding-right: 4px !important;
        }
        .gantt-progress-input:disabled {
          color: #94a3b8;
          cursor: not-allowed;
        }
        .gantt-progress-input:focus {
          outline: none;
        }
        .gantt-progress-value {
          color: #0f172a !important;
        }
        .gantt-select-checkbox {
          width: 14px;
          height: 14px;
          accent-color: #1e3a8a;
          cursor: pointer;
        }

        .gantt-columns-menu-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          padding: 0;
          line-height: 1;
          font-size: 18px;
          font-weight: 300;
          border-radius: 4px;
          border: none;
          outline: none;
          background: transparent;
          color: #64748b;
          cursor: pointer;
        }
        .gantt-columns-menu-btn:hover {
          background: #eff6ff;
          color: #2563eb;
        }
        .gantt-columns-menu-btn:focus,
        .gantt-columns-menu-btn:focus-visible {
          outline: none;
        }
        
        .gantt-row-menu {
          position: fixed;
          z-index: 1000;
          display: flex;
          flex-direction: column;
          min-width: 140px;
          padding: 4px;
          background: #fff;
          border: 1px solid #e2e8f0;
          border-radius: 6px;
          box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
        }
        .gantt-row-menu-item {
          display: block;
          width: 100%;
          padding: 6px 10px;
          text-align: left;
          font-size: 12.5px;
          font-weight: 500;
          color: #334155;
          background: transparent;
          border: none;
          border-radius: 4px;
          cursor: pointer;
        }
        .gantt-row-menu-item:hover {
          background: #f1f5f9;
        }
        .gantt-row-menu-item-danger {
          color: #dc2626;
        }
        .gantt-row-menu-item-danger:hover {
          background: #fef2f2;
        }
          
        .gantt_tree_indent {
          width: 10px !important;
        }
        .gantt_tree_icon.gantt_open,
        .gantt_tree_icon.gantt_close,
        .gantt_tree_icon.gantt_blank {
          width: 18px !important;
        }
        /* Row drag-to-reorder (order_branch, edit mode only) — pointer cursor
           over a row's grid cells to hint it's draggable. */
        .gantt-editable .gantt_grid_data .gantt_row:hover {
          cursor: pointer;
        }
        /* Applied to whichever row is currently under the pointer while
           dragging another row over it (see onRowDragStart/handleDragMouseMove)
           — shows where the dragged task will land if dropped now. */
        .gantt-drop-target-row {
          background: #e2e8f0 !important;
        }
        
        .gantt_drag_marker {
          background: #ffffff !important;
          border-radius: 6px !important;
          box-shadow: 0 16px 28px -8px rgba(15, 23, 42, 0.28), 0 4px 10px -2px rgba(15, 23, 42, 0.16) !important;
          transform: scale(1.02) rotate(-0.6deg);
          transition: transform 0.12s ease-out, box-shadow 0.12s ease-out;
        }
        /* The row's original spot fades while its ghost is being dragged,
           reinforcing that it has been "lifted" out of the list. */
        .gantt_row[aria-grabbed="true"] {
          opacity: 0.35;
        }

        .gantt_task_line.gantt-dragging-bar {
          box-shadow: 0 14px 24px -6px rgba(15, 23, 42, 0.35), 0 4px 10px -2px rgba(15, 23, 42, 0.2) !important;
          transform: scale(1.04);
          z-index: 50;
          transition: transform 0.12s ease-out, box-shadow 0.12s ease-out;
        }
      `}</style>
      <div
        ref={containerRef}
        className={editable ? "gantt-editable" : undefined}
        style={{ width: "100%", height: "100%" }}
      />
    </>
  );
};

export default GanttChartView;
