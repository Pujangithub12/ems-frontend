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
};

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
  lastPaymentDate: string | null;
  /** Who received the goods according to the latest goods receipt. */
  goodsReceiptBy: string | null;
  tracking: PoTrackingFields;
  /** The currency code the amount is in: the one picked on this page, else the PO's own. Null when the PO's currency isn't a recognisable code. */
  effectiveCurrency: string | null;
  /** The amount processed in NPR at today's NRB sell rate. Null when there's no amount, no usable currency, or no rate. */
  amountInNpr: number | null;
  canEdit: boolean;
};

/** A currency the Currency dropdown offers — NPR plus everything NRB publishes today. */
export type PoTrackingCurrency = { code: string; name: string };

export type PoTrackingData = { rows: PoTrackingRow[]; currencies: PoTrackingCurrency[] };

export async function fetchPoTracking(): Promise<PoTrackingData> {
  const res = await api.get<Partial<PoTrackingData>>("/api/workspace/po-tracking");
  return { rows: res.data.rows ?? [], currencies: res.data.currencies ?? [] };
}

export async function savePoTracking(purchaseOrderId: number, fields: PoTrackingFields): Promise<void> {
  await api.put(`/api/purchase-orders/${purchaseOrderId}/tracking`, fields);
}

export async function createPoTrackingEntry(fields: PoTrackingFields & PoTrackingEntryFields): Promise<void> {
  await api.post("/api/workspace/po-tracking", fields);
}

export async function updatePoTrackingEntry(entryId: number, fields: PoTrackingFields & PoTrackingEntryFields): Promise<void> {
  await api.put(`/api/workspace/po-tracking/${entryId}`, fields);
}

export async function deletePoTrackingEntry(entryId: number): Promise<void> {
  await api.delete(`/api/workspace/po-tracking/${entryId}`);
}