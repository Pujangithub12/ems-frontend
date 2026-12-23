import React, { useState } from "react";
import { Copy, Loader2, X } from "lucide-react";
import { Project } from "../../../types";
import { getErrorMessage } from "../../../lib/errors";
import { useDuplicateProject } from "../hooks/useProjects";

/**
 * "Duplicate" from a project card's menu: makes a new project from this one as a fresh start. The copy starts as
 * pending with every task and schedule row at 0% (see ProjectController.duplicateProject for exactly what's copied).
 */
const DuplicateProjectModal: React.FC<{
  project: Project;
  onClose: () => void;
  onDuplicated: (newProjectId: number) => void;
}> = ({ project, onClose, onDuplicated }) => {
  const [name, setName] = useState(`${project.name} (copy)`);
  const [includeTeam, setIncludeTeam] = useState(true);
  const [includeTasks, setIncludeTasks] = useState(true);
  const [includeSchedule, setIncludeSchedule] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mutation = useDuplicateProject();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Give the new project a name.");
    setError(null);
    try {
      const id = await mutation.mutateAsync({ id: project.id, options: { name: name.trim(), includeTeam, includeTasks, includeSchedule } });
      onDuplicated(id);
    } catch (err) {
      setError(getErrorMessage(err, "Unable to duplicate the project."));
    }
  };

  const option = (checked: boolean, set: (v: boolean) => void, label: string, hint: string) => (
    <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} className="mt-0.5 accent-blue-900" />
      <span>
        <span className="block text-[13px] font-medium text-slate-800">{label}</span>
        <span className="block text-[11.5px] text-slate-500">{hint}</span>
      </span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={() => !mutation.isPending && onClose()}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-white border shadow-2xl rounded-xl border-slate-200">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
            <Copy className="w-4 h-4 text-slate-500" /> Duplicate project
          </h3>
          <button type="button" onClick={onClose} disabled={mutation.isPending} className="p-1 rounded text-slate-500 hover:bg-slate-100" title="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div>
            <label className="block mb-1 text-[12px] font-medium text-slate-600">New project name</label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={(e) => e.target.select()}
              className="w-full px-3 py-2 text-[13px] border rounded-lg outline-none border-slate-200 focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="space-y-2">
            <div className="text-[12px] font-medium text-slate-600">Copy from "{project.name}"</div>
            {option(includeTeam, setIncludeTeam, "Team members", "The people assigned to the project.")}
            {option(includeTasks, setIncludeTasks, "Tasks", "Headings, tasks, subtasks, task assignees and dependencies — all reset to not started.")}
            {option(includeSchedule, setIncludeSchedule, "Schedule", "The Gantt chart's rows, dates and links — progress and baseline cleared.")}
            <p className="text-[11.5px] text-slate-400">
              Project details are always copied, with status set back to pending. Documents, comments and the project's
              procurement, inventory, finance and reports are not copied.
            </p>
          </div>

          {error && <div className="px-3 py-2 text-[12px] text-red-700 border border-red-200 rounded-lg bg-red-50">{error}</div>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={mutation.isPending} className="px-3 py-2 text-[12px] font-medium border rounded-lg text-slate-600 border-slate-200 hover:bg-slate-50">
            Cancel
          </button>
          <button
            type="submit"
            disabled={mutation.isPending}
            className="flex items-center gap-1.5 px-4 py-2 text-[12px] font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-60"
          >
            {mutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
            {mutation.isPending ? "Duplicating…" : "Duplicate"}
          </button>
        </div>
      </form>
    </div>
  );
};

export default DuplicateProjectModal;
