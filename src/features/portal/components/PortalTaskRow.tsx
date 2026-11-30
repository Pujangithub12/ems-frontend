import React from "react";
import { Building2, FolderKanban } from "lucide-react";
import { daysRemainingLabel, formatDate, getStatusMeta, isOverdue, StatusPill } from "../../tasks/utils/taskDisplay";
import type { PortalTask } from "../api/portal.api";

export const OrgTag: React.FC<{ name: string }> = ({ name }) => (
  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-900 max-w-[200px]">
    <Building2 className="flex-shrink-0 w-3 h-3" />
    <span className="truncate">{name}</span>
  </span>
);

/** One task of any organization; clicking it opens that organization's Tasks page. */
const PortalTaskRow: React.FC<{ task: PortalTask; organizationName: string; onOpen: () => void }> = ({ task, organizationName, onOpen }) => {
  const overdue = isOverdue(task.dueDate, task.status);
  const remaining = daysRemainingLabel(task.dueDate, task.status);
  const status = getStatusMeta(task.status);
  return (
    <button
      onClick={onOpen}
      className="flex items-center w-full gap-3 px-4 py-3 text-left transition-colors border-b border-slate-100 last:border-b-0 hover:bg-slate-50"
    >
      <span className="flex-shrink-0 w-2 h-2 rounded-full" style={{ background: status.fg }} title={status.label} />
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-medium text-slate-900 truncate">{task.title}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[11px] text-slate-500">
          <OrgTag name={organizationName} />
          {task.projectName && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 max-w-[180px]">
              <FolderKanban className="flex-shrink-0 w-3 h-3" />
              <span className="truncate">{task.projectName}</span>
            </span>
          )}
          <span>{status.label}</span>
        </span>
      </span>
      <span className="hidden sm:block flex-shrink-0 w-[76px]">
        <StatusPill type="priority" value={task.priority} />
      </span>
      <span className="flex-shrink-0 w-[112px] text-right leading-tight">
        <span className={`block text-[12px] ${overdue ? "text-red-600 font-medium" : "text-slate-700"}`}>{formatDate(task.dueDate)}</span>
        {remaining && (
          <span className={`block text-[11px] mt-0.5 ${overdue ? "text-red-500" : remaining === "Due today" ? "text-amber-600" : "text-slate-400"}`}>
            {remaining}
          </span>
        )}
      </span>
    </button>
  );
};

export default PortalTaskRow;
