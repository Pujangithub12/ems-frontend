import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, CheckCircle2, Layers, Loader2, Search } from "lucide-react";
import ErrorBanner from "../../../components/ErrorBanner";
import { getErrorMessage } from "../../../lib/errors";
import { usePortalSummary } from "../hooks/usePortalSummary";
import PortalTaskRow from "../components/PortalTaskRow";

/** Open tasks assigned to the user in any organization, grouped by organization. Read-only. */
const AllOrganizationsTasks: React.FC = () => {
  const navigate = useNavigate();
  const { data, isLoading, isError, error } = usePortalSummary();
  const [search, setSearch] = useState("");
  const [orgFilter, setOrgFilter] = useState<number | "">("");

  const groups = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.organizations
      .filter((o) => orgFilter === "" || o.id === orgFilter)
      .map((o) => ({
        org: o,
        tasks: data.myTasks.items.filter(
          (t) => t.organizationId === o.id && (!q || t.title.toLowerCase().includes(q) || (t.projectName ?? "").toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.tasks.length > 0);
  }, [data, search, orgFilter]);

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
        <ErrorBanner message={getErrorMessage(error, "Unable to load your tasks.")} />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[160px] max-w-[260px]">
          <Search className="absolute w-3.5 h-3.5 -translate-y-1/2 left-3 top-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks..."
            className="w-full py-2 pr-3 text-[13px] bg-white border border-slate-200 rounded-lg pl-9 outline-none focus:border-blue-400"
          />
        </div>
        <select
          value={orgFilter}
          onChange={(e) => setOrgFilter(e.target.value ? Number(e.target.value) : "")}
          aria-label="Show one organization"
          className="max-w-[240px] px-3 py-2 text-[13px] bg-white border border-slate-200 rounded-lg outline-none focus:border-blue-400"
        >
          <option value="">All organizations</option>
          {data.organizations.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <span className="ml-auto text-[12px] text-slate-500">
          {data.myTasks.open} open · {data.myTasks.dueToday} due today ·{" "}
          <span className={data.myTasks.overdue > 0 ? "text-red-600 font-medium" : ""}>{data.myTasks.overdue} overdue</span>
        </span>
      </div>

      {groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-white border shadow-sm rounded-xl border-slate-200">
          <CheckCircle2 className="w-6 h-6 mb-2 text-slate-400" />
          <div className="font-medium text-[13px] text-slate-900">No tasks found</div>
          <div className="text-[12px] text-slate-400">No open tasks assigned to you match.</div>
        </div>
      ) : (
        groups.map(({ org, tasks }) => (
          <section key={org.id} className="overflow-hidden bg-white border shadow-sm rounded-xl border-slate-200">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-100">
              <Building2 className="flex-shrink-0 w-4 h-4 text-blue-900" />
              <h3 className="font-semibold text-[13.5px] text-slate-900 truncate">{org.name}</h3>
              <span className="text-[11px] text-slate-400">{tasks.length}</span>
            </div>
            {tasks.map((t) => (
              <PortalTaskRow key={t.id} task={t} organizationName={org.name} onOpen={() => navigate(`/${t.organizationId}/tasks`)} />
            ))}
          </section>
        ))
      )}
      {data.myTasks.open > data.myTasks.items.length && (
        <p className="text-[12px] text-center text-slate-400">
          Showing the {data.myTasks.items.length} tasks due soonest, out of {data.myTasks.open}.
        </p>
      )}
    </div>
  );
};

/** Tasks page of the portal: everything assigned to the user first, plus the portal organization's own tasks. */
const PortalTasks: React.FC<{ ownTasks: React.ReactNode }> = ({ ownTasks }) => {
  const [view, setView] = useState<"all" | "own">("all");
  const tabs = [
    { key: "all" as const, label: "All organizations", icon: Building2 },
    { key: "own" as const, label: "This workspace only", icon: Layers },
  ];
  return (
    <div className="flex flex-col w-full min-h-full bg-slate-50/50">
      <div className="flex flex-shrink-0 gap-1 px-6 overflow-x-auto bg-white border-b no-scrollbar border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setView(t.key)}
            className={`flex items-center gap-2 px-3.5 py-3 text-[13px] border-b-2 whitespace-nowrap -mb-px transition-colors ${
              view === t.key ? "border-slate-900 text-slate-900 font-semibold" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            <t.icon className="w-3.5 h-3.5" /> {t.label}
          </button>
        ))}
      </div>
      {view === "all" ? <AllOrganizationsTasks /> : ownTasks}
    </div>
  );
};

export default PortalTasks;
