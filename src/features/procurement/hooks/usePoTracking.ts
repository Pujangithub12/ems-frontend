import { useMutation, useQuery, useQueryClient } from "../../../lib/scopedQuery";
import { queryKeys } from "../../../lib/queryKeys";
import { useOrganizationId } from "../../../hooks/useOrganizationId";
import {
  createPoTrackingEntry,
  deletePoTrackingEntry,
  removePoTrackingRow,
  restorePoTrackingRow,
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

/**
 * Saves a row: a purchase order's tracking (purchaseOrderId), an existing manual entry (entryId), or a new entry
 * (neither). Only the fields given are changed, so one cell can be saved on its own.
 */
export function useSavePoTrackingMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      purchaseOrderId,
      entryId,
      fields,
    }: {
      purchaseOrderId?: number | null;
      entryId?: number | null;
      fields: Partial<PoTrackingFields & PoTrackingEntryFields>;
    }) => {
      if (purchaseOrderId != null)
        return savePoTracking(purchaseOrderId, fields);
      return entryId != null
        ? updatePoTrackingEntry(entryId, fields)
        : createPoTrackingEntry(fields);
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.poTracking(wsId) }),
  });
}

/** Deletes a row: a manual entry for good, a purchase order's row only from Track PO (restore brings it back). */
export function useDeletePoTrackingRowMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      purchaseOrderId,
      entryId,
    }: {
      purchaseOrderId: number | null;
      entryId: number | null;
    }) =>
      purchaseOrderId != null
        ? removePoTrackingRow(purchaseOrderId)
        : deletePoTrackingEntry(entryId!),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.poTracking(wsId) }),
  });
}

export function useRestorePoTrackingRowMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (purchaseOrderId: number) =>
      restorePoTrackingRow(purchaseOrderId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.poTracking(wsId) }),
  });
}
