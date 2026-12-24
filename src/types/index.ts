export type User = {
  id: number;
  fullName: string;
  email: string;
  phoneNumber: string;
  address: string;
  jobPosition: string;
  joinDate: string;
  role: string;
  createdAt: string;
};

/** One entry per organization member — a flat org chart, not a nested tree. */
export type HierarchyPerson = {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  jobPosition: string;
  role: string;
  joinDate: string;
  primaryManagerId: number | null;
  secondaryManagerIds: number[];
};

export type ProjectTask = {
  id: number;
  title: string;
  description?: string;
  dueDate?: string;
  priority?: "high" | "medium" | "low";
  status?: "to_do" | "in_progress" | "completed" | "on_hold";
  progress?: number;
  assignedUsers?: Array<{ id: number; fullName: string }>;
  /** Gantt-nested children (Task.parentTaskId, set via the Schedule tab's
   * "add child task") — each child is also its own top-level entry in the
   * project's flattened task list, this is just a lightweight summary. */
  childTasks?: Array<{ id: number; title: string; status?: string; progress?: number }>;
  /** Set when this task is itself one of the above — a Gantt-nested child of
   * another task, not a top-level task. */
  parentTaskId?: number | null;
};

export type ProjectHeading = {
  id: number;
  name: string;
  tasks: ProjectTask[];
  subHeadings: ProjectHeading[];
};

export type ProjectFile = {
  id: number;
  name: string;
  isFolder: boolean;
  type?: string;
  parentId?: number | null;
  size?: number | null;
  path?: string | null;
  version: string;
  uploadedBy?: { id: number; fullName: string } | null;
  createdAt: string;
  /** Set only on the main Documents page: true for the synthetic per-project
   * folder (not a real row — id is -projectId). */
  isProjectRoot?: boolean;
  /** Set only on the main Documents page: present on the synthetic project
   * folder and every file/folder mirrored from that project's Documents tab —
   * these are read-only there (no upload/new-folder/rename/delete). */
  projectId?: number;
  /** The requesting user's resolved access on this node ("write" for
   * admin/super_admin always). Nodes the user can't see at all are already
   * filtered out server-side, so this only ever comes back "read" or "write". */
  myAccessLevel?: "none" | "read" | "write";
};

export type FileAccessGrant = {
  id: number;
  granteeType: "user" | "role";
  user?: { id: number; fullName: string; email: string } | null;
  role?: string;
  level: "none" | "read" | "write";
};

export type Warehouse = {
  id: number;
  name: string;
  code?: string | null;
  location?: string | null;
  capacity: number;
  createdAt: string;
};

export type Vendor = {
  id: number;
  name: string;
  code?: string | null;
  location?: string | null;
  contact?: string | null;
  contractExpiryDate?: string | null;
  /** Contact person's name at the vendor — distinct from `name`, which is the company name. Used on generated Purchase Order PDFs. */
  contactPerson?: string | null;
  /** Full postal address, for the generated Purchase Order PDF's "VENDOR" box — distinct from the shorter free-text `location`. */
  address?: string | null;
  email?: string | null;
  /** PAN/VAT registration number for this vendor, used on generated Purchase Order PDFs. */
  panVatNumber?: string | null;
  createdAt: string;
};

/** A shared item-name + code catalog entry, selectable from both the Inventory and Procurement "Add item" forms. */
export type CatalogItem = {
  id: number;
  name: string;
  code?: string | null;
  createdAt: string;
};

export type InventoryItem = {
  id: number;
  itemName: string;
  /** References the shared item catalog — null for rows created before catalog-linking existed (or via CSV import). */
  item?: { id: number; name: string; code?: string | null } | null;
  category: "hardware" | "software" | "service";
  quantity: number;
  unit?: string | null;
  status: "in_stock" | "low_stock" | "out_of_stock";
  lastRestockedDate?: string | null;
  notes?: string | null;
  sku?: string | null;
  warehouse?: { id: number; name: string } | null;
  reservedQuantity: number;
  incomingQuantity: number;
  averageCost?: number | string | null;
  supplier?: string | null;
  vendor?: { id: number; name: string; code?: string | null; location?: string | null } | null;
  imageUrl?: string | null;
  warrantyExpiryDate?: string | null;
  updatedBy?: { id: number; fullName: string } | null;
  createdAt: string;
  /** Set only on the organization-wide Inventory page (aggregated across projects). */
  projectId?: number;
  projectName?: string;
};

