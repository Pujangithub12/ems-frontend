import React from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, Loader2, Package } from "lucide-react";
import { getErrorMessage } from "../../../lib/errors";
import { formatPoMoney } from "../../procurement/utils/poLineItems";
import { usePortalOperations } from "../hooks/usePortalSummary";
import type { PortalAttendance } from "../api/portal.api";
import { OrgTag } from "./PortalTaskRow";

const PO_STATUS: Record<string, { label: string; cls: string }> = {
  created: { label: "Created", cls: "bg-slate-100 text-slate-600" },
  sent: { label: "Sent", cls: "bg-amber-50 text-amber-800" },
  accepted: { label: "Accepted", cls: "bg-emerald-50 text-emerald-700" },
  completed: { label: "Completed", cls: "bg-blue-50 text-blue-800" },
  cancelled: { label: "Cancelled", cls: "bg-red-50 text-red-700" },
};

/** Same colours as the Attendance page. */
const MARKS: { key: "present" | "absent" | "on_leave" | "site_visit" | "unmarked"; label: string; bar: string }[] = [
  { key: "present", label: "Present", bar: "bg-emerald-500" },
  { key: "absent", label: "Absent", bar: "bg-red-500" },
  { key: "on_leave", label: "On leave", bar: "bg-violet-500" },
  { key: "site_visit", label: "Site visit", bar: "bg-sky-500" },
  { key: "unmarked", label: "Not marked", bar: "bg-slate-300" },
];

/** One line per currency — different currencies are never added together. */
const Money: React.FC<{ totals: Record<string, number> }> = ({ totals }) => {
  const entries = Object.entries(totals).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <>
      {entries.map(([currency, amount]) => (
        <span key={currency} className="block whitespace-nowrap">
          {formatPoMoney(amount, currency)}
        </span>
      ))}
    </>
  );
};

const sumTotals = (list: Record<string, number>[]) => {
  const out: Record<string, number> = {};
  for (const t of list) for (const [c, n] of Object.entries(t)) out[c] = (out[c] ?? 0) + n;
  return out;
};

const AttendanceRow: React.FC<{ row: PortalAttendance; onOpen: () => void }> = ({ row, onOpen }) => (
  <button onClick={onOpen} className="w-full px-4 py-3 text-left transition-colors border-b border-slate-100 last:border-b-0 hover:bg-slate-50">
    <div className="flex items-center gap-2 text-[12.5px]">
      <span className="flex-1 min-w-0 font-medium text-slate-900 truncate" title={row.name}>
        {row.name}
      </span>
      <span className="flex-shrink-0 text-[11.5px] text-slate-500">
        {row.present} of {row.total} present
      </span>
    </div>
    <div className="flex h-2 mt-2 overflow-hidden rounded-full bg-slate-100">
      {MARKS.map((m) =>
        row[m.key] > 0 ? <span key={m.key} className={m.bar} style={{ width: `${(row[m.key] / row.total) * 100}%` }} title={`${m.label}: ${row[m.key]}`} /> : null,
      )}
    </div>
    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[11px] text-slate-500">
      {MARKS.filter((m) => row[m.key] > 0).map((m) => (
        <span key={m.key} className="inline-flex items-center gap-1">
          <span className={`w-2 h-2 rounded-sm ${m.bar}`} /> {m.label} <b className="text-slate-800 tabular-nums">{row[m.key]}</b>
        </span>
      ))}
    </div>
    {row.organizationIds.length > 1 && <p className="mt-1 text-[10.5px] text-slate-400">Shared attendance list, counted once</p>}
  </button>
);

