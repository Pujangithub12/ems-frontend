import { useMutation, useQuery, useQueryClient } from "../../../lib/scopedQuery";
import { queryKeys } from "../../../lib/queryKeys";
import { useOrganizationId } from "../../../hooks/useOrganizationId";
import {
  fetchAllProformaInvoices,
  createProformaInvoice,
  createStandaloneProformaInvoice,
  updateProformaInvoice,
  deleteProformaInvoice,
  changeProformaInvoiceStatus,
  uploadProformaInvoiceFile,
  ProformaInvoiceInput,
} from "../api/proformaInvoice.api";
import { ProformaInvoiceStatus } from "../../../types";

/** Aggregated across every purchase order in the organization, for the sidebar Proforma Invoices page. */
export function useAllProformaInvoicesQuery() {
  const wsId = useOrganizationId();
  return useQuery({
    queryKey: queryKeys.allProformaInvoices(wsId),
    queryFn: () => fetchAllProformaInvoices(),
    enabled: Number.isFinite(wsId),
  });
}

/** Thin mutation-hook wrappers around proformaInvoice.api.ts — the PO detail page owns the query (fetched as part of PO detail), these just mutate and the caller refetches the PO. */
export function useCreateProformaInvoiceMutation() {
  return useMutation({
    mutationFn: ({ purchaseOrderId, input }: { purchaseOrderId: number; input: ProformaInvoiceInput }) =>
      createProformaInvoice(purchaseOrderId, input),
  });
}

export function useCreateStandaloneProformaInvoiceMutation() {
  return useMutation({
    mutationFn: (input: ProformaInvoiceInput) => createStandaloneProformaInvoice(input),
  });
}

export function useUpdateProformaInvoiceMutation() {
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: Partial<ProformaInvoiceInput> }) =>
      updateProformaInvoice(id, input),
  });
}

export function useDeleteProformaInvoiceMutation() {
  const wsId = useOrganizationId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteProformaInvoice(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.all(wsId) }),
  });
}

export function useChangeProformaInvoiceStatusMutation() {
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: ProformaInvoiceStatus }) =>
      changeProformaInvoiceStatus(id, status),
  });
}

export function useUploadProformaInvoiceFileMutation() {
  return useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) => uploadProformaInvoiceFile(id, file),
  });
}