export type InventoryBatch = {
  id: number;
  batchNumber: string;
  quantity: number;
  manufactureDate?: string | null;
  expiryDate?: string | null;
  createdAt: string;
};

export type InventorySerial = {
  id: number;
  serialNumber: string;
  status: "available" | "allocated" | "damaged" | "sold";
  warrantyExpiryDate?: string | null;
  notes?: string | null;
  createdAt: string;
};

export type InventoryTransaction = {
  id: number;
  type: "receipt" | "issue" | "adjustment" | "transfer_in" | "transfer_out";
  quantityChange: number;
  resultingQuantity: number;
  reason?: string | null;
  performedBy?: { id: number; fullName: string } | null;
  /** Only present on the organization-wide feed (GET /organization/inventory/transactions). */
  inventoryItem?: { id: number; itemName: string };
  createdAt: string;
};

export type StockTransfer = {
  id: number;
  quantity: number;
  status: "pending" | "in_transit" | "completed" | "cancelled";
  notes?: string | null;
  fromWarehouse?: { id: number; name: string } | null;
  toWarehouse: { id: number; name: string };
  requestedBy?: { id: number; fullName: string } | null;
  createdAt: string;
  completedAt?: string | null;
};

export type InventoryAttachment = {
  id: number;
  fileName: string;
  filePath: string;
  uploadedBy?: { id: number; fullName: string } | null;
  createdAt: string;
};

/** One row in the Inventory drawer's "Purchase History" section — a PurchaseOrderItem with the same item name, across the organization (procurement pipeline v2; replaces the old ProcurementItem-based lookup). */
export type InventoryPurchaseHistoryEntry = {
  id: number;
  itemName: string;
  quantity: number;
  unit?: string | null;
  unitPrice?: number | string | null;
  purchaseOrder?: {
    id: number;
    poNumber?: string | null;
    status: string;
    vendor?: { id: number; name: string } | null;
    project?: { id: number; name: string } | null;
    createdAt: string;
  } | null;
};

export type InventoryItemDetail = {
  item: InventoryItem;
  batches: InventoryBatch[];
  serials: InventorySerial[];
  transactions: InventoryTransaction[];
  transfers: StockTransfer[];
  attachments: InventoryAttachment[];
  purchaseHistory: InventoryPurchaseHistoryEntry[];
  projectAllocation: InventoryItem[];
};

// ---------------------------------------------------------------------------
// Procurement pipeline v2: Purchase Order -> Proforma Invoice ->
// Shipment/Insurance/Customs -> Cost Sheet -> Goods Receipt -> Inventory.
// Replaces the retired flat ProcurementItem model (old feature's
// pages/types have been removed along with it). Purchase Orders are created
// directly (no Purchase Request/Vendor Selection step ahead of them anymore).
// ---------------------------------------------------------------------------

export type PurchaseOrderStatus = "created" | "sent" | "accepted" | "cancelled" | "completed";
export type PurchaseType = "local" | "international";

export type PurchaseOrderItem = {
  id: number;
  itemName: string;
  item?: { id: number; name: string; code?: string | null } | null;
  itemId?: number | null;
  quantity: number;
  unit?: string | null;
  unitPrice?: number | string | null;
  /** Optional label shown next to the unit price on the PDF, e.g. "/ kg". */
  perUnit?: string | null;
  /** Weight of one unit, its unit label (e.g. "kg") and the rate per weight unit; unit price is derived from them when both are set. */
  unitWeight?: number | string | null;
  weightUnit?: string | null;
  rate?: number | string | null;
  /** Entered on the Overview tab's "Add Item" form — shown under the item name in the PDF's Product Description cell. */
  description?: string | null;
  /** HS (Harmonized System) customs code for the PO PDF's line-item table — usually only filled in for international purchases. */
  hsnCode?: string | null;
  /** Whether VAT applies to this line (default true) — the PO's Tax % is only charged on taxable lines. */
  taxable?: boolean;
  /** Values for the PO's custom columns (PurchaseOrder.itemColumns), keyed by column key. */
  customValues?: Record<string, string> | null;
};