/** Purchase orders and today's attendance across organizations. Sections the user has no access to anywhere are left out. */
const PortalOperations: React.FC<{ orgFilter: number | "" }> = ({ orgFilter }) => {
  const navigate = useNavigate();
  const { data, isLoading, isError, error } = usePortalOperations();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="w-5 h-5 text-blue-900 animate-spin" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="flex items-center gap-2 px-4 py-3 mt-5 text-[12.5px] text-red-700 border border-red-100 rounded-lg bg-red-50">
        <AlertCircle className="flex-shrink-0 w-4 h-4" /> {getErrorMessage(error, "Unable to load procurement and attendance.")}
      </div>
    );
  }

  const inFilter = (id: number) => orgFilter === "" || id === orgFilter;
  const poOrgs = data.purchaseOrders.organizations.filter((o) => inFilter(o.id));
  const recent = data.purchaseOrders.recent.filter((p) => inFilter(p.organizationId));
  const attendance = data.attendance.filter((a) => a.organizationIds.some(inFilter));
  const nameOf = new Map(data.purchaseOrders.organizations.map((o) => [o.id, o.name] as const));
  const showPo = poOrgs.length > 0;
  const showAttendance = attendance.length > 0;
  if (!showPo && !showAttendance) return null;

  const cardCls = "overflow-hidden bg-white border shadow-sm rounded-xl border-slate-200";

  return (
    <div className="grid items-start grid-cols-1 gap-5 mt-5 lg:grid-cols-3">
      {showPo && (
        <section className={`${cardCls} ${showAttendance ? "lg:col-span-2" : "lg:col-span-3"}`}>
          <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
            <h3 className="font-semibold text-[13.5px] text-slate-900">Purchase orders</h3>
            <span className="text-[11px] text-slate-400">totals include VAT</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="text-[10.5px] uppercase tracking-wide text-slate-400 border-b border-slate-100">
                  <th className="px-4 py-2 font-medium text-left">Organization</th>
                  <th className="px-3 py-2 font-medium text-right">Open</th>
                  <th className="px-3 py-2 font-medium text-right">Open value</th>
                  <th className="px-3 py-2 font-medium text-right">This month</th>
                  <th className="px-4 py-2 font-medium text-right">Month value</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {poOrgs.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => navigate(`/${o.id}/purchase-orders`)}
                    className="align-top border-b cursor-pointer border-slate-100 last:border-b-0 hover:bg-slate-50"
                  >
                    <td className="px-4 py-2.5 font-medium text-slate-900">{o.name}</td>
                    <td className="px-3 py-2.5 text-right text-slate-700">
                      {o.open} <span className="text-slate-400">/ {o.total}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700">
                      <Money totals={o.openValue} />
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-700">{o.thisMonth}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">
                      <Money totals={o.monthValue} />
                    </td>
                  </tr>
                ))}
              </tbody>
              {poOrgs.length > 1 && (
                <tfoot className="font-semibold tabular-nums bg-slate-50 text-slate-900">
                  <tr className="align-top border-t border-slate-200">
                    <td className="px-4 py-2.5">All</td>
                    <td className="px-3 py-2.5 text-right">
                      {poOrgs.reduce((n, o) => n + o.open, 0)} <span className="font-normal text-slate-400">/ {poOrgs.reduce((n, o) => n + o.total, 0)}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Money totals={sumTotals(poOrgs.map((o) => o.openValue))} />
                    </td>
                    <td className="px-3 py-2.5 text-right">{poOrgs.reduce((n, o) => n + o.thisMonth, 0)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Money totals={sumTotals(poOrgs.map((o) => o.monthValue))} />
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {recent.length > 0 && (
            <>
              <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wide border-y text-slate-400 bg-slate-50/60 border-slate-100">Recent</div>
              {recent.map((p) => {
                const status = PO_STATUS[p.status] ?? PO_STATUS.created;
                return (
                  <button
                    key={p.id}
                    onClick={() => navigate(`/${p.organizationId}/purchase-orders/${p.id}`)}
                    className="flex items-center w-full gap-3 px-4 py-2.5 text-left transition-colors border-b border-slate-100 last:border-b-0 hover:bg-slate-50"
                  >
                    <Package className="flex-shrink-0 w-4 h-4 text-slate-400" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[12.5px] font-medium text-slate-900 truncate">
                        {p.poNumber || `#${p.id}`}
                        <span className="font-normal text-slate-500">{p.vendorName ? ` · ${p.vendorName}` : ""}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                        <OrgTag name={nameOf.get(p.organizationId) ?? "—"} />
                        {p.projectName && <span className="truncate max-w-[180px]">{p.projectName}</span>}
                      </span>
                    </span>
                    <span className={`flex-shrink-0 px-2 py-0.5 rounded-full text-[10.5px] font-medium ${status.cls}`}>{status.label}</span>
                    <span className="hidden sm:block flex-shrink-0 min-w-[110px] text-right text-[12.5px] font-medium text-slate-800 tabular-nums">
                      {formatPoMoney(p.grandTotal, p.currency)}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </section>
      )}

      {showAttendance && (
        <section className={`${cardCls} ${showPo ? "" : "lg:col-span-3"}`}>
          <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
            <h3 className="font-semibold text-[13.5px] text-slate-900">Attendance today</h3>
            <ArrowRight className="w-3.5 h-3.5 ml-auto text-slate-300" />
          </div>
          {attendance.map((a) => {
            const target = a.organizationIds.find(inFilter) ?? a.organizationIds[0];
            return <AttendanceRow key={a.organizationIds.join("-")} row={a} onOpen={() => navigate(`/${target}/attendance`)} />;
          })}
        </section>
      )}
    </div>
  );
};

export default PortalOperations;
