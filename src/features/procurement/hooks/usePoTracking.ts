import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../../lib/queryKeys";
import { useOrganizationId } from "../../../hooks/useOrganizationId";
import {
  createPoTrackingEntry,
  deletePoTrackingEntry,
  fetchPoTracking,
  savePoTracking,
  updatePoTrackingEntry,
  type PoTrackingEntryFields,
  type PoTrackingFields,
} from "../api/poTracking.api";

export function usePoTrackingQuery() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.poTracking(wsId),
    queryFn: fetchPoTracking,
    enabled: Number.isFinite(wsId),
  });
}

/** Saves a row: a purchase order's tracking (purchaseOrderId), an existing manual entry (entryId), or a new entry (neither). */
export function useSavePoTrackingMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ purchaseOrderId, entryId, fields }: { purchaseOrderId?: number | null; entryId?: number | null; fields: PoTrackingFields & Partial<PoTrackingEntryFields> }) => {
      if (purchaseOrderId != null) return savePoTracking(purchaseOrderId, fields);
      const entry = { piNumber: null, projectName: null, vendorName: null, poNumber: null, ...fields };
      return entryId != null ? updatePoTrackingEntry(entryId, entry) : createPoTrackingEntry(entry);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.poTracking(wsId) }),
  });
}

export function useDeletePoTrackingEntryMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entryId: number) => deletePoTrackingEntry(entryId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.poTracking(wsId) }),
  });
}