export type PurchaseOrderStatusHistoryEntry = {
  id: number;
  fromStatus?: string | null;
  toStatus: string;
  changedBy?: { id: number; fullName: string } | null;
  createdAt: string;
};

export type ProformaInvoiceStatus = "waiting" | "approved" | "rejected";

export type ProformaInvoiceItem = {
  id: number;
  itemName: string;
  item?: { id: number; name: string; code?: string | null } | null;
  quantity: number;
  unit?: string | null;
  unitPrice?: number | string | null;
  hsnCode?: string | null;
  taxable: boolean;
};

export type ProformaInvoice = {
  id: number;
  /** Who created it. Plain admins only see their own unless a super admin gave them access to the whole page. */
  createdById?: number | null;
  /** The caller's access on list rows: view is a read-only share. */
  myAccess?: "view" | "edit";
  /** Only on the org-wide list: whether the caller may delete proforma invoices. */
  canDelete?: boolean;
  piNumber?: string | null;
  piDate?: string | null;
  currency: string;
  exchangeRate: number | string;
  paymentTerms?: string | null;
  validityDate?: string | null;
  fileName?: string | null;
  filePath?: string | null;
  status: ProformaInvoiceStatus;
  taxPercent?: number | string | null;
  customerPan?: string | null;
  customerName?: string | null;
  customerContactPerson?: string | null;
  customerAddress?: string | null;
  customerEmail?: string | null;
  customerContact?: string | null;
  vendorPan?: string | null;
  /** Only meaningful for a PO-less PI — a linked Vendor and/or freeform vendor details, used
   * instead of purchaseOrder.vendor for the VENDOR box. */
  vendorId?: number | null;
  vendor?: Vendor | null;
  vendorName?: string | null;
  vendorContactPerson?: string | null;
  vendorAddress?: string | null;
  vendorContact?: string | null;
  vendorEmail?: string | null;
  bankBeneficiaryName?: string | null;
  bankAccountNumber?: string | null;
  bankName?: string | null;
  bankSwiftCode?: string | null;
  bankAddress?: string | null;
  deliveryTerms?: string | null;
  placeOfLoading?: string | null;
  placeOfDischarge?: string | null;
  modeOfShipment?: string | null;
  notes?: string | null;
  /** Edited "Amount in words" text — null = generated from the grand total. */
  amountInWords?: string | null;
  items: ProformaInvoiceItem[];
  /** Only present when fetched from the org-wide Proforma Invoices list (not when embedded in PurchaseOrder.proformaInvoices). Null for a standalone PI created without a purchase order. */
  purchaseOrder?: { id: number; poNumber?: string | null; vendor?: Vendor | null; project?: { id: number; name: string } | null } | null;
  createdAt: string;
  updatedAt: string;
};

export type QuotationItem = {
  id: number;
  itemName: string;
  description?: string | null;
  quantity: number;
  unit?: string | null;
  rate?: number | string | null;
};

export type Quotation = {
  id: number;
  quotationNumber?: string | null;
  quotationDate?: string | null;
  title?: string | null;
  currency: string;
  fromPan?: string | null;
  regNo?: string | null;
  customerName?: string | null;
  customerAddress?: string | null;
  customerContact?: string | null;
  customerEmail?: string | null;
  customerPan?: string | null;
  priceBasis?: string | null;
  deliveryPeriod?: string | null;
  deliveryAddress?: string | null;
  paymentTerms?: string | null;
  validityPeriod?: string | null;
  taxPercent?: number | string | null;
  signatoryName?: string | null;
  signatoryDesignation?: string | null;
  /** Only on list rows: whether the caller may delete quotations. */
  canDelete?: boolean;
  items: QuotationItem[];
  createdAt: string;
  updatedAt: string;
};

export type ShipmentTransportMode = "road" | "sea" | "air";
export type ShipmentStatus = "booked" | "in_transit" | "arrived" | "delivered";

export type Insurance = {
  id: number;
  insuranceCompany?: string | null;
  policyNumber?: string | null;
  coverage?: number | string | null;
  premium?: number | string | null;
  claimStatus?: string | null;
};

