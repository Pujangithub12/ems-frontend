import api from "../../../api/axios";

/** Values typed on the Track PO page. Dates are "YYYY-MM-DD". */
export type PoTrackingFields = {
  /** Overrides the total of the PO's logged payments when set. */
  amountProcessed: number | null;
  amountProcessedDate: string | null;
  vendorReceivedDate: string | null;
  transitDate: string | null;
  customsArrivalDate: string | null;
  customsClearedDate: string | null;
  /** Overrides who the latest goods receipt says received the goods when set. */
  goodsReceivedBy: string | null;
  /** NRB currency code (e.g. "USD") of the amount processed. Overrides the PO's own currency when set; a manual entry with none is NPR. */
  currency: string | null;
  /** Advance paid to the vendor, always in NPR. */
  advancePaymentNpr: number | null;
  commercialInvoiceNo: string | null;
  /** In the row's currency, like the amount processed. */
  commercialInvoiceAmount: number | null;
  /** Which tab the row is on, when picked (otherwise NPR rows are local, others international). */
  scope: PoTrackingScope | null;
  /** International rows: how the payment is processed. */
  processingType: "LC" | "TT" | "RTGS" | null;
  /** Typed over the computed remaining amount (PO total less the amount processed). */
  remainingAmount: number | null;
  /** Typed over the total of the PO's proforma invoices. */
  piAmount: number | null;
};

export type PoTrackingScope = "local" | "international";

/** The columns a manual entry types in (a purchase order's row takes them from the PO). */
export type PoTrackingEntryFields = {
  piNumber: string | null;
  projectName: string | null;
  vendorName: string | null;
  poNumber: string | null;
};

/** One Track PO row: a purchase order in the app (purchaseOrderId set) or a manual entry (entryId set). */
export type PoTrackingRow = {
  purchaseOrderId: number | null;
  entryId: number | null;
  poNumber: string | null;
  /** The PO's status, or "manual" for a manual entry. */
  status: string;
  currency: string;
  createdAt: string;
  piNumbers: string[];
  projectName: string | null;
  vendorName: string | null;
  /** Total of the PO's logged payments (null when there are none). */
  paymentsTotal: number | null;
  /** The PO's grand total (lines + VAT), in its currency; null for manual entries and POs without items. */
  poTotal: number | null;
  /** Total of the PO's proforma invoices; null when it has none (and for manual entries). */
  piTotal: number | null;
  lastPaymentDate: string | null;
  /** Who received the goods according to the latest goods receipt. */
  goodsReceiptBy: string | null;
  tracking: PoTrackingFields;
  /** The currency code the amount is in: the one picked on this page, else the PO's own. Null when the PO's currency isn't a recognisable code. */
  effectiveCurrency: string | null;
  /** The amount processed in NPR at today's NRB sell rate. Null when there's no amount, no usable currency, or no rate. */
  amountInNpr: number | null;
  canEdit: boolean;
  /** A purchase order's row deleted from Track PO (the PO itself is kept); shown only under "Deleted rows". */
  removed: boolean;
  /** The tab the row is on: the one picked, else local for NPR and international for other currencies. */
  scope: PoTrackingScope;
};

/** A currency the Currency dropdown offers — NPR plus everything NRB publishes today. */
export type PoTrackingCurrency = { code: string; name: string };

/** canDelete: whether the caller may delete rows (super admins, and whoever they gave delete access to). */
export type PoTrackingData = {
  rows: PoTrackingRow[];
  currencies: PoTrackingCurrency[];
  canDelete: boolean;
};

export async function fetchPoTracking(): Promise<PoTrackingData> {
  const res = await api.get<Partial<PoTrackingData>>(
    "/api/workspace/po-tracking",
  );
  return {
    rows: res.data.rows ?? [],
    currencies: res.data.currencies ?? [],
    canDelete: res.data.canDelete === true,
  };
}

export async function savePoTracking(
  purchaseOrderId: number,
  fields: Partial<PoTrackingFields>,
): Promise<void> {
  await api.put(`/api/purchase-orders/${purchaseOrderId}/tracking`, fields);
}

export async function createPoTrackingEntry(
  fields: Partial<PoTrackingFields & PoTrackingEntryFields>,
): Promise<void> {
  await api.post("/api/workspace/po-tracking", fields);
}

export async function updatePoTrackingEntry(
  entryId: number,
  fields: Partial<PoTrackingFields & PoTrackingEntryFields>,
): Promise<void> {
  await api.put(`/api/workspace/po-tracking/${entryId}`, fields);
}

export async function deletePoTrackingEntry(entryId: number): Promise<void> {
  await api.delete(`/api/workspace/po-tracking/${entryId}`);
}

/** Deletes a purchase order's row from Track PO; the PO and its typed dates are kept, so it can be restored. */
export async function removePoTrackingRow(
  purchaseOrderId: number,
): Promise<void> {
  await api.delete(`/api/purchase-orders/${purchaseOrderId}/tracking`);
}

export async function restorePoTrackingRow(
  purchaseOrderId: number,
): Promise<void> {
  await api.post(`/api/purchase-orders/${purchaseOrderId}/tracking/restore`);
}
