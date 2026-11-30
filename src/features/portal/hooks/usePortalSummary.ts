import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../../lib/queryKeys";
import { useOrganizationId } from "../../../hooks/useOrganizationId";
import { getPortalOperations, getPortalSummary } from "../api/portal.api";

/** Covers many organizations, whose changes don't invalidate this one's queries — so always refetch on open. */
export function usePortalSummary() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.portalSummary(wsId),
    queryFn: getPortalSummary,
    enabled: Number.isFinite(wsId),
    refetchOnMount: "always",
    refetchInterval: 60_000,
  });
}

/** Purchase orders + attendance. Heavier than the summary, so it only reloads on open / Refresh. */
export function usePortalOperations() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.portalOperations(wsId),
    queryFn: getPortalOperations,
    enabled: Number.isFinite(wsId),
    refetchOnMount: "always",
  });
}
