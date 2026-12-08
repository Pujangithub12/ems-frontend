import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  Download,
  Loader2,
  PackageSearch,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { getErrorMessage } from "../../../lib/errors";
import { formatCost } from "../../../lib/currency";
import ConfirmationModal from "../../../components/ConfirmationModal";
import type { PurchaseOrderStatus } from "../../../types";
import {
  useDeletePoTrackingEntryMutation,
  usePoTrackingQuery,
  useSavePoTrackingMutation,
} from "../hooks/usePoTracking";
import type {
  PoTrackingCurrency,
  PoTrackingEntryFields,
  PoTrackingFields,
  PoTrackingRow,
} from "../api/poTracking.api";
import { inputCls, labelCls, primaryBtnCls } from "../utils/poFormUi";
import { PurchaseOrderDetailModal } from "./PurchaseOrderDetail";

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
    : "--";

const rowKey = (r: PoTrackingRow) =>
  r.purchaseOrderId != null ? `po-${r.purchaseOrderId}` : `entry-${r.entryId}`;
const poLabel = (r: PoTrackingRow) =>
  r.poNumber || (r.purchaseOrderId != null ? `PO #${r.purchaseOrderId}` : "");

/** What a cell shows: the value typed on this page, else what the PO's own records say (marked as such). */
const amountOf = (r: PoTrackingRow) =>
  r.tracking.amountProcessed ?? r.paymentsTotal;
const processedDateOf = (r: PoTrackingRow) =>
  r.tracking.amountProcessedDate ??
  (r.tracking.amountProcessed == null ? r.lastPaymentDate : null);
const receivedByOf = (r: PoTrackingRow) =>
  r.tracking.goodsReceivedBy ?? r.goodsReceiptBy;
/** The currency the amount is in; falls back to the PO's raw currency text when that isn't a usable code. */
const currencyOf = (r: PoTrackingRow) => r.effectiveCurrency ?? r.currency;

const FromRecords: React.FC<{ title: string }> = ({ title }) => (
  <span className="block text-[10.5px] text-slate-400" title={title}>
    from {title}
  </span>
);

const Empty: React.FC = () => <span className="text-slate-300">--</span>;

/** The table's columns, in order. */
const COLUMNS: { label: string; right?: boolean }[] = [
  { label: "Project Name" },
  { label: "Vendor" },
  { label: "PO No." },
  { label: "PI No." },
  { label: "Currency" },
  { label: "Amt Processed", right: true },
  { label: "In NPR", right: true },
  { label: "Amt Processed Date" },
  { label: "Received Date by Vendor" },
  { label: "Goods Transit Date" },
  { label: "Custom Arrived Date" },
  { label: "Customs Cleared Date" },
  { label: "Goods Received By" },
];