export type LetterOfCredit = {
  id: number;
  lcNumber?: string | null;
  lcCharge?: number | string | null;
  lcCommission?: number | string | null;
};

export type CustomsDocumentType =
  | "bill_of_lading"
  | "commercial_invoice"
  | "packing_list"
  | "certificate_of_origin"
  | "insurance_certificate"
  | "other";

export type CustomsDocument = {
  id: number;
  documentType: CustomsDocumentType;
  fileName: string;
  filePath: string;
  createdAt: string;
};

export type Customs = {
  id: number;
  customDeclarationNumber?: string | null;
  billOfEntry?: string | null;
  hsCode?: string | null;
  clearingAgent?: string | null;
  port?: string | null;
  importDuty?: number | string | null;
  vat?: number | string | null;
  excise?: number | string | null;
  serviceCharge?: number | string | null;
  documentationCost?: number | string | null;
  inspectionCost?: number | string | null;
  warehouseCost?: number | string | null;
  miscellaneousCost?: number | string | null;
  documents: CustomsDocument[];
};

export type Shipment = {
  id: number;
  shipmentNo?: string | null;
  transportMode: ShipmentTransportMode;
  transportCompany?: string | null;
  containerNo?: string | null;
  vehicleNo?: string | null;
  trackingNo?: string | null;
  etd?: string | null;
  eta?: string | null;
  arrivalDate?: string | null;
  status: ShipmentStatus;
  freightCost?: number | string | null;
  loadingCost?: number | string | null;
  unloadingCost?: number | string | null;
  fuelCost?: number | string | null;
  miscellaneousCost?: number | string | null;
  localTaxCost?: number | string | null;
  insurance?: Insurance | null;
  customs?: Customs | null;
  letterOfCredit?: LetterOfCredit | null;
};

export type GoodsReceiptStatus = "pending_inspection" | "accepted" | "partially_accepted" | "rejected";

export type GoodsReceiptItem = {
  id: number;
  purchaseOrderItemId: number | null;
  receivedQuantity: number;
  damagedQuantity: number;
};

export type GoodsReceiptPhoto = {
  id: number;
  fileName: string;
  filePath: string;
  createdAt: string;
};

export type GoodsReceipt = {
  id: number;
  grnNumber?: string | null;
  inspectionResult?: string | null;
  status: GoodsReceiptStatus;
  warehouse?: { id: number; name: string } | null;
  receivedBy?: { id: number; fullName: string } | null;
  items: GoodsReceiptItem[];
  photos: GoodsReceiptPhoto[];
  createdAt: string;
};

/** Always computed on the fly (GET /purchase-orders/:id/cost-sheet), never stored — spec section 9's landed-cost breakdown. */
export type CostSheet = {
  piValue: number;
  piSource: "proforma_invoice" | "purchase_order_items";
  freight: number;
  loading: number;
  unloading: number;
  fuel: number;
  shipmentMiscellaneous: number;
  localTax: number;
  insurancePremium: number;
  customsDuty: number;
  customsVat: number;
  customsExcise: number;
  customsServiceCharge: number;
  customsDocumentation: number;
  customsInspection: number;
  customsWarehouse: number;
  customsMiscellaneous: number;
  grandTotal: number;
  totalQuantity: number;
  landedCostPerUnit: number;
};

