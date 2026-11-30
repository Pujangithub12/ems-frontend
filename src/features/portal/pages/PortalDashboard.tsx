import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CalendarX2,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Flag,
  ListTodo,
  Loader2,
  MapPin,
  PartyPopper,
  Receipt,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "../../../context/AuthProvider";
import { getErrorMessage } from "../../../lib/errors";
import ErrorBanner from "../../../components/ErrorBanner";
import { formatDate } from "../../tasks/utils/taskDisplay";
import PortalTaskRow, { OrgTag } from "../components/PortalTaskRow";
import { usePortalOperations, usePortalSummary } from "../hooks/usePortalSummary";
import PortalOperations from "../components/PortalOperations";
import type { PortalApprovalType, PortalOrganization } from "../api/portal.api";

const APPROVAL_META: Record<PortalApprovalType, { label: string; icon: React.ElementType; cls: string; path: string }> = {
  leave: { label: "Leave", icon: CalendarDays, cls: "bg-violet-50 text-violet-700", path: "attendance" },
  sitevisit: { label: "Site visit", icon: MapPin, cls: "bg-sky-50 text-sky-700", path: "approvals" },
  expense: { label: "Expense", icon: Receipt, cls: "bg-emerald-50 text-emerald-700", path: "approvals" },
  requisition: { label: "Requisition", icon: ClipboardList, cls: "bg-amber-50 text-amber-700", path: "requisition" },
};

const EVENT_META: Record<string, { label: string; icon: React.ElementType; cls: string }> = {
  event: { label: "Event", icon: CalendarDays, cls: "bg-blue-50 text-blue-800" },
  holiday: { label: "Holiday", icon: PartyPopper, cls: "bg-red-50 text-red-700" },
  deadline: { label: "Deadline", icon: Flag, cls: "bg-amber-50 text-amber-700" },
};

const ROLE_LABEL: Record<string, string> = { super_admin: "Super admin", admin: "Admin", finance: "Finance", user: "Member" };

const TASK_STEP = 8;
const APPROVAL_STEP = 6;

const Card: React.FC<{ title: string; subtitle?: string; className?: string; children: React.ReactNode }> = ({
  title,
  subtitle,
  className = "",
  children,
}) => (
  <section className={`flex flex-col overflow-hidden bg-white border shadow-sm rounded-xl border-slate-200 ${className}`}>
    <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
      <h3 className="font-semibold text-[13.5px] text-slate-900">{title}</h3>
      {subtitle && <span className="text-[11px] text-slate-400">{subtitle}</span>}
    </div>
    <div className="flex-1">{children}</div>
  </section>
);

const Empty: React.FC<{ icon: React.ElementType; title: string; text: string }> = ({ icon: Icon, title, text }) => (
  <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
    <div className="flex items-center justify-center w-11 h-11 mb-2.5 rounded-full bg-slate-50 ring-1 ring-slate-200">
      <Icon className="w-5 h-5 text-slate-400" />
    </div>
    <div className="font-medium text-[13px] text-slate-900">{title}</div>
    <div className="text-slate-400 text-[12px] mt-0.5 max-w-xs">{text}</div>
  </div>
);

const ShowMore: React.FC<{ remaining: number; onClick: () => void }> = ({ remaining, onClick }) =>
  remaining > 0 ? (
    <button onClick={onClick} className="w-full px-4 py-2.5 text-[12px] font-medium text-blue-900 hover:bg-slate-50 transition-colors">
      Show more ({remaining} left)
    </button>
  ) : null;

/**
 * Dashboard of the default organization ("EMS Workspace"): a read-only summary of every organization the signed-in
 * user belongs to. Clicking anything switches to that organization and opens the page it lives on.
 */
