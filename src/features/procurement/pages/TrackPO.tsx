import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Columns3,
  Download,
  Loader2,
  PackageSearch,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "../../../context/AuthProvider";
import { inOrganization } from "../../../api/axios";
import { filterByOrg, OrgBadge, OrgFilterSelect, orgOf, useIsPortalAll, withRowOrg, WithPickedOrganization } from "../portal/orgScope";
import { getErrorMessage } from "../../../lib/errors";
import { formatCost } from "../../../lib/currency";
import ConfirmationModal from "../../../components/ConfirmationModal";
import type { PurchaseOrderStatus } from "../../../types";
import {
  useDeletePoTrackingRowMutation,
  usePoTrackingQuery,
  useRestorePoTrackingRowMutation,
  useSavePoTrackingMutation,
} from "../hooks/usePoTracking";
import AccessManagementModal from "../components/AccessManagementModal";
import type {
  PoTrackingCurrency,
  PoTrackingEntryFields,
  PoTrackingFields,
  PoTrackingRow,
  PoTrackingScope,
} from "../api/poTracking.api";
import { inputCls, labelCls, primaryBtnCls } from "../utils/poFormUi";
import PdfPreviewModal from "../components/PdfPreviewModal";
import { preloadPdfFonts } from "../pdf/pdfFonts";

/** `orgId`: the PO's own organization when listed in the EMS Workspace. */
const generatePoPdf = (id: number, orgId?: number) =>
  import("../pdf/generatePdf").then((m) => inOrganization(orgId, () => m.generatePurchaseOrderPdf(id)));
// Warm the PDF fonts so clicking a PO number opens its PDF quickly.
preloadPdfFonts();

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  created: "Created",
  sent: "Sent",
  accepted: "Accepted",
  completed: "Completed",
  cancelled: "Cancelled",
};
const statusLabel = (s: string) =>
  s === "manual"
    ? "Manual entry"
    : (STATUS_LABEL[s as PurchaseOrderStatus] ?? s);

const fmtDay = (d: string | null) =>
  d
    ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";

const rowKey = (r: PoTrackingRow) =>
  r.purchaseOrderId != null ? `po-${r.purchaseOrderId}` : `entry-${r.entryId}`;
const poLabel = (r: PoTrackingRow) =>
  r.poNumber || (r.purchaseOrderId != null ? `PO #${r.purchaseOrderId}` : "");
const isManual = (r: PoTrackingRow) => r.purchaseOrderId == null;

// ---- Fields and their raw (string) values ----

type Field = keyof PoTrackingFields | keyof PoTrackingEntryFields;
type Kind = "text" | "number" | "date" | "currency" | "choice";
type Scope = PoTrackingScope;
const NUMBER_FIELDS: Field[] = [
  "amountProcessed",
  "advancePaymentNpr",
  "commercialInvoiceAmount",
  "remainingAmount",
  "piAmount",
];
const IDENTITY_FIELDS: (keyof PoTrackingEntryFields)[] = [
  "projectName",
  "vendorName",
  "poNumber",
  "piNumber",
];

/** A field's value as typed on this page ("" when empty) — not the fallback taken from the PO's records. */
function rawOf(r: PoTrackingRow, f: Field): string {
  switch (f) {
    case "piNumber":
      return r.piNumbers.join(", ");
    case "projectName":
    case "vendorName":
    case "poNumber":
      return r[f] ?? "";
    case "scope":
      return r.tracking.scope ?? r.scope;
    default: {
      const v = r.tracking[f];
      return v == null ? "" : String(v);
    }
  }
}

/** The value to send for a field typed as `draft`; throws a message when it isn't valid. */
function parseDraft(f: Field, draft: string): string | number | null {
  const t = draft.trim();
  if (!t) return null;
  if (NUMBER_FIELDS.includes(f)) {
    const n = Number(t.replace(/,/g, ""));
    if (!Number.isFinite(n) || n < 0)
      throw new Error("Enter a number of 0 or more.");
    return n;
  }
  return t;
}

// ---- Columns ----

/** Reads a field's current value for a row: an unsaved / saving edit first, else the saved value. */
type ValueOf = (r: PoTrackingRow, f: Field) => string;

type Col = {
  id: string;
  label: string;
  /** Fixed width in px (long text is cut off with "…"); columns without one size to their content. */
  fixed?: number;
  right?: boolean;
  /** The field a click on the cell edits. */
  field?: Field;
  kind?: Kind;
  /** The choices of a "choice" column. */
  options?: { value: string; label: string }[];
  /** Tabs the column is on; all when not set. */
  scopes?: Scope[];
  /** Whether this row's cell can be edited (beyond the row being editable at all). */
  editable?: (r: PoTrackingRow) => boolean;
  /** What the cell shows. `muted` marks a value taken from the PO's records rather than typed here. */
  show: (r: PoTrackingRow, v: ValueOf) => { text: string; muted?: string };
  exportValue: (r: PoTrackingRow, v: ValueOf) => string | number;
};

const currencyOf = (r: PoTrackingRow, v: ValueOf) =>
  v(r, "currency") ||
  (r.tracking.currency ? r.currency : (r.effectiveCurrency ?? r.currency)) ||
  "NPR";