export type PurchaseOrder = {
  id: number;
  poNumber?: string | null;
  /** User-editable "Date" shown in the PDF's P.O. NUMBER/DATE box — the Overview tab displays today's date until this is explicitly set. */
  poDate?: string | null;
  paymentTerms?: string | null;
  incoterms?: string | null;
  taxPercent?: number | string | null;
  terms?: string | null;
  /** Free-text delivery period for the PO PDF (e.g. "Within 6 weeks of submission of PO."). */
  deliveryPeriod?: string | null;
  finalDestination?: string | null;
  /** Contact person name for the PDF's CUSTOMER box — the buying organization's own contact, distinct from the vendor's contactPerson. */
  customerContactPerson?: string | null;
  /** PAN/VAT registration number for the PDF's CUSTOMER box — the buying organization's own PAN/VAT, distinct from the vendor's panVatNumber. */
  customerPanVatNumber?: string | null;
  /** Overrides the organization's own email in the PDF's CUSTOMER box for just this PO — the organization's email itself now only appears in the letterhead line. */
  customerEmail?: string | null;
  /** Overrides the organization's own phone in the PDF's CUSTOMER box for just this PO — the organization's phone itself still also appears in the letterhead line. */
  customerPhone?: string | null;
  /** Currency label for the PDF's "Amount in Words" line (e.g. "Indian Rupees", "US Dollar") — falls back to "Rupees" when unset. */
  currency?: string | null;
  /** Edited "Amount in Words" text for the PDF — null = generated from the grand total. */
  amountInWords?: string | null;
  purchaseType: PurchaseType;
  status: PurchaseOrderStatus;
  createdBy?: { id: number; fullName: string } | null;
  /** Whoever last edited this PO — only on the detail response; null for POs not edited since this was added. */
  updatedBy?: { id: number; fullName: string } | null;
  /** The caller's access on list rows: view is a read-only share. */
  myAccess?: "view" | "edit";
  /** Only on the detail response: what the caller may do with this PO. */
  access?: { canEdit: boolean };
  /** Only on the org-wide list: whether the caller may delete purchase orders. */
  canDelete?: boolean;
  /** Only on list rows: what would be deleted together with this PO. */
  _count?: { proformaInvoices: number; goodsReceipts: number; payments: number };
  vendor?: Vendor | null;
  vendorId?: number | null;
  project?: { id: number; name: string } | null;
  projectId?: number;
  items: PurchaseOrderItem[];
  /** Any number of free-form tables shown right above Payment Terms on the PDF (e.g. "Technical
   * Specification", "Electricity Requirement", "Electrical Motor data...") — each with its own
   * title, column headers and rows. Omitted from the PDF entirely when there are none. */
  specTables?: PurchaseOrderSpecTable[];
  /** User-defined extra columns of the line-items table. */
  itemColumns?: { key: string; label: string }[] | null;
  /** Renamed headings of the built-in line-item columns (sn, item, hsn, qty, unit, unitPrice, vat, total); missing ones use the default. */
  columnLabels?: Record<string, string> | null;
  statusHistory?: PurchaseOrderStatusHistoryEntry[];
  proformaInvoices?: ProformaInvoice[];
  shipment?: Shipment | null;
  goodsReceipts?: GoodsReceipt[];
  createdAt: string;
  updatedAt: string;
};

export type PurchaseOrderSpecTableRow = {
  id: number;
  cells: string[];
};

export type PurchaseOrderSpecTable = {
  id: number;
  title: string;
  columns: string[];
  /** Optional line shown as a merged full-width row at the bottom of the table. */
  footerNote?: string | null;
  rows: PurchaseOrderSpecTableRow[];
};

export type PurchaseOrderDetail = {
  purchaseOrder: PurchaseOrder;
};

export type PurchaseOrderPaymentEntry = {
  id: number;
  amount: number;
  paidDate: string;
  /** NPR per 1 unit of the row's currency at the time this installment was paid — null for NPR
   * rows or payments logged before this field existed. */
  exchangeRate?: number | null;
  reference?: string | null;
  notes?: string | null;
};

export type FinancePurchaseOrderRow = {
  /** "po" rows are derived from a real PurchaseOrder; "manual" rows were entered by hand on the
   * Finance page and have no PO behind them. Determines which id field is set and which
   * endpoints (PO vs manual-record) edits should call. */
  source: "po" | "manual";
  poId: number | null;
  manualRecordId: number | null;
  poNumber?: string | null;
  vendor?: { id: number; name: string } | null;
  /** Vendor name for display — always populated, even for manual rows with no linked Vendor (vendor is then null). */
  vendorName?: string | null;
  /** Project this row is linked to (manual records only; always null for PO rows). */
  project?: { id: number; name: string } | null;
  lcNumber?: string | null;
  itemNames: string[];
  itemValue: number;
  paymentTerms?: string | null;
  amountPaid: number;
  paidDate?: string | null;
  outstandingBalance: number;
  payments: PurchaseOrderPaymentEntry[];
  currency: string;
};

