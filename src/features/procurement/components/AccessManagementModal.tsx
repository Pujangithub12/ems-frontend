import React, { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldCheck, X } from "lucide-react";
import { getErrorMessage } from "../../../lib/errors";
import { useAuth } from "../../../context/AuthProvider";
import { inOrganization } from "../../../api/axios";
import { useOrgScope, WithPickedOrganization } from "../portal/orgScope";
import { AccessInfo, AccessLevel, AccessPage, fetchAccess, saveAccess } from "../api/procurementAccess.api";

type Choice = AccessLevel;

const CHOICE_LABEL: Record<Choice, string> = { view: "View only", edit: "Can edit" };

const PAGE_NAME: Record<AccessPage, string> = {
  "purchase-orders": "Purchase Orders",
  "proforma-invoices": "Proforma Invoices",
  quotations: "Quotations",
  requisitions: "Requisitions",
  "po-tracking": "Track PO",
};

/** Pages where a super admin also decides who may create records. */
const CREATE_PAGES: AccessPage[] = ["purchase-orders"];

/** On these pages only deleting is granted here; who can edit doesn't depend on it. */
const DELETE_ONLY: AccessPage[] = ["quotations", "requisitions", "po-tracking"];

/**
 * "Access management" for a whole page — opened by super admins and finance members (finance can't change its own row). On Quotations and Requisitions it only controls who can delete. On
 * Purchase Orders and Proforma Invoices: Every admin and finance
 * member can VIEW all records on the page, and finance can always edit them; this is where a super admin
 * gives selected admins permission to EDIT any record (an admin can always edit the ones they created), and gives
 * people permission to DELETE the page's records.
 */
