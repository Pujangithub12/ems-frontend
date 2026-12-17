import { useMutation, useQuery, useQueryClient } from "../../../lib/scopedQuery";
import { queryKeys } from "../../../lib/queryKeys";
import { useOrganizationId } from "../../../hooks/useOrganizationId";
import {
  fetchPurchaseOrderPermissions,
  fetchPurchaseOrders,
  fetchOrganizationPurchaseOrders,
  fetchPurchaseOrderDetail,
  createPurchaseOrder,
  updatePurchaseOrder,
  deletePurchaseOrder,
  addPurchaseOrderItem,
  editPurchaseOrderItem,
  deletePurchaseOrderItem,
  fetchCostSheet,
  PurchaseOrderInput,
  CreatePurchaseOrderInput,
  AddPurchaseOrderItemInput,
  EditPurchaseOrderItemInput,
} from "../api/purchaseOrder.api";

/** Thin query-hook wrappers around purchaseOrder.api.ts. */
export function usePurchaseOrdersQuery(projectId: string) {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.purchaseOrders(wsId, projectId),
    queryFn: () => fetchPurchaseOrders(projectId),
    enabled: Number.isFinite(wsId) && !!projectId,
  });
}

/** Aggregated across every project in the organization, for the sidebar Purchase Orders page. */
export function useOrganizationPurchaseOrdersQuery() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.organizationPurchaseOrders(wsId),
    queryFn: () => fetchOrganizationPurchaseOrders(),
    enabled: Number.isFinite(wsId),
  });
}

/** Whether the caller may create / delete purchase orders (a super admin grants this per person). */
export function usePurchaseOrderPermissionsQuery() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.purchaseOrderPermissions(wsId),
    queryFn: () => fetchPurchaseOrderPermissions(),
    enabled: Number.isFinite(wsId),
  });
}

export function usePurchaseOrderDetailQuery(id: number | null) {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.purchaseOrderDetail(wsId, id ?? -1),
    queryFn: () => fetchPurchaseOrderDetail(id as number),
    enabled: Number.isFinite(wsId) && !!id,
  });
}

export function useCreatePurchaseOrderMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, input }: { projectId: string | null; input: CreatePurchaseOrderInput }) =>
      createPurchaseOrder(projectId, input),
    onSuccess: (_data, { projectId }) => {
      if (projectId) queryClient.invalidateQueries({ queryKey: queryKeys.purchaseOrders(wsId, projectId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.organizationPurchaseOrders(wsId) });
    },
  });
}

export function useUpdatePurchaseOrderMutation() {
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: PurchaseOrderInput }) => updatePurchaseOrder(id, input),
  });
}

/** Proforma invoices, Finance, shipments etc. under the PO go with it, so everything of the organization is refreshed. */
export function useDeletePurchaseOrderMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deletePurchaseOrder(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all(wsId) }),
  });
}

export function useAddPurchaseOrderItemMutation() {
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: AddPurchaseOrderItemInput }) => addPurchaseOrderItem(id, input),
  });
}

export function useEditPurchaseOrderItemMutation() {
  return useMutation({
    mutationFn: ({ id, itemId, input }: { id: number; itemId: number; input: EditPurchaseOrderItemInput }) =>
      editPurchaseOrderItem(id, itemId, input),
  });
}

export function useDeletePurchaseOrderItemMutation() {
  return useMutation({
    mutationFn: ({ id, itemId }: { id: number; itemId: number }) => deletePurchaseOrderItem(id, itemId),
  });
}

export function useCostSheetQuery(id: number | null) {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.purchaseOrderCostSheet(wsId, id ?? -1),
    queryFn: () => fetchCostSheet(id as number),
    enabled: Number.isFinite(wsId) && !!id,
  });
}