export type ShipmentTrackingRecord = {
  id: number;
  blNumber: string | null;
  carrierName: string | null;
  dispatchDate: string | null;
  eta: string | null;
  pol: string | null;
  pod: string | null;
  containerType: string | null;
  containerCount: number | null;
  dispatchedFrom: string | null;
  documentStatus: string | null;
  remarks: string | null;
  createdAt: string;
};

export type VendorFinanceSummary = {
  vendor: { id: number; name: string };
  totals: {
    totalProcurement: number;
    totalAmountPaid: number;
    totalOutstandingBalance: number;
  };
  rows: FinancePurchaseOrderRow[];
};

export type ItemCostReportRow = {
  poId: number;
  poNumber?: string | null;
  itemName: string;
  majorCost: number;
  freight: number;
  lcNumber?: string | null;
  lcCharge: number;
  lcCommission: number;
  vat: number;
};

export type FinanceCostBreakdownRow = {
  itemId: number | null;
  date?: string | null;
  itemName: string;
  majorCost: number;
  freight: number;
  lcNumber?: string | null;
  /** The Letter of Credit's own principal amount — manually entered, distinct from lcCharge/lcCommission (fees). */
  lcAmount: number;
  lcCharge: number;
  lcCommission: number;
  vat: number;
  importDuties: number;
  insurance: number;
  /** Manually entered, no computed baseline behind either — shown just left of Refundable Amount. */
  bibini: number;
  otherMargin: number;
  /** Manually entered directly in NPR (not the row's own currency) — how much VAT/tax is refundable on this row. */
  refundableAmount: number;
  /** How much VAT has actually been refunded so far, also in NPR. */
  refundedAmount: number;
  /** refundableAmount - refundedAmount, in NPR — computed server-side. */
  toBeRefunded: number;
  remarks?: string | null;
};

export type FinanceCostBreakdown = {
  source: "po" | "manual";
  poId?: number | null;
  manualRecordId?: number | null;
  poNumber?: string | null;
  vendorName?: string | null;
  /** "NPR" | "INR" | "USD" | "RMB", or null for a PO row (no standardized currency code there). */
  currency?: string | null;
  rows: FinanceCostBreakdownRow[];
};

export type ReportKpi = {
  value: number;
  trendPct: number;
  sparkline: { date: string; value: number }[];
};

export type ReportSummary = {
  range: { start: string; end: string };
  kpis: {
    totalInventoryValue: ReportKpi;
    monthlyProcurementCost: ReportKpi;
    totalInventoryItems: ReportKpi;
    lowStockItems: ReportKpi;
    outOfStockItems: ReportKpi;
    activePurchaseOrders: ReportKpi;
    activeVendors: ReportKpi;
    inventoryTurnover: ReportKpi;
  };
  procurementCostTrend: { month: string; value: number }[];
  spendByCategory: { category: InventoryItem["category"]; value: number }[];
  inventoryValueByCategory: { category: InventoryItem["category"]; value: number }[];
  poStatusBreakdown: { status: PurchaseOrderStatus; count: number }[];
  warehouseUtilization: { id: number; name: string; used: number; capacity: number }[];
  stockMovementTrend: { month: string; receipt: number; issue: number; adjustment: number; transferred: number }[];
  topPurchasedItems: { id: number; itemName: string; value: number }[];
  projectMaterialConsumption: { projectName: string; value: number }[];
  inventoryAging: Record<string, number | string>[];
  vendorPerformance: { id: number; name: string; avgDeliveryDays: number | null; purchaseVolume: number }[];
  deadStock: {
    id: number;
    itemName: string;
    sku: string | null;
    warehouse: string | null;
    quantity: number;
    value: number;
    daysSinceMovement: number;
    category: InventoryItem["category"];
    status: "Healthy" | "Slow Moving" | "Dead Stock" | "Critical";
    suggestedAction: string;
  }[];
  alerts: {
    contractsExpiring: { id: number; name: string; contractExpiryDate: string }[];
    pendingAudits: unknown[];
  };
  insights: {
    inventoryValueTrendPct: number;
    procurementCostTrendPct: number;
    topVendorThisMonth: string | null;
    highestConsumingProject: string | null;
    lowestStockCategory: string | null;
  };
};

