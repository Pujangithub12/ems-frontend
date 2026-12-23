import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Upload, AlertCircle, CloudUpload, Check, ChevronDown, Download, FileSpreadsheet, FileText, Loader2, X } from "lucide-react";
import * as XLSX from "xlsx";

import { ScheduleRow, ScheduleStatus, STATUS_META } from "../../schema/schedule.types";
import { dtoToRows, rowsToDto } from "../../api/schedule.api";
import { useScheduleQuery, useSaveScheduleMutation } from "../../hooks/useSchedule";
import {
  ScheduleLinkType,
  LINK_TYPE_LABELS,
  parsePredecessorList,
  formatPredecessorList,
} from "../../utils/predecessorTokens";
import { computeCriticalPath } from "../../utils/criticalPath";
import GanttPlanner from "../../gantt/GanttPlanner";
import { scheduleToMsProjectXml } from "../../gantt/msProjectXml";
import { useProject } from "../../hooks/useProjects";
import { downloadBlob } from "../../../../lib/download";
import {
  type Dep,
  type PTask,
  autoSchedule,
  childrenMap,
  createsCycle,
  descendants,
  flatten,
  fmtDate,
  isMilestone,
  rollup,
} from "../../gantt/planner";
import { addTaskToRows, applyChanges, nextRowId, normalizeStatus, rowsToTasks, tasksToRows } from "../../gantt/adapter";
import { getErrorMessage } from "../../../../lib/errors";
import ConfirmationModal from "../../../../components/ConfirmationModal";
import { useAuth } from "../../../../context/AuthProvider";

/**
 * ProjectScheduleTab
 * ------------------
 * The project schedule as a Gantt planner (see gantt/GanttPlanner.tsx): a spreadsheet-style task
 * grid on the left and an interactive timeline on the right, with groups / sub-tasks, milestones,
 * dependencies (FS/SS/FF/SF + lag), auto-scheduling, critical path and a saved baseline.
 *
 * `scheduleRows` is the single source of truth (the shape the backend stores); the planner works on
 * tasks converted from it (gantt/adapter.ts) and every change it makes is folded back into the rows.
 * There is no Save button: each committed edit is saved automatically (full replace,
 * PUT /api/projects/:projectId/schedule). Excel upload adds rows; Excel export writes the same format.
 */

// ---- Types -----------------------------------------------------------

interface RawRow {
  [key: string]: unknown;
}

/** Row with headers normalized to fixed, camelCase keys regardless of the
 * original casing/spacing used in the uploaded sheet. Also the shape
 * `ScheduleRow` (from the modal / backend) structurally satisfies. */
interface NormalizedRow {
  id?: string | number;
  taskName?: string;
  duration?: number | string;
  startDate?: string | number | Date;
  parentId?: string | number;
  predecessorId?: string | number;
  progress?: number | string;
  status?: string;
  /** Outline number ("1", "1.2", "1.2.3") — the "#" column of our own export, or a WBS /
   * outline-number column from other tools. Used to rebuild subtasks when a sheet has no
   * Parent ID column. */
  wbs?: string | number;
  baselineStart?: string | number | Date;
  baselineEnd?: string | number | Date;
  notes?: string;
}

interface ProjectScheduleTabProps {
  /** Which project's schedule to load/save. */
  projectId: string;
  /** Called after a successful save so the project header can refresh. */
  onScheduleUpdate?: () => void;
}

type StatusFilter = "all" | ScheduleStatus;

// ---- Excel import helpers ----------------------------------------------------

/** Maps a normalized (trimmed, lowercased, single-spaced) header string to
 * the canonical field it represents. Add synonyms here if needed. */
const HEADER_ALIASES: Record<string, keyof NormalizedRow> = {
  id: "id",
  "task id": "id",
  "task name": "taskName",
  name: "taskName",
  task: "taskName",
  duration: "duration",
  "start date": "startDate",
  start: "startDate",
  "parent id": "parentId",
  parent: "parentId",
  "predecessor id": "predecessorId",
  predecessor: "predecessorId",
  "predecessor ids": "predecessorId",
  predecessors: "predecessorId",
  progress: "progress",
  "% complete": "progress",
  "percent complete": "progress",
  "% done": "progress",
  complete: "progress",
  status: "status",
  "baseline start": "baselineStart",
  "baseline finish": "baselineEnd",
  "baseline end": "baselineEnd",
  notes: "notes",
  "#": "wbs",
  wbs: "wbs",
  "wbs code": "wbs",
  "outline number": "wbs",
  "outline no": "wbs",
  "s.n.": "wbs",
  "s.n": "wbs",
  "sn": "wbs",
};

const REQUIRED_CANONICAL_COLUMNS: (keyof NormalizedRow)[] = ["taskName"];
const REQUIRED_COLUMN_LABELS: Record<string, string> = {
  id: "ID",
  taskName: "Task Name",
};


// ---- Helpers -------------------------------------------------------------

function normalizeKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Re-key a raw SheetJS row onto our fixed canonical field names, matching
 * headers case-insensitively via HEADER_ALIASES. Unrecognized columns are
 * dropped (they aren't used by the Gantt builder). */
function normalizeRow(row: RawRow): NormalizedRow {
  const out: NormalizedRow = {};
  Object.keys(row).forEach((rawKey) => {
    const canonical = HEADER_ALIASES[normalizeKey(rawKey)];
    if (canonical && row[rawKey] !== undefined && row[rawKey] !== "") {
      (out as Record<string, unknown>)[canonical] = row[rawKey];
    }
  });
  return out;
}

/** Coerce whatever SheetJS gives us (Date, Excel serial, or string) into a Date. */
function coerceDate(value: unknown): Date | null {
  if (value == null || value === "") return null;
  if (value instanceof Date && !isNaN(value.getTime())) {
    // Excel date cells can come back a few seconds/minutes off midnight (time-zone rounding in
    // the file format), sometimes landing on the evening before — snap to the nearest day.
    const d = new Date(value.getTime() + 12 * 60 * 60 * 1000);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  if (typeof value === "number") {
    const parsed = XLSX.SSF?.parse_date_code ? XLSX.SSF.parse_date_code(value) : null;
    if (parsed) return new Date(parsed.y, parsed.m - 1, parsed.d);
  }
  const text = String(value).trim();
  // "YYYY-MM-DD" as a local date (new Date() would read it as UTC midnight).
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const d = new Date(text);
  if (isNaN(d.getTime())) return null;
  // A date written without a year (e.g. "21 Jan", from older exports) is read by the browser as
  // 2001 — use the current year instead.
  if (!/\d{4}/.test(text)) d.setFullYear(new Date().getFullYear());
  return d;
}

function formatDateInput(date: Date | null): string {
  if (!date) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** "3", 3, "3 days", "1 day" -> "3"/"1"; "—"/"-" (how milestones were exported) -> "0". */
function normalizeDuration(value: unknown): string {
  if (value == null || value === "") return "";
  if (typeof value === "number") return String(value);
  const text = String(value).trim();
  if (/^[—–-]$/.test(text)) return "0";
  const m = /^(\d+(?:\.\d+)?)/.exec(text);
  return m ? m[1] : "";
}

function normalizedRowsToScheduleRows(rows: NormalizedRow[]): ScheduleRow[] {
  const out: ScheduleRow[] = rows.map((row) => ({
    id: row.id != null ? String(row.id).trim() : "",
    taskName: row.taskName != null ? String(row.taskName).trim() : "",
    duration: normalizeDuration(row.duration),
    startDate: formatDateInput(coerceDate(row.startDate)),
    parentId: row.parentId != null ? String(row.parentId).trim() : "",
    predecessorId: row.predecessorId != null ? String(row.predecessorId).trim() : "",
    progress: row.progress != null && row.progress !== "" ? String(row.progress) : "",
    status: normalizeStatus(row.status),
    baselineStart: formatDateInput(coerceDate(row.baselineStart)),
    baselineEnd: formatDateInput(coerceDate(row.baselineEnd)),
    notes: row.notes != null ? String(row.notes).trim() : "",
  }));

  // No Parent IDs in the sheet: rebuild subtasks from outline numbers instead — the "#"/WBS
  // column, or the ID column itself when it's numbered "1", "1.1", "1.2". "1.2" is a subtask of
  // "1", "1.2.3" of "1.2", and so on.
  if (out.some((r) => r.parentId)) return out;
  const codes = rows.map((row, i) => {
    const raw = row.wbs ?? out[i].id;
    const code = raw != null ? String(raw).trim() : "";
    return /^\d+(\.\d+)*$/.test(code) ? code : "";
  });
  if (!codes.some((c) => c.includes("."))) return out;
  const idByCode = new Map<string, string>();
  out.forEach((r, i) => {
    if (!codes[i]) return;
    if (!r.id) r.id = codes[i];
    if (!idByCode.has(codes[i])) idByCode.set(codes[i], r.id);
  });
  out.forEach((r, i) => {
    const code = codes[i];
    if (!code.includes(".")) return;
    const parentId = idByCode.get(code.slice(0, code.lastIndexOf(".")));
    if (parentId && parentId !== r.id) r.parentId = parentId;
  });
  return out;
}

/** Prepares uploaded rows to be ADDED to an existing schedule: every imported row gets a fresh
 * id that can't clash with the rows already there (sheets usually number from "1" too), and the
 * sheet's own Parent ID / Predecessor ID references are moved over to those new ids. References
 * to ids that aren't in the sheet are dropped, so an imported task never gets attached to an
 * unrelated existing one. */
function appendImportedRows(existing: ScheduleRow[], imported: ScheduleRow[]): ScheduleRow[] {
  const used = new Set(existing.map((r) => r.id));
  let next = existing.reduce((max, r) => (/^\d+$/.test(r.id) ? Math.max(max, Number(r.id)) : max), 0) + 1;
  const freshId = () => {
    while (used.has(String(next))) next++;
    const id = String(next++);
    used.add(id);
    return id;
  };

  const idMap = new Map<string, string>();
  const withIds = imported.map((row) => {
    const id = freshId();
    const original = row.id.trim();
    if (original && !idMap.has(original)) idMap.set(original, id);
    return { row, id };
  });

  const added = withIds.map(({ row, id }) => {
    const parentId = idMap.get(row.parentId.trim()) ?? "";
    const predecessors = parsePredecessorList(row.predecessorId)
      .filter((t) => idMap.has(t.id))
      .map((t) => ({ ...t, id: idMap.get(t.id)! }));
    return { ...row, id, parentId, predecessorId: formatPredecessorList(predecessors) };
  });
  return [...existing, ...added];
}

function dedupeRowIds(rows: ScheduleRow[]): ScheduleRow[] {
  const used = new Set<string>();
  return rows.filter((row) => {
    const id = row.id.trim();
    if (!id) return true;
    if (used.has(id)) return false;
    used.add(id);
    return true;
  });
}


/** Shared initial value for both the rows state and "last saved" ref, so an untouched,
 * not-yet-loaded schedule never looks like an unsaved edit to the auto-save effect. */
const NO_ROWS: ScheduleRow[] = [];

// ---- Component -------------------------------------------------------------

const ProjectScheduleTab: React.FC<ProjectScheduleTabProps> = ({ projectId, onScheduleUpdate }) => {
  const { user } = useAuth();
  // Admin/super_admin/finance can edit the schedule; everyone else sees it read-only.
  const canEditSchedule = user?.role === "admin" || user?.role === "super_admin" || user?.role === "finance";

  const [scheduleRows, setScheduleRows] = useState<ScheduleRow[]>(NO_ROWS);
  // Auto-save bookkeeping: rowsRef always mirrors the latest rows; savedRowsRef is the rows array
  // last known to match the server. Any committed edit produces a new array, so
  // `rowsRef.current !== savedRowsRef.current` means "there is something to save".
  const rowsRef = useRef(scheduleRows);
  rowsRef.current = scheduleRows;
  const savedRowsRef = useRef<ScheduleRow[]>(NO_ROWS);
  // Ids handed out to new tasks that may not have reached the rows state yet (several can be
  // created back to back, e.g. pasting a list from Excel).
  const issuedIdsRef = useRef<Set<string>>(new Set());

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [showUploadDrawer, setShowUploadDrawer] = useState(false);
  useEffect(() => {
    if (!showUploadDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowUploadDrawer(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showUploadDrawer]);

  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[]>([]);
  const [deletingTask, setDeletingTask] = useState(false);
  const [details, setDetails] = useState<PTask | null>(null);

  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [backendError, setBackendError] = useState<string | null>(null);

  const scheduleQuery = useScheduleQuery(projectId);
  const loadingInitial = scheduleQuery.isLoading;
  const saveScheduleMutation = useSaveScheduleMutation(projectId);

  useEffect(() => {
    if (!scheduleQuery.data) return;
    // Never clobber local edits that haven't been saved yet with a server copy.
    if (rowsRef.current !== savedRowsRef.current) return;
    const rows = dtoToRows(scheduleQuery.data);
    savedRowsRef.current = rows;
    setScheduleRows(rows);
  }, [scheduleQuery.data]);

  useEffect(() => {
    if (scheduleQuery.isError) {
      setBackendError(
        scheduleQuery.error instanceof Error ? scheduleQuery.error.message : "Failed to load saved schedule.",
      );
    }
  }, [scheduleQuery.isError, scheduleQuery.error]);

  // ---- Planner data -----------------------------------------------------------
  const tasks = useMemo(() => rowsToTasks(scheduleRows), [scheduleRows]);

  const keep = useMemo(
    () => (statusFilter === "all" ? undefined : (t: PTask) => t.status === statusFilter),
    [statusFilter],
  );

  const computeCritical = useCallback(
    (ts: PTask[]) => computeCriticalPath(tasksToRows(ts, rowsRef.current)).criticalTaskIds,
    [],
  );

  /** Every planner change lands here: folded into the rows, then auto-saved. */
  const handlePlannerSave = useCallback(async (changes: Record<string, Partial<PTask>>) => {
    setScheduleRows((rows) => applyChanges(rows, changes));
  }, []);

  const handlePlannerCreate = useCallback(async (data: Partial<PTask>): Promise<PTask> => {
    const id = nextRowId(rowsRef.current, issuedIdsRef.current);
    issuedIdsRef.current.add(id);
    const task: PTask = {
      id,
      name: data.name ?? "New task",
      kind: data.kind ?? "task",
      status: data.status ?? "to_do",
      startDate: data.startDate ?? "",
      endDate: data.endDate ?? data.startDate ?? "",
      progress: data.progress ?? 0,
      parentId: data.parentId ?? "",
      order: data.order ?? 1e6,
      dependencies: data.dependencies ?? [],
      createdAt: `~${Date.now()}`,
    };
    setScheduleRows((rows) => addTaskToRows(rows, task));
    return task;
  }, []);

  // ---- Saving -----------------------------------------------------------------
  const persistSchedule = useCallback(
    async (rows: ScheduleRow[], { replaceLocal = false }: { replaceLocal?: boolean } = {}) => {
      if (!projectId) {
        setBackendError("No project selected — cannot save the schedule.");
        setSaveStatus("error");
        throw new Error("No project selected.");
      }
      setSaveStatus("saving");
      setBackendError(null);
      try {
        const saved = await saveScheduleMutation.mutateAsync(rowsToDto(dedupeRowIds(rows)));
        if (replaceLocal || rowsRef.current === rows) {
          const next = dtoToRows(saved);
          savedRowsRef.current = next;
          rowsRef.current = next;
          setScheduleRows(next);
        } else {
          // Edited again while this save was in flight — keep the newer local rows; the
          // auto-save loop below picks them up next.
          savedRowsRef.current = rows;
        }
        setSaveStatus("saved");
        setTimeout(() => setSaveStatus((s) => (s === "saved" ? "idle" : s)), 2500);
        onScheduleUpdate?.();
      } catch (err) {
        const message = getErrorMessage(err, "Failed to save the schedule.");
        setBackendError(message);
        setSaveStatus("error");
        throw new Error(message);
      }
    },
    [projectId, saveScheduleMutation, onScheduleUpdate],
  );

  // There is no Save button: every edit is committed to scheduleRows only when the user leaves a
  // cell / finishes a drag, and each such commit is saved shortly after. Saves run one at a time;
  // edits made while one is in flight are picked up by the loop when it finishes.
  const savingRef = useRef(false);
  const flushSave = useCallback(async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      while (rowsRef.current !== savedRowsRef.current) {
        await persistSchedule(rowsRef.current);
      }
    } catch {
      // persistSchedule already surfaced the error; the next edit retries.
    } finally {
      savingRef.current = false;
    }
  }, [persistSchedule]);
  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;

  useEffect(() => {
    // Only once the saved schedule has loaded — saving before that would full-replace the
    // project's schedule with an empty/partial one.
    if (!canEditSchedule || !scheduleQuery.isSuccess) return;
    if (scheduleRows === savedRowsRef.current) return;
    const timer = setTimeout(() => void flushSaveRef.current(), 300);
    return () => clearTimeout(timer);
  }, [scheduleRows, canEditSchedule, scheduleQuery.isSuccess]);

  // Leaving the tab within that short delay still saves the last edit.
  useEffect(
    () => () => {
      if (rowsRef.current !== savedRowsRef.current) void flushSaveRef.current();
    },
    [],
  );

  // ---- Deleting ---------------------------------------------------------------
  // The rows left after removing `ids`, with any dependency that pointed at a removed row dropped too.
  const withoutRows = (rows: ScheduleRow[], ids: Set<string>): ScheduleRow[] =>
    rows
      .filter((row) => !ids.has(row.id))
      .map((row) => {
        const kept = parsePredecessorList(row.predecessorId).filter((token) => !ids.has(token.id));
        const predecessorId = formatPredecessorList(kept);
        return predecessorId === row.predecessorId ? row : { ...row, predecessorId };
      });

  // Every task that will go: the chosen ones plus everything under them.
  const pendingDeleteAll = useMemo(() => {
    const ids = new Set<string>();
    pendingDeleteIds.forEach((id) => {
      ids.add(id);
      descendants(tasks, id).forEach((t) => ids.add(t.id));
    });
    return ids;
  }, [pendingDeleteIds, tasks]);

  // Deletes the chosen tasks and everything under them, and saves straight away.
  const confirmDeleteTask = useCallback(async () => {
    if (!pendingDeleteAll.size) return;
    setDeletingTask(true);
    setBackendError(null);
    try {
      await persistSchedule(withoutRows(rowsRef.current, pendingDeleteAll), { replaceLocal: true });
      setPendingDeleteIds([]);
    } catch (err) {
      setBackendError(getErrorMessage(err, "Failed to delete task."));
    } finally {
      setDeletingTask(false);
    }
  }, [pendingDeleteAll, persistSchedule]);

  const pendingDeleteTask = pendingDeleteIds.length === 1 ? tasks.find((t) => t.id === pendingDeleteIds[0]) : undefined;
  const pendingDeleteBelow = pendingDeleteAll.size - pendingDeleteIds.length;
  const deleteMessage =
    pendingDeleteIds.length === 1
      ? pendingDeleteBelow > 0
        ? `Delete "${pendingDeleteTask?.name ?? "this task"}" and its ${pendingDeleteBelow} sub-task${pendingDeleteBelow > 1 ? "s" : ""}? This cannot be undone.`
        : `Delete "${pendingDeleteTask?.name ?? "this task"}"? This cannot be undone.`
      : `Delete ${pendingDeleteAll.size} tasks${
          pendingDeleteBelow > 0 ? ` (the ${pendingDeleteIds.length} selected and ${pendingDeleteBelow} sub-task${pendingDeleteBelow > 1 ? "s" : ""} under them)` : ""
        }? This cannot be undone.`;

  // ---- Excel ------------------------------------------------------------------
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadError(null);
    setFileName(file.name);

    const reader = new FileReader();

    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        // cellDates:true converts Excel serial numbers into real JS Date objects.
        const workbook = XLSX.read(data, { type: "array", cellDates: true });

        if (workbook.SheetNames.length === 0) {
          setUploadError("The uploaded file has no sheets.");
          return;
        }

        // Pick the sheet whose headers best match our expected schema,
        // instead of always assuming the data lives on the first sheet.
        let bestJsonData: RawRow[] = [];
        let bestScore = -1;
        let bestHeaders: string[] = [];

        workbook.SheetNames.forEach((sheetName) => {
          const rows = XLSX.utils.sheet_to_json<RawRow>(workbook.Sheets[sheetName], { defval: "" });
          if (rows.length === 0) return;
          const headers = new Set<string>();
          rows.forEach((row) => Object.keys(row).forEach((k) => headers.add(k)));
          const canonical = new Set<keyof NormalizedRow>();
          headers.forEach((k) => {
            const c = HEADER_ALIASES[normalizeKey(k)];
            if (c) canonical.add(c);
          });
          if (bestJsonData.length === 0) {
            bestJsonData = rows;
            bestHeaders = Array.from(headers);
          }
          const hasRequired = REQUIRED_CANONICAL_COLUMNS.every((c) => canonical.has(c));
          const score = hasRequired ? canonical.size : -1;
          if (score > bestScore) {
            bestScore = score;
            bestJsonData = rows;
            bestHeaders = Array.from(headers);
          }
        });

        if (bestJsonData.length === 0) {
          setUploadError("The uploaded file has no data rows.");
          return;
        }

        const resolvedCanonical = new Set<keyof NormalizedRow>();
        bestHeaders.forEach((k) => {
          const canonical = HEADER_ALIASES[normalizeKey(k)];
          if (canonical) resolvedCanonical.add(canonical);
        });

        const missingCols = REQUIRED_CANONICAL_COLUMNS.filter((c) => !resolvedCanonical.has(c));
        if (missingCols.length > 0) {
          setUploadError(
            `Missing required column(s): ${missingCols.map((c) => REQUIRED_COLUMN_LABELS[c]).join(", ")}. Found columns: ${bestHeaders.join(", ")}`,
          );
          return;
        }

        const normalized = bestJsonData.map(normalizeRow);
        // Added below the existing schedule, never replacing it — see appendImportedRows.
        const imported = normalizedRowsToScheduleRows(normalized);
        setScheduleRows((rows) => appendImportedRows(rows, imported));
        setShowUploadDrawer(false);
      } catch (err) {
        console.error("Error parsing Excel file:", err);
        setUploadError("Failed to parse the file. Please make sure it's a valid .xlsx/.csv with the expected columns.");
      }
    };

    reader.onerror = () => setUploadError("Could not read the selected file.");

    reader.readAsArrayBuffer(file);
  };

  // Exports in the same format the importer reads, so a sheet exported from one project can be
  // uploaded into another unchanged: real date cells, numeric Duration/Progress, and the
  // ID / Parent ID / Predecessor ID columns that carry the hierarchy and dependencies.
  const handleExport = () => {
    const rowById = new Map(scheduleRows.map((r) => [r.id, r]));
    const sheetRows = flatten(rollup(tasks)).map(({ task: t, wbs }) => {
      const row = rowById.get(t.id);
      const duration = row && row.duration !== "" ? Number(row.duration) : NaN;
      return {
        ID: t.id,
        "#": wbs,
        "Task Name": t.name,
        Duration: Number.isNaN(duration) ? "" : duration,
        "Start Date": row?.startDate ? coerceDate(row.startDate) ?? "" : "",
        "End Date": t.endDate ? coerceDate(t.endDate) ?? "" : "",
        Progress: Math.round(t.progress),
        Status: STATUS_META[t.status].label,
        "Parent ID": row?.parentId ?? "",
        "Predecessor ID": row?.predecessorId ?? "",
        "Baseline Start": t.baselineStart ? coerceDate(t.baselineStart) ?? "" : "",
        "Baseline Finish": t.baselineEnd ? coerceDate(t.baselineEnd) ?? "" : "",
        Notes: t.notes ?? "",
      };
    });
    const worksheet = XLSX.utils.json_to_sheet(sheetRows, { cellDates: true, dateNF: "yyyy-mm-dd" });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Schedule");
    XLSX.writeFile(workbook, `schedule-${projectId}.xlsx`);
  };

  // Microsoft Project XML (opens in Project via File → Open; see gantt/msProjectXml.ts for how dates map).
  const projectName = useProject(projectId).data?.name || `Project ${projectId}`;
  const handleExportMsProject = () => {
    const xml = scheduleToMsProjectXml(tasks, projectName);
    const safeName = projectName.replace(/[\\/:*?"<>|]+/g, "-").trim() || `project-${projectId}`;
    downloadBlob(new Blob([xml], { type: "application/xml" }), `${safeName} - schedule.xml`);
  };

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!exportMenuOpen) return;
    const close = (e: MouseEvent) => {
      if (!exportMenuRef.current?.contains(e.target as Node)) setExportMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [exportMenuOpen]);

  // ---- Toolbar extras (placed inside the planner's own toolbar) -----------------
  const toolbarExtra = (
    <div className="gp-group">
      <select
        className="gp-select"
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
        aria-label="Filter by status"
      >
        <option value="all">All statuses</option>
        {(Object.keys(STATUS_META) as ScheduleStatus[]).map((key) => (
          <option key={key} value={key}>
            {STATUS_META[key].label}
          </option>
        ))}
      </select>
      {canEditSchedule && (
        <button className="btn small ghost" onClick={() => setShowUploadDrawer(true)}>
          <Upload className="w-3.5 h-3.5" /> Upload Excel
        </button>
      )}
      <div className="relative" ref={exportMenuRef}>
        <button className="btn small ghost" onClick={() => setExportMenuOpen((o) => !o)} aria-haspopup="menu" aria-expanded={exportMenuOpen}>
          <Download className="w-3.5 h-3.5" /> Export <ChevronDown className="w-3 h-3" />
        </button>
        {exportMenuOpen && (
          <div role="menu" className="absolute right-0 z-50 mt-1 overflow-hidden bg-white border rounded-lg shadow-lg w-60 border-slate-200">
            <button
              role="menuitem"
              onClick={() => {
                setExportMenuOpen(false);
                handleExport();
              }}
              className="flex items-start w-full gap-2.5 px-3 py-2 text-left hover:bg-slate-50"
            >
              <FileSpreadsheet className="w-4 h-4 mt-0.5 text-emerald-700 shrink-0" />
              <span>
                <span className="block text-[12.5px] text-slate-800">Excel (.xlsx)</span>
                <span className="block text-[11px] text-slate-500">Can be uploaded back into EMS</span>
              </span>
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setExportMenuOpen(false);
                handleExportMsProject();
              }}
              className="flex items-start w-full gap-2.5 px-3 py-2 text-left hover:bg-slate-50"
            >
              <FileText className="w-4 h-4 mt-0.5 text-blue-800 shrink-0" />
              <span>
                <span className="block text-[12.5px] text-slate-800">Microsoft Project (.xml)</span>
                <span className="block text-[11px] text-slate-500">Open in Project, then save as .mpp</span>
              </span>
            </button>
          </div>
        )}
      </div>
      {fileName && <span className="gp-save-state" title={fileName}>{fileName.length > 24 ? `${fileName.slice(0, 22)}…` : fileName}</span>}
      {canEditSchedule && saveStatus !== "idle" && (
        <span className={`gp-save-state ${saveStatus === "error" ? "err" : ""}`}>
          {saveStatus === "saving" ? (
            <>
              <CloudUpload className="inline w-3 h-3 animate-pulse" /> Saving…
            </>
          ) : saveStatus === "saved" ? (
            <>
              <Check className="inline w-3 h-3" /> Saved
            </>
          ) : (
            <>
              <AlertCircle className="inline w-3 h-3" /> Not saved
            </>
          )}
        </span>
      )}
    </div>
  );

  return (
    // -mb-6 cancels the page's bottom padding so the planner can reach the bottom of the window.
    <div className="-mt-3 -mb-6 space-y-3">
      {backendError && (
        <div className="flex gap-2 items-start p-3 text-xs text-rose-700 bg-rose-50 rounded border border-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{backendError}</span>
        </div>
      )}

      {loadingInitial && scheduleRows.length === 0 ? (
        <div className="flex items-center gap-2 py-10 justify-center text-slate-400 text-[12px]">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading schedule…
        </div>
      ) : (
        <GanttPlanner
          tasks={tasks}
          keep={keep}
          onSave={handlePlannerSave}
          onCreate={handlePlannerCreate}
          onDelete={(list) => canEditSchedule && list.length > 0 && setPendingDeleteIds(list.map((t) => t.id))}
          onOpen={(t) => setDetails(tasks.find((x) => x.id === t.id) ?? t)}
          computeCritical={computeCritical}
          readOnly={!canEditSchedule}
          toolbarExtra={toolbarExtra}
        />
      )}

      <ConfirmationModal
        isOpen={pendingDeleteIds.length > 0}
        onClose={() => setPendingDeleteIds([])}
        onConfirm={confirmDeleteTask}
        isLoading={deletingTask}
        title={pendingDeleteIds.length > 1 ? "Delete Tasks" : "Delete Task"}
        message={deleteMessage}
      />

      {details && (
        <TaskDetailsModal
          task={details}
          tasks={tasks}
          readOnly={!canEditSchedule}
          onClose={() => setDetails(null)}
          onSave={(patch) => {
            void handlePlannerSave(autoSchedule(tasks, { [details.id]: patch }));
            setDetails(null);
          }}
        />
      )}

      {showUploadDrawer && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 backdrop-blur-sm bg-slate-900/50"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowUploadDrawer(false);
          }}
        >
          <div className="flex flex-col w-full max-w-lg max-h-[90vh] overflow-hidden bg-white border rounded-xl shadow-2xl border-slate-200/70">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50/60">
              <div>
                <h3 className="font-semibold text-[15px] text-slate-900">Upload Excel Sheet</h3>
                <p className="text-[12px] text-slate-500">Add tasks to this project's schedule from a spreadsheet</p>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadDrawer(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
        <div className="p-5 overflow-y-auto">
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              handleFileUpload(e);
              // Lets the same file be picked again later.
              e.target.value = "";
            }}
            className="hidden"
            id="excel-upload-drawer"
          />
          <label
            htmlFor="excel-upload-drawer"
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-900 text-white rounded text-[12px] font-medium hover:bg-blue-800 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Upload Excel Sheet
          </label>

          {uploadError && (
            <div className="flex gap-2 items-start p-3 mt-3 text-xs text-left text-rose-700 bg-rose-50 rounded border border-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          <div className="mt-5 text-xs text-left text-slate-500">
            <p className="mb-2 font-semibold text-slate-700">Schedule Format:</p>
            <p>Whether uploading a sheet or typing it in, these are the fields (any header casing works in Excel):</p>
            <ul className="pl-5 mt-2 space-y-1 list-disc">
              <li><strong>ID</strong> (optional) — unique task identifier, e.g. "1", "1.1". Needed for Parent ID / Predecessor ID references.</li>
              <li><strong>Task Name</strong> — task label (required)</li>
              <li><strong>Duration</strong> — length in days (0 marks a milestone)</li>
              <li><strong>Start Date</strong> — date the task begins</li>
              <li><strong>Progress</strong> (optional) — percent complete, 0-100</li>
              <li><strong>Status</strong> (optional) — To Do, In Progress, On Hold, or Completed; defaults to To Do. Drives the bar's color.</li>
              <li><strong>Parent ID</strong> (optional) — ID of the owning summary task</li>
              <li>
                <strong>Predecessor ID</strong> (optional) — comma-separated IDs this task depends on. Add a
                relationship type and/or lag right after the id, MS-Project style: a bare id (e.g. "3") means
                Finish-to-Start with no lag; "5FS+2" = Finish-to-Start, 2 days after; "7SS-1" = Start-to-Start,
                1 day lead. Types: FS, SS, FF, SF.
              </li>
            </ul>
            <p className="mt-2 text-slate-400">
              Rows with no Start Date / Duration, referenced by at least one other row's Parent ID, become summary bars.
            </p>
            <p className="mt-2 text-slate-400">
              Dragging a task's bar, or adding/editing a dependency, auto-schedules every task downstream of it
              according to the dependency type and lag — duration always stays fixed; only the start date shifts.
            </p>
            <p className="mt-2 text-slate-400">
              Uploading a sheet adds its rows as new tasks below your existing schedule — nothing already in the
              schedule is changed or removed.
            </p>
          </div>
        </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ---- Task details popup ------------------------------------------------------

const inputCls =
  "w-full px-2.5 py-1.5 text-[13px] border rounded-md outline-none border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50";

/** All of a task's details in one form (opened with "Details" or by double-clicking a bar). */
const TaskDetailsModal: React.FC<{
  task: PTask;
  tasks: PTask[];
  readOnly: boolean;
  onClose: () => void;
  onSave: (patch: Partial<PTask>) => void;
}> = ({ task, tasks, readOnly, onClose, onSave }) => {
  const kids = useMemo(() => childrenMap(tasks), [tasks]);
  const isGroup = (id: string) => (kids.get(id) ?? []).length > 0;
  const group = isGroup(task.id);
  const blocked = useMemo(
    () => new Set([task.id, ...descendants(tasks, task.id).map((d) => d.id)]),
    [tasks, task.id],
  );

  const [name, setName] = useState(task.name);
  const [kind, setKind] = useState<PTask["kind"]>(task.kind);
  const [parentId, setParentId] = useState(task.parentId);
  const [startDate, setStartDate] = useState(task.startDate);
  const [endDate, setEndDate] = useState(task.endDate);
  const [progress, setProgress] = useState(String(Math.round(task.progress)));
  const [status, setStatus] = useState<ScheduleStatus>(task.status);
  const [deps, setDeps] = useState<Dep[]>(task.dependencies ?? []);
  const [notes, setNotes] = useState(task.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const parentOptions = tasks.filter((t) => !blocked.has(t.id) && !isMilestone(t));
  const predOptions = tasks
    .filter((t) => !blocked.has(t.id) && !isGroup(t.id) && !createsCycle(tasks, t.id, task.id))
    .sort((a, b) => (a.startDate || "").localeCompare(b.startDate || ""));

  const toggleDep = (id: string) =>
    setDeps((d) => (d.some((x) => x.id === id) ? d.filter((x) => x.id !== id) : [...d, { id, type: "FS", lag: 0 }]));
  const setDep = (id: string, patch: Partial<Dep>) => setDeps((d) => d.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return onClose();
    if (!name.trim()) return setError("Name is required.");
    const patch: Partial<PTask> = { name: name.trim(), notes: notes.trim() || undefined };
    if (parentId !== task.parentId) {
      patch.parentId = parentId;
      patch.order = (kids.get(parentId) ?? []).filter((t) => t.id !== task.id).length;
    }
    if (!group) {
      const p = Number(progress);
      if (progress.trim() === "" || Number.isNaN(p) || p < 0 || p > 100) return setError("Progress must be between 0 and 100.");
      if (!startDate) return setError("Start date is required.");
      if (kind === "task" && (!endDate || endDate < startDate)) return setError("Finish date can't be before the start date.");
      Object.assign(patch, {
        kind,
        startDate,
        endDate: kind === "milestone" ? startDate : endDate,
        status,
        progress: status === "to_do" ? 0 : status === "completed" ? 100 : Math.round(p),
        dependencies: deps,
      });
      // typing a % different from the status keeps them in step, like the grid does
      if (status === task.status && Math.round(p) !== Math.round(task.progress)) {
        patch.status = p <= 0 ? "to_do" : p >= 100 ? "completed" : status === "on_hold" ? "on_hold" : "in_progress";
        patch.progress = Math.round(p);
      }
    }
    onSave(patch);
  };

  const label = "block mb-1 text-[12px] font-medium text-slate-700";
  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 backdrop-blur-sm bg-slate-900/50"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        onSubmit={submit}
        className="flex flex-col w-full max-w-2xl max-h-[90vh] overflow-hidden bg-white border rounded-xl shadow-2xl border-slate-200/70"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50/60">
          <h3 className="font-semibold text-[15px] text-slate-900">
            {readOnly ? "Task details" : group ? "Edit group" : "Edit task"}
          </h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
        <fieldset disabled={readOnly} className="grid min-w-0 grid-cols-2 p-5 m-0 border-0 gap-x-4 gap-y-3">
          <div className="col-span-2">
            <label className={label}>{group ? "Group name" : "Task name"}</label>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          {!group && (
            <div>
              <label className={label}>Type</label>
              <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as PTask["kind"])}>
                <option value="task">Task (has a duration)</option>
                <option value="milestone">Milestone (a single date)</option>
              </select>
            </div>
          )}
          <div className={group ? "col-span-2" : ""}>
            <label className={label}>Part of (group)</label>
            <select className={inputCls} value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">— None (top level) —</option>
              {parentOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {group ? (
            <p className="col-span-2 text-[12px] text-slate-500">
              A group's dates, progress and status come from its sub-tasks ({fmtDate(task.startDate)} →{" "}
              {fmtDate(task.endDate)}).
            </p>
          ) : (
            <>
              <div>
                <label className={label}>Start</label>
                <input type="date" className={inputCls} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              {kind === "task" ? (
                <div>
                  <label className={label}>Finish</label>
                  <input type="date" className={inputCls} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              ) : (
                <div />
              )}
              <div>
                <label className={label}>Status</label>
                <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as ScheduleStatus)}>
                  {(Object.keys(STATUS_META) as ScheduleStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {STATUS_META[k].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label}>Progress (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  className={inputCls}
                  value={progress}
                  onChange={(e) => setProgress(e.target.value)}
                />
              </div>
              <div className="col-span-2">
                <label className={label}>Starts after (predecessors)</label>
                <div className="max-h-48 overflow-y-auto border rounded-md border-slate-300 divide-y divide-slate-100">
                  {predOptions.length === 0 && <p className="p-2 text-[12px] text-slate-400">No other tasks to link to.</p>}
                  {predOptions.map((t) => {
                    const dep = deps.find((d) => d.id === t.id);
                    return (
                      <div key={t.id} className="flex items-center gap-2 px-2 py-1.5 text-[12.5px]">
                        <input type="checkbox" checked={!!dep} onChange={() => toggleDep(t.id)} />
                        <span className="flex-1 min-w-0 truncate">
                          {t.name}{" "}
                          <span className="text-slate-400">
                            ({isMilestone(t) ? fmtDate(t.startDate) : `finishes ${fmtDate(t.endDate)}`})
                          </span>
                        </span>
                        {dep && (
                          <>
                            <select
                              className="px-1.5 py-0.5 text-[12px] border rounded border-slate-300"
                              value={dep.type}
                              onChange={(e) => setDep(t.id, { type: e.target.value as ScheduleLinkType })}
                              title="Link type"
                            >
                              {(Object.keys(LINK_TYPE_LABELS) as ScheduleLinkType[]).map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              className="w-16 px-1.5 py-0.5 text-[12px] border rounded border-slate-300"
                              value={dep.lag}
                              onChange={(e) => setDep(t.id, { lag: Math.round(Number(e.target.value) || 0) })}
                              title="Lag in days (negative = overlap)"
                            />
                            <span className="text-[11px] text-slate-400">days</span>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  FS = starts after it finishes · SS = starts when it starts · FF = finishes when it finishes · SF =
                  finishes when it starts. Lag adds days (negative overlaps).
                </p>
              </div>
            </>
          )}
          <div className="col-span-2">
            <label className={label}>Notes</label>
            <textarea className={inputCls} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {(task.baselineStart || task.baselineEnd) && (
            <p className="col-span-2 text-[12px] text-slate-500">
              Baseline: {fmtDate(task.baselineStart)} → {fmtDate(task.baselineEnd)}
            </p>
          )}
          {error && <p className="col-span-2 p-2 text-[12px] text-rose-700 bg-rose-50 rounded">{error}</p>}
        </fieldset>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 bg-white border-t shrink-0 border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[13px] font-medium border rounded-lg text-slate-600 border-slate-200 hover:bg-slate-50"
          >
            {readOnly ? "Close" : "Cancel"}
          </button>
          {!readOnly && (
            <button type="submit" className="px-4 py-2 text-[13px] font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800">
              Save
            </button>
          )}
        </div>
      </form>
    </div>
  );
};

export default ProjectScheduleTab;