/** Downloads the rows as shown (after search / filter) as an .xlsx file. */
async function exportRows(rows: PoTrackingRow[]) {
  const XLSX = await import("xlsx");
  const header = [
    "Project Name",
    "Vendor",
    "PO No.",
    "PI No.",
    "Status",
    "Currency",
    "Amt Processed",
    "In NPR",
    "Amt Processed Date",
    "Received Date by Vendor",
    "Goods Transit Date",
    "Custom Arrived Date",
    "Customs Cleared Date",
    "Goods Received By",
  ];
  const data = rows.map((r) => [
    r.projectName ?? "",
    r.vendorName ?? "",
    poLabel(r),
    r.piNumbers.join(", "),
    statusLabel(r.status),
    currencyOf(r),
    amountOf(r) ?? "",
    r.amountInNpr ?? "",
    processedDateOf(r) ?? "",
    r.tracking.vendorReceivedDate ?? "",
    r.tracking.transitDate ?? "",
    r.tracking.customsArrivalDate ?? "",
    r.tracking.customsClearedDate ?? "",
    receivedByOf(r) ?? "",
  ]);
  const sheet = XLSX.utils.aoa_to_sheet([header, ...data]);
  sheet["!cols"] = header.map((h) => ({ wch: Math.max(12, h.length + 2) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Track PO");
  XLSX.writeFile(
    workbook,
    `track-po-${new Date().toISOString().slice(0, 10)}.xlsx`,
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

/**
 * Track PO — one row per purchase order, following it from payment to the goods being received, plus manual
 * entries for orders that aren't in the app. Click a row to fill it in; PO No. opens the purchase order itself.
 */
const TrackPO: React.FC = () => {
  const query = usePoTrackingQuery();
  const rows = query.data?.rows ?? [];
  const currencies = query.data?.currencies ?? [];
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "open" | "all" | "manual" | PurchaseOrderStatus
  >("open");
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  /** The row being edited, or "new" for a new manual entry. */
  const [editing, setEditing] = useState<PoTrackingRow | "new" | null>(null);
  const [openPoId, setOpenPoId] = useState<number | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (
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
        receivedByOf(r),
        ...r.piNumbers,
      ].some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [rows, search, statusFilter]);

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
      await exportRows(filtered);
    } catch (err) {
      setPageError(getErrorMessage(err, "Failed to export."));
    } finally {
      setExporting(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 bg-white">
        <Loader2 className="w-5 h-5 text-blue-900 animate-spin" />
        <p className="text-[12px] text-slate-400">Loading purchase orders…</p>
      </div>
    );
  }

  const th =
    "sticky top-0 z-10 bg-white px-3 py-2 font-medium text-left whitespace-nowrap border-b border-slate-200";
  const td = "px-3 py-2.5 text-slate-600 whitespace-nowrap";
  const toolBtn =
    "flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium border rounded-lg text-slate-600 border-slate-200 hover:bg-slate-50 disabled:opacity-50";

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
                  placeholder="Search PO, PI, project, vendor..."
                  className="pl-8 pr-3 py-2 w-72 text-[12px] bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-blue-400 focus:bg-white transition-colors"
                />
              </div>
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
                </select>
                <ChevronDown className="absolute -translate-y-1/2 pointer-events-none right-2.5 top-1/2 w-3.5 h-3.5 text-slate-400" />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={exportExcel}
                disabled={exporting || filtered.length === 0}
                className={toolBtn}
                title="Download the rows shown as an Excel sheet"
              >
                {exporting ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Download size={14} />
                )}{" "}
                Export
              </button>
              <button
                onClick={() => setEditing("new")}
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
            <div className="px-3 py-2 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {pageError}
            </div>
          )}

          <div className="overflow-hidden bg-white border rounded-xl border-slate-200">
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
                <table className="w-full text-[12.5px] border-separate border-spacing-0">
                  <thead>
                    <tr>
                      {COLUMNS.map((c) => (
                        <th
                          key={c.label}
                          className={`sticky top-0 z-10 bg-slate-50 px-4 py-3 text-[11px] font-semibold text-slate-500 whitespace-nowrap border-b border-slate-200 ${c.right ? "text-right" : "text-left"}`}
                        >
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r, i) => {
                      const amount = amountOf(r);
                      const processedDate = processedDateOf(r);
                      const receivedBy = receivedByOf(r);
                      const cell = `px-4 py-3 align-top whitespace-nowrap text-slate-600 border-b border-slate-100 group-last:border-b-0 group-hover:bg-blue-50/50 transition-colors ${i % 2 ? "bg-slate-50" : "bg-white"}`;
                      return (
                        <tr
                          key={rowKey(r)}
                          onClick={() => r.canEdit && setEditing(r)}
                          title={
                            r.canEdit ? "Click to update this row" : "View only"
                          }
                          className={`group ${r.canEdit ? "cursor-pointer" : ""}`}
                        >
                          <td
                            className={`${cell} whitespace-normal min-w-[160px] font-medium text-slate-800`}
                          >
                            {r.projectName || <Empty />}
                          </td>
                          <td
                            className={`${cell} whitespace-normal min-w-[150px]`}
                          >
                            {r.vendorName || <Empty />}
                          </td>
                          <td
                            className={cell}
                            onClick={
                              r.purchaseOrderId != null
                                ? (e) => e.stopPropagation()
                                : undefined
                            }
                          >
                            {r.purchaseOrderId != null ? (
                              <button
                                onClick={() => setOpenPoId(r.purchaseOrderId)}
                                className="font-medium text-blue-800 hover:underline"
                                title="Open the purchase order"
                              >
                                {poLabel(r)}
                              </button>
                            ) : (
                              <span className="font-medium text-slate-800">
                                {r.poNumber || "--"}
                              </span>
                            )}
                            <span className="block mt-0.5 text-[11px] text-slate-400">
                              {statusLabel(r.status)}
                            </span>
                          </td>
                          <td className={cell}>
                            {r.piNumbers.length ? (
                              r.piNumbers.join(", ")
                            ) : (
                              <Empty />
                            )}
                          </td>
                          <td
                            className={cell}
                            title={
                              r.effectiveCurrency
                                ? undefined
                                : "Not a recognised currency code — pick one in this row's form"
                            }
                          >
                            {currencyOf(r) || <Empty />}
                          </td>
                          <td className={`${cell} text-right tabular-nums`}>
                            {amount != null ? (
                              <span className="font-medium text-slate-800">
                                {formatCost(amount, currencyOf(r))}
                              </span>
                            ) : (
                              <Empty />
                            )}
                            {amount != null &&
                              r.tracking.amountProcessed == null && (
                                <FromRecords title="payments" />
                              )}
                          </td>
                          <td
                            className={`${cell} text-right tabular-nums`}
                            title={
                              amount != null && r.amountInNpr == null
                                ? "No exchange rate available for this currency"
                                : "At today's NRB selling rate"
                            }
                          >
                            {r.amountInNpr != null ? (
                              <span className="font-medium text-slate-800">
                                {formatCost(r.amountInNpr, "NPR")}
                              </span>
                            ) : (
                              <Empty />
                            )}
                          </td>
                          <td className={`${cell} tabular-nums`}>
                            {processedDate ? fmtDay(processedDate) : <Empty />}
                            {processedDate &&
                              !r.tracking.amountProcessedDate && (
                                <FromRecords title="payments" />
                              )}
                          </td>
                          {[
                            r.tracking.vendorReceivedDate,
                            r.tracking.transitDate,
                            r.tracking.customsArrivalDate,
                            r.tracking.customsClearedDate,
                          ].map((d, i) => (
                            <td key={i} className={`${cell} tabular-nums`}>
                              {d ? fmtDay(d) : <Empty />}
                            </td>
                          ))}
                          <td className={cell}>
                            {receivedBy || <Empty />}
                            {receivedBy && !r.tracking.goodsReceivedBy && (
                              <FromRecords title="goods receipt" />
                            )}
                          </td>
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

      {editing && (
        <TrackingFormModal
          row={editing === "new" ? null : editing}
          currencies={currencies}
          onClose={() => setEditing(null)}
        />
      )}
      {openPoId != null && (
        <PurchaseOrderDetailModal
          poId={openPoId}
          onClose={() => {
            setOpenPoId(null);
            void query.refetch();
          }}
        />
      )}
    </div>
  );
};

type FormState = Record<
  keyof PoTrackingFields | keyof PoTrackingEntryFields,
  string
>;

const toForm = (r: PoTrackingRow | null): FormState => {
  const t = r?.tracking;
  return {
    piNumber: r?.piNumbers.join(", ") ?? "",
    projectName: r?.projectName ?? "",
    vendorName: r?.vendorName ?? "",
    poNumber: r?.poNumber ?? "",
    amountProcessed:
      t?.amountProcessed != null ? String(t.amountProcessed) : "",
    amountProcessedDate: t?.amountProcessedDate ?? "",
    vendorReceivedDate: t?.vendorReceivedDate ?? "",
    transitDate: t?.transitDate ?? "",
    customsArrivalDate: t?.customsArrivalDate ?? "",
    customsClearedDate: t?.customsClearedDate ?? "",
    goodsReceivedBy: t?.goodsReceivedBy ?? "",
    currency: t?.currency ?? "",
  };
};

const ENTRY_FIELDS: { key: keyof PoTrackingEntryFields; label: string }[] = [
  { key: "projectName", label: "Project Name" },
  { key: "vendorName", label: "Vendor" },
  { key: "poNumber", label: "PO No." },
  { key: "piNumber", label: "PI No." },
];

const DATE_FIELDS: { key: keyof PoTrackingFields; label: string }[] = [
  { key: "amountProcessedDate", label: "Amt Processed Date" },
  { key: "vendorReceivedDate", label: "Received Date by Vendor" },
  { key: "transitDate", label: "Goods Transit Date" },
  { key: "customsArrivalDate", label: "Custom Arrived Date" },
  { key: "customsClearedDate", label: "Customs Cleared Date" },
];

/**
 * The popup for one row. A purchase order's row only takes the tracking fields (blank Amount / Received By fall
 * back to the PO's records); a manual entry — new (row = null) or existing — also types PI, project, vendor and PO No.
 */
const TrackingFormModal: React.FC<{
  row: PoTrackingRow | null;
  currencies: PoTrackingCurrency[];
  onClose: () => void;
}> = ({ row, currencies, onClose }) => {
  const save = useSavePoTrackingMutation();
  const remove = useDeletePoTrackingEntryMutation();
  const isPo = row?.purchaseOrderId != null;
  const initial = useMemo(() => toForm(row), [row]);
  const [form, setForm] = useState<FormState>(initial);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = (key: keyof FormState, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));
  // What the amount is in right now: the pick, else the row's own currency (NPR for a new entry).
  const currency = form.currency || (row ? currencyOf(row) : "") || "NPR";
  // The dropdown's options; a code already on the row stays selectable even if NRB isn't publishing it today.
  const currencyOptions =
    form.currency && !currencies.some((c) => c.code === form.currency)
      ? [...currencies, { code: form.currency, name: form.currency }]
      : currencies;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount =
      form.amountProcessed.trim() === "" ? null : Number(form.amountProcessed);
    if (amount !== null && (!Number.isFinite(amount) || amount < 0))
      return setError("Enter a valid amount processed.");
    if (!isPo && !ENTRY_FIELDS.some((f) => form[f.key].trim()))
      return setError("Enter at least a PI, project, vendor or PO No.");
    setError(null);
    try {
      await save.mutateAsync({
        purchaseOrderId: row?.purchaseOrderId,
        entryId: row?.entryId,
        fields: {
          amountProcessed: amount,
          amountProcessedDate: form.amountProcessedDate || null,
          vendorReceivedDate: form.vendorReceivedDate || null,
          transitDate: form.transitDate || null,
          customsArrivalDate: form.customsArrivalDate || null,
          customsClearedDate: form.customsClearedDate || null,
          goodsReceivedBy: form.goodsReceivedBy.trim() || null,
          currency: form.currency || null,
          ...(isPo
            ? {}
            : {
                piNumber: form.piNumber.trim() || null,
                projectName: form.projectName.trim() || null,
                vendorName: form.vendorName.trim() || null,
                poNumber: form.poNumber.trim() || null,
              }),
        },
      });
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to save."));
    }
  };

  const deleteEntry = async () => {
    if (row?.entryId == null) return;
    try {
      await remove.mutateAsync(row.entryId);
      setConfirmDelete(false);
      onClose();
    } catch (err) {
      setConfirmDelete(false);
      setError(getErrorMessage(err, "Failed to delete the entry."));
    }
  };

  const title = !row
    ? "New Entry"
    : isPo
      ? `Track ${poLabel(row)}`
      : `Edit Entry${row.poNumber ? ` ${row.poNumber}` : ""}`;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
        onClick={onClose}
      >
        <form
          onSubmit={submit}
          className="flex flex-col w-full max-w-2xl max-h-full overflow-hidden bg-white shadow-2xl rounded-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between flex-shrink-0 px-5 py-3 border-b border-slate-200">
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold text-slate-900">
                {title}
              </h3>
              <p className="text-[12px] text-slate-500 truncate">
                {isPo && row
                  ? [row.vendorName, row.projectName, row.piNumbers.join(", ")]
                      .filter(Boolean)
                      .join(" · ") || "Purchase order"
                  : "For an order that isn't in the app as a purchase order"}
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {!isPo &&
                ENTRY_FIELDS.map((f, i) => (
                  <div key={f.key}>
                    <label className={labelCls}>{f.label}</label>
                    <input
                      autoFocus={i === 0}
                      value={form[f.key]}
                      onChange={(e) => set(f.key, e.target.value)}
                      placeholder={f.label}
                      className={inputCls}
                    />
                  </div>
                ))}
              <div>
                <label className={labelCls}>Currency</label>
                <select
                  value={form.currency}
                  onChange={(e) => set("currency", e.target.value)}
                  className={inputCls}
                >
                  <option value="">
                    {isPo
                      ? `From purchase order (${row?.currency || "NPR"})`
                      : "NPR (default)"}
                  </option>
                  {currencyOptions.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Amt Processed ({currency})</label>
                <input
                  autoFocus={isPo}
                  inputMode="decimal"
                  value={form.amountProcessed}
                  onChange={(e) =>
                    set(
                      "amountProcessed",
                      e.target.value.replace(/[^0-9.]/g, ""),
                    )
                  }
                  placeholder={
                    row?.paymentsTotal != null
                      ? `${row.paymentsTotal} (from payments)`
                      : "Amount"
                  }
                  className={inputCls}
                />
              </div>
              {DATE_FIELDS.map((f) => (
                <div key={f.key}>
                  <label className={labelCls}>{f.label}</label>
                  <input
                    type="date"
                    value={form[f.key]}
                    onChange={(e) => set(f.key, e.target.value)}
                    className={inputCls}
                  />
                </div>
              ))}
              <div>
                <label className={labelCls}>Goods Received By</label>
                <input
                  value={form.goodsReceivedBy}
                  onChange={(e) => set("goodsReceivedBy", e.target.value)}
                  placeholder={
                    row?.goodsReceiptBy
                      ? `${row.goodsReceiptBy} (from goods receipt)`
                      : "Name"
                  }
                  className={inputCls}
                />
              </div>
            </div>
            {isPo && (
              <p className="mt-4 text-[11.5px] text-slate-500">
                Leave Currency, Amt Processed or Goods Received By blank to use
                what the purchase order, its payments and its goods receipts
                say.
              </p>
            )}
          </div>

          <div className="flex items-center flex-shrink-0 gap-2 px-5 py-3 border-t border-slate-100">
            {row?.entryId != null && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium text-red-600 border border-red-200 rounded-lg hover:bg-red-50"
              >
                <Trash2 size={13} /> Delete
              </button>
            )}
            <div className="flex justify-end flex-1 gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-[12px] font-medium border rounded-lg text-slate-600 border-slate-200 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={(!dirty && !!row) || save.isPending}
                className={primaryBtnCls}
              >
                {save.isPending && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}{" "}
                {row ? "Save Changes" : "Add Entry"}
              </button>
            </div>
          </div>
        </form>
      </div>

      <ConfirmationModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteEntry}
        title="Delete Entry"
        message="Delete this manual entry? This can't be undone."
        confirmText="Delete"
        isLoading={remove.isPending}
      />
    </>
  );
};

export default TrackPO;