import api from "../../../api/axios";

export type PortalOrganization = {
  id: number;
  name: string;
  isPortal: boolean;
  /** The caller's role in that organization. */
  role: string;
  activeProjects: number;
  openTasks: number;
  overdueTasks: number;
  myOpenTasks: number;
  pendingApprovals: number;
};

export type PortalTask = {
  id: number;
  title: string;
  status: string;
  priority: string;
  dueDate: string;
  organizationId: number;
  projectName: string | null;
};

export type PortalApprovalType = "leave" | "sitevisit" | "expense" | "requisition";
export type PortalApproval = {
  id: number;
  type: PortalApprovalType;
  title: string;
  requester: string | null;
  date: string | null;
  createdAt: string;
  organizationId: number;
};

export type PortalEvent = { id: number; title: string; type: string; date: string; organizationId: number };

export type PortalSummary = {
  organizations: PortalOrganization[];
  /** Counts are complete; `items` holds the first 100, soonest due first. */
  myTasks: { open: number; dueToday: number; overdue: number; items: PortalTask[] };
  approvals: { total: number; items: PortalApproval[] };
  /** Today's calendar events of every organization. */
  events: PortalEvent[];
};

/** Amounts are keyed by currency code (grand totals incl. VAT) and never added across currencies. */
export type PortalPurchaseOrderOrg = {
  id: number;
  name: string;
  total: number;
  /** Not completed or cancelled. */
  open: number;
  thisMonth: number;
  openValue: Record<string, number>;
  monthValue: Record<string, number>;
};

export type PortalRecentPurchaseOrder = {
  id: number;
  poNumber: string | null;
  status: string;
  vendorName: string | null;
  projectName: string | null;
  createdAt: string;
  currency: string;
  grandTotal: number;
  organizationId: number;
};

/** One attendance list; several organizations share it when `organizationIds` has more than one. */
export type PortalAttendance = {
  organizationIds: number[];
  name: string;
  total: number;
  unmarked: number;
  present: number;
  absent: number;
  on_leave: number;
  site_visit: number;
};

export type PortalOperations = {
  date: string;
  purchaseOrders: { organizations: PortalPurchaseOrderOrg[]; recent: PortalRecentPurchaseOrder[] };
  attendance: PortalAttendance[];
};

/** GET /api/portal/operations — only includes organizations whose POs / attendance the caller may view. */
export async function getPortalOperations(): Promise<PortalOperations> {
  const n = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  const date = `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
  const res = await api.get<PortalOperations>("/api/portal/operations", { params: { date } });
  return res.data;
}

/** GET /api/portal/summary — sends this browser's day, so "today" and "overdue" follow the viewer's clock. */
export async function getPortalSummary(): Promise<PortalSummary> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const res = await api.get<PortalSummary>("/api/portal/summary", {
    params: { dayStart: start.toISOString(), dayEnd: end.toISOString() },
  });
  return res.data;
}
