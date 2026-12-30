import mongoose, { Schema, type Model } from 'mongoose';

const jsonTransform = (_doc: unknown, ret: Record<string, unknown>) => {
  delete ret._id;
  delete ret.__v;
  return ret;
};

const baseSchemaOptions = {
  versionKey: false,
  toJSON: { transform: jsonTransform },
  toObject: { transform: jsonTransform },
} as const;

// ==================== INTERFACES ====================

export interface ICounter {
  _id: string;
  seq: number;
}

export interface IUser {
  id: number;
  uid: string;
  email: string;
  name: string;
  passwordHash?: string | null;
  role: string;
  designation?: string | null;
  phone?: string | null;
  department: string;
  region: string;
  reportingManagerId?: number | null;
  customPermissions?: string | null;
  failedLoginAttempts: number;
  lockoutUntil?: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IRolePermission {
  id: number;
  role: string;
  permission: string;
  granted: boolean;
}

export interface ILead {
  id: number;
  leadNumber: string;
  customerName: string;
  companyName?: string | null;
  contactPerson?: string | null;
  mobileNumber: string;
  email?: string | null;
  projectName: string;
  projectLocation: string;
  leadSource: string;
  buildingType: string;
  numberOfFloors?: number | null;
  requiredLiftQty: number;
  estimatedBudget?: number | null;
  assignedUserId?: number | null;
  status: string;
  nextFollowUpDate?: string | null;
  notes?: string | null;
  createdById?: number | null;
  createdByName?: string | null;
  activityLog?: ILeadActivityEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ILeadActivityEntry {
  action: string;
  details?: string | null;
  timestamp: Date;
  userId?: number | null;
  userName?: string | null;
  userRole?: string | null;
}

export interface ISiteVisit {
  id: number;
  visitNumber: string;
  leadId?: number | null;
  projectName: string;
  siteAddress: string;
  contactPerson?: string | null;
  contactPhone?: string | null;
  visitDate: string;
  visitTime?: string | null;
  assignedUserId?: number | null;
  visitPurpose?: string | null;
  buildingConstructionStatus?: string | null;
  numberOfFloors?: number | null;
  liftRequirements?: string | null;
  discussionNotes?: string | null;
  visitOutcome?: string | null;
  nextAction?: string | null;
  nextFollowUpDate?: string | null;
  status: string;
  createdById?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IEnquiry {
  id: number;
  enquiryNumber: string;
  leadId?: number | null;
  projectName: string;
  customerName: string;
  mobileNumber?: string | null;
  email?: string | null;
  buildingType: string;
  buildingConfiguration?: string | null;
  liftType: string;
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
  technicalReviewStatus: string;
  technicalReviewNotes?: string | null;
  status: string;
  createdById?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IQuotation {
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
  approvedAt?: Date | null;
  approvalNotes?: string | null;
  lastFollowUpDate?: string | null;
  nextFollowUpDate?: string | null;
  status: string;
  customerFeedback?: string | null;
  lostReason?: string | null;
  documentUrl?: string | null;
  termsAndConditions?: string | null;
  notes?: string | null;
  createdById?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IQuotationRevision {
  id: number;
  quotationId: number;
  revisionNumber: number;
  amount: number;
  changeNotes?: string | null;
  createdBy?: string | null;
  createdAt: Date;
  updatedAt?: Date;
}

export interface IFollowUp {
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
  status: string;
  completedAt?: Date | null;
  completedNotes?: string | null;
  createdById?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ICallLog {
  id: number;
  leadId?: number | null;
  callerId?: number | null;
  customerName: string;
  mobileNumber: string;
  callOutcome: string;
  callDuration?: string | null;
  discussionNotes?: string | null;
  nextCallbackDate?: string | null;
  nextCallbackTime?: string | null;
  createdAt: Date;
  updatedAt?: Date;
}

export interface IAuditLog {
  id: number;
  userId?: number | null;
  userName?: string | null;
  userRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
  createdAt: Date;
}

export interface ICompanySettings {
  id: number;
  companyName: string;
  tagline?: string | null;
  address?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  taxId?: string | null;
  currency: string;
  customerPortalEnabled: boolean;
  smtpEnabled?: boolean;
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpSecure?: boolean | null;
  smtpUser?: string | null;
  smtpPass?: string | null;
  smtpFrom?: string | null;
  updatedAt: Date;
}

export interface IUserSession {
  id: number;
  userId: number;
  sessionId: string;
  loginAt: Date;
  lastActivityAt: Date;
  logoutAt?: Date | null;
  sessionDurationSeconds: number;
  activeDurationSeconds: number;
  sessionStatus: string;
  logoutReason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IUserActivityLog {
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
  eventTimestamp: Date;
  result: string;
  metadata?: string | null;
}

export interface IWebsiteVisitor {
  id: number;
  visitorId: string;
  userId?: number | null;
  visitorType: string;
  firstVisitAt: Date;
  lastVisitAt: Date;
  totalVisits: number;
  browserName: string;
  operatingSystem: string;
  deviceType: string;
  lastSessionId?: string | null;
  referralSource?: string | null;
  isOnline: boolean;
  lastHeartbeatAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IVisitorSession {
  id: number;
  sessionId: string;
  visitorId: string;
  userId?: number | null;
  startedAt: Date;
  lastActivityAt: Date;
  endedAt?: Date | null;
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
  userAgent?: string | null;
  pageViewsCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface IPageVisitLog {
  id: number;
  visitorId: string;
  sessionId: string;
  userId?: number | null;
  pageName: string;
  pageUrl: string;
  visitedAt: Date;
  exitedAt?: Date | null;
  timeSpentSeconds: number;
  referrerUrl?: string | null;
  createdAt: Date;
}

export interface ILoginHistory {
  id: number;
  userId?: number | null;
  visitorId?: string | null;
  userName: string;
  email: string;
  sessionId?: string | null;
  loginAt: Date;
  logoutAt?: Date | null;
  sessionDurationSeconds: number;
  loginStatus: string;
  authProvider: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  failureReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ISecurityEvent {
  id: number;
  eventType: string;
  email?: string | null;
  userId?: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: string | null;
  createdAt: Date;
}

export interface IClientProject {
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
  status: 'Submitted' | 'In Progress' | 'Completed';
  confirmationEmailSent: boolean;
  confirmationEmailSentAt?: Date | null;
  completionEmailSent: boolean;
  completionEmailSentAt?: Date | null;
  emailStatusNote?: string | null;
  assignedEmployeeId?: number | null;
  completedAt?: Date | null;
  completedById?: number | null;
  completedByName?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IAmcServiceVisit {
  visitDate: string;
  visitTime?: string | null;
  status: 'Scheduled' | 'Completed' | 'Missed';
  technicianName?: string | null;
  remarks?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IAmcContract {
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
  elevatorDetails: {
    units: number;
    elevatorType: string;
    floors: number;
    capacity: string;
  };
  contractType: 'Comprehensive' | 'Non-Comprehensive';
  startDate: string;
  endDate: string;
  serviceFrequency: 'Monthly' | 'Bi-Monthly' | 'Quarterly';
  defaultServiceTime?: string | null;
  annualValue: number;
  gstAmount: number;
  totalAmount: number;
  paymentStatus: 'Paid' | 'Pending' | 'Partially Paid' | 'Overdue';
  status: 'Active' | 'Expiring Soon' | 'Expired' | 'Renewed' | 'Cancelled';
  assignedEngineerId?: number | null;
  assignedExecutiveId?: number | null;
  scheduledServices: IAmcServiceVisit[];
  notes?: string | null;
  renewedFromId?: number | null;
  renewedToId?: number | null;
  createdById?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

// ==================== SCHEMAS ====================

const counterSchema = new Schema<ICounter>(
  {
    _id: { type: String, required: true },
    seq: { type: Number, default: 0, required: true },
  },
  { collection: 'counters', versionKey: false }
);

const userSchema = new Schema<IUser>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    uid: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    passwordHash: { type: String, default: null },
    role: { type: String, required: true, default: 'executive', index: true },
    designation: { type: String, default: null },
    phone: { type: String, default: null },
    department: { type: String, default: 'Sales' },
    region: { type: String, default: 'Pune HQ' },
    reportingManagerId: { type: Number, default: null, index: true },
    customPermissions: { type: String, default: null },
    failedLoginAttempts: { type: Number, default: 0, required: true },
    lockoutUntil: { type: Date, default: null },
    isActive: { type: Boolean, default: true, required: true },
  },
  {
    ...baseSchemaOptions,
    collection: 'users',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const rolePermissionSchema = new Schema<IRolePermission>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    role: { type: String, required: true, index: true },
    permission: { type: String, required: true },
    granted: { type: Boolean, default: true, required: true },
  },
  {
    ...baseSchemaOptions,
    collection: 'role_permissions',
  }
);
rolePermissionSchema.index({ role: 1, permission: 1 }, { unique: true });

const leadSchema = new Schema<ILead>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    leadNumber: { type: String, required: true, unique: true },
    customerName: { type: String, required: true },
    companyName: { type: String, default: null },
    contactPerson: { type: String, default: null },
    mobileNumber: { type: String, required: true, index: true },
    email: { type: String, default: null },
    projectName: { type: String, required: true },
    projectLocation: { type: String, required: true },
    leadSource: { type: String, required: true },
    buildingType: { type: String, required: true },
    numberOfFloors: { type: Number, default: 4 },
    requiredLiftQty: { type: Number, default: 1, required: true },
    estimatedBudget: { type: Number, default: null },
    assignedUserId: { type: Number, default: null, index: true },
    status: { type: String, required: true, default: 'New', index: true },
    nextFollowUpDate: { type: String, default: null },
    notes: { type: String, default: null },
    createdById: { type: Number, default: null },
    createdByName: { type: String, default: null },
    activityLog: {
      type: [
        new Schema<ILeadActivityEntry>(
          {
            action: { type: String, required: true },
            details: { type: String, default: null },
            timestamp: { type: Date, required: true, default: Date.now },
            userId: { type: Number, default: null },
            userName: { type: String, default: null },
            userRole: { type: String, default: null },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  {
    ...baseSchemaOptions,
    collection: 'leads',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);
leadSchema.index({ createdAt: -1 });

const siteVisitSchema = new Schema<ISiteVisit>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    visitNumber: { type: String, required: true, unique: true },
    leadId: { type: Number, default: null, index: true },
    projectName: { type: String, required: true },
    siteAddress: { type: String, required: true },
    contactPerson: { type: String, default: null },
    contactPhone: { type: String, default: null },
    visitDate: { type: String, required: true, index: true },
    visitTime: { type: String, default: null },
    assignedUserId: { type: Number, default: null, index: true },
    visitPurpose: { type: String, default: 'Site Measurement & Shaft Inspection' },
    buildingConstructionStatus: { type: String, default: null },
    numberOfFloors: { type: Number, default: null },
    liftRequirements: { type: String, default: null },
    discussionNotes: { type: String, default: null },
    visitOutcome: { type: String, default: null },
    nextAction: { type: String, default: null },
    nextFollowUpDate: { type: String, default: null },
    status: { type: String, required: true, default: 'Planned', index: true },
    createdById: { type: Number, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'site_visits',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const enquirySchema = new Schema<IEnquiry>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    enquiryNumber: { type: String, required: true, unique: true },
    leadId: { type: Number, default: null, index: true },
    projectName: { type: String, required: true },
    customerName: { type: String, required: true },
    mobileNumber: { type: String, default: null },
    email: { type: String, default: null },
    buildingType: { type: String, required: true },
    buildingConfiguration: { type: String, default: 'G + 4 Floors' },
    liftType: { type: String, required: true, default: 'Passenger' },
    liftQuantity: { type: Number, default: 1, required: true },
    ratedCapacity: { type: String, default: '8 Passengers / 544 kg' },
    ratedSpeed: { type: String, default: '1.0 m/s' },
    numberOfFloors: { type: Number, default: 5 },
    numberOfStops: { type: Number, default: 5 },
    numberOfOpenings: { type: Number, default: 5 },
    machineRoom: { type: String, default: 'Machine Room Less (MRL)' },
    doorType: { type: String, default: 'Automatic Center Opening Stainless Steel' },
    doorOpeningDimensions: { type: String, default: '800mm (W) x 2000mm (H)' },
    cabinDimensions: { type: String, default: '1100mm (W) x 1400mm (D) x 2200mm (H)' },
    shaftDimensions: { type: String, default: '1800mm (W) x 1900mm (D)' },
    pitDepth: { type: String, default: '1500 mm' },
    overheadClearance: { type: String, default: '4500 mm' },
    powerSupply: { type: String, default: '415V, 3 Phase, 50Hz AC' },
    interiorFinish: { type: String, default: 'Hairline Stainless Steel (SS 304) with LED panel' },
    specialRequirements: { type: String, default: null },
    technicalNotes: { type: String, default: null },
    expectedBudget: { type: Number, default: null },
    installationRequirements: { type: String, default: null },
    civilWorkResponsibility: {
      type: String,
      default: 'Client/Builder to provide plumb shaft and pit waterproofing',
    },
    electricalWorkResponsibility: {
      type: String,
      default: 'Client to provide 3-phase power point in shaft',
    },
    expectedDeliveryTimeline: { type: String, default: '6 to 8 weeks from approval' },
    paymentTerms: {
      type: String,
      default: '30% Advance, 50% on Material Dispatch, 20% on Handover',
    },
    enquiryDate: { type: String, required: true },
    expectedQuotationDate: { type: String, default: null },
    assignedEngineerId: { type: Number, default: null, index: true },
    technicalReviewStatus: { type: String, default: 'Pending Review', required: true },
    technicalReviewNotes: { type: String, default: null },
    status: { type: String, required: true, default: 'Draft', index: true },
    createdById: { type: Number, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'enquiries',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const quotationSchema = new Schema<IQuotation>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    quotationNumber: { type: String, required: true, unique: true },
    enquiryId: { type: Number, default: null, index: true },
    leadId: { type: Number, default: null, index: true },
    customerName: { type: String, required: true },
    projectName: { type: String, required: true },
    numberOfLifts: { type: Number, default: 1, required: true },
    quotationAmount: { type: Number, required: true },
    currency: { type: String, default: 'INR', required: true },
    quotationDate: { type: String, required: true, index: true },
    submissionDate: { type: String, default: null },
    validUntil: { type: String, default: null },
    revisionNumber: { type: Number, default: 0, required: true },
    assignedUserId: { type: Number, default: null, index: true },
    assignedCommercialId: { type: Number, default: null },
    approvedById: { type: Number, default: null },
    approvedAt: { type: Date, default: null },
    approvalNotes: { type: String, default: null },
    lastFollowUpDate: { type: String, default: null },
    nextFollowUpDate: { type: String, default: null },
    status: { type: String, required: true, default: 'Draft', index: true },
    customerFeedback: { type: String, default: null },
    lostReason: { type: String, default: null },
    documentUrl: { type: String, default: null },
    termsAndConditions: { type: String, default: null },
    notes: { type: String, default: null },
    createdById: { type: Number, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'quotations',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const quotationRevisionSchema = new Schema<IQuotationRevision>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    quotationId: { type: Number, required: true, index: true },
    revisionNumber: { type: Number, required: true },
    amount: { type: Number, required: true },
    changeNotes: { type: String, default: null },
    createdBy: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'quotation_revisions',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const followUpSchema = new Schema<IFollowUp>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    followUpNumber: { type: String, required: true, unique: true },
    leadId: { type: Number, default: null, index: true },
    quotationId: { type: Number, default: null, index: true },
    customerName: { type: String, required: true },
    projectName: { type: String, required: true },
    assignedUserId: { type: Number, default: null, index: true },
    dueDate: { type: String, required: true, index: true },
    dueTime: { type: String, default: '11:00 AM' },
    followUpNotes: { type: String, required: true },
    nextAction: { type: String, default: null },
    status: { type: String, required: true, default: 'Pending', index: true },
    completedAt: { type: Date, default: null },
    completedNotes: { type: String, default: null },
    createdById: { type: Number, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'follow_ups',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const callLogSchema = new Schema<ICallLog>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    leadId: { type: Number, default: null, index: true },
    callerId: { type: Number, default: null, index: true },
    customerName: { type: String, required: true },
    mobileNumber: { type: String, required: true },
    callOutcome: { type: String, required: true },
    callDuration: { type: String, default: '2 mins' },
    discussionNotes: { type: String, default: null },
    nextCallbackDate: { type: String, default: null },
    nextCallbackTime: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'call_logs',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const auditLogSchema = new Schema<IAuditLog>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    userId: { type: Number, default: null, index: true },
    userName: { type: String, default: null },
    userRole: { type: String, default: null },
    action: { type: String, required: true },
    entityType: { type: String, required: true, index: true },
    entityId: { type: String, default: null },
    details: { type: String, default: null },
    ipAddress: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'audit_logs',
    timestamps: { createdAt: 'createdAt', updatedAt: false },
  }
);
auditLogSchema.index({ createdAt: -1 });

const companySettingsSchema = new Schema<ICompanySettings>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    companyName: { type: String, required: true, default: 'Skyward Elevators Pvt. Ltd.' },
    tagline: { type: String, default: 'Elevating Safety, Engineering & Performance' },
    address: { type: String, default: 'Unit 402, Skyward Commercial Hub, Baner Road, Baner, Pune - 411045, Maharashtra' },
    contactEmail: { type: String, default: 'sales@skywardelevators.in' },
    contactPhone: { type: String, default: '+91 20 6720 4500' },
    taxId: { type: String, default: 'GSTIN: 27AABCS1234F1Z5' },
    currency: { type: String, default: 'INR', required: true },
    customerPortalEnabled: { type: Boolean, default: true, required: true },
    smtpEnabled: { type: Boolean, default: true },
    smtpHost: { type: String, default: null },
    smtpPort: { type: Number, default: 587 },
    smtpSecure: { type: Boolean, default: null },
    smtpUser: { type: String, default: null },
    smtpPass: { type: String, default: null },
    smtpFrom: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'company_settings',
    timestamps: { createdAt: false, updatedAt: 'updatedAt' },
  }
);

const userSessionSchema = new Schema<IUserSession>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    userId: { type: Number, required: true, index: true },
    sessionId: { type: String, required: true, unique: true },
    loginAt: { type: Date, default: Date.now, required: true, index: true },
    lastActivityAt: { type: Date, default: Date.now, required: true },
    logoutAt: { type: Date, default: null },
    sessionDurationSeconds: { type: Number, default: 0, required: true },
    activeDurationSeconds: { type: Number, default: 0, required: true },
    sessionStatus: { type: String, required: true, default: 'Active', index: true },
    logoutReason: { type: String, default: null },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'user_sessions',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const userActivityLogSchema = new Schema<IUserActivityLog>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    userId: { type: Number, required: true, index: true },
    visitorId: { type: String, default: null, index: true },
    sessionId: { type: String, default: null, index: true },
    eventType: { type: String, required: true, index: true },
    moduleName: { type: String, required: true, index: true },
    pagePath: { type: String, required: true },
    actionName: { type: String, required: true },
    recordType: { type: String, default: null },
    recordId: { type: String, default: null },
    eventTimestamp: { type: Date, default: Date.now, required: true, index: true },
    result: { type: String, required: true, default: 'Success' },
    metadata: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'user_activity_logs',
  }
);

const websiteVisitorSchema = new Schema<IWebsiteVisitor>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    visitorId: { type: String, required: true, unique: true },
    userId: { type: Number, default: null, index: true },
    visitorType: { type: String, required: true, default: 'Guest', index: true },
    firstVisitAt: { type: Date, default: Date.now, required: true },
    lastVisitAt: { type: Date, default: Date.now, required: true, index: true },
    totalVisits: { type: Number, default: 1, required: true },
    browserName: { type: String, default: 'Unknown', required: true },
    operatingSystem: { type: String, default: 'Unknown', required: true },
    deviceType: { type: String, default: 'Desktop', required: true },
    lastSessionId: { type: String, default: null },
    referralSource: { type: String, default: 'Direct' },
    isOnline: { type: Boolean, default: true, required: true, index: true },
    lastHeartbeatAt: { type: Date, default: Date.now, required: true },
  },
  {
    ...baseSchemaOptions,
    collection: 'website_visitors',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const visitorSessionSchema = new Schema<IVisitorSession>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    sessionId: { type: String, required: true, unique: true },
    visitorId: { type: String, required: true, index: true },
    userId: { type: Number, default: null, index: true },
    startedAt: { type: Date, default: Date.now, required: true, index: true },
    lastActivityAt: { type: Date, default: Date.now, required: true },
    endedAt: { type: Date, default: null },
    durationSeconds: { type: Number, default: 0, required: true },
    activeSeconds: { type: Number, default: 0, required: true },
    status: { type: String, required: true, default: 'Active', index: true },
    endReason: { type: String, default: null },
    browserName: { type: String, default: 'Unknown', required: true },
    operatingSystem: { type: String, default: 'Unknown', required: true },
    deviceType: { type: String, default: 'Desktop', required: true },
    referralSource: { type: String, default: 'Direct' },
    landingPage: { type: String, default: '/' },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
    pageViewsCount: { type: Number, default: 0, required: true },
  },
  {
    ...baseSchemaOptions,
    collection: 'visitor_sessions',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const pageVisitLogSchema = new Schema<IPageVisitLog>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    visitorId: { type: String, required: true, index: true },
    sessionId: { type: String, required: true, index: true },
    userId: { type: Number, default: null, index: true },
    pageName: { type: String, required: true },
    pageUrl: { type: String, required: true, index: true },
    visitedAt: { type: Date, default: Date.now, required: true, index: true },
    exitedAt: { type: Date, default: null },
    timeSpentSeconds: { type: Number, default: 0, required: true },
    referrerUrl: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'page_visit_logs',
    timestamps: { createdAt: 'createdAt', updatedAt: false },
  }
);

const loginHistorySchema = new Schema<ILoginHistory>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    userId: { type: Number, default: null, index: true },
    visitorId: { type: String, default: null },
    userName: { type: String, required: true },
    email: { type: String, required: true, index: true },
    sessionId: { type: String, default: null, index: true },
    loginAt: { type: Date, default: Date.now, required: true, index: true },
    logoutAt: { type: Date, default: null },
    sessionDurationSeconds: { type: Number, default: 0, required: true },
    loginStatus: { type: String, required: true, default: 'Active', index: true },
    authProvider: { type: String, required: true, default: 'password' },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
    failureReason: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'login_history',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);

const securityEventSchema = new Schema<ISecurityEvent>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    eventType: { type: String, required: true, index: true },
    email: { type: String, default: null },
    userId: { type: Number, default: null, index: true },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
    details: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'security_events',
    timestamps: { createdAt: 'createdAt', updatedAt: false },
  }
);
securityEventSchema.index({ createdAt: -1 });

const clientProjectSchema = new Schema<IClientProject>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    receiptId: { type: String, required: true, unique: true, index: true },
    clientUserId: { type: Number, default: null, index: true },
    clientName: { type: String, required: true, trim: true },
    companyName: { type: String, default: null },
    clientEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    clientPhone: { type: String, required: true, trim: true },
    projectName: { type: String, required: true, trim: true },
    projectLocation: { type: String, required: true, trim: true },
    buildingType: { type: String, required: true, default: 'Residential' },
    numberOfFloors: { type: Number, required: true, default: 4 },
    liftType: { type: String, required: true, default: 'Passenger' },
    liftQuantity: { type: Number, required: true, default: 1 },
    ratedCapacity: { type: String, required: true, default: '8 Passengers / 544 kg' },
    ratedSpeed: { type: String, default: '1.0 m/s' },
    machineRoom: { type: String, default: 'Machine Room Less (MRL)' },
    doorType: { type: String, default: 'Automatic Center Opening' },
    shaftDimensions: { type: String, default: null },
    pitDepth: { type: String, default: null },
    overheadClearance: { type: String, default: null },
    interiorFinish: { type: String, default: 'Hairline Stainless Steel (SS 304)' },
    estimatedBudget: { type: Number, default: null },
    specialRequirements: { type: String, default: null },
    status: {
      type: String,
      enum: ['Submitted', 'In Progress', 'Completed'],
      default: 'Submitted',
      required: true,
      index: true,
    },
    confirmationEmailSent: { type: Boolean, default: false, required: true },
    confirmationEmailSentAt: { type: Date, default: null },
    completionEmailSent: { type: Boolean, default: false, required: true },
    completionEmailSentAt: { type: Date, default: null },
    emailStatusNote: { type: String, default: null },
    assignedEmployeeId: { type: Number, default: null, index: true },
    completedAt: { type: Date, default: null },
    completedById: { type: Number, default: null },
    completedByName: { type: String, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'client_projects',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);
clientProjectSchema.index({ createdAt: -1 });

const amcServiceVisitSchema = new Schema<IAmcServiceVisit>(
  {
    visitDate: { type: String, required: true },
    visitTime: { type: String, default: '10:00 AM' },
    status: {
      type: String,
      enum: ['Scheduled', 'Completed', 'Missed'],
      default: 'Scheduled',
      required: true,
    },
    technicianName: { type: String, default: null },
    remarks: { type: String, default: null },
  },
  { _id: false, timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } }
);

const amcContractSchema = new Schema<IAmcContract>(
  {
    id: { type: Number, required: true, unique: true, index: true },
    amcCode: { type: String, required: true, unique: true, index: true },
    clientName: { type: String, required: true, trim: true },
    buildingName: { type: String, required: true, trim: true },
    siteAddress: { type: String, required: true, trim: true },
    contactPerson: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    leadId: { type: Number, default: null, index: true },
    quotationId: { type: Number, default: null, index: true },
    elevatorDetails: {
      units: { type: Number, required: true, default: 1 },
      elevatorType: { type: String, required: true, default: 'Passenger' },
      floors: { type: Number, required: true, default: 5 },
      capacity: { type: String, required: true, default: '8 Passengers / 544 kg' },
    },
    contractType: {
      type: String,
      enum: ['Comprehensive', 'Non-Comprehensive'],
      required: true,
      default: 'Comprehensive',
      index: true,
    },
    startDate: { type: String, required: true, index: true },
    endDate: { type: String, required: true, index: true },
    serviceFrequency: {
      type: String,
      enum: ['Monthly', 'Bi-Monthly', 'Quarterly'],
      required: true,
      default: 'Monthly',
    },
    defaultServiceTime: { type: String, default: '10:00 AM' },
    annualValue: { type: Number, required: true, default: 0 },
    gstAmount: { type: Number, required: true, default: 0 },
    totalAmount: { type: Number, required: true, default: 0 },
    paymentStatus: {
      type: String,
      enum: ['Paid', 'Pending', 'Partially Paid', 'Overdue'],
      required: true,
      default: 'Pending',
      index: true,
    },
    status: {
      type: String,
      enum: ['Active', 'Expiring Soon', 'Expired', 'Renewed', 'Cancelled'],
      required: true,
      default: 'Active',
      index: true,
    },
    assignedEngineerId: { type: Number, default: null, index: true },
    assignedExecutiveId: { type: Number, default: null, index: true },
    scheduledServices: { type: [amcServiceVisitSchema], default: [] },
    notes: { type: String, default: null },
    renewedFromId: { type: Number, default: null },
    renewedToId: { type: Number, default: null },
    createdById: { type: Number, default: null },
  },
  {
    ...baseSchemaOptions,
    collection: 'amc_contracts',
    timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  }
);
amcContractSchema.index({ createdAt: -1 });

// ==================== MODELS ====================

const getModel = <T>(name: string, schema: Schema<T>): Model<T> =>
  (mongoose.models[name] as Model<T> | undefined) || mongoose.model<T>(name, schema);

export const Counter = getModel<ICounter>('Counter', counterSchema);
export const User = getModel<IUser>('User', userSchema);
export const RolePermission = getModel<IRolePermission>('RolePermission', rolePermissionSchema);
export const Lead = getModel<ILead>('Lead', leadSchema);
export const SiteVisit = getModel<ISiteVisit>('SiteVisit', siteVisitSchema);
export const Enquiry = getModel<IEnquiry>('Enquiry', enquirySchema);
export const Quotation = getModel<IQuotation>('Quotation', quotationSchema);
export const QuotationRevision = getModel<IQuotationRevision>(
  'QuotationRevision',
  quotationRevisionSchema
);
export const FollowUp = getModel<IFollowUp>('FollowUp', followUpSchema);
export const CallLog = getModel<ICallLog>('CallLog', callLogSchema);
export const AuditLog = getModel<IAuditLog>('AuditLog', auditLogSchema);
export const CompanySettings = getModel<ICompanySettings>('CompanySettings', companySettingsSchema);
export const UserSession = getModel<IUserSession>('UserSession', userSessionSchema);
export const UserActivityLog = getModel<IUserActivityLog>('UserActivityLog', userActivityLogSchema);
export const WebsiteVisitor = getModel<IWebsiteVisitor>('WebsiteVisitor', websiteVisitorSchema);
export const VisitorSession = getModel<IVisitorSession>('VisitorSession', visitorSessionSchema);
export const PageVisitLog = getModel<IPageVisitLog>('PageVisitLog', pageVisitLogSchema);
export const LoginHistory = getModel<ILoginHistory>('LoginHistory', loginHistorySchema);
export const SecurityEvent = getModel<ISecurityEvent>('SecurityEvent', securityEventSchema);
export const ClientProject = getModel<IClientProject>('ClientProject', clientProjectSchema);
export const AmcContract = getModel<IAmcContract>('AmcContract', amcContractSchema);
