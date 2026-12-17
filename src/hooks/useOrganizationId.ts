import { useContext } from "react";
import { useParams } from "react-router-dom";
import { OrgScopeContext } from "../features/procurement/portal/orgScope";

/**
 * Reads the active organization id from the URL's :organizationId param — or, inside the EMS Workspace's
 * single-organization procurement scope (a record's popup, a "new record" form), that organization's id, so cache
 * keys and links follow the record's own organization. See features/procurement/portal/orgScope.tsx.
 */
export function useOrganizationId(): number {
  const { organizationId } = useParams<{ organizationId: string }>();
  const scope = useContext(OrgScopeContext);
  if (scope?.mode === "single") return scope.org.id;
  return Number(organizationId);
}