export type ReportActivity = {
  id: number;
  reportType: string;
  action: "viewed" | "exported";
  format?: string | null;
  performedBy?: { id: number; fullName: string } | null;
  createdAt: string;
};

export type ReportComment = {
  id: number;
  reportKey: string;
  body: string;
  createdBy?: { id: number; fullName: string } | null;
  createdAt: string;
};

export type MonthlyPerformance = {
  id: number;
  /** Bikram Sambat year. */
  year: number;
  /** Bikram Sambat month, 1-12 (Baishakh = 1). */
  month: number;
  contractEnergy?: number | string | null;
  /** Not populated by the backend — actual generation is merged in client-side
   * from the daily-generation summary buckets (see fetchGenerationBuckets). */
  actualGeneration?: number | string | null;
  incomeReceived?: number | string | null;
  monthlyExpenditure?: number | string | null;
  sparePartPurchase?: number | string | null;
  createdAt: string;
};

/** One day's row from the Energy Performance daily entry grid. */
export type DailyGeneration = {
  date: string; // AD, YYYY-MM-DD — always the authoritative, converted value; never a raw BS string.
  /** Free-text Bikram Sambat date note (e.g. "2083 Bhadra 13") — audit trail for when this
   * entry was entered/uploaded as a BS date. */
  dateBs?: string | null;
  generation?: number | string | null;
  checkMeterInitial?: number | string | null;
  checkMeterFinal?: number | string | null;
  checkMeterDifference?: number | string | null;
  mainMeterInitial?: number | string | null;
  mainMeterFinal?: number | string | null;
  mainMeterDifference?: number | string | null;
};

/** One date-range bucket to sum generation over (see fetchGenerationBuckets). */
export type GenerationSummaryBucket = { key: number; startDate: string; endDate: string };
export type GenerationSummaryBucketResult = { key: number; generation: number | string | null };

export type Project = {
  id: number;
  name: string;
  description?: string;
  progress?: number;
  tasksCount?: number;
  membersCount?: number;
  dueDate?: string;
  status: string;
  priority?: "high" | "medium" | "low";
  createdAt?: string;
  /** Date the client agreement was signed — Procurement tab financial summary. */
  contractDate?: string | null;
  /** Official project start date — Procurement tab financial summary. */
  kickoffDate?: string | null;
  /** Total estimated project budget — Procurement tab financial summary + budget bar denominator. */
  estimatedTotalCost?: number | string | null;
  /** Total contract value charged to the client — paired with estimatedTotalCost for profit margin. */
  sellingPrice?: number | string | null;
  assignees?: Array<{
    id: number;
    fullName: string;
    email?: string;
    role?: string;
    jobPosition?: string;
    phoneNumber?: string;
  }>;
  headings?: ProjectHeading[];
  files?: ProjectFile[];
  projectTasks?: ProjectTask[];
};

export type DebtorPaymentEntry = {
  id: number;
  amount: number;
  receivedDate: string;
  reference: string | null;
  notes: string | null;
};

/** One receivable on the Debtors page — money a customer owes us. */
export type DebtorRow = {
  id: number;
  debtorName: string;
  itemName: string;
  referenceNumber: string | null;
  lcNumber: string | null;
  amountDue: number;
  claimAmount: number;
  currency: string;
  paymentTerms: string | null;
  project: { id: number; name: string } | null;
  amountReceived: number;
  receivedDate: string | null;
  outstandingBalance: number;
  payments: DebtorPaymentEntry[];
  createdAt: string;
};

/** One claim / reimbursement-of-expense line on a debtor's detail page. */
export type DebtorClaimRow = {
  id: number;
  paymentDate: string | null;
  purpose: string | null;
  commercialInvoiceNo: string | null;
  claimReceived: number;
  reimbursementPurpose: string | null;
  reimbursementAmount: number;
  reimbursementReceived: number;
  reimbursementBalance: number;
};

export type DebtorDetail = {
  debtor: { id: number; debtorName: string; lcNumber: string | null; totalAmount: number; claimAmount: number; currency: string };
  claims: DebtorClaimRow[];
};