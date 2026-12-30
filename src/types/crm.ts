export type UserRole =
  | 'owner'
  | 'admin'
  | 'manager'
  | 'employee'
  | 'executive'
  | 'telecaller'
  | 'engineer'
  | 'commercial'
  | 'director'
  | 'client'
  | 'customer';

export function isOwnerRole(role?: string | null): boolean {
  return role === 'owner' || role === 'admin';
}

export function isClientRole(role?: string | null): boolean {
  return role === 'client' || role === 'customer';
}

export function isEmployeeRole(role?: string | null): boolean {
  return Boolean(role) && !isOwnerRole(role) && !isClientRole(role);
}

export function getRoleDisplayLabel(role?: string | null): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin':
      return 'Owner / Admin';
    case 'employee':
      return 'Company Employee';
    case 'executive':
      return 'Sales Executive';
    case 'manager':
      return 'Sales Manager';
    case 'telecaller':
      return 'Telecaller';
    case 'engineer':
      return 'Site Engineer';
    case 'commercial':
      return 'Commercial Team';
    case 'director':
      return 'Director';
    case 'client':
    case 'customer':
      return 'Client';
    default:
      return role || 'User';
  }
}

export interface User {
  id: number;
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  designation?: string | null;
  phone?: string | null;
  department?: string | null;
  region?: string | null;
  reportingManagerId?: number | null;
  reportingManager?: {
    id: number;
    name: string;
    email: string;
  } | null;
  customPermissions?: string | null;
  permissions?: string[];
  hasPassword?: boolean;
  isActive: boolean;
  createdAt?: string;
}

export interface RolePermission {
  id: number;
  role: UserRole;
  permission: string;
  granted: boolean;
}

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Meeting Scheduled'
  | 'Site Visit Completed'
  | 'Enquiry Received'
  | 'Quotation Submitted'
  | 'Negotiation'
  | 'Order Won'
  | 'Order Lost';

export type LeadSource =
  | 'Referral'
  | 'Website'
  | 'IndiaMART'
  | 'Advertisement'
  | 'Telecalling'
  | 'Other';

export type BuildingType =
  | 'Residential'
  | 'Commercial'
  | 'Hospital'
  | 'Industrial'
  | 'Other';

export interface LeadActivityEntry {
  action: string;
  details?: string | null;
  timestamp: string;
  userId?: number | null;
  userName?: string | null;
  userRole?: string | null;
}

export interface Lead {
  id: number;
  leadNumber: string;
  customerName: string;
  companyName?: string | null;
  contactPerson?: string | null;
  mobileNumber: string;
  email?: string | null;
  projectName: string;
  projectLocation: string;
  leadSource: LeadSource;
  buildingType: BuildingType;
  numberOfFloors: number;
  requiredLiftQty: number;
  estimatedBudget?: number | null;
  assignedUserId?: number | null;
  status: LeadStatus;
  nextFollowUpDate?: string | null;
  notes?: string | null;
  createdById?: number | null;
  createdByName?: string | null;
  activityLog?: LeadActivityEntry[];
  createdAt: string;
  updatedAt: string;
  assignedUser?: {
    id: number;
    name: string;
    email: string;
    role?: string;
  } | null;
  siteVisits?: SiteVisit[];
  enquiries?: Enquiry[];
  quotations?: Quotation[];
  followUps?: FollowUp[];
  callLogs?: CallLog[];
}

export type VisitStatus = 'Planned' | 'Completed' | 'Cancelled';

export interface SiteVisit {
  id: number;
  visitNumber: string;
  leadId: number;
  projectName: string;
  siteAddress: string;
  contactPerson?: string | null;
  contactPhone?: string | null;
  visitDate: string; // YYYY-MM-DD
  visitTime?: string | null; // HH:mm
  assignedUserId?: number | null;
  visitPurpose?: string | null;
  buildingConstructionStatus?: string | null;
  numberOfFloors?: number | null;
  liftRequirements?: string | null;
  discussionNotes?: string | null;
  visitOutcome?: string | null;
  nextAction?: string | null;
  nextFollowUpDate?: string | null;
  status: VisitStatus;
  createdAt: string;
  updatedAt?: string;
  assignedUser?: {
    id: number;
    name: string;
    email: string;
  } | null;
  lead?: {
    id: number;
    leadNumber: string;
    customerName: string;
  } | null;
}

