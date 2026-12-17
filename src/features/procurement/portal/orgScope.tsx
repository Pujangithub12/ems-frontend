import React, { createContext, useContext, useMemo, useState } from "react";
import { Building2, X } from "lucide-react";
import { useParams, useSearchParams } from "react-router-dom";
import { AuthContext, useAuth, type Organization } from "../../../context/AuthProvider";
import { inOrganization } from "../../../api/axios";

/**
 * Procurement in the EMS Workspace (the portal organization).
 *
 * The portal has no procurement records of its own. Its Procurement pages combine the records of every organization
 * where the signed-in user has procurement access, and every change is sent to the record's own organization (the
 * backend applies that organization's role and access rules exactly as if the user were working inside it).
 *
 * Two kinds of scope:
 *  - "all": a combined list page. Queries run once per organization and are merged (see lib/scopedQuery.ts); every
 *    merged row carries `_org` ({ id, name, role }).
 *  - "single": one organization, e.g. a record's detail popup or a "new record" form. Queries, mutations and
 *    useOrganizationId() all point at that organization, and useAuth().user.role is the user's role there.
 *
 * Outside the portal there is no scope and everything behaves as before.
 */

/** Roles that open the Procurement pages (see RequireProcurementAccess in App.tsx). */
export const PROCUREMENT_ROLES = ["super_admin", "admin", "finance"];

export type ScopeOrg = { id: number; name: string; role: string };

export type OrgScopeValue =
  | { mode: "all"; portalId: number; orgs: ScopeOrg[] }
  | { mode: "single"; portalId: number; org: ScopeOrg; orgs: ScopeOrg[] };

export const OrgScopeContext = createContext<OrgScopeValue | null>(null);

/** The current procurement scope in the EMS Workspace, or null when not in the portal. */
export function useOrgScope(): OrgScopeValue | null {
  return useContext(OrgScopeContext);
}

/** True on the EMS Workspace's combined procurement pages (not inside a single organization's popup). */
export function useIsPortalAll(): boolean {
  return useContext(OrgScopeContext)?.mode === "all";
}

/** Tag added to every row of a combined list: which organization it came from, and the user's role there. */
export type OrgTag = { _org?: ScopeOrg };

/** Whether `id` is the EMS Workspace (portal) organization. */
export function isPortalOrganization(organizations: Organization[], id: number): boolean {
  return organizations.some((o) => o.id === id && o.isPortal);
}