const money = (n: string, currency: string) =>
  n === "" ? "" : formatCost(Number(n), currency);

/** PO total less the amount processed (typed, else the PO's payments); null without a PO total. */
const computedRemaining = (r: PoTrackingRow, v: ValueOf): number | null => {
  if (r.poTotal == null) return null;
  const typed = v(r, "amountProcessed");
  const processed = typed !== "" ? Number(typed) : (r.paymentsTotal ?? 0);
  return Math.round((r.poTotal - processed) * 100) / 100;
};

/** A typed value, else the PO's own record, marked as such. */
const withFallback = (
  typed: string,
  fallback: string | null | undefined,
  source: string,
) =>
  typed
    ? { text: typed }
    : fallback
      ? {
          text: fallback,
          muted: `From the purchase order's ${source} — click to type over it`,
        }
      : { text: "" };

const identity = (
  id: string,
  label: string,
  field: keyof PoTrackingEntryFields,
  fixed?: number,
): Col => ({
  id,
  label,
  fixed,
  field,
  kind: "text",
  editable: isManual,
  show: (r, v) => ({ text: v(r, field) }),
  exportValue: (r, v) => v(r, field),
});

const dateCol = (
  id: string,
  label: string,
  field: keyof PoTrackingFields,
): Col => ({
  id,
  label,
  field,
  kind: "date",
  show: (r, v) => ({ text: fmtDay(v(r, field) || null) }),
  exportValue: (r, v) => v(r, field),
});

const SCOPE_TABS: { value: Scope; label: string }[] = [
  { value: "local", label: "Local" },
  { value: "international", label: "International" },
];
const SCOPE_KEY = "trackPo.scope";

/** Width of the Project Name and Vendor columns. */
const FIXED_WIDTH = 200;

const COLUMNS: Col[] = [
  identity("project", "Project Name", "projectName", FIXED_WIDTH),
  identity("vendor", "Vendor", "vendorName", FIXED_WIDTH),
  {
    ...identity("po", "PO No.", "poNumber"),
    show: (r, v) => ({ text: isManual(r) ? v(r, "poNumber") : poLabel(r) }),
    exportValue: (r, v) => (isManual(r) ? v(r, "poNumber") : poLabel(r)),
  },
  identity("pi", "PI No.", "piNumber"),
  {
    id: "piAmount",
    label: "PI Amount",
    right: true,
    field: "piAmount",
    kind: "number",
    show: (r, v) =>
      withFallback(
        money(v(r, "piAmount"), currencyOf(r, v)),
        r.piTotal != null ? formatCost(r.piTotal, currencyOf(r, v)) : null,
        "proforma invoices",
      ),
    exportValue: (r, v) =>
      v(r, "piAmount") !== "" ? Number(v(r, "piAmount")) : (r.piTotal ?? ""),
  },
  {
    id: "advance",
    label: "Advance Payment (NPR)",
    right: true,
    field: "advancePaymentNpr",
    kind: "number",
    show: (r, v) => ({ text: money(v(r, "advancePaymentNpr"), "NPR") }),
    exportValue: (r, v) =>
      v(r, "advancePaymentNpr") === "" ? "" : Number(v(r, "advancePaymentNpr")),
  },
  {
    id: "ciNo",
    label: "Commercial Invoice",
    scopes: ["local"],
    field: "commercialInvoiceNo",
    kind: "text",
    show: (r, v) => ({ text: v(r, "commercialInvoiceNo") }),
    exportValue: (r, v) => v(r, "commercialInvoiceNo"),
  },
  {
    id: "ciAmount",
    label: "Commercial Invoice Amount",
    scopes: ["local"],
    right: true,
    field: "commercialInvoiceAmount",
    kind: "number",
    show: (r, v) => ({
      text: money(v(r, "commercialInvoiceAmount"), currencyOf(r, v)),
    }),
    exportValue: (r, v) =>
      v(r, "commercialInvoiceAmount") === ""
        ? ""
        : Number(v(r, "commercialInvoiceAmount")),
  },
  {
    id: "processingType",
    label: "Processing Type",
    field: "processingType",
    kind: "choice",
    options: [
      { value: "LC", label: "LC" },
      { value: "TT", label: "TT" },
      { value: "RTGS", label: "RTGS" },
    ],
    scopes: ["international"],
    show: (r, v) => ({ text: v(r, "processingType") }),
    exportValue: (r, v) => v(r, "processingType"),
  },
  {
    id: "currency",
    label: "Currency",
    field: "currency",
    kind: "currency",
    show: (r, v) =>
      v(r, "currency")
        ? { text: v(r, "currency") }
        : {
            text: currencyOf(r, v),
            muted: isManual(r)
              ? "Default currency — click to pick one"
              : "The purchase order's currency — click to pick another",
          },
    exportValue: (r, v) => currencyOf(r, v),
  },
  {
    id: "amount",
    label: "Amt Processed",
    right: true,
    field: "amountProcessed",
    kind: "number",
    show: (r, v) => {
      const typed = v(r, "amountProcessed");
      return withFallback(
        money(typed, currencyOf(r, v)),
        r.paymentsTotal != null
          ? formatCost(r.paymentsTotal, currencyOf(r, v))
          : null,
        "payments",
      );
    },
    exportValue: (r, v) =>
      v(r, "amountProcessed") !== ""
        ? Number(v(r, "amountProcessed"))
        : (r.paymentsTotal ?? ""),
  },
  {
    id: "remaining",
    label: "Remaining Amount",
    right: true,
    field: "remainingAmount",
    kind: "number",
    scopes: ["international"],
    show: (r, v) => {
      const computed = computedRemaining(r, v);
      const typed = v(r, "remainingAmount");
      return typed
        ? { text: money(typed, currencyOf(r, v)) }
        : computed != null
          ? {
              text: formatCost(computed, currencyOf(r, v)),
              muted:
                "PO total less the amount processed — click to type over it",
            }
          : { text: "" };
    },
    exportValue: (r, v) =>
      v(r, "remainingAmount") !== ""
        ? Number(v(r, "remainingAmount"))
        : (computedRemaining(r, v) ?? ""),
  },
  {
    ...dateCol("amountDate", "Amt Processed Date", "amountProcessedDate"),
    show: (r, v) =>
      withFallback(
        fmtDay(v(r, "amountProcessedDate") || null),
        v(r, "amountProcessed") === "" ? fmtDay(r.lastPaymentDate) : null,
        "payments",
      ),
    exportValue: (r, v) =>
      v(r, "amountProcessedDate") ||
      (v(r, "amountProcessed") === "" ? (r.lastPaymentDate ?? "") : ""),
  },
  dateCol("vendorReceived", "Received Date by Vendor", "vendorReceivedDate"),
  dateCol("transit", "Goods Transit Date", "transitDate"),
  dateCol("customsArrival", "Custom Arrived Date", "customsArrivalDate"),
  dateCol("customsCleared", "Customs Cleared Date", "customsClearedDate"),
  {
    id: "receivedBy",
    label: "Goods Received By",
    field: "goodsReceivedBy",
    kind: "text",
    show: (r, v) =>
      withFallback(v(r, "goodsReceivedBy"), r.goodsReceiptBy, "goods receipt"),
    exportValue: (r, v) => v(r, "goodsReceivedBy") || (r.goodsReceiptBy ?? ""),
  },
  {
    id: "scope",
    label: "Local / International",
    field: "scope",
    kind: "choice",
    options: SCOPE_TABS.map((t) => ({ value: t.value, label: t.label })),
    show: (r, v) => ({
      text: SCOPE_TABS.find((t) => t.value === v(r, "scope"))?.label ?? "",
    }),
    exportValue: (r, v) =>
      SCOPE_TABS.find((t) => t.value === v(r, "scope"))?.label ?? "",
  },
];