export type LiftType =
  | 'Passenger'
  | 'Goods'
  | 'Hospital'
  | 'Home'
  | 'Capsule'
  | 'Other';

export type EnquiryStatus =
  | 'Draft'
  | 'Technical Review'
  | 'Pending Quotation'
  | 'Quotation Created'
  | 'Cancelled';

export type TechnicalReviewStatus =
  | 'Pending Review'
  | 'Approved'
  | 'Needs Clarification'
  | 'Incomplete Specs';

export interface Enquiry {
  id: number;
  enquiryNumber: string;
  leadId: number;
  projectName: string;
  customerName: string;
  mobileNumber?: string | null;
  email?: string | null;
  buildingType: string;
  buildingConfiguration?: string | null;
  liftType: LiftType;
  liftQuantity: number;
  ratedCapacity?: string | null;
  ratedSpeed?: string | null;
  numberOfFloors?: number | null;
  numberOfStops?: number | null;
  numberOfOpenings?: number | null;
  machineRoom?: string | null;
  doorType?: string | null;
  doorOpeningDimensions?: string | null;
  cabinDimensions?: string | null;
  shaftDimensions?: string | null;
  pitDepth?: string | null;
  overheadClearance?: string | null;
  powerSupply?: string | null;
  interiorFinish?: string | null;
  specialRequirements?: string | null;
  technicalNotes?: string | null;
  expectedBudget?: number | null;
  installationRequirements?: string | null;
  civilWorkResponsibility?: string | null;
  electricalWorkResponsibility?: string | null;
  expectedDeliveryTimeline?: string | null;
  paymentTerms?: string | null;
  enquiryDate: string;
  expectedQuotationDate?: string | null;
  assignedEngineerId?: number | null;
  technicalReviewStatus: TechnicalReviewStatus;
  technicalReviewNotes?: string | null;
  status: EnquiryStatus;
  createdAt: string;
  updatedAt?: string;
  quotations?: Quotation[];
  assignedEngineer?: {
    id: number;
    name: string;
    email: string;
  } | null;
}

export type QuotationStatus =
  | 'Draft'
  | 'Under Approval'
  | 'Submitted'
  | 'Follow-up Pending'
  | 'Negotiation'
  | 'Revision Required'
  | 'Approved'
  | 'Order Won'
  | 'Order Lost'
  | 'Expired';

export interface QuotationRevision {
  id: number;
  quotationId: number;
  revisionNumber: number;
  amount: number;
  changeNotes?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface Quotation {
  id: number;
  quotationNumber: string;
  enquiryId?: number | null;
  leadId?: number | null;
  customerName: string;
  projectName: string;
  numberOfLifts: number;
  quotationAmount: number;
  currency: string;
  quotationDate: string;
  submissionDate?: string | null;
  validUntil?: string | null;
  revisionNumber: number;
  assignedUserId?: number | null;
  assignedCommercialId?: number | null;
  approvedById?: number | null;
  approvedAt?: string | null;
  approvalNotes?: string | null;
  lastFollowUpDate?: string | null;
  nextFollowUpDate?: string | null;
  status: QuotationStatus;
  customerFeedback?: string | null;
  lostReason?: string | null;
  documentUrl?: string | null;
  termsAndConditions?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt?: string;
  assignedUser?: {
    id: number;
    name: string;
    email: string;
  } | null;
  assignedCommercial?: {
    id: number;
    name: string;
    email: string;
  } | null;
  approvedBy?: {
    id: number;
    name: string;
    email: string;
  } | null;
  revisions?: QuotationRevision[];
}

export type FollowUpStatus = 'Pending' | 'Completed' | 'Overdue' | 'Cancelled';

export interface FollowUp {
  id: number;
  followUpNumber: string;
  leadId?: number | null;
  quotationId?: number | null;
  customerName: string;
  projectName: string;
  assignedUserId?: number | null;
  dueDate: string;
  dueTime?: string | null;
  followUpNotes: string;
  nextAction?: string | null;
  status: FollowUpStatus;
  bucket?: 'Today' | 'Upcoming' | 'Overdue' | 'Completed';
  completedAt?: string | null;
  completedNotes?: string | null;
  createdAt: string;
  updatedAt?: string;
  assignedUser?: {
    id: number;
    name: string;
  } | null;
}

export interface CallLog {
  id: number;
  leadId: number;
  callerId?: number | null;
  customerName: string;
  mobileNumber: string;
  callOutcome: string;
  callDuration?: string | null;
  discussionNotes?: string | null;
  nextCallbackDate?: string | null;
  nextCallbackTime?: string | null;
  createdAt: string;
  updatedAt?: string;
  caller?: {
    id: number;
    name: string;
  } | null;
}

export interface AuditLog {
  id: number;
  userId?: number | null;
  userName?: string | null;
  userRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
  createdAt: string;
}

export interface DashboardMetrics {
  totalLeads: number;
  newLeads: number;
  todaySiteVisits: number;
  completedSiteVisits: number;
  pendingFollowUps: number;
  totalEnquiries: number;
  quotationsSubmitted: number;
  ordersWon: number;
  ordersLost: number;
  totalQuotationValue: number;
  confirmedOrderValue: number;