/** Organizations (other than the portal) where the user can open the Procurement pages. */
export function procurementOrgs(organizations: Organization[]): ScopeOrg[] {
  return organizations
    .filter((o) => !o.isPortal && !!o.myRole && PROCUREMENT_ROLES.includes(o.myRole))
    .map((o) => ({ id: o.id, name: o.name, role: o.myRole as string }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const ROLE_RANK: Record<string, number> = { finance: 1, admin: 2, super_admin: 3 };

/** The strongest of the user's procurement roles, used for page-level buttons on the combined pages. */
function bestRole(orgs: ScopeOrg[]): string {
  return orgs.reduce((best, o) => ((ROLE_RANK[o.role] ?? 0) > (ROLE_RANK[best] ?? 0) ? o.role : best), "user");
}

/** Replaces useAuth()'s role (and organization) inside a scope so page code that checks user.role keeps working. */
function ScopedAuth({ role, organization, children }: { role: string; organization?: Organization; children: React.ReactNode }) {
  const auth = useAuth();
  const value = useMemo(
    () => ({ ...auth, user: auth.user ? { ...auth.user, role } : auth.user, organization: organization ?? auth.organization }),
    [auth, role, organization],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Wraps a procurement page. In the portal it provides the combined ("all") scope, or a single organization when the
 * URL has ?org=<id> (detail pages opened from a combined list). Elsewhere it renders the page unchanged.
 */
export function PortalProcurementScope({ children }: { children: React.ReactNode }) {
  const { organizations } = useAuth();
  const [params] = useSearchParams();
  const { organizationId } = useParams<{ organizationId: string }>();
  const orgs = useMemo(() => procurementOrgs(organizations), [organizations]);
  const portalId = isPortalOrganization(organizations, Number(organizationId)) ? Number(organizationId) : null;
  if (portalId == null) return <>{children}</>;
  const fromUrl = Number(params.get("org"));
  const urlOrg = orgs.find((o) => o.id === fromUrl);
  // OrgScope needs the portal ("all") scope around it to find the organization in.
  return (
    <OrgScopeContext.Provider value={{ mode: "all", portalId, orgs }}>
      {urlOrg ? <OrgScope orgId={urlOrg.id}>{children}</OrgScope> : <ScopedAuth role={bestRole(orgs)}>{children}</ScopedAuth>}
    </OrgScopeContext.Provider>
  );
}

/**
 * Points everything inside at one organization (in the portal); outside the portal it's a no-op. Use it around a
 * record's popup (orgId = the record's `_org.id`) or a "new record" form (the organization picked for it).
 */
export function OrgScope({ orgId, children }: { orgId: number | null | undefined; children: React.ReactNode }) {
  const parent = useContext(OrgScopeContext);
  const { organizations } = useAuth();
  if (!parent || orgId == null) return <>{children}</>;
  const org = parent.orgs.find((o) => o.id === orgId);
  if (!org) return <>{children}</>;
  const organization = organizations.find((o) => o.id === org.id);
  return (
    <OrgScopeContext.Provider value={{ mode: "single", portalId: parent.portalId, org, orgs: parent.orgs }}>
      <ScopedAuth role={org.role} organization={organization}>
        {children}
      </ScopedAuth>
    </OrgScopeContext.Provider>
  );
}

/** Small "which organization" label for rows of a combined list. */
export function OrgBadge({ org }: { org?: ScopeOrg }) {
  if (!org) return null;
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-medium rounded bg-slate-100 text-slate-600 whitespace-nowrap" title={org.name}>
      <Building2 size={10} className="shrink-0" />
      <span className="truncate max-w-[140px]">{org.name}</span>
    </span>
  );
}

/**
 * "New …" in the portal: asks which organization the new record belongs to, then renders `children(orgId)` inside
 * that organization's scope. Outside the portal (or with only one choice) it renders straight away.
 * `allowed` narrows the choice, e.g. to organizations where the user may create purchase orders.
 */
export function WithPickedOrganization({
  title,
  allowed,
  onCancel,
  children,
}: {
  title: string;
  allowed?: (org: ScopeOrg) => boolean;
  onCancel: () => void;
  children: (orgId: number | null) => React.ReactNode;
}) {
  const scope = useOrgScope();
  const choices = useMemo(() => (scope ? scope.orgs.filter((o) => (allowed ? allowed(o) : true)) : []), [scope, allowed]);
  const [picked, setPicked] = useState<number | null>(() => (scope?.mode === "single" ? scope.org.id : choices.length === 1 ? choices[0].id : null));
  if (!scope) return <>{children(null)}</>;
  if (picked != null) return <OrgScope orgId={picked}>{children(picked)}</OrgScope>;
  return (
    <OrganizationPickerModal
      title={title}
      choices={choices}
      onCancel={onCancel}
      onPick={setPicked}
    />
  );
}

export function OrganizationPickerModal({
  title,
  choices,
  onCancel,
  onPick,
}: {
  title: string;
  choices: ScopeOrg[];
  onCancel: () => void;
  onPick: (orgId: number) => void;
}) {
  const [value, setValue] = useState<number | "">("");
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={onCancel}>
      <div className="w-full max-w-sm bg-white border shadow-2xl rounded-xl border-slate-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-slate-100">
          <h3 className="text-[14px] font-semibold text-slate-900">{title}</h3>
          <button onClick={onCancel} className="p-1 rounded hover:bg-slate-100 text-slate-500" title="Close">
            <X size={16} />
          </button>
        </div>
        <form
          className="p-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (value !== "") onPick(value);
          }}
        >
          {choices.length === 0 ? (
            <p className="text-[12px] text-slate-500">You can't add this in any of your organizations.</p>
          ) : (
            <>
              <label className="block text-[12px] font-medium text-slate-600">Which organization is this for?</label>
              <select
                autoFocus
                value={value}
                onChange={(e) => setValue(e.target.value ? Number(e.target.value) : "")}
                className="w-full px-3 py-2 text-[13px] bg-white border rounded-lg outline-none border-slate-200 focus:ring-2 focus:ring-blue-500"
              >
                <option value="">Choose an organization…</option>
                {choices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onCancel} className="px-3 py-1.5 text-[12px] font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
              Cancel
            </button>
            <button type="submit" disabled={value === ""} className="px-3 py-1.5 text-[12px] font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50">
              Continue
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** The organization a combined-list row came from (undefined outside the portal). */
export const orgOf = (row: unknown): ScopeOrg | undefined => (row as OrgTag | null | undefined)?._org;

/** Runs `fn` (which must start its API call synchronously) against `row`'s own organization. */
export function withRowOrg<T>(row: unknown, fn: () => T): T {
  return inOrganization(orgOf(row)?.id, fn);
}

/** Organization filter for the combined pages: "" = all organizations. Renders nothing outside the portal. */
export function OrgFilterSelect({ value, onChange }: { value: number | ""; onChange: (v: number | "") => void }) {
  const scope = useOrgScope();
  if (scope?.mode !== "all" || scope.orgs.length < 2) return null;
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : "")}
      className="px-3 py-2 text-[12px] bg-white border rounded-lg outline-none border-slate-200 text-slate-700 focus:ring-2 focus:ring-blue-500"
      title="Show one organization"
    >
      <option value="">All organizations</option>
      {scope.orgs.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

/** Keeps the rows of one organization ("" = all). */
export function filterByOrg<T>(rows: T[], orgId: number | ""): T[] {
  return orgId === "" ? rows : rows.filter((r) => orgOf(r)?.id === orgId);
}

/**
 * For pages whose create/edit form is part of the page itself (not a separate component that can sit inside
 * <OrgScope>). `begin(row's org | null, title, cb)` picks the organization the form is for (asking when it's a new
 * record on the combined page), `run(fn)` sends a save to it, and `organization` is its full record (for letterhead
 * defaults). Outside the portal, or inside a single scope, `begin` just calls `cb` and `run` changes nothing.
 */
export function useFormOrganization() {
  const scope = useOrgScope();
  const { organizations } = useAuth();
  const [orgId, setOrgId] = useState<number | undefined>(undefined);
  const [pending, setPending] = useState<{ title: string; choices: ScopeOrg[]; cb: (orgId?: number) => void } | null>(null);

  const begin = (org: ScopeOrg | null | undefined, title: string, cb: (orgId?: number) => void, allowed?: (o: ScopeOrg) => boolean) => {
    if (scope?.mode !== "all") {
      setOrgId(undefined);
      cb(undefined);
      return;
    }
    if (org) {
      setOrgId(org.id);
      cb(org.id);
      return;
    }
    const choices = scope.orgs.filter((o) => (allowed ? allowed(o) : true));
    if (choices.length === 1) {
      setOrgId(choices[0].id);
      cb(choices[0].id);
      return;
    }
    setPending({ title, choices, cb });
  };

  const picker = pending ? (
    <OrganizationPickerModal
      title={pending.title}
      choices={pending.choices}
      onCancel={() => setPending(null)}
      onPick={(id) => {
        const cb = pending.cb;
        setPending(null);
        setOrgId(id);
        cb(id);
      }}
    />
  ) : null;

  return {
    /** The form's organization in the combined view (undefined otherwise). */
    orgId,
    org: scope?.orgs.find((o) => o.id === orgId),
    /** Full organization record of `orgId`, or undefined (callers fall back to useAuth().organization). */
    organizationFor: (id: number | undefined) => (id != null ? organizations.find((o) => o.id === id) : undefined),
    begin,
    run: <T,>(fn: () => T): T => inOrganization(orgId, fn),
    picker,
  };
}

/**
 * Builds in-app links for procurement pages: `path` starts with "/" and excludes the organization segment.
 * In the EMS Workspace the link stays in the portal and carries the record's organization as ?org=<id> (from `row`,
 * else the current single scope); elsewhere it's simply /<current organization><path>.
 */
export function useRecordPath() {
  const scope = useOrgScope();
  const { organizationId } = useParams<{ organizationId: string }>();
  return (path: string, row?: unknown) => {
    if (!scope) return `/${organizationId}${path}`;
    const orgId = orgOf(row)?.id ?? (scope.mode === "single" ? scope.org.id : undefined);
    return `/${scope.portalId}${path}${orgId != null ? `${path.includes("?") ? "&" : "?"}org=${orgId}` : ""}`;
  };
}

/** Link to a list page ("back" buttons): in the EMS Workspace the combined list, elsewhere the current organization's. */
export function useListPath() {
  const scope = useOrgScope();
  const { organizationId } = useParams<{ organizationId: string }>();
  return (path: string) => `/${scope ? scope.portalId : organizationId}${path}`;
}