/** The columns of a tab. */
const columnsOf = (scope: Scope) =>
  COLUMNS.filter((c) => !c.scopes || c.scopes.includes(scope));

const canEditCell = (r: PoTrackingRow, c: Col) =>
  r.canEdit && !r.removed && !!c.field && (c.editable ? c.editable(r) : true);

const HIDDEN_KEY = "trackPo.hiddenColumns";
const loadHidden = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** Downloads the rows shown (after search / filter), with the visible columns, as an .xlsx file. */
async function exportRows(
  rows: PoTrackingRow[],
  cols: Col[],
  v: ValueOf,
  scope: Scope,
) {
  const XLSX = await import("xlsx");
  const header = [...cols.map((c) => c.label), "Status"];
  const data = rows.map((r) => [
    ...cols.map((c) => c.exportValue(r, v)),
    statusLabel(r.status),
  ]);
  const sheet = XLSX.utils.aoa_to_sheet([header, ...data]);
  sheet["!cols"] = header.map((h) => ({ wch: Math.max(12, h.length + 2) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    sheet,
    scope === "local" ? "Local" : "International",
  );
  XLSX.writeFile(
    workbook,
    `track-po-${scope}-${new Date().toISOString().slice(0, 10)}.xlsx`,
  );
}

/**
 * Keeps the table's box no taller than the space left in the window, so its horizontal scrollbar sits at the
 * bottom of the screen instead of below the last row. Re-measured on resize, which zooming in / out also fires.
 */
function useFitToWindow<T extends HTMLElement>(deps: unknown[]) {
  const ref = useRef<T>(null);
  const [maxHeight, setMaxHeight] = useState<number>();
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      setMaxHeight(
        Math.max(240, window.innerHeight - el.getBoundingClientRect().top - 16),
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ref, maxHeight };
}

type CellRef = { row: string; col: string };

/**
 * Track PO — a spreadsheet of purchase orders (and manual entries for orders that aren't in the app), followed from
 * payment to the goods being received. Click a cell to type in it: Enter saves and moves down, Tab saves and moves
 * right, Esc cancels. A PO's project, vendor, PO No. and PI come from the PO itself; PO No. opens the PO.
 */
const TrackPO: React.FC = () => {
  const query = usePoTrackingQuery();
  // EMS Workspace: rows of every organization (each tagged with its own), optionally narrowed to one.
  const portalAll = useIsPortalAll();
  const [orgFilter, setOrgFilter] = useState<number | "">("");
  const rows = useMemo(() => filterByOrg(query.data?.rows ?? [], orgFilter), [query.data, orgFilter]);
  // Merged across organizations in the EMS Workspace, so drop repeated codes.
  const currencies = useMemo(() => {
    const seen = new Set<string>();
    return (query.data?.currencies ?? []).filter((c) => (seen.has(c.code) ? false : (seen.add(c.code), true)));
  }, [query.data]);
  const save = useSavePoTrackingMutation();
  const remove = useDeletePoTrackingRowMutation();
  const restore = useRestorePoTrackingRowMutation();
  const canDelete = query.data?.canDelete ?? false;
  /** Delete access is per organization: in the EMS Workspace use the row's own organization's answer. */
  const byOrg = (query.data as { _byOrg?: { org: { id: number }; data: { canDelete?: boolean } }[] } | undefined)?._byOrg;
  const canDeleteRow = (r: PoTrackingRow) =>
    byOrg ? !!byOrg.find((b) => b.org.id === orgOf(r)?.id)?.data.canDelete : canDelete;
  const { user } = useAuth();
  const [accessOpen, setAccessOpen] = useState(false);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "open" | "all" | "manual" | "removed" | PurchaseOrderStatus
  >("open");
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The PO whose PDF is open (clicking a PO number). */
  const [pdfPo, setPdfPo] = useState<{ id: number; label: string; orgId?: number } | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PoTrackingRow | null>(
    null,
  );

  const [scope, setScope] = useState<Scope>(() =>
    localStorage.getItem(SCOPE_KEY) === "international"
      ? "international"
      : "local",
  );
  useEffect(() => localStorage.setItem(SCOPE_KEY, scope), [scope]);
  const tabCols = columnsOf(scope);
  const [hidden, setHidden] = useState<string[]>(loadHidden);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsMenuRef = useRef<HTMLDivElement>(null);
  useEffect(
    () => localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden)),
    [hidden],
  );
  useEffect(() => {
    if (!columnsOpen) return;
    const close = (e: MouseEvent) => {
      if (!columnsMenuRef.current?.contains(e.target as Node))
        setColumnsOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [columnsOpen]);
  const visibleCols = tabCols.filter((c) => !hidden.includes(c.id));

  // Edits being saved (or that failed to save) — shown in place of the saved value until the list reloads.
  const [pending, setPending] = useState<Record<string, string>>({});
  const v: ValueOf = (r, f) => pending[`${rowKey(r)}:${f}`] ?? rawOf(r, f);

  const [editing, setEditing] = useState<CellRef | null>(null);
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState<CellRef | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (v(r, "scope") !== scope) return false;
      if (statusFilter === "removed" || r.removed) {
        if (statusFilter !== "removed" || !r.removed) return false;
      } else if (
        statusFilter === "open"
          ? r.status === "completed" || r.status === "cancelled"
          : statusFilter !== "all" && r.status !== statusFilter
      )
        return false;
      if (!q) return true;
      return [
        r.poNumber,
        r.projectName,
        r.vendorName,
        r.tracking.goodsReceivedBy,
        r.goodsReceiptBy,
        r.tracking.commercialInvoiceNo,
        ...r.piNumbers,
      ].some((x) => (x ?? "").toLowerCase().includes(q));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, statusFilter, scope, pending]);

  const { ref: tableBoxRef, maxHeight } = useFitToWindow<HTMLDivElement>([
    query.isLoading,
    query.isError,
    filtered.length === 0,
    pageError,
  ]);

  const refresh = async () => {
    setRefreshing(true);
    await query.refetch();
    setRefreshing(false);
  };

  const exportExcel = async () => {
    setExporting(true);
    setPageError(null);
    try {
      await exportRows(filtered, visibleCols, v, scope);
    } catch (err) {
      setPageError(getErrorMessage(err, "Failed to export."));
    } finally {
      setExporting(false);
    }
  };

  const startEdit = (r: PoTrackingRow, c: Col) => {
    if (!canEditCell(r, c)) return;
    setSelected({ row: rowKey(r), col: c.id });
    setEditing({ row: rowKey(r), col: c.id });
    setDraft(v(r, c.field!));
  };

  /** Saves one cell if it changed. Runs in the background: the cell shows the new value meanwhile. */
  const commit = (r: PoTrackingRow, c: Col, value: string) => {
    const field = c.field!;
    if (value.trim() === v(r, field).trim()) return;
    let parsed: string | number | null;
    try {
      parsed = parseDraft(field, value);
    } catch (err) {
      setPageError(`${c.label}: ${(err as Error).message}`);
      return;
    }
    const key = `${rowKey(r)}:${field}`;
    setPending((p) => ({ ...p, [key]: parsed == null ? "" : String(parsed) }));
    setPageError(null);
    withRowOrg(r, () =>
      save.mutateAsync({
        purchaseOrderId: r.purchaseOrderId,
        entryId: r.entryId,
        fields: { [field]: parsed },
      }),
    )
      .catch((err) =>
        setPageError(`${c.label}: ${getErrorMessage(err, "Failed to save.")}`),
      )
      .finally(() =>
        setPending((p) => {
          const next = { ...p };
          delete next[key];
          return next;
        }),
      );
  };

  /** The next editable cell from `r` / `c`: to the right (Tab), left (Shift+Tab) or down (Enter). */
  const neighbour = (
    r: PoTrackingRow,
    c: Col,
    dir: "right" | "left" | "down",
  ): { r: PoTrackingRow; c: Col } | null => {
    const ri = filtered.indexOf(r);
    const ci = visibleCols.indexOf(c);
    if (dir === "down") {
      for (let i = ri + 1; i < filtered.length; i++)
        if (canEditCell(filtered[i], c)) return { r: filtered[i], c };
      return null;
    }
    const step = dir === "right" ? 1 : -1;
    for (let j = ci + step; j >= 0 && j < visibleCols.length; j += step)
      if (canEditCell(r, visibleCols[j])) return { r, c: visibleCols[j] };
    return null;
  };

  const finishEdit = (
    r: PoTrackingRow,
    c: Col,
    value: string,
    move?: "right" | "left" | "down",
  ) => {
    commit(r, c, value);
    const next = move ? neighbour(r, c, move) : null;
    if (next) startEdit(next.r, next.c);
    else setEditing(null);
  };

  const editorKeyDown = (e: React.KeyboardEvent, r: PoTrackingRow, c: Col) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setEditing(null);
    } else if (e.key === "Enter") {
      e.preventDefault();
      finishEdit(r, c, draft, "down");
    } else if (e.key === "Tab") {
      e.preventDefault();
      finishEdit(r, c, draft, e.shiftKey ? "left" : "right");
    }
  };

  const restoreRow = async (r: PoTrackingRow) => {
    try {
      await withRowOrg(r, () => restore.mutateAsync(r.purchaseOrderId!));
    } catch (err) {
      setPageError(getErrorMessage(err, "Failed to restore the row."));
    }
  };

  const deleteEntry = async () => {
    if (!confirmDelete) return;
    try {
      const target = confirmDelete;
      await withRowOrg(target, () =>
        remove.mutateAsync({
          purchaseOrderId: target.purchaseOrderId,
          entryId: target.entryId,
        }),
      );
    } catch (err) {
      setPageError(getErrorMessage(err, "Failed to delete the row."));
    }
    setConfirmDelete(null);
  };

  if (query.isLoading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 bg-white">
        <Loader2 className="w-5 h-5 text-blue-900 animate-spin" />
        <p className="text-[12px] text-slate-400">Loading purchase orders…</p>
      </div>
    );
  }

  const toolBtn =
    "flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium border rounded-lg text-slate-600 border-slate-200 hover:bg-slate-50 disabled:opacity-50";
  const gridCell = "border-r border-b border-slate-200";
  const editorCls =
    "absolute inset-0 w-full h-full px-2 text-[12px] bg-white outline-none ring-2 ring-inset ring-emerald-600";

  return (
    <div className="w-full p-6 bg-white lg:px-8 lg:pt-8 lg:pb-4">
      {query.isError ? (
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
          <AlertCircle className="w-6 h-6 text-red-600" />
          <p className="text-[13px] text-slate-600">
            {getErrorMessage(query.error, "Failed to load purchase orders.")}
          </p>
          <button
            onClick={refresh}
            className="mt-2 px-3 py-1.5 text-[12px] font-medium text-blue-900 border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Local / International — each tab has its own columns. */}
          <div className="flex gap-6 border-b border-slate-200">
            {SCOPE_TABS.map((t) => {
              const count = rows.filter(
                (r) => !r.removed && v(r, "scope") === t.value,
              ).length;
              const active = scope === t.value;
              return (
                <button
                  key={t.value}
                  onClick={() => {
                    setScope(t.value);
                    setEditing(null);
                    setSelected(null);
                  }}
                  className={`-mb-px pb-2 text-[13px] font-medium border-b-2 transition-colors ${
                    active
                      ? "border-blue-900 text-blue-900"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {t.label}{" "}
                  <span
                    className={`ml-1 text-[11px] ${active ? "text-blue-900/70" : "text-slate-400"}`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  size={14}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search PO, PI, invoice, project, vendor..."
                  className="pl-8 pr-3 py-2 w-72 text-[12px] bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-400 focus:bg-white transition-colors"
                />
              </div>
              <OrgFilterSelect value={orgFilter} onChange={setOrgFilter} />
              <div className="relative">
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as typeof statusFilter)
                  }
                  className="appearance-none pl-3 pr-8 py-2 text-[12px] bg-slate-50 border border-slate-200 rounded-lg outline-none cursor-pointer focus:border-blue-400 focus:bg-white transition-colors"
                >
                  <option value="open">Open purchase orders</option>
                  <option value="all">All rows</option>
                  {(Object.keys(STATUS_LABEL) as PurchaseOrderStatus[]).map(
                    (s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ),
                  )}
                  <option value="manual">Manual entries</option>
                  <option value="removed">Deleted rows</option>
                </select>
                <ChevronDown className="absolute -translate-y-1/2 pointer-events-none right-2.5 top-1/2 w-3.5 h-3.5 text-slate-400" />
              </div>
            </div>
            <div className="flex items-center gap-2">
              {(user?.role === "super_admin" || user?.role === "finance") && (
                <button
                  onClick={() => setAccessOpen(true)}
                  className={toolBtn}
                  title="Manage who can delete rows on this page"
                >
                  <ShieldCheck size={14} /> Access
                </button>
              )}
              <div className="relative" ref={columnsMenuRef}>
                <button
                  onClick={() => setColumnsOpen((o) => !o)}
                  className={toolBtn}
                  title="Show or hide columns"
                >
                  <Columns3 size={14} /> Columns
                  {tabCols.some((c) => hidden.includes(c.id)) && (
                    <span className="text-[11px] text-slate-400">
                      ({tabCols.filter((c) => hidden.includes(c.id)).length}{" "}
                      hidden)
                    </span>
                  )}
                </button>
                {columnsOpen && (
                  <div className="absolute right-0 z-30 w-64 py-1 mt-1 bg-white border rounded-lg shadow-lg top-full border-slate-200">
                    <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-100">
                      <span className="text-[11px] font-medium text-slate-500">
                        Show columns
                      </span>
                      <button
                        onClick={() => setHidden([])}
                        disabled={hidden.length === 0}
                        className="text-[11px] text-blue-800 hover:underline disabled:text-slate-300 disabled:no-underline"
                      >
                        Show all
                      </button>
                    </div>
                    <div className="py-1 overflow-y-auto max-h-80">
                      {tabCols.map((c) => {
                        const shown = !hidden.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            onClick={() =>
                              setHidden((h) =>
                                shown
                                  ? [...h, c.id]
                                  : h.filter((x) => x !== c.id),
                              )
                            }
                            disabled={shown && visibleCols.length === 1}
                            className="flex items-center w-full gap-2 px-3 py-1.5 text-left text-[12px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            <span
                              className={`flex items-center justify-center w-4 h-4 border rounded ${shown ? "bg-blue-900 border-blue-900 text-white" : "border-slate-300"}`}
                            >
                              {shown && <Check size={11} strokeWidth={3} />}
                            </span>
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <button
                onClick={exportExcel}
                disabled={exporting || filtered.length === 0}
                className={toolBtn}
                title="Download the rows and columns shown as an Excel sheet"
              >
                {exporting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Download size={14} />
                )}{" "}
                Export
              </button>
              <button
                onClick={() => setAdding(true)}
                className={primaryBtnCls}
                title="Add a row for an order that isn't in the app"
              >
                <Plus size={14} /> New Entry
              </button>
              <button
                onClick={refresh}
                className="flex items-center justify-center w-8 h-8 transition-colors border rounded-lg text-slate-500 border-slate-200 hover:bg-slate-50"
                title="Refresh"
              >
                <RefreshCw
                  size={14}
                  className={refreshing ? "animate-spin" : ""}
                />
              </button>
            </div>
          </div>

          {pageError && (
            <div className="flex items-start justify-between gap-3 px-3 py-2 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {pageError}
              <button
                onClick={() => setPageError(null)}
                className="text-red-400 hover:text-red-600"
                title="Dismiss"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="overflow-hidden bg-white border border-slate-300">
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <PackageSearch className="w-6 h-6 mb-2 text-slate-300" />
                <h3 className="text-[13px] font-medium text-slate-600">
                  Nothing to track
                  {search || statusFilter !== "all"
                    ? " matches your filters"
                    : " yet"}
                </h3>
              </div>
            ) : (
              // Scrolls both ways inside a box that fits the window, so the horizontal scrollbar stays on screen.
              <div
                ref={tableBoxRef}
                className="overflow-auto"
                style={{ maxHeight }}
              >
                <table className="min-w-full text-[12px] border-separate border-spacing-0">
                  <thead>
                    <tr>
                      <th
                        className={`sticky top-0 left-0 z-30 w-11 min-w-[44px] bg-slate-100 ${gridCell}`}
                      />
                      {portalAll && (
                        <th className={`sticky top-0 z-20 bg-slate-100 px-2 py-2 font-semibold text-left text-slate-900 whitespace-nowrap ${gridCell}`}>
                          Organization
                        </th>
                      )}
                      {visibleCols.map((c) => (
                        <th
                          key={c.id}
                          className={`sticky top-0 z-20 bg-slate-100 px-2 py-2 font-semibold text-slate-900 whitespace-nowrap overflow-hidden text-ellipsis ${gridCell} ${c.right ? "text-right" : "text-left"}`}
                          title={c.label}
                        >
                          <div
                            className={c.fixed ? "truncate" : ""}
                            style={
                              c.fixed ? { width: c.fixed } : { minWidth: 96 }
                            }
                          >
                            {c.label}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r, i) => {
                      const key = rowKey(r);
                      const zebra = i % 2 ? "bg-slate-50" : "bg-white";
                      return (
                        <tr key={key} className="group">
                          <td
                            className={`sticky left-0 z-10 bg-slate-100 text-center text-[11px] text-slate-700 ${gridCell}`}
                          >
                            {canDeleteRow(r) ? (
                              <>
                                <span className="group-hover:hidden">
                                  {i + 1}
                                </span>
                                {r.removed ? (
                                  <button
                                    onClick={() => restoreRow(r)}
                                    disabled={restore.isPending}
                                    className="hidden mx-auto text-blue-700 group-hover:block hover:text-blue-900"
                                    title="Restore this row"
                                  >
                                    <RotateCcw size={13} />
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => setConfirmDelete(r)}
                                    className="hidden mx-auto text-red-500 group-hover:block hover:text-red-700"
                                    title="Delete this row"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </>
                            ) : (
                              i + 1
                            )}
                          </td>
                          {portalAll && (
                            <td className={`px-2 py-1 ${zebra} ${gridCell}`}>
                              <OrgBadge org={orgOf(r)} />
                            </td>
                          )}
                          {visibleCols.map((c) => {
                            const isEditing =
                              editing?.row === key && editing.col === c.id;
                            const isSelected =
                              selected?.row === key && selected.col === c.id;
                            const editable = canEditCell(r, c);
                            const shown = c.show(r, v);
                            const saving =
                              !!c.field &&
                              pending[`${key}:${c.field}`] !== undefined;
                            return (
                              <td
                                key={c.id}
                                onClick={() => {
                                  setSelected({ row: key, col: c.id });
                                  if (!isEditing) startEdit(r, c);
                                }}
                                title={
                                  !r.canEdit
                                    ? "View only"
                                    : c.field && !editable
                                      ? "Comes from the purchase order"
                                      : (shown.muted ?? undefined)
                                }
                                className={`relative h-8 px-2 whitespace-nowrap overflow-hidden text-ellipsis ${gridCell} ${zebra} ${c.right ? "text-right tabular-nums" : "text-left"} ${
                                  editable
                                    ? "cursor-cell hover:bg-emerald-50/60"
                                    : ""
                                } ${isSelected && !isEditing ? "outline outline-2 -outline-offset-2 outline-emerald-600" : ""} ${saving ? "text-slate-500" : "text-slate-900"}`}
                              >
                                <div
                                  className={c.fixed ? "truncate" : ""}
                                  style={
                                    c.fixed
                                      ? { width: c.fixed }
                                      : { minWidth: 96 }
                                  }
                                >
                                  {isEditing ? (
                                    c.kind === "choice" ? (
                                      <select
                                        autoFocus
                                        value={draft}
                                        onChange={(e) =>
                                          finishEdit(r, c, e.target.value)
                                        }
                                        onKeyDown={(e) =>
                                          editorKeyDown(e, r, c)
                                        }
                                        onBlur={() => setEditing(null)}
                                        className={editorCls}
                                      >
                                        {c.id !== "scope" && (
                                          <option value="">--</option>
                                        )}
                                        {c.options!.map((o) => (
                                          <option key={o.value} value={o.value}>
                                            {o.label}
                                          </option>
                                        ))}
                                      </select>
                                    ) : c.kind === "currency" ? (
                                      <CurrencySelect
                                        value={draft}
                                        row={r}
                                        currencies={currencies}
                                        className={editorCls}
                                        onChange={(val) =>
                                          finishEdit(r, c, val)
                                        }
                                        onKeyDown={(e) =>
                                          editorKeyDown(e, r, c)
                                        }
                                        onBlur={() => setEditing(null)}
                                      />
                                    ) : (
                                      <input
                                        autoFocus
                                        type={
                                          c.kind === "date" ? "date" : "text"
                                        }
                                        inputMode={
                                          c.kind === "number"
                                            ? "decimal"
                                            : undefined
                                        }
                                        value={draft}
                                        onFocus={(e) =>
                                          c.kind !== "date" &&
                                          e.currentTarget.select()
                                        }
                                        onChange={(e) =>
                                          setDraft(
                                            c.kind === "number"
                                              ? e.target.value.replace(
                                                  /[^0-9.,]/g,
                                                  "",
                                                )
                                              : e.target.value,
                                          )
                                        }
                                        onKeyDown={(e) =>
                                          editorKeyDown(e, r, c)
                                        }
                                        onBlur={(e) =>
                                          finishEdit(
                                            r,
                                            c,
                                            e.currentTarget.value,
                                          )
                                        }
                                        className={`${editorCls} ${c.right ? "text-right" : ""}`}
                                      />
                                    )
                                  ) : c.id === "po" && !isManual(r) ? (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (r.purchaseOrderId != null) setPdfPo({ id: r.purchaseOrderId, label: poLabel(r), orgId: orgOf(r)?.id });
                                      }}
                                      className="font-medium text-blue-900 hover:underline"
                                      title={`Open the purchase order PDF (${statusLabel(r.status)})`}
                                    >
                                      {shown.text}
                                    </button>
                                  ) : (
                                    <span
                                      className={
                                        shown.muted
                                          ? "italic text-slate-600"
                                          : ""
                                      }
                                    >
                                      {shown.text}
                                    </span>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {accessOpen && (
        <AccessManagementModal
          page="po-tracking"
          onClose={() => setAccessOpen(false)}
        />
      )}
      {adding && (
        <WithPickedOrganization title="New entry" onCancel={() => setAdding(false)}>
          {() => (
            <NewEntryModal
              scope={scope}
              currencies={currencies}
              onClose={() => setAdding(false)}
            />
          )}
        </WithPickedOrganization>
      )}
      {pdfPo && (
        <PdfPreviewModal
          generate={() => generatePoPdf(pdfPo.id, pdfPo.orgId)}
          fileName={`${pdfPo.label.replace(/[\\/#]/g, "-").trim()}.pdf`}
          onClose={() => setPdfPo(null)}
        />
      )}
      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={deleteEntry}
        title="Delete Row"
        message={
          confirmDelete && isManual(confirmDelete)
            ? "Delete this manual entry? This can't be undone."
            : 'Delete this row from Track PO? The purchase order itself is kept, and you can bring the row back from the "Deleted rows" filter.'
        }
        confirmText="Delete"
        isLoading={remove.isPending}
      />
    </div>
  );
};

/** The currencies the Currency dropdown offers, in this order. */
const CURRENCY_CHOICES: PoTrackingCurrency[] = [
  { code: "USD", name: "U.S. Dollar" },
  { code: "NPR", name: "Nepalese Rupee" },
  { code: "INR", name: "Indian Rupee" },
  { code: "EUR", name: "Euro" },
];

/** The Currency cell's dropdown: blank goes back to the PO's own currency (NPR for a manual entry). */
const CurrencySelect: React.FC<{
  value: string;
  row: PoTrackingRow | null;
  currencies: PoTrackingCurrency[];
  className: string;
  onChange: (value: string) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  onBlur?: () => void;
}> = ({ value, row, currencies, className, onChange, onKeyDown, onBlur }) => {
  // Only these four are offered; a different code already saved on the row stays selectable so it isn't lost.
  const offered = CURRENCY_CHOICES.map(
    (c) => currencies.find((x) => x.code === c.code) ?? c,
  );
  const options =
    value && !offered.some((c) => c.code === value)
      ? [...offered, { code: value, name: value }]
      : offered;
  return (
    <select
      autoFocus={!!row}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      className={className}
    >
      <option value="">
        {row && !isManual(row)
          ? `From PO (${row.currency || "NPR"})`
          : "NPR (default)"}
      </option>
      {options.map((c) => (
        <option key={c.code} value={c.code}>
          {c.code} — {c.name}
        </option>
      ))}
    </select>
  );
};

/** A new manual entry, for an order that isn't in the app as a purchase order: every column is typed in. */
const NewEntryModal: React.FC<{
  scope: Scope;
  currencies: PoTrackingCurrency[];
  onClose: () => void;
}> = ({ scope, currencies, onClose }) => {
  const cols = columnsOf(scope).filter((c) => c.field && c.id !== "scope");
  const save = useSavePoTrackingMutation();
  const [form, setForm] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const set = (f: Field, value: string) =>
    setForm((prev) => ({ ...prev, [f]: value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!IDENTITY_FIELDS.some((f) => form[f]?.trim()))
      return setError("Enter at least a project, vendor, PO No. or PI No.");
    const fields: Record<string, string | number | null> = { scope };
    try {
      for (const c of cols)
        if (c.field && form[c.field] !== undefined)
          fields[c.field] = parseDraft(c.field, form[c.field]!);
    } catch (err) {
      return setError((err as Error).message);
    }
    setError(null);
    try {
      await save.mutateAsync({ fields });
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to add the entry."));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <form
        onSubmit={submit}
        className="flex flex-col w-full max-w-3xl max-h-full overflow-hidden bg-white shadow-2xl rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between flex-shrink-0 px-5 py-3 border-b border-slate-200">
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-slate-900">
              New {scope === "local" ? "Local" : "International"} Entry
            </h3>
            <p className="text-[12px] text-slate-500">
              For an order that isn't in the app as a purchase order
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-100 text-slate-500"
            title="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 p-5 overflow-y-auto">
          {error && (
            <div className="px-3 py-2 mb-4 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cols.map((c, i) => (
              <div key={c.id}>
                <label className={labelCls}>{c.label}</label>
                {c.kind === "choice" ? (
                  <select
                    value={form[c.field!] ?? ""}
                    onChange={(e) => set(c.field!, e.target.value)}
                    className={inputCls}
                  >
                    <option value="">--</option>
                    {c.options!.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                ) : c.kind === "currency" ? (
                  <CurrencySelect
                    value={form.currency ?? ""}
                    row={null}
                    currencies={currencies}
                    className={inputCls}
                    onChange={(val) => set("currency", val)}
                  />
                ) : (
                  <input
                    autoFocus={i === 0}
                    type={c.kind === "date" ? "date" : "text"}
                    inputMode={c.kind === "number" ? "decimal" : undefined}
                    value={form[c.field!] ?? ""}
                    onChange={(e) =>
                      set(
                        c.field!,
                        c.kind === "number"
                          ? e.target.value.replace(/[^0-9.,]/g, "")
                          : e.target.value,
                      )
                    }
                    className={inputCls}
                  />
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end flex-shrink-0 gap-2 px-5 py-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-[12px] font-medium border rounded-lg text-slate-600 border-slate-200 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={save.isPending}
            className={primaryBtnCls}
          >
            {save.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{" "}
            Add Entry
          </button>
        </div>
      </form>
    </div>
  );
};

export default TrackPO;