const PortalDashboard: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data, isLoading, isError, error, isFetching, refetch } = usePortalSummary();
  const operations = usePortalOperations();

  const [orgFilter, setOrgFilter] = useState<number | "">("");
  const [taskLimit, setTaskLimit] = useState(TASK_STEP);
  const [approvalLimit, setApprovalLimit] = useState(APPROVAL_STEP);

  const orgById = useMemo(() => new Map((data?.organizations ?? []).map((o) => [o.id, o] as const)), [data]);
  const orgName = (id: number) => orgById.get(id)?.name ?? "—";
  const inFilter = (id: number) => orgFilter === "" || id === orgFilter;
  const open = (organizationId: number, page: string) => navigate(`/${organizationId}/${page}`);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-6 h-6 text-blue-900 animate-spin" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="p-6">
        <ErrorBanner message={getErrorMessage(error, "Unable to load your summary.")} />
      </div>
    );
  }

  // The portal itself isn't a company — only show its card if something was actually put in it.
  const hasContent = (o: PortalOrganization) => o.activeProjects + o.openTasks + o.myOpenTasks + o.pendingApprovals > 0;
  const orgCards = data.organizations.filter((o) => !o.isPortal || hasContent(o));
  const tasks = data.myTasks.items.filter((t) => inFilter(t.organizationId));
  const approvals = data.approvals.items.filter((a) => inFilter(a.organizationId));
  const events = data.events.filter((e) => inFilter(e.organizationId));

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = user?.fullName?.split(" ")[0] || "there";

  const stats = [
    { label: "My open tasks", value: data.myTasks.open, icon: ListTodo, color: "#2563eb" },
    { label: "Due today", value: data.myTasks.dueToday, icon: CalendarDays, color: "#d97706" },
    { label: "Overdue", value: data.myTasks.overdue, icon: AlertTriangle, color: "#dc2626" },
    { label: "Waiting for me", value: data.approvals.total, icon: ClipboardCheck, color: "#7c3aed" },
  ];

  return (
    <div className="w-full min-h-full px-4 py-5 bg-[#F7F8FA] sm:px-6 lg:px-8 lg:py-6">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <p className="text-[12px] font-medium text-slate-400">
            {now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
          </p>
          <h2 className="mt-0.5 font-semibold text-[22px] tracking-tight text-slate-900">
            {greeting}, {firstName}
          </h2>
          <p className="text-slate-500 mt-0.5 text-[12.5px]">
            Everything across your {orgCards.length} organization{orgCards.length === 1 ? "" : "s"}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={orgFilter}
            onChange={(e) => {
              setOrgFilter(e.target.value ? Number(e.target.value) : "");
              setTaskLimit(TASK_STEP);
              setApprovalLimit(APPROVAL_STEP);
            }}
            aria-label="Show one organization"
            className="max-w-[240px] px-3 py-2 text-[12.5px] bg-white border border-slate-200 rounded-lg shadow-sm outline-none focus:border-blue-400"
          >
            <option value="">All organizations</option>
            {orgCards.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              void refetch();
              void operations.refetch();
            }}
            className="flex items-center justify-center w-9 h-9 bg-white border rounded-lg shadow-sm text-slate-500 border-slate-200 hover:bg-slate-50"
            title="Refresh"
          >
            <RefreshCw size={14} className={isFetching || operations.isFetching ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {/* Totals across all organizations */}
      <div className="grid grid-cols-2 gap-3 mb-5 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="relative p-4 overflow-hidden bg-white border shadow-sm rounded-xl border-slate-200">
            <span className="absolute inset-x-0 top-0 h-1" style={{ background: s.value > 0 ? s.color : "#e2e8f0" }} />
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-slate-500">{s.label}</span>
              <span className="flex items-center justify-center w-8 h-8 rounded-lg" style={{ background: `${s.color}14` }}>
                <s.icon className="w-4 h-4" style={{ color: s.color }} />
              </span>
            </div>
            <div className="mt-2 text-[26px] font-bold leading-none tabular-nums" style={{ color: s.value > 0 ? s.color : "#0f172a" }}>
              {s.value}
            </div>
            <div className="mt-1.5 text-[11px] text-slate-400">all organizations</div>
          </div>
        ))}
      </div>

      {/* Organizations */}
      <h3 className="mb-2 font-semibold text-[13.5px] text-slate-900">Organizations</h3>
      <div className="grid grid-cols-1 gap-3 mb-5 sm:grid-cols-2 xl:grid-cols-4">
        {orgCards.filter((o) => inFilter(o.id)).map((o) => (
          <button
            key={o.id}
            // The portal's own dashboard is this page, so its card opens its tasks instead.
            onClick={() => open(o.id, o.isPortal ? "tasks" : "dashboard")}
            className="p-4 text-left transition-all bg-white border shadow-sm group rounded-xl border-slate-200 hover:shadow-md hover:-translate-y-0.5"
          >
            <div className="flex items-start gap-2.5">
              <span className="flex items-center justify-center flex-shrink-0 text-[13px] font-semibold text-white rounded-lg w-9 h-9 bg-blue-900">
                {o.name.charAt(0).toUpperCase()}
              </span>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-[13px] text-slate-900 truncate" title={o.name}>
                  {o.name}
                </div>
                <div className="text-[11px] text-slate-400">{ROLE_LABEL[o.role] ?? o.role}</div>
              </div>
              <ArrowRight className="flex-shrink-0 w-4 h-4 text-slate-300 group-hover:text-blue-900" />
            </div>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {[
                { label: "Projects", value: o.activeProjects, hot: false },
                { label: "Open tasks", value: o.openTasks, hot: false },
                { label: "Overdue", value: o.overdueTasks, hot: o.overdueTasks > 0 },
              ].map((c) => (
                <div key={c.label} className="px-2 py-1.5 rounded-lg bg-slate-50">
                  <div className={`text-[15px] font-semibold leading-tight tabular-nums ${c.hot ? "text-red-600" : "text-slate-900"}`}>{c.value}</div>
                  <div className="text-[10.5px] text-slate-400">{c.label}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-2.5 text-[11px] text-slate-500">
              <span>{o.myOpenTasks} assigned to me</span>
              {o.pendingApprovals > 0 && <span className="font-medium text-violet-700">· {o.pendingApprovals} waiting for me</span>}
            </div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="My tasks" subtitle={`${orgFilter === "" ? data.myTasks.open : orgById.get(orgFilter)?.myOpenTasks ?? 0} open`}>
          {tasks.length === 0 ? (
            <Empty icon={CheckCircle2} title="You're all caught up" text="No open tasks are assigned to you here." />
          ) : (
            <>
              {tasks.slice(0, taskLimit).map((t) => (
                <PortalTaskRow key={t.id} task={t} organizationName={orgName(t.organizationId)} onOpen={() => open(t.organizationId, "tasks")} />
              ))}
              <ShowMore remaining={tasks.length - taskLimit} onClick={() => setTaskLimit((n) => n + TASK_STEP * 2)} />
            </>
          )}
        </Card>

        <div className="flex flex-col gap-5">
          <Card title="Waiting for me" subtitle={approvals.length ? `${approvals.length} to approve` : undefined}>
            {approvals.length === 0 ? (
              <Empty icon={ClipboardCheck} title="Nothing to approve" text="Requests you can approve will show up here." />
            ) : (
              <>
                {approvals.slice(0, approvalLimit).map((a) => {
                  const meta = APPROVAL_META[a.type];
                  return (
                    <button
                      key={`${a.type}-${a.id}`}
                      onClick={() => open(a.organizationId, meta.path)}
                      className="flex items-start w-full gap-2.5 px-4 py-3 text-left transition-colors border-b border-slate-100 last:border-b-0 hover:bg-slate-50"
                    >
                      <span className={`flex items-center justify-center flex-shrink-0 w-8 h-8 rounded-lg ${meta.cls}`}>
                        <meta.icon className="w-4 h-4" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[12.5px] font-medium text-slate-900 truncate">{a.title}</span>
                        <span className="block text-[11px] text-slate-500 truncate">
                          {meta.label}
                          {a.requester ? ` · ${a.requester}` : ""}
                          {a.date ? ` · ${formatDate(a.date)}` : ""}
                        </span>
                        <span className="flex mt-1 text-[11px]">
                          <OrgTag name={orgName(a.organizationId)} />
                        </span>
                      </span>
                    </button>
                  );
                })}
                <ShowMore remaining={approvals.length - approvalLimit} onClick={() => setApprovalLimit((n) => n + APPROVAL_STEP * 2)} />
              </>
            )}
          </Card>

          <Card title="Today's schedule">
            {events.length === 0 ? (
              <Empty icon={CalendarX2} title="Nothing scheduled today" text="Events and deadlines from all your calendars show up here." />
            ) : (
              events.map((ev) => {
                const meta = EVENT_META[ev.type] ?? EVENT_META.event;
                return (
                  <button
                    key={ev.id}
                    onClick={() => open(ev.organizationId, "calendar")}
                    className="flex items-start w-full gap-2.5 px-4 py-3 text-left transition-colors border-b border-slate-100 last:border-b-0 hover:bg-slate-50"
                  >
                    <span className={`flex items-center justify-center flex-shrink-0 w-8 h-8 rounded-lg ${meta.cls}`}>
                      <meta.icon className="w-4 h-4" />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[12.5px] font-medium text-slate-900 truncate">{ev.title}</span>
                      <span className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                        {meta.label} <OrgTag name={orgName(ev.organizationId)} />
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </Card>
        </div>
      </div>

      <PortalOperations orgFilter={orgFilter} />
    </div>
  );
};

export default PortalDashboard;