const AccessManagementModalInner: React.FC<{
  page: AccessPage;
  onClose: () => void;
}> = ({ page, onClose }) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // In the EMS Workspace this popup is opened for one organization (see orgScope.tsx).
  const scope = useOrgScope();
  const scopeOrgId = scope?.mode === "single" ? scope.org.id : null;
  // A finance member manages everyone else's access, but not their own.
  const lockedId = user?.role === "finance" ? Number(user.id) : null;
  const [info, setInfo] = useState<AccessInfo | null>(null);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [canDelete, setCanDelete] = useState<Record<number, boolean>>({});
  const [canCreate, setCanCreate] = useState<Record<number, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deleteOnly = DELETE_ONLY.includes(page);
  const createGrant = CREATE_PAGES.includes(page);

  const applyInfo = (data: AccessInfo) => {
    setInfo(data);
    setChoices(Object.fromEntries(data.grants.map((g) => [g.userId, g.level] as const)));
    setCanDelete(Object.fromEntries(data.grants.map((g) => [g.userId, !!g.canDelete] as const)));
    setCanCreate(Object.fromEntries(data.grants.map((g) => [g.userId, !!g.canCreate] as const)));
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    inOrganization(scopeOrgId, () => fetchAccess(page))
      .then((data) => {
        if (!cancelled) applyInfo(data);
      })
      .catch((err) => {
        if (!cancelled) setError(getErrorMessage(err, "Failed to load access settings."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, scopeOrgId]);

  const dirty = useMemo(() => {
    if (!info) return false;
    const before = new Map(info.grants.map((g) => [g.userId, g] as const));
    return info.members.some(
      (m) =>
        (choices[m.id] ?? "view") !== (before.get(m.id)?.level ?? "view") ||
        !!canDelete[m.id] !== !!before.get(m.id)?.canDelete ||
        !!canCreate[m.id] !== !!before.get(m.id)?.canCreate,
    );
  }, [info, choices, canDelete, canCreate]);

  const handleSave = async () => {
    if (!info) return;
    setSaving(true);
    setError(null);
    try {
      const grants = info.members.flatMap((m) => {
        // Viewing is the default for everyone, so only edit / delete / create permissions are sent. Finance always edits.
        const level: AccessLevel = !deleteOnly && m.role !== "finance" && choices[m.id] === "edit" ? "edit" : "view";
        const del = !!canDelete[m.id];
        const create = createGrant && m.role !== "finance" && !!canCreate[m.id];
        return level === "edit" || del || create ? [{ userId: m.id, level, canDelete: del, ...(createGrant ? { canCreate: create } : {}) }] : [];
      });
      await inOrganization(scopeOrgId, () => saveAccess(page, grants));
      // Lists and detail views are filtered by access, so make them refetch.
      void queryClient.invalidateQueries({
        predicate: (q) => q.queryKey.some((k) => typeof k === "string" && /purchaseOrder|proforma|quotation|requisition/i.test(k)),
      });
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to save access settings."));
    } finally {
      setSaving(false);
    }
  };

  const pageName = PAGE_NAME[page];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={onClose}>
      <div className={`w-full ${createGrant ? "max-w-xl" : "max-w-lg"} overflow-hidden bg-white border shadow-2xl rounded-xl border-slate-200`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-blue-900" />
            <div>
              <h3 className="text-[14px] font-semibold text-slate-900">Manage Access</h3>
              <p className="text-[11px] text-slate-500">
                {pageName} page{scope?.mode === "single" ? ` · ${scope.org.name}` : ""}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-100 text-slate-500" title="Close">
            <X size={16} />
          </button>
        </div>

        <div className="p-4">
          {error && <div className="px-3 py-2 mb-3 text-[12px] text-red-700 bg-red-50 border border-red-200 rounded">{error}</div>}

          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="w-5 h-5 text-blue-900 animate-spin" />
            </div>
          ) : info && !info.canManage ? (
            <p className="py-6 text-[12px] text-center text-slate-500">Only a super admin or finance member can manage access to the {pageName} page.</p>
          ) : info ? (
            <>
              <p className="mb-3 text-[12px] text-slate-500">
                {!deleteOnly && (
                  <>
                    Admins can view all {pageName.toLowerCase()}, but can only edit the ones they created. Give edit permission to the admins who should be able to change <strong>any</strong> of them. Finance and super admins can always edit everything.{" "}
                  </>
                )}
                {createGrant && (
                  <>
                    Finance and super admins can always <strong>create</strong> {pageName.toLowerCase()}; admins can once you tick &quot;Can create&quot; for them.{" "}
                  </>
                )}
                Only super admins can <strong>delete</strong> {pageName.toLowerCase()}, unless you tick &quot;Can delete&quot; for someone here.
                {lockedId != null && " You can't change your own access."}
              </p>
              {info.members.length === 0 ? (
                <p className="py-6 text-[12px] text-center text-slate-400">There are no admins or finance members in this organization.</p>
              ) : (
                <div className="overflow-y-auto border divide-y rounded-lg max-h-80 divide-slate-100 border-slate-200">
                  {info.members.map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-slate-800 truncate">
                          {m.fullName}
                          {m.id === lockedId && <span className="ml-1 text-[11px] font-normal text-slate-400">(you)</span>}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {m.email} · <span className="capitalize">{m.role}</span>
                        </p>
                      </div>
                      <div className="flex items-center flex-shrink-0 gap-3">
                      {createGrant && m.role === "finance" ? (
                        <span className="text-[12px] text-slate-400 whitespace-nowrap" title="Finance can always create">Can create</span>
                      ) : createGrant && (
                        <label className="flex items-center gap-1.5 text-[12px] text-slate-700 cursor-pointer whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={!!canCreate[m.id]}
                            onChange={(e) => {
                              setCanCreate((prev) => ({ ...prev, [m.id]: e.target.checked }));
                            }}
                            disabled={saving || m.id === lockedId}
                            className="w-3.5 h-3.5 accent-blue-700"
                          />
                          Can create
                        </label>
                      )}
                      <label className="flex items-center gap-1.5 text-[12px] text-slate-700 cursor-pointer whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={!!canDelete[m.id]}
                          onChange={(e) => {
                            setCanDelete((prev) => ({ ...prev, [m.id]: e.target.checked }));
                          }}
                          disabled={saving || m.id === lockedId}
                          className="w-3.5 h-3.5 accent-red-600"
                        />
                        Can delete
                      </label>
                      {deleteOnly ? null : m.role === "finance" ? (
                        <span className="px-2 py-1.5 text-[12px] text-slate-400" title="Finance can always edit">Can edit</span>
                      ) : (
                      <select
                        value={choices[m.id] ?? "view"}
                        onChange={(e) => {
                          setChoices((prev) => ({ ...prev, [m.id]: e.target.value as Choice }));
                        }}
                        disabled={saving || m.id === lockedId}
                        className="px-2 py-1.5 text-[12px] bg-white border rounded-lg border-slate-200 text-slate-700 outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        {(Object.keys(CHOICE_LABEL) as Choice[]).map((c) => (
                          <option key={c} value={c}>
                            {CHOICE_LABEL[c]}
                          </option>
                        ))}
                      </select>
                      )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-100 bg-slate-50/60">
          <button onClick={onClose} className="px-3 py-1.5 text-[12px] font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-white">
            Close
          </button>
          {info?.canManage && info.members.length > 0 && (
            <button
              onClick={handleSave}
              disabled={saving || !dirty}
              className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-60"
            >
              {saving && <Loader2 size={12} className="animate-spin" />} Save access
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

/** In the EMS Workspace, first asks which organization's access to manage (where the user is super admin or finance). */
const AccessManagementModal: React.FC<{ page: AccessPage; onClose: () => void }> = ({ page, onClose }) => (
  <WithPickedOrganization
    title={`Manage access — ${PAGE_NAME[page]}`}
    allowed={(o) => o.role === "super_admin" || o.role === "finance"}
    onCancel={onClose}
  >
    {() => <AccessManagementModalInner page={page} onClose={onClose} />}
  </WithPickedOrganization>
);

export default AccessManagementModal;