  // Role-specific metrics
  callsMadeToday?: number;
  callbacksDue?: number;
  pendingTechnicalReviews?: number;
  incompleteSpecsCount?: number;
  quotesAwaitingApproval?: number;
  expiringQuotesCount?: number;
  teamLeadsCount?: number;
  teamWonValue?: number;
  myLeadsCount?: number;
  myVisitsToday?: number;
}

export interface DashboardData {
  role: UserRole;
  metrics: DashboardMetrics;
  statusDistribution?: { status: string; count: number }[];
  recentLeads: Lead[];
  upcomingFollowUps: FollowUp[];
  todayVisits: SiteVisit[];
  assignedEnquiries?: Enquiry[];
  pendingQuotesForReview?: Quotation[];
  recentCallLogs?: CallLog[];
  recentAuditLogs?: AuditLog[];
}

export interface CompanySettings {
  id?: number;
  companyName: string;
  tagline?: string;
  address?: string;
  contactEmail?: string;
  contactPhone?: string;
  taxId?: string;
  currency: string;
  customerPortalEnabled?: boolean;
}

export interface ReportData {
  bySource: { source: string; count: number }[];
  byStatus: { status: string; count: number }[];
  enquiriesByStatus: { status: string; count: number }[];
  quotationsByStatus: { status: string; count: number; totalValue: number }[];
  execPerformance: {
    userId: number;
    userName: string;
    role: string;
    leadCount: number;
    orderWonCount: number;
    wonValue: number;
  }[];
  conversionRate: string;
  totalLeads: number;
  ordersWon: number;
}

export interface UserSession {
  id: number;
  userId: number;
  sessionId: string;
  loginAt: string;
  lastActivityAt: string;
  logoutAt?: string | null;
  sessionDurationSeconds: number;
  activeDurationSeconds: number;
  sessionStatus: 'Active' | 'Logged Out' | 'Expired' | 'Revoked';
  logoutReason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
  updatedAt: string;
  user?: {
    id: number;
    name: string;
    email: string;
    role: UserRole;
    department?: string | null;
  } | null;
  pageViewsCount?: number;
  lastModule?: string | null;
}

export interface UserActivityLog {
  id: number;
  userId: number;
  sessionId?: string | null;
  eventType: string; // 'Page View' | 'Create' | 'Update' | 'Delete' | 'Export' | 'Login' | 'Logout' | 'Access Denied' | 'Heartbeat'
  moduleName: string;
  pagePath: string;
  actionName: string;
  recordType?: string | null;
  recordId?: string | null;
  eventTimestamp: string;
  result: 'Success' | 'Denied' | 'Failed';
  metadata?: string | null;
  user?: {
    id: number;
    name: string;
    email: string;
    role: UserRole;
  } | null;
}

export interface SecurityEvent {
  id: number;
  eventType: string;
  email?: string | null;
  userId?: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: string | null;
  createdAt: string;
}

export interface MonitoringSummary {
  totalRegisteredUsers: number;
  activeSessions: number;
  usersLoggedInToday: number;
  loginEventsToday: number;
  avgSessionDurationMinutes: number;
  totalActiveUsageMinutesToday: number;
  failedLoginAttempts: number;
  suspiciousAccessAttempts: number;
}

export interface WebsiteVisitor {
  id: number;
  visitorId: string;
  userId?: number | null;
  userName?: string | null;
  email?: string | null;
  userRole?: UserRole | null;
  visitorType: 'Guest' | 'Registered User';
  firstVisitAt: string;
  lastVisitAt: string;
  totalVisits: number;
  browserName: string;
  operatingSystem: string;
  deviceType: 'Desktop' | 'Mobile' | 'Tablet';
  lastSessionId?: string | null;
  referralSource?: string | null;
  isOnline: boolean;
  lastHeartbeatAt: string;
  totalSessions?: number;
  totalPageViews?: number;
  totalDurationSeconds?: number;
}

export interface VisitorSessionRecord {
  id: number;
  sessionId: string;
  visitorId: string;
  userId?: number | null;
  startedAt: string;
  lastActivityAt: string;
  endedAt?: string | null;
  durationSeconds: number;
  activeSeconds: number;
  status: string;
  endReason?: string | null;
  browserName: string;
  operatingSystem: string;
  deviceType: string;
  referralSource?: string | null;
  landingPage?: string | null;
  ipAddress?: string | null;
  pageViewsCount: number;
}

export interface PageVisitRecord {
  id: number;
  visitorId: string;
  sessionId: string;
  userId?: number | null;
  userName?: string | null;
  email?: string | null;
  pageName: string;
  pageUrl: string;
  visitedAt: string;
  exitedAt?: string | null;
  timeSpentSeconds: number;
  referrerUrl?: string | null;
}

export interface LoginHistoryRecord {
  id: number;
  userId?: number | null;
  visitorId?: string | null;
  userName: string;
  email: string;
  sessionId?: string | null;
  loginAt: string;
  logoutAt?: string | null;
  sessionDurationSeconds: number;
  loginStatus: 'Active' | 'Logged Out' | 'Expired' | 'Revoked' | 'Failed';
  authProvider: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  failureReason?: string | null;
}

export interface AnalyticsActivityRecord {
  id: number;
  userId: number;
  visitorId?: string | null;
  sessionId?: string | null;
  eventType: string;
  moduleName: string;
  pagePath: string;
  actionName: string;
  recordType?: string | null;
  recordId?: string | null;
  eventTimestamp: string;
  result: string;
  metadata?: string | null;
  userName?: string | null;
  email?: string | null;
  userRole?: string | null;
}

export interface TrafficBucket {
  label: string;
  visitors: number;
  sessions: number;
  pageViews: number;
}

export interface AnalyticsOverview {
  kpis: {
    totalVisitors: number;
    registeredVisitors: number;
    totalRegisteredUsers: number;
    guestVisitors: number;
    onlineVisitors: number;
    onlineUsers: number;
    activeUsersToday: number;
    totalSessions: number;
    activeSessionsNow: number;
    avgSessionDurationSeconds: number;
    totalPageViews: number;
    avgTimeOnPageSeconds: number;
    totalLogins: number;
    failedLogins: number;
  };
  mostVisitedPages: {
    pageName: string;
    pageUrl: string;
    views: number;
    uniqueVisitors: number;
    avgTimeSpentSeconds: number;
  }[];
  dailyTraffic: TrafficBucket[];
  weeklyTraffic: TrafficBucket[];
  monthlyTraffic: TrafficBucket[];
  deviceBreakdown: { name: string; value: number }[];
  browserBreakdown: { name: string; value: number }[];
  osBreakdown: { name: string; value: number }[];
  referralBreakdown: { name: string; value: number }[];
  onlineList: {
    visitorId: string;
    visitorType: string;
    userId?: number | null;
    userName?: string | null;
    email?: string | null;
    role?: string | null;
    deviceType: string;
    browserName: string;
    operatingSystem: string;
    lastHeartbeatAt: string;
    lastSessionId?: string | null;
  }[];
  recentActivities: {
    id: number;
    eventType: string;
    moduleName: string;
    actionName: string;
    recordType?: string | null;
    recordId?: string | null;
    result: string;
    eventTimestamp: string;
    userName?: string | null;
    userRole?: string | null;
  }[];
}

export interface VisitorDetailResponse {
  visitor: WebsiteVisitor;
  sessions: VisitorSessionRecord[];
  pageViews: PageVisitRecord[];
  loginHistory: LoginHistoryRecord[];
  activities: AnalyticsActivityRecord[];
}

export type ClientProjectStatus = 'Submitted' | 'In Progress' | 'Completed';

export interface ClientProject {
  id: number;
  receiptId: string;
  clientUserId?: number | null;
  clientName: string;
  companyName?: string | null;
  clientEmail: string;
  clientPhone: string;
  projectName: string;
  projectLocation: string;
  buildingType: string;
  numberOfFloors: number;
  liftType: string;
  liftQuantity: number;
  ratedCapacity: string;
  ratedSpeed?: string | null;
  machineRoom?: string | null;
  doorType?: string | null;
  shaftDimensions?: string | null;
  pitDepth?: string | null;
  overheadClearance?: string | null;
  interiorFinish?: string | null;
  estimatedBudget?: number | null;
  specialRequirements?: string | null;
  status: ClientProjectStatus;
  confirmationEmailSent: boolean;
  confirmationEmailSentAt?: string | null;
  completionEmailSent: boolean;
  completionEmailSentAt?: string | null;
  emailStatusNote?: string | null;
  assignedEmployeeId?: number | null;
  assignedEmployee?: {
    id: number;
    name: string;
    email: string;
    role?: string;
  } | null;
  completedAt?: string | null;
  completedById?: number | null;
  completedByName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailDeliveryResult {
  sent: boolean;
  reason?: string;
  messageId?: string;
}

export interface OwnerEmployeeSummary {
  id: number;
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  designation?: string | null;
  phone?: string | null;
  department?: string | null;
  region?: string | null;
  isActive: boolean;
  hasPassword: boolean;
  signInMethod: string;
  lastLoginAt?: string | null;
  activeSessionsCount: number;
  assignedLeadsCount: number;
  completedProjectsCount: number;
  createdAt?: string | null;
}

// ==================== AMC & SERVICE RENEWALS ====================

export type AmcContractType = 'Comprehensive' | 'Non-Comprehensive';
export type AmcServiceFrequency = 'Monthly' | 'Bi-Monthly' | 'Quarterly';
export type AmcPaymentStatus = 'Paid' | 'Pending' | 'Partially Paid' | 'Overdue';
export type AmcStatus = 'Active' | 'Expiring Soon' | 'Expired' | 'Renewed' | 'Cancelled';
export type AmcServiceVisitStatus = 'Scheduled' | 'Completed' | 'Missed';

export interface AmcElevatorDetails {
  units: number;
  elevatorType: string;
  floors: number;
  capacity: string;
}

export interface AmcServiceVisit {
  visitDate: string;
  visitTime?: string | null;
  status: AmcServiceVisitStatus;
  technicianName?: string | null;
  remarks?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface AmcContract {
  id: number;
  amcCode: string;
  clientName: string;
  buildingName: string;
  siteAddress: string;
  contactPerson: string;
  phone: string;
  email: string;
  leadId?: number | null;
  quotationId?: number | null;
  elevatorDetails: AmcElevatorDetails;
  contractType: AmcContractType;
  startDate: string;
  endDate: string;
  serviceFrequency: AmcServiceFrequency;
  defaultServiceTime?: string | null;
  annualValue: number;
  gstAmount: number;
  totalAmount: number;
  paymentStatus: AmcPaymentStatus;
  status: AmcStatus;
  assignedEngineerId?: number | null;
  assignedExecutiveId?: number | null;
  assignedEngineer?: {
    id: number;
    name: string;
    email: string;
  } | null;
  assignedExecutive?: {
    id: number;
    name: string;
    email: string;
  } | null;
  scheduledServices: AmcServiceVisit[];
  notes?: string | null;
  renewedFromId?: number | null;
  renewedToId?: number | null;
  createdById?: number | null;
  createdAt: string;
  updatedAt: string;
}
