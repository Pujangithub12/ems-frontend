import api from "../../../api/axios";
import { ProformaInvoice, ProformaInvoiceStatus } from "../../../types";

export interface ProformaInvoiceItemInput {
  itemName: string;
  itemId?: number;
  quantity?: number;
  unit?: string;
  unitPrice?: number;
  hsnCode?: string;
  taxable?: boolean;
}

interface ProformaInvoiceInputBase {
  piNumber?: string;
  piDate?: string;
  currency?: string;
  exchangeRate?: number;
  paymentTerms?: string;
  validityDate?: string;
  taxPercent?: number;
  customerPan?: string;
  customerName?: string;
  customerContactPerson?: string;
  customerAddress?: string;
  customerEmail?: string;
  customerContact?: string;
  vendorPan?: string;
  /** Only meaningful when creating/editing a standalone (PO-less) PI. */
  vendorId?: number | null;
  vendorName?: string;
  vendorContactPerson?: string;
  vendorAddress?: string;
  vendorContact?: string;
  vendorEmail?: string;
  bankBeneficiaryName?: string;
  bankAccountNumber?: string;
  bankName?: string;
  bankSwiftCode?: string;
  bankAddress?: string;
  deliveryTerms?: string;
  placeOfLoading?: string;
  placeOfDischarge?: string;
  modeOfShipment?: string;
  notes?: string;
  amountInWords?: string;
  items?: ProformaInvoiceItemInput[];
}

/** Every field but `items` may be null: on edit, null clears a saved value (undefined is dropped from the JSON, so the backend would leave it untouched). */
export type ProformaInvoiceInput = {
  [K in keyof ProformaInvoiceInputBase]?: K extends "items" ? ProformaInvoiceInputBase[K] : ProformaInvoiceInputBase[K] | null;
};

/** GET every proforma invoice across every purchase order in the organization, for the sidebar Proforma Invoices page. */
export async function fetchAllProformaInvoices(): Promise<ProformaInvoice[]> {
  const res = await api.get<{ proformaInvoices: ProformaInvoice[] }>("/api/workspace/proforma-invoices");
  return res.data.proformaInvoices ?? [];
}

/** POST create a proforma invoice for a purchase order. */
export async function createProformaInvoice(
  purchaseOrderId: number,
  input: ProformaInvoiceInput,
): Promise<ProformaInvoice> {
  const res = await api.post<{ proformaInvoice: ProformaInvoice }>(
    `/api/purchase-orders/${purchaseOrderId}/proforma-invoices`,
    input,
  );
  return res.data.proformaInvoice;
}

/** POST create a standalone proforma invoice with no purchase order behind it. */
export async function createStandaloneProformaInvoice(input: ProformaInvoiceInput): Promise<ProformaInvoice> {
  const res = await api.post<{ proformaInvoice: ProformaInvoice }>("/api/workspace/proforma-invoices", input);
  return res.data.proformaInvoice;
}

/** PUT update a proforma invoice's fields and/or full-replace its items. */
export async function updateProformaInvoice(
  id: number,
  input: Partial<ProformaInvoiceInput>,
): Promise<ProformaInvoice> {
  const res = await api.put<{ proformaInvoice: ProformaInvoice }>(`/api/proforma-invoices/${id}`, input);
  return res.data.proformaInvoice;
}

/** DELETE a proforma invoice. */
export async function deleteProformaInvoice(id: number): Promise<void> {
  await api.delete(`/api/proforma-invoices/${id}`);
}

/** PUT waiting/approved/rejected. */
export async function changeProformaInvoiceStatus(id: number, status: ProformaInvoiceStatus): Promise<ProformaInvoice> {
  const res = await api.put<{ proformaInvoice: ProformaInvoice }>(`/api/proforma-invoices/${id}/status`, { status });
  return res.data.proformaInvoice;
}

/** POST upload the single PI PDF, overwriting any previous file. */
export async function uploadProformaInvoiceFile(id: number, file: File): Promise<ProformaInvoice> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await api.post<{ proformaInvoice: ProformaInvoice }>(`/api/proforma-invoices/${id}/attachment`, formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data.proformaInvoice;
}
