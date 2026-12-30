import express, { Request, Response } from 'express';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  cleanDoc,
  escapeRegex,
  getNextSequence,
  isDatabaseConnected,
  isDuplicateKeyError,
  parseNumericId,
  syncSequenceAtLeast,
} from '../db/index.ts';
import {
  User,
  Lead,
  SiteVisit,
  Enquiry,
  Quotation,
  QuotationRevision,
  FollowUp,
  CallLog,
  AuditLog,
  RolePermission,
  CompanySettings,
  UserSession,
  UserActivityLog,
  SecurityEvent,
  ClientProject,
  AmcContract,
} from '../db/schema.ts';
import {
  requireAuth,
  requirePermission,
  requireRole,
  requireOwner,
  requireStaff,
  logAuditEvent,
  logUserActivity,
  logSecurityEvent,
  loadUserPermissions,
  AuthRequest,
} from '../middleware/auth.ts';
import { verifyPassword, hashPassword, generateSessionId } from '../lib/auth-security.ts';
import { formatTime12hLabel, getIstDayStart, getIstTodayIso } from '../lib/dateTime.ts';
import { UserRole, isOwnerRole, isClientRole } from '../types/crm.ts';
import { analyticsRouter } from './analytics-api.ts';
import {
  isEmailConfigured,
  sendProjectConfirmationEmail,
  sendProjectCompletionEmail,
} from './email.ts';
import {
  getSmtpStatus,
  getSmtpStatusAsync,
  invalidateSmtpConfigCache,
  isSmtpConfigured,
  isValidEmailAddress,
  normalizeSmtpPassword,
  registerSmtpDbFallbackLoader,
  sendAmcRenewalReminderEmail,
  sendLeadAssignedEmail,
  sendPasswordResetEmail,
  sendQuotationNotificationEmail,
  sendTestSmtpEmail,
  sendWelcomeEmail,
} from '../lib/mailer.ts';

// Register MongoDB CompanySettings as fallback SMTP source when env vars are unset
registerSmtpDbFallbackLoader(async () => {
  if (!isDatabaseConnected()) return null;
  const settings = await CompanySettings.findOne({})
    .select({
      smtpEnabled: 1,
      smtpHost: 1,
      smtpPort: 1,
      smtpSecure: 1,
      smtpUser: 1,
      smtpPass: 1,
      smtpFrom: 1,
      _id: 0,
    })
    .lean();
  if (!settings) return null;
  return {
    enabled: settings.smtpEnabled !== false,
    host: settings.smtpHost,
    port: settings.smtpPort,
    secure: settings.smtpSecure,
    user: settings.smtpUser,
    pass: settings.smtpPass,
    from: settings.smtpFrom,
  };
});

function sanitizeCompanySettings(doc: any) {
  if (!doc) return doc;
  const plain = cleanDoc<Record<string, any>>(doc);
  const { smtpPass, ...safe } = plain;
  return {
    ...safe,
    hasSmtpPass: Boolean(smtpPass && String(smtpPass).trim()),
  };
}
import {
  expireStaleSessions,
  recordLoginHistory,
  recordLogoutHistory,
  sanitizeVisitorId,
  trackCrmAction,
} from './tracking.ts';

export const apiRouter = express.Router();
apiRouter.use(express.json());
apiRouter.use(analyticsRouter);

// Automatic server-side activity logger for CRM record mutations & report generation
apiRouter.use((req: AuthRequest, res: Response, next) => {
  const method = req.method;
  const p = req.path || '';
  const isMutation = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);
  const isReportRead = method === 'GET' && (p === '/reports' || p === '/reports/export');

  if (!isMutation && !isReportRead) return next();
  if (
    p.startsWith('/auth/') ||
    p.startsWith('/tracking/') ||
    p.startsWith('/analytics/') ||
    p.startsWith('/monitoring/')
  ) {
    return next();
  }

  let capturedRecordId: string | null = null;
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => {
    if (body && typeof body === 'object' && body.id !== undefined) {
      capturedRecordId = String(body.id);
    }
    return originalJson(body);
  }) as any;

  res.on('finish', () => {
    if (!req.user || res.statusCode < 200 || res.statusCode >= 400) return;
    const segments = p.split('/').filter(Boolean);
    const resource = segments[0] || '';
    const pathId = segments[1] && /^\d+$/.test(segments[1]) ? segments[1] : null;
    const subAction = segments[2] || '';
    const recordId = pathId || capturedRecordId;

    const moduleMap: Record<string, { module: string; recordType: string }> = {
      leads: { module: 'Leads', recordType: 'Lead' },
      'site-visits': { module: 'Site Visits', recordType: 'Visit' },
      enquiries: { module: 'Enquiries', recordType: 'Enquiry' },
      quotations: { module: 'Quotations', recordType: 'Quotation' },
      'follow-ups': { module: 'Follow-ups', recordType: 'Follow-up' },
      calls: { module: 'Calls', recordType: 'Call' },
      users: { module: 'Users', recordType: 'User' },
      settings: { module: 'Settings', recordType: 'Settings' },
      permissions: { module: 'Settings', recordType: 'Permissions' },
      reports: { module: 'Reports', recordType: 'Report' },
      'client-projects': { module: 'Client Projects', recordType: 'ClientProject' },
      owner: { module: 'Owner Admin', recordType: 'Employee' },
    };

    const meta = moduleMap[resource];
    if (!meta) return;

    let eventType = 'Update';
    let actionName = `${method} ${p}`;
    if (isReportRead) {
      eventType = p.includes('export') ? 'Export' : 'Report';
      actionName = p.includes('export')
        ? `Exported ${String(req.query.type || 'leads')} CSV report`
        : 'Generated analytics report';
    } else if (method === 'POST') {
      eventType = subAction ? 'Update' : 'Create';
      actionName = subAction
        ? `${subAction.replace(/-/g, ' ')} on ${meta.recordType}${recordId ? ` #${recordId}` : ''}`
        : `Created ${meta.recordType}${recordId ? ` #${recordId}` : ''}`;
    } else if (method === 'PATCH' || method === 'PUT') {
      eventType = 'Update';
      actionName = `Updated ${meta.recordType}${recordId ? ` #${recordId}` : ''}`;
    } else if (method === 'DELETE') {
      eventType = 'Delete';
      actionName = `Deleted ${meta.recordType}${recordId ? ` #${recordId}` : ''}`;
    }

    const visitorId = sanitizeVisitorId(req.headers['x-visitor-id'] as string);
    trackCrmAction({
      userId: req.user.id,
      sessionId: req.sessionId,
      visitorId,
      eventType,
      moduleName: meta.module,
      pagePath: p,
      actionName,
      recordType: meta.recordType,
      recordId,
      result: 'Success',
      metadata: isReportRead ? { type: req.query.type || 'overview' } : { method, path: p },
    }).catch(() => {});
  });

  next();
});

// Never expose password hashes or Mongo internals in API responses
function sanitizeUser<T extends { passwordHash?: string | null }>(
  user: T
): Omit<T, 'passwordHash'> {
  const plain = cleanDoc<T>(user);
  const { passwordHash: _omittedHash, ...safeUser } = plain as any;
  return safeUser;
}

// Short-lived in-memory store for password reset verification codes (hashed, single-use, 10-min TTL)
const resetCodeStore = new Map<string, { codeHash: string; expiresAt: number; attempts: number }>();

function hashResetCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function verifyResetCode(input: string, storedHash: string): boolean {
  const inputBuf = Buffer.from(hashResetCode(input), 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (inputBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(inputBuf, storedBuf);
}

// Helper for generating zero-padded sequence codes safely via MongoDB Counter collection
async function generateCode(prefix: string, counterName: string): Promise<string> {
  const nextNum = await getNextSequence(`code_${counterName}`);
  return `${prefix}-${String(nextNum).padStart(5, '0')}`;
}

// Helper to get subordinate team user IDs for a Sales Manager
async function getSubordinateUserIds(managerId: number): Promise<number[]> {
  const team = await User.find({ reportingManagerId: managerId })
    .select({ id: 1, _id: 0 })
    .lean();
  return [managerId, ...team.map((t) => t.id)];
}

// Helper to fetch a user summary map by numeric IDs
async function getUserSummaryMap(
  ids: Array<number | null | undefined>
): Promise<Map<number, { id: number; name: string; email: string; role: string; department: string }>> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id): id is number => typeof id === 'number' && Number.isFinite(id)))
  );
  const map = new Map<
    number,
    { id: number; name: string; email: string; role: string; department: string }
  >();
  if (uniqueIds.length === 0) return map;

  const docs = await User.find({ id: { $in: uniqueIds } })
    .select({ id: 1, name: 1, email: 1, role: 1, department: 1, _id: 0 })
    .lean();
  for (const u of docs) {
    map.set(u.id, {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      department: u.department,
    });
  }
  return map;
}

function getUtcDayBounds(dateStr: string): { start: Date; end: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const start = new Date(`${dateStr}T00:00:00.000Z`);
  const end = new Date(`${dateStr}T23:59:59.999Z`);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;
  return { start, end };
}

function parseOptionalInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : parseInt(String(val), 10);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalFloat(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = typeof val === 'string' ? val.replace(/[,₹\s]|INR/gi, '') : val;
  if (cleaned === '') return null;
  const n = typeof cleaned === 'number' ? cleaned : parseFloat(String(cleaned));
  return Number.isFinite(n) ? n : null;
}

// Coerces empty strings, whitespace-only strings, null, or undefined to null
const optionalNullableString = z.preprocess((val) => {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  return trimmed === '' ? null : trimmed;
}, z.string().max(1000).nullable());

const optionalNullableEmail = z.preprocess((val) => {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  return trimmed === '' ? null : trimmed;
}, z.string().email('Please enter a valid email address or leave it blank.').nullable());

const optionalNullableBudget = z.preprocess((val) => {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[,₹\s]|INR/gi, '').trim();
    if (cleaned === '') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : NaN;
  }
  return val;
}, z.number().finite('Estimated budget must be a valid number.').min(0, 'Estimated budget cannot be negative.').nullable());

const optionalPositiveInt = (fallback: number | null) =>
  z.preprocess((val) => {
    if (val === null || val === undefined || String(val).trim() === '') return fallback;
    const n = typeof val === 'number' ? val : parseInt(String(val).trim(), 10);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  }, z.number().int().positive().nullable());

const createLeadSchema = z.object({
  customerName: z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v).trim()),
    z.string().min(1, 'Customer name is required.').max(200)
  ),
  companyName: optionalNullableString.optional().default(null),
  contactPerson: optionalNullableString.optional().default(null),
  mobileNumber: z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v).trim()),
    z
      .string()
      .min(6, 'A valid mobile number (at least 6 digits/characters) is required.')
      .max(30)
  ),
  email: optionalNullableEmail.optional().default(null),
  projectName: z.preprocess(
    (v) => (v === null || v === undefined ? '' : String(v).trim()),
    z.string().min(1, 'Project name is required.').max(250)
  ),
  projectLocation: optionalNullableString.optional().default(null),
  address: optionalNullableString.optional().default(null),
  leadSource: optionalNullableString.optional().default(null),
  buildingType: optionalNullableString.optional().default(null),
  elevatorType: optionalNullableString.optional().default(null),
  numberOfFloors: optionalPositiveInt(4).optional().default(4),
  floors: optionalPositiveInt(4).optional().default(null),
  requiredLiftQty: optionalPositiveInt(1).optional().default(1),
  estimatedBudget: optionalNullableBudget.optional().default(null),
  expectedValue: optionalNullableBudget.optional().default(null),
  assignedUserId: optionalPositiveInt(null).optional().default(null),
  assignedTo: optionalPositiveInt(null).optional().default(null),
  status: optionalNullableString.optional().default(null),
  nextFollowUpDate: optionalNullableString.optional().default(null),
  notes: optionalNullableString.optional().default(null),
});

function formatZodValidationError(error: z.ZodError): { message: string; details: string[] } {
  const details = error.issues.map((issue) => {
    const field = issue.path.length > 0 ? `${String(issue.path[0])}: ` : '';
    return `${field}${issue.message}`;
  });
  return {
    message: error.issues[0]?.message || 'Validation failed. Please check your input fields.',
    details,
  };
}

function extractTrailingNumber(code: string | null | undefined, prefix: string): number {
  if (!code || typeof code !== 'string') return 0;
  const match = code.match(new RegExp(`^${prefix}-(\\d+)$`, 'i'));
  return match ? parseInt(match[1], 10) || 0 : 0;
}

async function getCompanyDisplayName(): Promise<string> {
  try {
    const s = await CompanySettings.findOne({}).select({ companyName: 1, _id: 0 }).lean();
    return s?.companyName || 'Skyward Elevators Pvt. Ltd.';
  } catch {
    return 'Skyward Elevators Pvt. Ltd.';
  }
}

async function notifyLeadAssignee(params: {
  assigneeId: number | null | undefined;
  lead: {
    leadNumber: string;
    customerName: string;
    projectName: string;
    projectLocation: string;
    mobileNumber: string;
    buildingType?: string;
    requiredLiftQty?: number;
  };
  assignedByName?: string;
}) {
  if (!params.assigneeId) return;
  try {
    const assignee = await User.findOne({ id: params.assigneeId, isActive: true })
      .select({ name: 1, email: 1, _id: 0 })
      .lean();
    if (!assignee || !isValidEmailAddress(assignee.email)) return;
    const companyName = await getCompanyDisplayName();
    await sendLeadAssignedEmail({
      to: assignee.email,
      assigneeName: assignee.name,
      leadNumber: params.lead.leadNumber,
      customerName: params.lead.customerName,
      projectName: params.lead.projectName,
      projectLocation: params.lead.projectLocation,
      mobileNumber: params.lead.mobileNumber,
      buildingType: params.lead.buildingType,
      requiredLiftQty: params.lead.requiredLiftQty,
      assignedByName: params.assignedByName,
      companyName,
    });
  } catch (err) {
    console.warn('Lead assignment email notification failed:', err);
  }
}

async function syncLeadCountersAboveExisting(): Promise<void> {
  const [maxIdDoc, maxCodeDoc] = await Promise.all([
    Lead.findOne({}).sort({ id: -1 }).select({ id: 1, _id: 0 }).lean(),
    Lead.findOne({ leadNumber: /^LD-\d+$/i }).sort({ leadNumber: -1 }).select({ leadNumber: 1, _id: 0 }).lean(),
  ]);
  const maxId = maxIdDoc?.id ?? 0;
  const maxCode = extractTrailingNumber(maxCodeDoc?.leadNumber, 'LD');
  await Promise.all([
    syncSequenceAtLeast('leads', maxId),
    syncSequenceAtLeast('code_leads', Math.max(maxId, maxCode)),
  ]);
}

async function syncFollowUpCountersAboveExisting(): Promise<void> {
  const [maxIdDoc, maxCodeDoc] = await Promise.all([
    FollowUp.findOne({}).sort({ id: -1 }).select({ id: 1, _id: 0 }).lean(),
    FollowUp.findOne({ followUpNumber: /^FLW-\d+$/i })
      .sort({ followUpNumber: -1 })
      .select({ followUpNumber: 1, _id: 0 })
      .lean(),
  ]);
  const maxId = maxIdDoc?.id ?? 0;
  const maxCode = extractTrailingNumber(maxCodeDoc?.followUpNumber, 'FLW');
  await Promise.all([
    syncSequenceAtLeast('follow_ups', maxId),
    syncSequenceAtLeast('code_follow_ups', Math.max(maxId, maxCode)),
  ]);
}

// ----------------------------------------------------
// AUTH & USERS (SECURE AUTHENTICATION & SESSION TRACKING)
// ----------------------------------------------------

apiRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    res.json({
      user: req.user,
      sessionId: req.sessionId,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch current user' });
  }
});

const PUBLIC_SIGNUP_DESIGNATIONS: Record<
  string,
  { role: 'executive' | 'customer'; department: string }
> = {
  'Sales Executive (Employee)': { role: 'executive', department: 'Field Sales' },
  'Sales Executive': { role: 'executive', department: 'Field Sales' },
  'Company Employee': { role: 'executive', department: 'Operations' },
  'Field Sales Representative': { role: 'executive', department: 'Field Sales' },
  'Business Development Executive': { role: 'executive', department: 'Business Development' },
  'Builder / Client / Customer': { role: 'customer', department: 'Client Portal' },
};

const registerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters.')
      .max(100, 'Full name cannot exceed 100 characters.'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Please enter a valid email address.')
      .max(160, 'Email address is too long.'),
    phone: z
      .string()
      .trim()
      .refine((val) => {
        const digits = val.replace(/\D/g, '');
        return digits.length >= 7 && digits.length <= 15;
      }, 'Please enter a valid phone number (7 to 15 digits).'),
    designation: z.string().trim().max(80).optional(),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters long.')
      .max(128, 'Password is too long.')
      .regex(/[A-Z]/, 'Password must include at least one uppercase letter.')
      .regex(/[a-z]/, 'Password must include at least one lowercase letter.')
      .regex(/[0-9]/, 'Password must include at least one number.'),
    confirmPassword: z.string().min(1, 'Please confirm your password.'),
    rememberMe: z.boolean().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

const VALID_ROLES: UserRole[] = [
  'owner',
  'admin',
  'manager',
  'employee',
  'executive',
  'telecaller',
  'engineer',
  'commercial',
  'director',
  'client',
  'customer',
];

function csvCell(value: unknown): string {
  const str = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Public Account Registration (Strictly Non-Privileged Role Assignment)
apiRouter.post('/auth/register', async (req: Request, res: Response) => {
  const ip =
    req.headers['x-forwarded-for']?.toString().split(',')[0] ||
    req.socket.remoteAddress ||
    '127.0.0.1';
  const ua = (req.headers['user-agent'] as string) || 'SkywardCRM Client';

  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        error: firstIssue?.message || 'Invalid registration details.',
        fieldErrors: parsed.error.issues.reduce<Record<string, string>>((acc, issue) => {
          const key = String(issue.path[0] || 'form');
          if (!acc[key]) acc[key] = issue.message;
          return acc;
        }, {}),
      });
    }

    const { name, email, phone, designation, password, rememberMe } = parsed.data;
    const cleanEmail = email.trim().toLowerCase();

    const existing = await User.exists({ email: cleanEmail });
    if (existing) {
      return res.status(409).json({
        error:
          'An account with this email address already exists. Please sign in or reset your password.',
      });
    }

    // Bootstrap the very first account in an empty database as admin;
    // all subsequent public self-registrations strictly receive non-privileged roles.
    const existingUsersCount = await User.countDocuments({});
    const isBootstrapAdmin = existingUsersCount === 0;
    const requestedDesignation =
      designation && PUBLIC_SIGNUP_DESIGNATIONS[designation]
        ? designation
        : 'Sales Executive (Employee)';
    const roleConfig = PUBLIC_SIGNUP_DESIGNATIONS[requestedDesignation];
    const assignedRole: UserRole = isBootstrapAdmin ? 'admin' : roleConfig.role;
    const assignedDepartment = isBootstrapAdmin ? 'Administration' : roleConfig.department;
    const finalDesignation = isBootstrapAdmin ? 'System Admin' : requestedDesignation;

    const uid = `usr-${crypto.randomBytes(6).toString('hex')}`;
    const passwordHash = hashPassword(password);
    const newUserId = await getNextSequence('users');

    const createdDoc = await User.create({
      id: newUserId,
      uid,
      name: name.trim(),
      email: cleanEmail,
      passwordHash,
      role: assignedRole,
      designation: finalDesignation,
      phone: phone.trim(),
      department: assignedDepartment,
      region: 'Pune HQ',
      isActive: true,
      failedLoginAttempts: 0,
    });
    const created = createdDoc.toObject();

    const sessionId = generateSessionId();
    const now = new Date();
    const newSessionId = await getNextSequence('user_sessions');
    const createdSessionDoc = await UserSession.create({
      id: newSessionId,
      userId: created.id,
      sessionId,
      loginAt: now,
      lastActivityAt: now,
      sessionStatus: 'Active',
      ipAddress: ip,
      userAgent: ua,
    });

    await recordLoginHistory({
      userId: created.id,
      userName: created.name,
      email: created.email,
      sessionId,
      visitorId: req.headers['x-visitor-id'] as string,
      visitorSessionId: req.headers['x-visitor-session-id'] as string,
      loginStatus: 'Active',
      authProvider: 'password',
      req,
    });

    await logUserActivity({
      userId: created.id,
      sessionId,
      eventType: 'Register',
      moduleName: 'Authentication',
      pagePath: '/signup',
      actionName: `Created new account (${finalDesignation})`,
      result: 'Success',
      metadata: { role: assignedRole, designation: finalDesignation, rememberMe: !!rememberMe },
    });

    await logSecurityEvent({
      eventType: isBootstrapAdmin ? 'BOOTSTRAP_ADMIN_REGISTERED' : 'USER_REGISTERED',
      email: cleanEmail,
      userId: created.id,
      ipAddress: ip,
      userAgent: ua,
      details: isBootstrapAdmin
        ? `First user bootstrapped as admin (${finalDesignation})`
        : `New user self-registered as non-privileged role '${assignedRole}' (${finalDesignation})`,
    });

    await logAuditEvent({
      userId: created.id,
      userName: created.name,
      userRole: created.role,
      action: 'REGISTER',
      entityType: 'USER',
      entityId: String(created.id),
      details: `Self-registered account ${created.email} assigned role ${created.role}`,
      ipAddress: ip,
    });

    const permissions = await loadUserPermissions(created.role, created.customPermissions);

    // Non-blocking welcome email (gracefully logs warning if SMTP is unconfigured)
    getCompanyDisplayName()
      .then((companyName) =>
        sendWelcomeEmail({
          to: created.email,
          name: created.name,
          role: created.role,
          designation: finalDesignation,
          companyName,
        })
      )
      .catch(() => {});

    res.status(201).json({
      user: { ...sanitizeUser(created), permissions },
      sessionId,
      token: sessionId,
      redirectTab: isClientRole(created.role) ? 'client-portal' : 'dashboard',
      session: cleanDoc(createdSessionDoc),
      message: 'Account created successfully! Welcome to Skyward Elevators CRM.',
    });
  } catch (error: any) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({
        error:
          'An account with this email address already exists. Please sign in or reset your password.',
      });
    }
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Unable to create account right now. Please try again.' });
  }
});

// Secure Password Authentication with Session Creation
apiRouter.post('/auth/login', async (req: Request, res: Response) => {
  const ip =
    req.headers['x-forwarded-for']?.toString().split(',')[0] ||
    req.socket.remoteAddress ||
    '127.0.0.1';
  const ua = (req.headers['user-agent'] as string) || 'SkywardCRM Client';

  try {
    const { email, password, rememberMe } = req.body;

    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Please enter your email address.' });
    }

    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Please enter your password.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const targetUser = await User.findOne({ email: cleanEmail }).lean();

    if (!targetUser) {
      await logSecurityEvent({
        eventType: 'FAILED_LOGIN',
        email: cleanEmail,
        ipAddress: ip,
        userAgent: ua,
        details: `Login rejected: No account found for identifier '${cleanEmail}'`,
      });
      return res.status(401).json({
        error: 'Invalid email address or password. Please verify your credentials and try again.',
      });
    }

    if (!targetUser.isActive) {
      await logSecurityEvent({
        eventType: 'FAILED_LOGIN',
        email: targetUser.email,
        userId: targetUser.id,
        ipAddress: ip,
        userAgent: ua,
        details: 'Login rejected: Account is deactivated',
      });
      return res.status(403).json({
        error: 'This account has been deactivated. Please contact your system administrator.',
      });
    }

    if (targetUser.lockoutUntil && new Date(targetUser.lockoutUntil) > new Date()) {
      const waitMins = Math.ceil(
        (new Date(targetUser.lockoutUntil).getTime() - Date.now()) / 60000
      );
      await logSecurityEvent({
        eventType: 'ACCOUNT_LOCKED',
        email: targetUser.email,
        userId: targetUser.id,
        ipAddress: ip,
        userAgent: ua,
        details: `Attempted login on locked account (${waitMins} mins remaining)`,
      });
      return res.status(403).json({
        error: `Account temporarily locked due to multiple failed login attempts. Please try again in ${waitMins} minute(s).`,
      });
    }

    if (!targetUser.passwordHash) {
      return res.status(401).json({
        error:
          'Password authentication is not configured for this account yet. Please use "Forgot Password?" to set a password or sign in with Google Workspace.',
      });
    }

    const isMatch = verifyPassword(password, targetUser.passwordHash);
    if (!isMatch) {
      const attempts = (targetUser.failedLoginAttempts || 0) + 1;
      const lockout = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;

      await User.updateOne(
        { id: targetUser.id },
        { $set: { failedLoginAttempts: attempts, lockoutUntil: lockout, updatedAt: new Date() } }
      );

      await logSecurityEvent({
        eventType: attempts >= 5 ? 'ACCOUNT_LOCKED' : 'FAILED_LOGIN',
        email: targetUser.email,
        userId: targetUser.id,
        ipAddress: ip,
        userAgent: ua,
        details: `Password verification failed (Attempt ${attempts}/5)`,
      });

      await recordLoginHistory({
        userId: targetUser.id,
        userName: targetUser.name,
        email: targetUser.email,
        visitorId: req.headers['x-visitor-id'] as string,
        visitorSessionId: req.headers['x-visitor-session-id'] as string,
        loginStatus: 'Failed',
        authProvider: 'password',
        failureReason: `Invalid password (Attempt ${attempts}/5)`,
        req,
      });

      if (attempts >= 5) {
        return res.status(403).json({
          error: 'Account locked for 15 minutes due to 5 consecutive failed login attempts.',
        });
      }

      return res.status(401).json({
        error: `Invalid email address or password. (${5 - attempts} attempts remaining before temporary lockout).`,
      });
    }

    if (targetUser.failedLoginAttempts > 0 || targetUser.lockoutUntil) {
      await User.updateOne(
        { id: targetUser.id },
        { $set: { failedLoginAttempts: 0, lockoutUntil: null, updatedAt: new Date() } }
      );
    }

    const sessionId = generateSessionId();
    const now = new Date();
    const newSessionId = await getNextSequence('user_sessions');
    const createdSessionDoc = await UserSession.create({
      id: newSessionId,
      userId: targetUser.id,
      sessionId,
      loginAt: now,
      lastActivityAt: now,
      sessionStatus: 'Active',
      ipAddress: ip,
      userAgent: ua,
    });

    await logUserActivity({
      userId: targetUser.id,
      sessionId,
      eventType: 'Login',
      moduleName: 'Authentication',
      pagePath: '/login',
      actionName: `Authenticated successfully as ${targetUser.role}`,
      result: 'Success',
      metadata: { role: targetUser.role, rememberMe: !!rememberMe },
    });

    await recordLoginHistory({
      userId: targetUser.id,
      userName: targetUser.name,
      email: targetUser.email,
      sessionId,
      visitorId: req.headers['x-visitor-id'] as string,
      visitorSessionId: req.headers['x-visitor-session-id'] as string,
      loginStatus: 'Active',
      authProvider: 'password',
      req,
    });

    await logAuditEvent({
      userId: targetUser.id,
      userName: targetUser.name,
      userRole: targetUser.role,
      action: 'LOGIN',
      entityType: 'AUTH',
      entityId: sessionId,
      details: `User logged in with role ${targetUser.role} from ${ip}`,
      ipAddress: ip,
    });

    const permissions = await loadUserPermissions(targetUser.role, targetUser.customPermissions);

    res.json({
      user: { ...sanitizeUser(targetUser), permissions },
      sessionId,
      token: sessionId,
      redirectTab: isClientRole(targetUser.role) ? 'client-portal' : 'dashboard',
      session: cleanDoc(createdSessionDoc),
    });
  } catch (error: any) {
    console.error('Login error:', error);
    res.status(500).json({ error: error.message || 'Login failed' });
  }
});

// Google Workspace / Firebase Auth SSO Synchronization
apiRouter.post('/auth/sync-google', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    const ip =
      req.headers['x-forwarded-for']?.toString().split(',')[0] ||
      req.socket.remoteAddress ||
      '127.0.0.1';

    await logUserActivity({
      userId: req.user.id,
      sessionId: req.sessionId,
      eventType: 'Login',
      moduleName: 'Authentication',
      pagePath: '/login',
      actionName: `Authenticated via Firebase Auth as ${req.user.role}`,
      result: 'Success',
      metadata: { role: req.user.role, provider: 'firebase' },
    });

    await recordLoginHistory({
      userId: req.user.id,
      userName: req.user.name,
      email: req.user.email,
      sessionId: req.sessionId,
      visitorId: req.headers['x-visitor-id'] as string,
      visitorSessionId: req.headers['x-visitor-session-id'] as string,
      loginStatus: 'Active',
      authProvider: 'firebase',
      req,
    });

    await logAuditEvent({
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      action: 'LOGIN_SSO',
      entityType: 'AUTH',
      entityId: req.sessionId,
      details: `User signed in via Firebase Auth (${req.user.role}) from ${ip}`,
      ipAddress: ip,
    });

    res.json({
      user: req.user,
      token: req.sessionId || '',
      sessionId: req.sessionId || '',
      redirectTab: isClientRole(req.user.role) ? 'client-portal' : 'dashboard',
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to sync authenticated user' });
  }
});

// Authenticated Role Persona Switcher (requires active authenticated session)
apiRouter.post('/auth/switch-role', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required to switch roles.' });
    }

    // Security safeguard: Only Owners / Admins can preview employee role personas
    if (!isOwnerRole(req.user.role)) {
      await logSecurityEvent({
        eventType: 'UNAUTHORIZED_ACCESS',
        email: req.user.email,
        userId: req.user.id,
        details: `Blocked role switch attempt by non-owner '${req.user.role}' to '${String(req.body?.role || '')}'`,
      });
      return res.status(403).json({
        error: 'Forbidden: Only Company Owners / Administrators can switch workspace role views.',
      });
    }

    const requestedRole = String(req.body?.role || '').trim() as UserRole;
    if (!VALID_ROLES.includes(requestedRole)) {
      return res.status(400).json({ error: 'Invalid CRM role selected.' });
    }

    const targetUser = await User.findOne({ role: requestedRole, isActive: true })
      .sort({ id: 1 })
      .lean();

    if (!targetUser) {
      return res
        .status(404)
        .json({ error: `No active user account found for role "${requestedRole}".` });
    }

    const now = new Date();
    const ip =
      req.headers['x-forwarded-for']?.toString().split(',')[0] ||
      req.socket.remoteAddress ||
      '127.0.0.1';
    const ua = req.headers['user-agent'] || 'Unknown Browser';

    if (req.sessionId) {
      const prev = await UserSession.findOne({ sessionId: req.sessionId }).lean();
      if (prev && prev.sessionStatus === 'Active') {
        const duration = Math.max(
          1,
          Math.round((now.getTime() - new Date(prev.loginAt).getTime()) / 1000)
        );
        await UserSession.updateOne(
          { id: prev.id },
          {
            $set: {
              sessionStatus: 'Logged Out',
              logoutAt: now,
              logoutReason: `Switched role to ${requestedRole}`,
              sessionDurationSeconds: duration,
              updatedAt: now,
            },
          }
        );
      }
    }

    const sessionId = generateSessionId();
    const newSessionId = await getNextSequence('user_sessions');
    await UserSession.create({
      id: newSessionId,
      userId: targetUser.id,
      sessionId,
      loginAt: now,
      lastActivityAt: now,
      sessionStatus: 'Active',
      ipAddress: ip,
      userAgent: ua,
    });

    await logUserActivity({
      userId: targetUser.id,
      sessionId,
      eventType: 'Role Switch',
      moduleName: 'Authentication',
      pagePath: '/dashboard',
      actionName: `Switched active CRM role from ${req.user.role} to ${targetUser.role}`,
      result: 'Success',
      metadata: {
        previousUserId: req.user.id,
        previousRole: req.user.role,
        newRole: targetUser.role,
      },
    });

    await recordLogoutHistory({
      sessionId: req.sessionId,
      status: 'Logged Out',
      reason: `Switched role to ${targetUser.role}`,
    });

    await recordLoginHistory({
      userId: targetUser.id,
      userName: targetUser.name,
      email: targetUser.email,
      sessionId,
      visitorId: req.headers['x-visitor-id'] as string,
      visitorSessionId: req.headers['x-visitor-session-id'] as string,
      loginStatus: 'Active',
      authProvider: 'role_switch',
      req,
    });

    await logAuditEvent({
      userId: targetUser.id,
      userName: targetUser.name,
      userRole: targetUser.role,
      action: 'ROLE_SWITCH',
      entityType: 'AUTH',
      entityId: sessionId,
      details: `${req.user.name} (${req.user.role}) switched active workspace persona to ${targetUser.name} (${targetUser.role})`,
      ipAddress: ip,
    });

    const permissions = await loadUserPermissions(targetUser.role, targetUser.customPermissions);

    res.json({
      user: { ...sanitizeUser(targetUser), permissions },
      sessionId,
      token: sessionId,
      redirectTab: isClientRole(targetUser.role) ? 'client-portal' : 'dashboard',
    });
  } catch (error: any) {
    console.error('Switch role error:', error);
    res.status(500).json({ error: error.message || 'Failed to switch role' });
  }
});

// Logout endpoint with session duration calculation & database update
apiRouter.post('/auth/logout', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const headerSessId = (req.headers['x-session-id'] as string) || '';
    const bodySessId = req.body?.sessionId || '';

    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.split('Bearer ')[1].trim()
        : bodySessId || headerSessId || '';

    if (!token) {
      return res.json({ success: true, message: 'Already signed out' });
    }

    const sess = await UserSession.findOne({ sessionId: token }).lean();
    if (sess) {
      if (sess.sessionStatus === 'Logged Out') {
        return res.json({ success: true, message: 'Session already logged out' });
      }

      const now = new Date();
      const duration = Math.max(
        1,
        Math.round((now.getTime() - new Date(sess.loginAt).getTime()) / 1000)
      );

      await UserSession.updateOne(
        { id: sess.id },
        {
          $set: {
            sessionStatus: 'Logged Out',
            logoutAt: now,
            logoutReason: req.body?.reason || 'User Logout',
            sessionDurationSeconds: duration,
            updatedAt: now,
          },
        }
      );

      await recordLogoutHistory({
        sessionId: sess.sessionId,
        visitorSessionId: req.headers['x-visitor-session-id'] as string,
        visitorId: req.headers['x-visitor-id'] as string,
        status: 'Logged Out',
        reason: req.body?.reason || 'User Logout',
      });

      await logUserActivity({
        userId: sess.userId,
        sessionId: sess.sessionId,
        eventType: 'Logout',
        moduleName: 'Authentication',
        pagePath: '/logout',
        actionName: 'User logged out',
        result: 'Success',
        metadata: { durationSeconds: duration, reason: req.body?.reason || 'User Logout' },
      });

      await logAuditEvent({
        userId: sess.userId,
        action: 'LOGOUT',
        entityType: 'AUTH',
        entityId: sess.sessionId,
        details: `User logged out. Total duration: ${Math.round(duration / 60)} mins`,
      });
    }

    res.json({ success: true, message: 'Logged out successfully' });
  } catch (error: any) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Failed to process logout' });
  }
});

// Heartbeat & active usage accumulation endpoint
apiRouter.post('/auth/heartbeat', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { activeSeconds } = req.body;
    const now = new Date();

    if (req.sessionId) {
      const s = await UserSession.findOne({ sessionId: req.sessionId }).lean();
      if (s) {
        const addedActive =
          typeof activeSeconds === 'number' && activeSeconds > 0 && activeSeconds <= 60
            ? activeSeconds
            : 0;
        const newActive = (s.activeDurationSeconds || 0) + addedActive;
        const totalDuration = Math.max(
          1,
          Math.round((now.getTime() - new Date(s.loginAt).getTime()) / 1000)
        );

        await UserSession.updateOne(
          { id: s.id },
          {
            $set: {
              lastActivityAt: now,
              activeDurationSeconds: newActive,
              sessionDurationSeconds: totalDuration,
              updatedAt: now,
            },
          }
        );
      }
    }

    res.json({
      status: 'Active',
      lastActivityAt: now.toISOString(),
      maxIdleSeconds: 900,
    });
  } catch {
    res.status(500).json({ error: 'Heartbeat update failed' });
  }
});

// Track page navigation & module visit endpoint
apiRouter.post('/auth/track-activity', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { eventType, moduleName, pagePath, actionName, recordType, recordId, result, metadata } =
      req.body;

    if (!req.user || !moduleName) {
      return res.status(400).json({ error: 'Module name is required' });
    }

    await logUserActivity({
      userId: req.user.id,
      sessionId: req.sessionId,
      eventType: eventType || 'Page View',
      moduleName,
      pagePath: pagePath || `/${String(moduleName).toLowerCase()}`,
      actionName: actionName || `Navigated to ${moduleName}`,
      recordType: recordType || null,
      recordId: recordId ? String(recordId) : null,
      result: result || 'Success',
      metadata,
    });

    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to record activity' });
  }
});

// Forgot Password Flow
apiRouter.post('/auth/forgot-password', async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email address is required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const matchedUser = await User.findOne({ email: cleanEmail })
      .select({ id: 1, name: 1, email: 1, isActive: 1, _id: 0 })
      .lean();

    await logSecurityEvent({
      eventType: 'PASSWORD_RESET_REQUEST',
      email: cleanEmail,
      userId: matchedUser ? matchedUser.id : null,
      ipAddress:
        req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      details: matchedUser
        ? `Password reset requested for ${cleanEmail}`
        : `Password reset requested for unknown email ${cleanEmail}`,
    });

    if (!matchedUser || !matchedUser.isActive) {
      return res.json({
        success: true,
        message:
          'If an active account matches that email address, a verification code has been generated.',
      });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    resetCodeStore.set(cleanEmail, {
      codeHash: hashResetCode(code),
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
    });

    const smtpConfigured = isSmtpConfigured();
    const companyName = await getCompanyDisplayName();
    const emailResult = await sendPasswordResetEmail({
      to: cleanEmail,
      name: matchedUser.name,
      code,
      expiresMinutes: 10,
      companyName,
    });

    const isProduction = process.env.NODE_ENV === 'production';
    const shouldExposePreviewCode = !isProduction && !emailResult.sent;

    res.json({
      success: true,
      emailSent: emailResult.sent,
      message: emailResult.sent
        ? 'A 6-digit password reset verification code has been sent to your email address (expires in 10 minutes).'
        : isProduction || smtpConfigured
          ? 'If an active account matches that email address, a verification code has been sent.'
          : 'Password reset verification code generated for this preview session (expires in 10 minutes).',
      ...(shouldExposePreviewCode ? { verificationCode: code } : {}),
    });
  } catch (error: any) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Password reset request failed' });
  }
});

// Reset Password Flow
apiRouter.post('/auth/reset-password', async (req: Request, res: Response) => {
  try {
    const { email, verificationCode, newPassword } = req.body;

    if (!email || !verificationCode || !newPassword) {
      return res
        .status(400)
        .json({ error: 'Email, verification code, and new password are required' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const pending = resetCodeStore.get(cleanEmail);

    if (!pending || Date.now() > pending.expiresAt) {
      resetCodeStore.delete(cleanEmail);
      return res
        .status(400)
        .json({ error: 'Verification code expired or not found. Please request a new code.' });
    }

    if (pending.attempts >= 5) {
      resetCodeStore.delete(cleanEmail);
      return res
        .status(429)
        .json({ error: 'Too many invalid verification attempts. Please request a new code.' });
    }

    const submittedCode = String(verificationCode).trim();
    if (!verifyResetCode(submittedCode, pending.codeHash)) {
      pending.attempts += 1;
      resetCodeStore.set(cleanEmail, pending);
      return res.status(400).json({
        error: 'Invalid verification code. Please check your verification PIN and try again.',
      });
    }

    const matchedUser = await User.findOne({ email: cleanEmail })
      .select({ id: 1, email: 1, _id: 0 })
      .lean();
    if (!matchedUser) {
      resetCodeStore.delete(cleanEmail);
      return res.status(404).json({ error: 'User account not found' });
    }

    const newHash = hashPassword(String(newPassword));
    await User.updateOne(
      { id: matchedUser.id },
      {
        $set: {
          passwordHash: newHash,
          failedLoginAttempts: 0,
          lockoutUntil: null,
          updatedAt: new Date(),
        },
      }
    );

    resetCodeStore.delete(cleanEmail);

    await logSecurityEvent({
      eventType: 'PASSWORD_RESET',
      email: cleanEmail,
      userId: matchedUser.id,
      details: 'Password was updated successfully via verification code',
    });

    res.json({
      success: true,
      message: 'Password reset successfully! You can now sign in with your new password.',
    });
  } catch (error: any) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Password reset failed' });
  }
});

// List users (internal staff & owner only)
apiRouter.get('/users', requireAuth, requireStaff, async (_req: AuthRequest, res: Response) => {
  try {
    const allUsers = await User.find({})
      .select({
        _id: 0,
        id: 1,
        uid: 1,
        name: 1,
        email: 1,
        role: 1,
        designation: 1,
        department: 1,
        region: 1,
        reportingManagerId: 1,
        phone: 1,
        isActive: 1,
      })
      .sort({ id: 1 })
      .lean();
    res.json(allUsers);
  } catch (error: any) {
    console.error('Fetch users error:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Admin creates user
apiRouter.post(
  '/users',
  requireAuth,
  requirePermission('users.manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      const {
        name,
        email,
        password,
        role,
        designation,
        phone,
        department,
        region,
        reportingManagerId,
      } = req.body;
      if (
        !name ||
        typeof name !== 'string' ||
        !name.trim() ||
        !email ||
        typeof email !== 'string' ||
        !email.trim()
      ) {
        return res.status(400).json({ error: 'Name and email are required' });
      }

      const cleanEmail = email.trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(cleanEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }

      const existing = await User.exists({ email: cleanEmail });
      if (existing) {
        return res
          .status(409)
          .json({ error: 'A user account with this email address already exists.' });
      }

      const resolvedRole: UserRole = VALID_ROLES.includes(role) ? role : 'executive';
      const uid = `usr-${crypto.randomBytes(6).toString('hex')}`;
      const passwordHash =
        password && String(password).length >= 8 ? hashPassword(String(password)) : null;
      const newId = await getNextSequence('users');

      const created = await User.create({
        id: newId,
        uid,
        name: name.trim(),
        email: cleanEmail,
        passwordHash,
        role: resolvedRole,
        designation: designation ? String(designation).trim() : null,
        phone: phone ? String(phone).trim() : null,
        department: department || 'Sales',
        region: region || 'Pune HQ',
        reportingManagerId: parseOptionalInt(reportingManagerId),
        isActive: true,
      });

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'CREATE_USER',
        entityType: 'USER',
        entityId: String(created.id),
        details: `Created new user ${created.name} (${created.email}) with role ${created.role}`,
      });

      res.status(201).json(sanitizeUser(created));
    } catch (error: any) {
      if (isDuplicateKeyError(error)) {
        return res
          .status(409)
          .json({ error: 'A user account with this email address already exists.' });
      }
      console.error('Create user error:', error);
      res.status(500).json({ error: error.message || 'Failed to create user' });
    }
  }
);

// Admin updates user role, reporting manager, or active status
apiRouter.patch(
  '/users/:id',
  requireAuth,
  requirePermission('users.manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      const userId = parseNumericId(req.params.id);
      if (!userId) {
        return res.status(400).json({ error: 'Invalid user ID' });
      }
      const {
        name,
        role,
        designation,
        phone,
        department,
        region,
        reportingManagerId,
        isActive,
        customPermissions,
      } = req.body;

      if (role !== undefined && !VALID_ROLES.includes(role)) {
        return res.status(400).json({ error: 'Invalid role specified' });
      }

      const updateFields: Record<string, any> = { updatedAt: new Date() };
      if (name !== undefined) updateFields.name = String(name).trim();
      if (role !== undefined) updateFields.role = role;
      if (designation !== undefined)
        updateFields.designation = designation ? String(designation).trim() : null;
      if (phone !== undefined) updateFields.phone = phone;
      if (department !== undefined) updateFields.department = department;
      if (region !== undefined) updateFields.region = region;
      if (reportingManagerId !== undefined)
        updateFields.reportingManagerId = parseOptionalInt(reportingManagerId);
      if (isActive !== undefined) updateFields.isActive = Boolean(isActive);
      if (customPermissions !== undefined) {
        updateFields.customPermissions =
          typeof customPermissions === 'string'
            ? customPermissions
            : JSON.stringify(customPermissions);
      }

      const updated = await User.findOneAndUpdate(
        { id: userId },
        { $set: updateFields },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(404).json({ error: 'User not found' });
      }

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'UPDATE_USER',
        entityType: 'USER',
        entityId: String(userId),
        details: `Updated user ${updated.name}: role=${updated.role}, isActive=${updated.isActive}`,
      });

      res.json(sanitizeUser(updated));
    } catch (error: any) {
      console.error('Update user error:', error);
      res.status(500).json({ error: 'Failed to update user' });
    }
  }
);

// ----------------------------------------------------
// PERMISSION MATRIX ENDPOINTS
// ----------------------------------------------------

apiRouter.get(
  '/permissions/matrix',
  requireAuth,
  requirePermission('settings.manage'),
  async (_req: AuthRequest, res: Response) => {
    try {
      const all = await RolePermission.find({}).sort({ role: 1, permission: 1 }).lean();
      res.json(all.map((r) => cleanDoc(r)));
    } catch {
      res.status(500).json({ error: 'Failed to fetch permission matrix' });
    }
  }
);

apiRouter.patch(
  '/permissions/matrix',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { role, permission, granted } = req.body;
      if (!role || !permission || granted === undefined) {
        return res.status(400).json({ error: 'Role, permission, and granted boolean required' });
      }

      const existing = await RolePermission.findOne({ role, permission }).lean();
      let record;
      if (existing) {
        record = await RolePermission.findOneAndUpdate(
          { id: existing.id },
          { $set: { granted: Boolean(granted) } },
          { new: true }
        ).lean();
      } else {
        const id = await getNextSequence('role_permissions');
        const created = await RolePermission.create({
          id,
          role: String(role),
          permission: String(permission),
          granted: Boolean(granted),
        });
        record = created.toObject();
      }

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'UPDATE_PERMISSION',
        entityType: 'PERMISSION',
        details: `Changed permission '${permission}' for role '${role}' to ${granted}`,
      });

      res.json(cleanDoc(record));
    } catch {
      res.status(500).json({ error: 'Failed to update permission matrix' });
    }
  }
);

// ----------------------------------------------------
// ROLE-AWARE DASHBOARDS
// ----------------------------------------------------

apiRouter.get('/dashboard/metrics', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const today = getIstTodayIso();
    const todayStart = getIstDayStart(today);
    const userRole = req.user?.role || 'executive';
    const userId = req.user?.id || 0;

    let subordinateIds: number[] = [userId];
    if (userRole === 'manager') {
      subordinateIds = await getSubordinateUserIds(userId);
    }

    const leadFilter: Record<string, any> = {};
    if (userRole === 'executive') {
      leadFilter.$or = [{ assignedUserId: userId }, { createdById: userId }];
    } else if (userRole === 'manager') {
      leadFilter.assignedUserId = { $in: subordinateIds };
    }

    const visitFilter: Record<string, any> = {};
    if (userRole === 'executive') {
      visitFilter.assignedUserId = userId;
    } else if (userRole === 'manager') {
      visitFilter.assignedUserId = { $in: subordinateIds };
    }

    const followUpFilter: Record<string, any> = {};
    if (userRole === 'executive') {
      followUpFilter.assignedUserId = userId;
    } else if (userRole === 'manager') {
      followUpFilter.assignedUserId = { $in: subordinateIds };
    }

    const enqFilter: Record<string, any> = {};
    if (userRole === 'engineer') {
      enqFilter.$or = [
        { assignedEngineerId: userId },
        { technicalReviewStatus: 'Pending Review' },
      ];
    }

    const quoteFilter: Record<string, any> = {};
    if (userRole === 'executive') {
      quoteFilter.assignedUserId = userId;
    } else if (userRole === 'manager') {
      quoteFilter.assignedUserId = { $in: subordinateIds };
    }

    const callFilter: Record<string, any> =
      userRole === 'telecaller' ? { callerId: userId } : {};

    const [
      totalLeads,
      newLeads,
      todaySiteVisitsCount,
      completedSiteVisits,
      pendingFollowUps,
      totalEnquiries,
      pendingTechnicalReviews,
      incompleteSpecsCount,
      quoteAgg,
      callsMadeToday,
      callbacksDue,
      statusDist,
      recentLeadsDocs,
      upcomingFollowUpsDocs,
      todayVisitsDocs,
    ] = await Promise.all([
      Lead.countDocuments(leadFilter),
      Lead.countDocuments({ ...leadFilter, status: 'New' }),
      SiteVisit.countDocuments({ ...visitFilter, visitDate: today }),
      SiteVisit.countDocuments({ ...visitFilter, status: 'Completed' }),
      FollowUp.countDocuments({ ...followUpFilter, status: 'Pending' }),
      Enquiry.countDocuments(enqFilter),
      Enquiry.countDocuments({ ...enqFilter, technicalReviewStatus: 'Pending Review' }),
      Enquiry.countDocuments({
        ...enqFilter,
        technicalReviewStatus: { $in: ['Incomplete Specs', 'Needs Clarification'] },
      }),
      Quotation.aggregate([
        { $match: quoteFilter },
        {
          $group: {
            _id: null,
            submitted: {
              $sum: { $cond: [{ $in: ['$status', ['Submitted', 'Negotiation']] }, 1, 0] },
            },
            underApproval: {
              $sum: { $cond: [{ $eq: ['$status', 'Under Approval'] }, 1, 0] },
            },
            won: { $sum: { $cond: [{ $eq: ['$status', 'Order Won'] }, 1, 0] } },
            lost: { $sum: { $cond: [{ $eq: ['$status', 'Order Lost'] }, 1, 0] } },
            totalValue: { $sum: { $ifNull: ['$quotationAmount', 0] } },
            wonValue: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'Order Won'] },
                  { $ifNull: ['$quotationAmount', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      CallLog.countDocuments({ ...callFilter, createdAt: { $gte: todayStart } }),
      CallLog.countDocuments({ ...callFilter, nextCallbackDate: { $lte: today, $ne: null } }),
      Lead.aggregate([
        { $match: leadFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 0, status: '$_id', count: 1 } },
      ]),
      Lead.find(leadFilter).sort({ createdAt: -1, id: -1 }).limit(5).lean(),
      FollowUp.find({ ...followUpFilter, status: 'Pending' })
        .sort({ dueDate: 1 })
        .limit(5)
        .lean(),
      SiteVisit.find({ ...visitFilter, visitDate: today }).sort({ visitTime: 1 }).lean(),
    ]);

    const quotationStats = quoteAgg[0] || {
      submitted: 0,
      underApproval: 0,
      won: 0,
      lost: 0,
      totalValue: 0,
      wonValue: 0,
    };

    let assignedEnquiries: any[] = [];
    if (userRole === 'engineer' || userRole === 'admin') {
      const docs = await Enquiry.find(userRole === 'engineer' ? { assignedEngineerId: userId } : {})
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();
      assignedEnquiries = docs.map((d) => cleanDoc(d));
    }

    let pendingQuotesForReview: any[] = [];
    if (userRole === 'manager' || userRole === 'admin') {
      const docs = await Quotation.find({ status: 'Under Approval' })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();
      pendingQuotesForReview = docs.map((d) => cleanDoc(d));
    }

    let recentCalls: any[] = [];
    if (userRole === 'telecaller' || userRole === 'admin') {
      const docs = await CallLog.find(userRole === 'telecaller' ? { callerId: userId } : {})
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();
      recentCalls = docs.map((d) => cleanDoc(d));
    }

    let recentAudit: any[] = [];
    if (userRole === 'admin' || userRole === 'director') {
      const docs = await AuditLog.find({}).sort({ createdAt: -1 }).limit(6).lean();
      recentAudit = docs.map((d) => cleanDoc(d));
    }

    const recentLeadUserMap = await getUserSummaryMap(
      recentLeadsDocs.flatMap((l) => [l.assignedUserId, l.createdById])
    );

    res.json({
      role: userRole,
      metrics: {
        totalLeads,
        newLeads,
        todaySiteVisits: todaySiteVisitsCount,
        completedSiteVisits,
        pendingFollowUps,
        totalEnquiries,
        quotationsSubmitted: quotationStats.submitted,
        ordersWon: quotationStats.won,
        ordersLost: quotationStats.lost,
        totalQuotationValue: quotationStats.totalValue,
        confirmedOrderValue: quotationStats.wonValue,
        callsMadeToday,
        callbacksDue,
        pendingTechnicalReviews,
        incompleteSpecsCount,
        quotesAwaitingApproval: quotationStats.underApproval,
      },
      statusDistribution: statusDist,
      recentLeads: recentLeadsDocs.map((d) => {
        const assigned = d.assignedUserId ? recentLeadUserMap.get(d.assignedUserId) : undefined;
        const creator = d.createdById ? recentLeadUserMap.get(d.createdById) : undefined;
        return {
          ...cleanDoc(d),
          createdByName: d.createdByName || creator?.name || null,
          assignedUser: assigned
            ? { id: assigned.id, name: assigned.name, email: assigned.email, role: assigned.role }
            : null,
        };
      }),
      upcomingFollowUps: upcomingFollowUpsDocs.map((d) => cleanDoc(d)),
      todayVisits: todayVisitsDocs.map((d) => cleanDoc(d)),
      assignedEnquiries,
      pendingQuotesForReview,
      recentCallLogs: recentCalls,
      recentAuditLogs: recentAudit,
    });
  } catch (error: any) {
    console.error('Dashboard metrics error:', error);
    res.status(500).json({ error: 'Failed to calculate dashboard metrics' });
  }
});

// ----------------------------------------------------
// LEADS MODULE (WITH STRICT SCOPING)
// ----------------------------------------------------

apiRouter.get('/leads', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const { search, status, source, location, assignedTo, startDate, endDate, sort, order } =
      req.query;
    const userRole = req.user?.role;
    const userId = req.user?.id || 0;

    const andConditions: Record<string, any>[] = [];

    if (userRole === 'executive' || userRole === 'employee') {
      andConditions.push({ $or: [{ assignedUserId: userId }, { createdById: userId }] });
    } else if (userRole === 'manager') {
      const subordinateIds = await getSubordinateUserIds(userId);
      andConditions.push({ assignedUserId: { $in: subordinateIds } });
    }

    if (search) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      andConditions.push({
        $or: [
          { customerName: regex },
          { mobileNumber: regex },
          { projectName: regex },
          { leadNumber: regex },
          { companyName: regex },
        ],
      });
    }

    if (status && status !== 'all') {
      andConditions.push({ status: String(status) });
    }
    if (source && source !== 'all') {
      andConditions.push({ leadSource: String(source) });
    }
    if (location && location !== 'all') {
      andConditions.push({ projectLocation: new RegExp(escapeRegex(String(location)), 'i') });
    }
    if (assignedTo && assignedTo !== 'all') {
      const parsedAssigned = parseNumericId(String(assignedTo));
      if (parsedAssigned) {
        andConditions.push({ assignedUserId: parsedAssigned });
      }
    }
    if (startDate) {
      const bounds = getUtcDayBounds(String(startDate));
      if (bounds) andConditions.push({ createdAt: { $gte: bounds.start } });
    }
    if (endDate) {
      const bounds = getUtcDayBounds(String(endDate));
      if (bounds) andConditions.push({ createdAt: { $lte: bounds.end } });
    }

    const filter = andConditions.length > 0 ? { $and: andConditions } : {};
    const sortDir = order === 'asc' ? 1 : -1;
    const sortField =
      sort === 'customerName' ? 'customerName' : sort === 'status' ? 'status' : 'createdAt';

    const docs = await Lead.find(filter)
      .sort({ [sortField]: sortDir, id: -1 })
      .lean();
    const userMap = await getUserSummaryMap(
      docs.flatMap((l) => [l.assignedUserId, l.createdById])
    );

    res.json(
      docs.map((l) => {
        const u = l.assignedUserId ? userMap.get(l.assignedUserId) : undefined;
        const creator = l.createdById ? userMap.get(l.createdById) : undefined;
        return {
          ...cleanDoc(l),
          createdByName: l.createdByName || creator?.name || null,
          assignedUser: u
            ? { id: u.id, name: u.name, email: u.email, role: u.role }
            : null,
        };
      })
    );
  } catch (error: any) {
    console.error('Fetch leads error:', error);
    res.status(500).json({ error: 'Failed to retrieve leads' });
  }
});

// Check duplicate phone (MUST be declared before /leads/:id)
apiRouter.get('/leads/check-duplicate', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const { mobile } = req.query;
    if (!mobile) return res.json({ duplicate: false });
    const existing = await Lead.findOne({ mobileNumber: String(mobile).trim() }).lean();
    res.json({
      duplicate: Boolean(existing),
      lead: existing ? cleanDoc(existing) : null,
    });
  } catch {
    res.status(500).json({ error: 'Duplicate check failed' });
  }
});

// Get single lead with IDOR ownership validation
apiRouter.get('/leads/:id', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const leadId = parseNumericId(req.params.id);
    if (!leadId) return res.status(400).json({ error: 'Invalid lead ID' });

    const lead = await Lead.findOne({ id: leadId }).lean();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });

    if (req.user?.role === 'executive') {
      if (lead.assignedUserId !== req.user.id && lead.createdById !== req.user.id) {
        return res.status(403).json({
          error: 'Access Denied: You are not authorized to view this lead record.',
        });
      }
    } else if (req.user?.role === 'manager') {
      const subordinateIds = await getSubordinateUserIds(req.user.id);
      if (lead.assignedUserId && !subordinateIds.includes(lead.assignedUserId)) {
        return res.status(403).json({
          error: 'Access Denied: This lead belongs to another sales team.',
        });
      }
    }

    const [visits, enqs, quotes, flws, calls, leadUsers] = await Promise.all([
      SiteVisit.find({ leadId }).sort({ visitDate: -1 }).lean(),
      Enquiry.find({ leadId }).sort({ createdAt: -1 }).lean(),
      Quotation.find({ leadId }).sort({ createdAt: -1 }).lean(),
      FollowUp.find({ leadId }).sort({ dueDate: -1 }).lean(),
      CallLog.find({ leadId }).sort({ createdAt: -1 }).lean(),
      getUserSummaryMap([lead.assignedUserId, lead.createdById]),
    ]);

    const assigned = lead.assignedUserId ? leadUsers.get(lead.assignedUserId) : undefined;
    const creator = lead.createdById ? leadUsers.get(lead.createdById) : undefined;
    const createdByName = lead.createdByName || creator?.name || 'System';
    const rawActivity = Array.isArray(lead.activityLog) ? lead.activityLog : [];
    const hasCreatedEntry = rawActivity.some(
      (entry) => entry && String(entry.action || '').toLowerCase() === 'lead created'
    );
    const activityLog = hasCreatedEntry
      ? rawActivity
      : [
          {
            action: 'Lead created',
            details: `${lead.leadNumber} added for ${lead.customerName} (${lead.projectName})`,
            timestamp: lead.createdAt || new Date(),
            userId: lead.createdById ?? null,
            userName: createdByName,
            userRole: creator?.role ?? null,
          },
          ...rawActivity,
        ];

    res.json({
      ...cleanDoc(lead),
      createdByName,
      assignedUser: assigned
        ? { id: assigned.id, name: assigned.name, email: assigned.email, role: assigned.role }
        : null,
      activityLog,
      siteVisits: visits.map((v) => cleanDoc(v)),
      enquiries: enqs.map((e) => cleanDoc(e)),
      quotations: quotes.map((q) => cleanDoc(q)),
      followUps: flws.map((f) => cleanDoc(f)),
      callLogs: calls.map((c) => cleanDoc(c)),
    });
  } catch {
    res.status(500).json({ error: 'Failed to retrieve lead details' });
  }
});

// Create lead
apiRouter.post(
  '/leads',
  requireAuth,
  requirePermission('leads.create'),
  async (req: AuthRequest, res: Response) => {
    try {
      const parsed = createLeadSchema.safeParse(req.body || {});
      if (!parsed.success) {
        const formatted = formatZodValidationError(parsed.error);
        return res.status(400).json({ error: formatted.message, details: formatted.details });
      }

      const data = parsed.data;
      const projectLocation = data.projectLocation || data.address || 'Pune';
      const leadSource =
        data.leadSource || (req.user?.role === 'telecaller' ? 'Telecalling' : 'Website');
      const buildingType = data.buildingType || data.elevatorType || 'Residential';
      const estimatedBudget =
        data.estimatedBudget !== null ? data.estimatedBudget : data.expectedValue ?? null;
      const assignedUserId = data.assignedUserId ?? data.assignedTo ?? req.user?.id ?? null;
      const status = data.status || 'New';

      let newLeadDoc: any = null;
      let lastCreateErr: any = null;

      const createdAt = new Date();
      const creatorName = req.user?.name || req.user?.email || 'System';

      // Retry cleanly if counter sequence falls behind pre-seeded/imported leads
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const newId = await getNextSequence('leads');
          const leadNumber = await generateCode('LD', 'leads');
          newLeadDoc = await Lead.create({
            id: newId,
            leadNumber,
            customerName: data.customerName,
            companyName: data.companyName,
            contactPerson: data.contactPerson,
            mobileNumber: data.mobileNumber,
            email: data.email,
            projectName: data.projectName,
            projectLocation,
            leadSource,
            buildingType,
            numberOfFloors: data.floors ?? data.numberOfFloors ?? 4,
            requiredLiftQty: data.requiredLiftQty ?? 1,
            estimatedBudget,
            assignedUserId,
            status,
            nextFollowUpDate: data.nextFollowUpDate,
            notes: data.notes,
            createdById: req.user?.id ?? null,
            createdByName: creatorName,
            createdAt,
            updatedAt: createdAt,
            activityLog: [
              {
                action: 'Lead created',
                details: `${leadNumber} added for ${data.customerName} (${data.projectName})`,
                timestamp: createdAt,
                userId: req.user?.id ?? null,
                userName: creatorName,
                userRole: req.user?.role ?? null,
              },
            ],
          });
          break;
        } catch (err: any) {
          lastCreateErr = err;
          if (isDuplicateKeyError(err) && attempt < 2) {
            await syncLeadCountersAboveExisting();
            continue;
          }
          throw err;
        }
      }

      if (!newLeadDoc) {
        throw lastCreateErr || new Error('Failed to generate a unique lead record.');
      }

      const newLead = cleanDoc(newLeadDoc);

      // Auto-create initial follow-up when a follow-up date is supplied; never fail the lead if this step warns
      if (data.nextFollowUpDate) {
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const flwCode = await generateCode('FLW', 'follow_ups');
              const flwId = await getNextSequence('follow_ups');
              await FollowUp.create({
                id: flwId,
                followUpNumber: flwCode,
                leadId: newLead.id,
                customerName: newLead.customerName,
                projectName: newLead.projectName,
                assignedUserId: newLead.assignedUserId,
                dueDate: data.nextFollowUpDate,
                followUpNotes: `Initial follow-up for lead ${newLead.leadNumber}`,
                nextAction: 'Call customer to understand elevator specifications',
                status: 'Pending',
                createdById: req.user?.id ?? null,
              });
              break;
            } catch (flwErr: any) {
              if (isDuplicateKeyError(flwErr) && attempt < 2) {
                await syncFollowUpCountersAboveExisting();
                continue;
              }
              throw flwErr;
            }
          }
        } catch (flwErr: any) {
          console.warn('Auto follow-up creation skipped for lead', newLead.leadNumber, flwErr?.message);
        }
      }

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'CREATE_LEAD',
        entityType: 'LEAD',
        entityId: String(newLead.id),
        details: `Created lead ${newLead.leadNumber} for ${newLead.customerName}`,
      });

      // Notify assigned user by email asynchronously (never blocks lead creation)
      notifyLeadAssignee({
        assigneeId: newLead.assignedUserId,
        lead: {
          leadNumber: newLeadDoc.leadNumber,
          customerName: newLeadDoc.customerName,
          projectName: newLeadDoc.projectName,
          projectLocation: newLeadDoc.projectLocation,
          mobileNumber: newLeadDoc.mobileNumber,
          buildingType: newLeadDoc.buildingType,
          requiredLiftQty: newLeadDoc.requiredLiftQty,
        },
        assignedByName: req.user?.name,
      }).catch(() => {});

      res.status(201).json({
        ...newLead,
        leadCode: newLeadDoc.leadNumber,
        assignedTo: newLeadDoc.assignedUserId,
        createdBy: newLeadDoc.createdById,
      });
    } catch (error: any) {
      console.error('Create lead error:', error);
      if (error?.name === 'ValidationError') {
        const details = Object.values(error.errors || {}).map((e: any) => e.message);
        return res.status(400).json({
          error: details[0] || 'Lead validation failed.',
          details,
        });
      }
      if (isDuplicateKeyError(error)) {
        return res.status(409).json({
          error: 'A lead with the same unique ID or lead code already exists. Please retry.',
        });
      }
      res.status(500).json({ error: error.message || 'Failed to create lead' });
    }
  }
);

// Update lead
apiRouter.patch(
  '/leads/:id',
  requireAuth,
  requirePermission('leads.update'),
  async (req: AuthRequest, res: Response) => {
    try {
      const leadId = parseNumericId(req.params.id);
      if (!leadId) return res.status(400).json({ error: 'Invalid lead ID' });
      const body = req.body || {};

      const lead = await Lead.findOne({ id: leadId }).lean();
      if (!lead) return res.status(404).json({ error: 'Lead not found' });

      if (req.user?.role === 'executive' || req.user?.role === 'employee') {
        if (lead.assignedUserId !== req.user.id && lead.createdById !== req.user.id) {
          return res
            .status(403)
            .json({ error: 'Access Denied: Cannot modify another executive’s lead' });
        }
      }

      const rawAssignee = body.assignedUserId !== undefined ? body.assignedUserId : body.assignedTo;
      const nextAssignee = rawAssignee !== undefined ? parseOptionalInt(rawAssignee) : undefined;

      if (nextAssignee !== undefined && nextAssignee !== lead.assignedUserId) {
        if (!isOwnerRole(req.user?.role) && req.user?.role !== 'manager') {
          return res
            .status(403)
            .json({ error: 'Only Sales Managers, Owners, and Admins can assign leads' });
        }
      }

      const updateFields: Record<string, any> = { updatedAt: new Date() };
      if (body.customerName !== undefined) {
        const trimmed = String(body.customerName ?? '').trim();
        if (!trimmed) return res.status(400).json({ error: 'Customer name cannot be empty.' });
        updateFields.customerName = trimmed;
      }
      if (body.companyName !== undefined) {
        updateFields.companyName = body.companyName ? String(body.companyName).trim() || null : null;
      }
      if (body.contactPerson !== undefined) {
        updateFields.contactPerson = body.contactPerson ? String(body.contactPerson).trim() || null : null;
      }
      if (body.mobileNumber !== undefined) {
        const trimmed = String(body.mobileNumber ?? '').trim();
        if (!trimmed) return res.status(400).json({ error: 'Mobile number cannot be empty.' });
        updateFields.mobileNumber = trimmed;
      }
      if (body.email !== undefined) {
        const trimmedEmail = body.email ? String(body.email).trim() : '';
        if (trimmedEmail && !isValidEmailAddress(trimmedEmail)) {
          return res.status(400).json({ error: 'Please enter a valid email address or leave it blank.' });
        }
        updateFields.email = trimmedEmail || null;
      }
      if (body.projectName !== undefined) {
        const trimmed = String(body.projectName ?? '').trim();
        if (!trimmed) return res.status(400).json({ error: 'Project name cannot be empty.' });
        updateFields.projectName = trimmed;
      }
      const rawLocation = body.projectLocation !== undefined ? body.projectLocation : body.address;
      if (rawLocation !== undefined) {
        updateFields.projectLocation = String(rawLocation ?? '').trim() || lead.projectLocation || 'Pune';
      }
      if (body.leadSource) updateFields.leadSource = String(body.leadSource).trim();
      const rawBuilding = body.buildingType !== undefined ? body.buildingType : body.elevatorType;
      if (rawBuilding) updateFields.buildingType = String(rawBuilding).trim();
      if (body.numberOfFloors !== undefined)
        updateFields.numberOfFloors = parseOptionalInt(body.numberOfFloors) ?? 4;
      if (body.requiredLiftQty !== undefined)
        updateFields.requiredLiftQty = parseOptionalInt(body.requiredLiftQty) ?? 1;
      const rawBudget =
        body.estimatedBudget !== undefined ? body.estimatedBudget : body.expectedValue;
      if (rawBudget !== undefined) {
        updateFields.estimatedBudget = parseOptionalFloat(rawBudget);
      }
      if (nextAssignee !== undefined) updateFields.assignedUserId = nextAssignee;
      if (body.status) updateFields.status = String(body.status).trim();
      if (body.nextFollowUpDate !== undefined) {
        updateFields.nextFollowUpDate = body.nextFollowUpDate ? String(body.nextFollowUpDate).trim() || null : null;
      }
      if (body.notes !== undefined) {
        updateFields.notes = body.notes ? String(body.notes).trim() || null : null;
      }

      const now = new Date();
      const actorName = req.user?.name || req.user?.email || 'System';
      const nextStatus = body.status ? String(body.status).trim() : null;
      const activityEntry = {
        action:
          nextStatus && nextStatus !== lead.status
            ? `Status changed to ${nextStatus}`
            : 'Lead updated',
        details:
          nextStatus && nextStatus !== lead.status
            ? `Moved from ${lead.status} to ${nextStatus}`
            : `Updated lead details (${lead.leadNumber})`,
        timestamp: now,
        userId: req.user?.id ?? null,
        userName: actorName,
        userRole: req.user?.role ?? null,
      };

      const updated = await Lead.findOneAndUpdate(
        { id: leadId },
        {
          $set: { ...updateFields, updatedAt: now },
          $push: { activityLog: activityEntry },
        },
        { new: true }
      ).lean();

      if (!updated) return res.status(404).json({ error: 'Lead not found' });

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'UPDATE_LEAD',
        entityType: 'LEAD',
        entityId: String(leadId),
        details: `Updated lead ${updated.leadNumber} (${updated.status})`,
      });

      if (nextAssignee !== undefined && nextAssignee && nextAssignee !== lead.assignedUserId) {
        notifyLeadAssignee({
          assigneeId: nextAssignee,
          lead: updated,
          assignedByName: req.user?.name,
        }).catch(() => {});
      }

      res.json(cleanDoc(updated));
    } catch (error: any) {
      console.error('Update lead error:', error);
      res.status(500).json({ error: 'Failed to update lead' });
    }
  }
);

// Delete lead (with manual cascade delete matching SQL ON DELETE CASCADE)
apiRouter.delete(
  '/leads/:id',
  requireAuth,
  requirePermission('leads.delete'),
  async (req: AuthRequest, res: Response) => {
    try {
      const leadId = parseNumericId(req.params.id);
      if (!leadId) return res.status(400).json({ error: 'Invalid lead ID' });

      const relatedQuotes = await Quotation.find({ leadId }).select({ id: 1, _id: 0 }).lean();
      const quoteIds = relatedQuotes.map((q) => q.id);

      await Promise.all([
        Lead.deleteOne({ id: leadId }),
        SiteVisit.deleteMany({ leadId }),
        Enquiry.deleteMany({ leadId }),
        Quotation.deleteMany({ leadId }),
        ...(quoteIds.length > 0
          ? [QuotationRevision.deleteMany({ quotationId: { $in: quoteIds } })]
          : []),
        FollowUp.deleteMany({ leadId }),
        CallLog.deleteMany({ leadId }),
      ]);

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'DELETE_LEAD',
        entityType: 'LEAD',
        entityId: String(leadId),
        details: `Deleted lead ID ${leadId}`,
      });

      res.json({ success: true, message: 'Lead deleted' });
    } catch {
      res.status(500).json({ error: 'Failed to delete lead' });
    }
  }
);

// Convert Lead to Enquiry directly
apiRouter.post(
  '/leads/:id/convert-to-enquiry',
  requireAuth,
  requirePermission('enquiries.create'),
  async (req: AuthRequest, res: Response) => {
    try {
      const leadId = parseNumericId(req.params.id);
      if (!leadId) return res.status(400).json({ error: 'Invalid lead ID' });

      const lead = await Lead.findOne({ id: leadId }).lean();
      if (!lead) return res.status(404).json({ error: 'Lead not found' });

      const enquiryNumber = await generateCode('ENQ', 'enquiries');
      const newEnqId = await getNextSequence('enquiries');
      const today = getIstTodayIso();

      const newEnquiryDoc = await Enquiry.create({
        id: newEnqId,
        enquiryNumber,
        leadId: lead.id,
        projectName: lead.projectName,
        customerName: lead.customerName,
        mobileNumber: lead.mobileNumber,
        email: lead.email,
        buildingType: lead.buildingType,
        buildingConfiguration: `G + ${lead.numberOfFloors || 4} Floors`,
        liftType: 'Passenger',
        liftQuantity: lead.requiredLiftQty || 1,
        ratedCapacity: '8 Persons / 544 kg',
        ratedSpeed: '1.0 m/s',
        numberOfFloors: lead.numberOfFloors || 4,
        numberOfStops: lead.numberOfFloors || 4,
        numberOfOpenings: lead.numberOfFloors || 4,
        machineRoom: 'Machine Room-Less (MRL)',
        doorType: 'Auto Center Opening',
        doorOpeningDimensions: '800 mm (W) x 2000 mm (H)',
        cabinDimensions: '1100 mm (W) x 1400 mm (D) x 2200 mm (H)',
        shaftDimensions: '1800 mm (W) x 1900 mm (D)',
        pitDepth: '1500 mm',
        overheadClearance: '4500 mm',
        powerSupply: '3 Phase 415V, 50Hz',
        interiorFinish: 'Hairline Stainless Steel (SS 304)',
        expectedBudget: lead.estimatedBudget,
        enquiryDate: today,
        status: 'Draft',
        technicalReviewStatus: 'Pending Review',
        createdById: req.user?.id ?? null,
      });

      await Lead.updateOne(
        { id: lead.id },
        { $set: { status: 'Enquiry Received', updatedAt: new Date() } }
      );

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'CONVERT_LEAD_ENQUIRY',
        entityType: 'ENQUIRY',
        entityId: String(newEnquiryDoc.id),
        details: `Converted lead ${lead.leadNumber} into enquiry ${newEnquiryDoc.enquiryNumber}`,
      });

      res.status(201).json(cleanDoc(newEnquiryDoc));
    } catch (error: any) {
      console.error('Convert lead error:', error);
      res.status(500).json({ error: error.message || 'Failed to convert lead to enquiry' });
    }
  }
);

// ----------------------------------------------------
// CALL LOGS (FOR TELECALLING EXECUTIVES)
// ----------------------------------------------------

apiRouter.get(
  '/calls',
  requireAuth,
  requirePermission('calls.view'),
  async (req: AuthRequest, res: Response) => {
    try {
      const userRole = req.user?.role;
      const userId = req.user?.id || 0;

      const filter = userRole === 'telecaller' ? { callerId: userId } : {};
      const docs = await CallLog.find(filter).sort({ createdAt: -1 }).lean();
      const userMap = await getUserSummaryMap(docs.map((c) => c.callerId));

      res.json(
        docs.map((c) => {
          const u = c.callerId ? userMap.get(c.callerId) : undefined;
          return {
            ...cleanDoc(c),
            caller: u ? { id: u.id, name: u.name } : null,
          };
        })
      );
    } catch {
      res.status(500).json({ error: 'Failed to fetch call logs' });
    }
  }
);

apiRouter.post(
  '/calls',
  requireAuth,
  requirePermission('calls.create'),
  async (req: AuthRequest, res: Response) => {
    try {
      const {
        leadId,
        customerName,
        mobileNumber,
        callOutcome,
        callDuration,
        discussionNotes,
        nextCallbackDate,
        nextCallbackTime,
      } = req.body;

      const parsedLeadId = parseOptionalInt(leadId);
      const safeCustomerName = typeof customerName === 'string' ? customerName.trim() : '';
      const safeMobile = typeof mobileNumber === 'string' ? mobileNumber.trim() : '';
      const safeOutcome = typeof callOutcome === 'string' ? callOutcome.trim() : '';
      const safeCallbackDate =
        nextCallbackDate && String(nextCallbackDate).trim()
          ? String(nextCallbackDate).trim()
          : null;
      const safeCallbackTime =
        safeCallbackDate
          ? formatTime12hLabel(
              nextCallbackTime ? String(nextCallbackTime).trim() : null,
              '11:00 AM'
            )
          : null;

      if (!safeCustomerName || !safeMobile || !safeOutcome) {
        return res
          .status(400)
          .json({ error: 'Customer name, mobile number, and call outcome are required.' });
      }

      const id = await getNextSequence('call_logs');
      const created = await CallLog.create({
        id,
        leadId: parsedLeadId,
        callerId: req.user?.id ?? null,
        customerName: safeCustomerName,
        mobileNumber: safeMobile,
        callOutcome: safeOutcome,
        callDuration: callDuration ? String(callDuration).trim() : '2 mins',
        discussionNotes:
          discussionNotes && String(discussionNotes).trim()
            ? String(discussionNotes).trim()
            : null,
        nextCallbackDate: safeCallbackDate,
        nextCallbackTime: safeCallbackTime,
      });

      if (safeCallbackDate) {
        const flwCode = await generateCode('FLW', 'follow_ups');
        const flwId = await getNextSequence('follow_ups');
        await FollowUp.create({
          id: flwId,
          followUpNumber: flwCode,
          leadId: parsedLeadId,
          customerName: safeCustomerName,
          projectName: 'Telecalling Callback',
          assignedUserId: req.user?.id ?? null,
          dueDate: safeCallbackDate,
          dueTime: safeCallbackTime || '11:00 AM',
          followUpNotes: `Telecalling callback: ${safeOutcome} - ${discussionNotes || ''}`,
          nextAction: 'Customer requested follow-up call',
          status: 'Pending',
          createdById: req.user?.id ?? null,
        });
      }

      if (parsedLeadId && safeOutcome === 'Connected - Interested') {
        await Lead.updateOne(
          { id: parsedLeadId },
          { $set: { status: 'Contacted', updatedAt: new Date() } }
        );
      }

      res.status(201).json(cleanDoc(created));
    } catch (error: any) {
      if (isDuplicateKeyError(error)) {
        return res.status(409).json({ error: 'A call log with this ID already exists. Please try again.' });
      }
      console.error('POST /api/calls error:', error);
      res.status(500).json({ error: error?.message || 'Failed to log call' });
    }
  }
);

// ----------------------------------------------------
// SITE VISITS MODULE
// ----------------------------------------------------

apiRouter.get('/site-visits', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const { status, date, assignedTo } = req.query;
    const userRole = req.user?.role;
    const userId = req.user?.id || 0;

    const filter: Record<string, any> = {};
    if (userRole === 'executive') {
      filter.assignedUserId = userId;
    } else if (userRole === 'manager') {
      const subordinateIds = await getSubordinateUserIds(userId);
      filter.assignedUserId = { $in: subordinateIds };
    }
    if (status && status !== 'all') filter.status = String(status);
    if (date) filter.visitDate = String(date);
    if (assignedTo && assignedTo !== 'all') {
      const parsedAssigned = parseNumericId(String(assignedTo));
      if (parsedAssigned) filter.assignedUserId = parsedAssigned;
    }

    const docs = await SiteVisit.find(filter).sort({ visitDate: -1, visitTime: -1 }).lean();
    const userMap = await getUserSummaryMap(docs.map((v) => v.assignedUserId));

    res.json(
      docs.map((v) => {
        const u = v.assignedUserId ? userMap.get(v.assignedUserId) : undefined;
        return {
          ...cleanDoc(v),
          assignedUser: u ? { id: u.id, name: u.name, email: u.email } : null,
        };
      })
    );
  } catch {
    res.status(500).json({ error: 'Failed to fetch site visits' });
  }
});

apiRouter.post(
  '/site-visits',
  requireAuth,
  requirePermission('visits.create'),
  async (req: AuthRequest, res: Response) => {
    try {
      const body = req.body;
      const parsedLeadId = parseOptionalInt(body.leadId);
      const safeVisitDate = typeof body.visitDate === 'string' ? body.visitDate.trim() : '';
      const safeProjectName = typeof body.projectName === 'string' ? body.projectName.trim() : '';
      const safeSiteAddress = typeof body.siteAddress === 'string' ? body.siteAddress.trim() : '';

      if (!safeVisitDate) {
        return res.status(400).json({ error: 'Visit date is required.' });
      }
      if (!safeProjectName) {
        return res.status(400).json({ error: 'Project name is required.' });
      }

      const visitNumber = await generateCode('VIS', 'site_visits');
      const id = await getNextSequence('site_visits');

      const visit = await SiteVisit.create({
        id,
        visitNumber,
        leadId: parsedLeadId,
        projectName: safeProjectName,
        siteAddress: safeSiteAddress || 'Site Address TBD',
        contactPerson:
          body.contactPerson && String(body.contactPerson).trim()
            ? String(body.contactPerson).trim()
            : null,
        contactPhone:
          body.contactPhone && String(body.contactPhone).trim()
            ? String(body.contactPhone).trim()
            : null,
        visitDate: safeVisitDate,
        visitTime: body.visitTime && String(body.visitTime).trim() ? String(body.visitTime).trim() : '10:00 AM',
        assignedUserId: parseOptionalInt(body.assignedUserId) ?? req.user?.id ?? null,
        visitPurpose:
          body.visitPurpose && String(body.visitPurpose).trim()
            ? String(body.visitPurpose).trim()
            : 'Shaft Measurement & Hoistway Inspection',
        buildingConstructionStatus:
          body.buildingConstructionStatus && String(body.buildingConstructionStatus).trim()
            ? String(body.buildingConstructionStatus).trim()
            : 'RCC Structure Ready',
        numberOfFloors: parseOptionalInt(body.numberOfFloors) ?? 4,
        liftRequirements:
          body.liftRequirements && String(body.liftRequirements).trim()
            ? String(body.liftRequirements).trim()
            : null,
        discussionNotes:
          body.discussionNotes && String(body.discussionNotes).trim()
            ? String(body.discussionNotes).trim()
            : null,
        visitOutcome:
          body.visitOutcome && String(body.visitOutcome).trim()
            ? String(body.visitOutcome).trim()
            : null,
        nextAction:
          body.nextAction && String(body.nextAction).trim()
            ? String(body.nextAction).trim()
            : null,
        nextFollowUpDate:
          body.nextFollowUpDate && String(body.nextFollowUpDate).trim()
            ? String(body.nextFollowUpDate).trim()
            : null,
        status: body.status || 'Planned',
        createdById: req.user?.id ?? null,
      });

      if (parsedLeadId) {
        await Lead.updateOne(
          { id: parsedLeadId },
          {
            $set: {
              status: body.status === 'Completed' ? 'Site Visit Completed' : 'Meeting Scheduled',
              updatedAt: new Date(),
            },
          }
        );
      }

      res.status(201).json(cleanDoc(visit));
    } catch (error: any) {
      if (isDuplicateKeyError(error)) {
        return res.status(409).json({ error: 'Duplicate visit number generated. Please try again.' });
      }
      console.error('POST /api/site-visits error:', error);
      res.status(500).json({ error: error.message || 'Failed to schedule site visit' });
    }
  }
);

apiRouter.patch(
  '/site-visits/:id',
  requireAuth,
  requirePermission('visits.update'),
  async (req: AuthRequest, res: Response) => {
    try {
      const visitId = parseNumericId(req.params.id);
      if (!visitId) return res.status(400).json({ error: 'Invalid site visit ID' });
      const body = req.body;

      const updateFields: Record<string, any> = { updatedAt: new Date() };
      if (body.visitDate) updateFields.visitDate = body.visitDate;
      if (body.visitTime) updateFields.visitTime = body.visitTime;
      if (body.siteAddress) updateFields.siteAddress = body.siteAddress;
      if (body.contactPerson !== undefined) updateFields.contactPerson = body.contactPerson;
      if (body.contactPhone !== undefined) updateFields.contactPhone = body.contactPhone;
      if (body.visitPurpose) updateFields.visitPurpose = body.visitPurpose;
      if (body.buildingConstructionStatus)
        updateFields.buildingConstructionStatus = body.buildingConstructionStatus;
      if (body.liftRequirements !== undefined)
        updateFields.liftRequirements = body.liftRequirements;
      if (body.discussionNotes !== undefined) updateFields.discussionNotes = body.discussionNotes;
      if (body.visitOutcome !== undefined) updateFields.visitOutcome = body.visitOutcome;
      if (body.nextAction !== undefined) updateFields.nextAction = body.nextAction;
      if (body.nextFollowUpDate !== undefined)
        updateFields.nextFollowUpDate = body.nextFollowUpDate;
      if (body.status) updateFields.status = body.status;

      const updated = await SiteVisit.findOneAndUpdate(
        { id: visitId },
        { $set: updateFields },
        { new: true }
      ).lean();

      if (!updated) return res.status(404).json({ error: 'Site visit not found' });

      if (body.status === 'Completed' && updated.leadId) {
        await Lead.updateOne(
          { id: updated.leadId },
          { $set: { status: 'Site Visit Completed', updatedAt: new Date() } }
        );
      }

      res.json(cleanDoc(updated));
    } catch {
      res.status(500).json({ error: 'Failed to update site visit' });
    }
  }
);

apiRouter.delete(
  '/site-visits/:id',
  requireAuth,
  requirePermission('visits.delete'),
  async (req: AuthRequest, res: Response) => {
    try {
      const visitId = parseNumericId(req.params.id);
      if (!visitId) return res.status(400).json({ error: 'Invalid site visit ID' });
      await SiteVisit.deleteOne({ id: visitId });
      res.json({ success: true, message: 'Visit removed' });
    } catch {
      res.status(500).json({ error: 'Failed to delete site visit' });
    }
  }
);

// ----------------------------------------------------
// ELEVATOR ENQUIRY MANAGEMENT (ROLE SCOPED & REVIEW)
// ----------------------------------------------------

apiRouter.get('/enquiries', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const { search, status, liftType } = req.query;
    const userRole = req.user?.role;
    const userId = req.user?.id || 0;

    if (userRole === 'telecaller') {
      return res.status(403).json({
        error: 'Access Denied: Telecallers do not have access to engineering enquiries',
      });
    }

    const andConditions: Record<string, any>[] = [];
    if (userRole === 'executive') {
      andConditions.push({ createdById: userId });
    } else if (userRole === 'engineer') {
      andConditions.push({
        $or: [
          { assignedEngineerId: userId },
          { technicalReviewStatus: 'Pending Review' },
          { technicalReviewStatus: 'Needs Clarification' },
        ],
      });
    }

    if (search) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      andConditions.push({
        $or: [{ enquiryNumber: regex }, { projectName: regex }, { customerName: regex }],
      });
    }
    if (status && status !== 'all') andConditions.push({ status: String(status) });
    if (liftType && liftType !== 'all') andConditions.push({ liftType: String(liftType) });

    const filter = andConditions.length > 0 ? { $and: andConditions } : {};
    const list = await Enquiry.find(filter).sort({ createdAt: -1 }).lean();
    res.json(list.map((e) => cleanDoc(e)));
  } catch {
    res.status(500).json({ error: 'Failed to retrieve enquiries' });
  }
});

apiRouter.post(
  '/enquiries',
  requireAuth,
  requirePermission('enquiries.create'),
  async (req: AuthRequest, res: Response) => {
    try {
      const body = req.body;
      const parsedLeadId = parseOptionalInt(body.leadId);
      const safeProjectName = typeof body.projectName === 'string' ? body.projectName.trim() : '';
      const safeCustomerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';

      if (!safeProjectName) {
        return res.status(400).json({ error: 'Project Name is required.' });
      }

      const enquiryNumber = await generateCode('ENQ', 'enquiries');
      const id = await getNextSequence('enquiries');
      const today = getIstTodayIso();

      const enq = await Enquiry.create({
        id,
        enquiryNumber,
        leadId: parsedLeadId,
        projectName: safeProjectName,
        customerName: safeCustomerName || 'Customer',
        mobileNumber:
          body.mobileNumber && String(body.mobileNumber).trim()
            ? String(body.mobileNumber).trim()
            : null,
        email: body.email && String(body.email).trim() ? String(body.email).trim() : null,
        buildingType: body.buildingType || 'Commercial',
        buildingConfiguration: body.buildingConfiguration || 'G + 4 Floors',
        liftType: body.liftType || 'Passenger',
        liftQuantity: parseOptionalInt(body.liftQuantity) ?? 1,
        ratedCapacity: body.ratedCapacity || '8 Persons / 544 kg',
        ratedSpeed: body.ratedSpeed || '1.0 m/s',
        numberOfFloors: parseOptionalInt(body.numberOfFloors) ?? 5,
        numberOfStops: parseOptionalInt(body.numberOfStops) ?? 5,
        numberOfOpenings: parseOptionalInt(body.numberOfOpenings) ?? 5,
        machineRoom: body.machineRoom || 'Machine Room-Less (MRL)',
        doorType: body.doorType || 'Auto Center Opening',
        doorOpeningDimensions: body.doorOpeningDimensions || '800 mm (W) x 2000 mm (H)',
        cabinDimensions: body.cabinDimensions || '1100 mm (W) x 1400 mm (D) x 2200 mm (H)',
        shaftDimensions: body.shaftDimensions || '1800 mm (W) x 1900 mm (D)',
        pitDepth: body.pitDepth || '1500 mm',
        overheadClearance: body.overheadClearance || '4500 mm',
        powerSupply: body.powerSupply || '3 Phase 415V, 50Hz',
        interiorFinish: body.interiorFinish || 'Hairline Stainless Steel (SS 304)',
        specialRequirements:
          body.specialRequirements && String(body.specialRequirements).trim()
            ? String(body.specialRequirements).trim()
            : null,
        technicalNotes:
          body.technicalNotes && String(body.technicalNotes).trim()
            ? String(body.technicalNotes).trim()
            : null,
        expectedBudget: parseOptionalFloat(body.expectedBudget),
        installationRequirements:
          body.installationRequirements && String(body.installationRequirements).trim()
            ? String(body.installationRequirements).trim()
            : null,
        civilWorkResponsibility: body.civilWorkResponsibility || 'Client',
        electricalWorkResponsibility: body.electricalWorkResponsibility || 'Client',
        expectedDeliveryTimeline: body.expectedDeliveryTimeline || '6-8 Weeks',
        paymentTerms:
          body.paymentTerms || '30% Advance, 60% Material Delivery, 10% Handover',
        enquiryDate: body.enquiryDate && String(body.enquiryDate).trim() ? String(body.enquiryDate).trim() : today,
        expectedQuotationDate:
          body.expectedQuotationDate && String(body.expectedQuotationDate).trim()
            ? String(body.expectedQuotationDate).trim()
            : null,
        assignedEngineerId: parseOptionalInt(body.assignedEngineerId),
        technicalReviewStatus: body.technicalReviewStatus || 'Pending Review',
        status: body.status || 'Draft',
        createdById: req.user?.id ?? null,
      });

      if (parsedLeadId) {
        await Lead.updateOne(
          { id: parsedLeadId },
          { $set: { status: 'Enquiry Received', updatedAt: new Date() } }
        );
      }

      res.status(201).json(cleanDoc(enq));
    } catch (error: any) {
      if (isDuplicateKeyError(error)) {
        return res.status(409).json({ error: 'Duplicate enquiry number generated. Please try again.' });
      }
      console.error('POST /api/enquiries error:', error);
      res.status(500).json({ error: error.message || 'Failed to save enquiry' });
    }
  }
);

const ENQUIRY_ALLOWED_FIELDS = [
  'projectName',
  'customerName',
  'mobileNumber',
  'email',
  'buildingType',
  'buildingConfiguration',
  'liftType',
  'liftQuantity',
  'ratedCapacity',
  'ratedSpeed',
  'numberOfFloors',
  'numberOfStops',
  'numberOfOpenings',
  'machineRoom',
  'doorType',
  'doorOpeningDimensions',
  'cabinDimensions',
  'shaftDimensions',
  'pitDepth',
  'overheadClearance',
  'powerSupply',
  'interiorFinish',
  'specialRequirements',
  'technicalNotes',
  'expectedBudget',
  'installationRequirements',
  'civilWorkResponsibility',
  'electricalWorkResponsibility',
  'expectedDeliveryTimeline',
  'paymentTerms',
  'enquiryDate',
  'expectedQuotationDate',
  'assignedEngineerId',
  'technicalReviewStatus',
  'technicalReviewNotes',
  'status',
] as const;

// Update enquiry with explicit field allowlist
apiRouter.patch('/enquiries/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const enqId = parseNumericId(req.params.id);
    if (!enqId) return res.status(400).json({ error: 'Invalid enquiry ID' });
    const body = req.body || {};
    const userRole = req.user?.role;

    if (userRole === 'commercial') {
      const forbiddenFields = [
        'shaftDimensions',
        'pitDepth',
        'overheadClearance',
        'ratedCapacity',
        'ratedSpeed',
      ];
      for (const field of forbiddenFields) {
        if (body[field] !== undefined) {
          return res.status(403).json({
            error: `Commercial Executive cannot modify technical shaft dimension '${field}' without engineering sign-off.`,
          });
        }
      }
    }

    const updateFields: Record<string, any> = { updatedAt: new Date() };
    for (const key of ENQUIRY_ALLOWED_FIELDS) {
      if (body[key] !== undefined) {
        if (
          ['liftQuantity', 'numberOfFloors', 'numberOfStops', 'numberOfOpenings', 'assignedEngineerId'].includes(
            key
          )
        ) {
          updateFields[key] = parseOptionalInt(body[key]);
        } else if (key === 'expectedBudget') {
          updateFields[key] = parseOptionalFloat(body[key]);
        } else {
          updateFields[key] = body[key];
        }
      }
    }

    const updated = await Enquiry.findOneAndUpdate(
      { id: enqId },
      { $set: updateFields },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Enquiry not found' });

    await logAuditEvent({
      userId: req.user?.id,
      userName: req.user?.name,
      userRole: req.user?.role,
      action: 'UPDATE_ENQUIRY',
      entityType: 'ENQUIRY',
      entityId: String(enqId),
      details: `Updated enquiry ${updated.enquiryNumber} (Review Status: ${updated.technicalReviewStatus})`,
    });

    res.json(cleanDoc(updated));
  } catch {
    res.status(500).json({ error: 'Failed to update enquiry' });
  }
});

// Engineer Technical Review Sign-off
apiRouter.post(
  '/enquiries/:id/review',
  requireAuth,
  requirePermission('enquiries.review'),
  async (req: AuthRequest, res: Response) => {
    try {
      const enqId = parseNumericId(req.params.id);
      if (!enqId) return res.status(400).json({ error: 'Invalid enquiry ID' });
      const { reviewStatus, reviewNotes } = req.body;

      const updated = await Enquiry.findOneAndUpdate(
        { id: enqId },
        {
          $set: {
            technicalReviewStatus: reviewStatus,
            technicalReviewNotes: reviewNotes,
            assignedEngineerId: req.user?.id ?? null,
            status: reviewStatus === 'Approved' ? 'Pending Quotation' : 'Technical Review',
            updatedAt: new Date(),
          },
        },
        { new: true }
      ).lean();

      if (!updated) return res.status(404).json({ error: 'Enquiry not found' });

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'TECHNICAL_REVIEW',
        entityType: 'ENQUIRY',
        entityId: String(enqId),
        details: `Engineer signed off technical review for ${updated.enquiryNumber}: ${reviewStatus}`,
      });

      res.json(cleanDoc(updated));
    } catch {
      res.status(500).json({ error: 'Failed to record technical review' });
    }
  }
);

apiRouter.delete(
  '/enquiries/:id',
  requireAuth,
  requireRole(['admin']),
  async (req: AuthRequest, res: Response) => {
    try {
      const enqId = parseNumericId(req.params.id);
      if (!enqId) return res.status(400).json({ error: 'Invalid enquiry ID' });
      await Promise.all([
        Enquiry.deleteOne({ id: enqId }),
        Quotation.updateMany({ enquiryId: enqId }, { $set: { enquiryId: null } }),
      ]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete enquiry' });
    }
  }
);

// ----------------------------------------------------
// QUOTATIONS MODULE (WITH APPROVAL WORKFLOW & STRICT ACCESS)
// ----------------------------------------------------

apiRouter.get('/quotations', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const { status, assignedTo, search, startDate, endDate } = req.query;
    const userRole = req.user?.role;
    const userId = req.user?.id || 0;

    if (userRole === 'telecaller') {
      return res.status(403).json({
        error: 'Access Denied: Telecallers do not have commercial quotation clearance',
      });
    }

    const andConditions: Record<string, any>[] = [];
    if (userRole === 'executive' || userRole === 'employee') {
      andConditions.push({ assignedUserId: userId });
    } else if (userRole === 'manager') {
      const subordinateIds = await getSubordinateUserIds(userId);
      andConditions.push({ assignedUserId: { $in: subordinateIds } });
    }

    if (status && status !== 'all') andConditions.push({ status: String(status) });
    if (assignedTo && assignedTo !== 'all') {
      const parsedAssigned = parseNumericId(String(assignedTo));
      if (parsedAssigned) andConditions.push({ assignedUserId: parsedAssigned });
    }
    if (search) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      andConditions.push({
        $or: [{ quotationNumber: regex }, { customerName: regex }, { projectName: regex }],
      });
    }

    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate))) {
      const bounds = getUtcDayBounds(String(startDate));
      andConditions.push({
        $or: [
          { quotationDate: { $gte: String(startDate) } },
          ...(bounds
            ? [{ quotationDate: { $in: [null, ''] }, createdAt: { $gte: bounds.start } }]
            : []),
        ],
      });
    }
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) {
      const bounds = getUtcDayBounds(String(endDate));
      andConditions.push({
        $or: [
          { quotationDate: { $lte: String(endDate), $ne: '' } },
          ...(bounds
            ? [{ quotationDate: { $in: [null, ''] }, createdAt: { $lte: bounds.end } }]
            : []),
        ],
      });
    }

    const filter = andConditions.length > 0 ? { $and: andConditions } : {};
    const docs = await Quotation.find(filter).sort({ createdAt: -1 }).lean();
    const userMap = await getUserSummaryMap(docs.map((q) => q.assignedUserId));

    res.json(
      docs.map((q) => {
        const u = q.assignedUserId ? userMap.get(q.assignedUserId) : undefined;
        return {
          ...cleanDoc(q),
          assignedUser: u ? { id: u.id, name: u.name, email: u.email } : null,
        };
      })
    );
  } catch {
    res.status(500).json({ error: 'Failed to fetch quotations' });
  }
});

apiRouter.post(
  '/quotations',
  requireAuth,
  requirePermission('quotations.create'),
  async (req: AuthRequest, res: Response) => {
    try {
      const body = req.body;
      const safeCustomerName =
        typeof body.customerName === 'string' ? body.customerName.trim() : '';
      const safeProjectName =
        typeof body.projectName === 'string' ? body.projectName.trim() : '';
      const amount = parseOptionalFloat(body.quotationAmount);
      if (!safeCustomerName) {
        return res.status(400).json({ error: 'Customer name is required.' });
      }
      if (amount === null || amount < 0) {
        return res.status(400).json({ error: 'A valid non-negative quotation amount is required.' });
      }

      const quotationNumber = await generateCode('QT', 'quotations');
      const id = await getNextSequence('quotations');
      const today = getIstTodayIso();
      const parsedEnquiryId = parseOptionalInt(body.enquiryId);

      const quoteDoc = await Quotation.create({
        id,
        quotationNumber,
        enquiryId: parsedEnquiryId,
        leadId: parseOptionalInt(body.leadId),
        customerName: safeCustomerName,
        projectName: safeProjectName || 'Project',
        numberOfLifts: parseOptionalInt(body.numberOfLifts) ?? 1,
        quotationAmount: amount,
        currency: body.currency || 'INR',
        quotationDate:
          body.quotationDate && String(body.quotationDate).trim()
            ? String(body.quotationDate).trim()
            : today,
        submissionDate:
          body.submissionDate && String(body.submissionDate).trim()
            ? String(body.submissionDate).trim()
            : today,
        validUntil:
          body.validUntil && String(body.validUntil).trim()
            ? String(body.validUntil).trim()
            : null,
        revisionNumber: 1,
        assignedUserId: parseOptionalInt(body.assignedUserId) ?? req.user?.id ?? null,
        assignedCommercialId: req.user?.role === 'commercial' ? req.user.id : null,
        status: body.status || 'Draft',
        notes: body.notes && String(body.notes).trim() ? String(body.notes).trim() : null,
        customerFeedback:
          body.customerFeedback && String(body.customerFeedback).trim()
            ? String(body.customerFeedback).trim()
            : null,
        createdById: req.user?.id ?? null,
      });

      const revId = await getNextSequence('quotation_revisions');
      await QuotationRevision.create({
        id: revId,
        quotationId: quoteDoc.id,
        revisionNumber: 1,
        amount: quoteDoc.quotationAmount,
        changeNotes: 'Initial commercial offer generated',
        createdBy: req.user?.name || 'Commercial Team',
      });

      if (parsedEnquiryId) {
        await Enquiry.updateOne(
          { id: parsedEnquiryId },
          { $set: { status: 'Quotation Created', updatedAt: new Date() } }
        );
      }

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'CREATE_QUOTATION',
        entityType: 'QUOTATION',
        entityId: String(quoteDoc.id),
        details: `Generated quotation ${quoteDoc.quotationNumber} of ${quoteDoc.quotationAmount} INR`,
      });

      // Non-blocking quotation notification email to assigned staff / client email on lead
      (async () => {
        const companyName = await getCompanyDisplayName();
        const linkedLead = quoteDoc.leadId
          ? await Lead.findOne({ id: quoteDoc.leadId }).select({ email: 1, customerName: 1, _id: 0 }).lean()
          : null;
        if (linkedLead?.email && isValidEmailAddress(linkedLead.email)) {
          await sendQuotationNotificationEmail({
            to: linkedLead.email,
            recipientName: quoteDoc.customerName,
            quotationNumber: quoteDoc.quotationNumber,
            customerName: quoteDoc.customerName,
            projectName: quoteDoc.projectName,
            amount: quoteDoc.quotationAmount,
            currency: quoteDoc.currency,
            status: quoteDoc.status,
            actionLabel: 'Quotation Generated',
            companyName,
          });
        }
      })().catch(() => {});

      res.status(201).json(cleanDoc(quoteDoc));
    } catch (error: any) {
      if (isDuplicateKeyError(error)) {
        return res.status(409).json({ error: 'Duplicate quotation number generated. Please try again.' });
      }
      console.error('POST /api/quotations error:', error);
      res.status(500).json({ error: error.message || 'Failed to create quotation' });
    }
  }
);

// Quotation Approval by Manager or Admin
apiRouter.post(
  '/quotations/:id/approve',
  requireAuth,
  requirePermission('quotations.approve'),
  async (req: AuthRequest, res: Response) => {
    try {
      const qId = parseNumericId(req.params.id);
      if (!qId) return res.status(400).json({ error: 'Invalid quotation ID' });
      const { approvalNotes } = req.body;

      const updated = await Quotation.findOneAndUpdate(
        { id: qId },
        {
          $set: {
            status: 'Approved',
            approvedById: req.user?.id ?? null,
            approvedAt: new Date(),
            approvalNotes: approvalNotes || 'Approved by Sales Manager',
            updatedAt: new Date(),
          },
        },
        { new: true }
      ).lean();

      if (!updated) return res.status(404).json({ error: 'Quotation not found' });

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'APPROVE_QUOTATION',
        entityType: 'QUOTATION',
        entityId: String(qId),
        details: `Quotation ${updated.quotationNumber} approved by ${req.user?.name} (${req.user?.role})`,
      });

      // Non-blocking approval notification email
      (async () => {
        if (!updated.assignedUserId) return;
        const assignee = await User.findOne({ id: updated.assignedUserId, isActive: true })
          .select({ name: 1, email: 1, _id: 0 })
          .lean();
        if (!assignee || !isValidEmailAddress(assignee.email)) return;
        const companyName = await getCompanyDisplayName();
        await sendQuotationNotificationEmail({
          to: assignee.email,
          recipientName: assignee.name,
          quotationNumber: updated.quotationNumber,
          customerName: updated.customerName,
          projectName: updated.projectName,
          amount: updated.quotationAmount,
          currency: updated.currency,
          status: 'Approved',
          actionLabel: 'Quotation Approved',
          companyName,
        });
      })().catch(() => {});

      res.json(cleanDoc(updated));
    } catch {
      res.status(500).json({ error: 'Failed to approve quotation' });
    }
  }
);

// Update quotation
apiRouter.patch('/quotations/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const qId = parseNumericId(req.params.id);
    if (!qId) return res.status(400).json({ error: 'Invalid quotation ID' });
    const body = req.body;

    if (body.status === 'Approved' && !req.user?.permissions.includes('quotations.approve')) {
      return res.status(403).json({
        error: 'Forbidden: You do not possess the quotation approval permission.',
      });
    }

    const updateFields: Record<string, any> = { updatedAt: new Date() };
    if (body.status) updateFields.status = body.status;
    if (body.customerFeedback !== undefined) updateFields.customerFeedback = body.customerFeedback;
    if (body.lostReason !== undefined) updateFields.lostReason = body.lostReason;
    if (body.validUntil !== undefined) updateFields.validUntil = body.validUntil;
    if (body.notes !== undefined) updateFields.notes = body.notes;
    if (body.assignedUserId !== undefined)
      updateFields.assignedUserId = parseOptionalInt(body.assignedUserId);

    const updated = await Quotation.findOneAndUpdate(
      { id: qId },
      { $set: updateFields },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Quotation not found' });

    if (updated.leadId) {
      if (body.status === 'Order Won') {
        await Lead.updateOne(
          { id: updated.leadId },
          { $set: { status: 'Order Won', updatedAt: new Date() } }
        );
      } else if (body.status === 'Order Lost') {
        await Lead.updateOne(
          { id: updated.leadId },
          { $set: { status: 'Order Lost', updatedAt: new Date() } }
        );
      } else if (body.status === 'Negotiation') {
        await Lead.updateOne(
          { id: updated.leadId },
          { $set: { status: 'Negotiation', updatedAt: new Date() } }
        );
      }
    }

    res.json(cleanDoc(updated));
  } catch {
    res.status(500).json({ error: 'Failed to update quotation' });
  }
});

// Add revision
apiRouter.post(
  '/quotations/:id/revisions',
  requireAuth,
  requirePermission('quotations.revise'),
  async (req: AuthRequest, res: Response) => {
    try {
      const qId = parseNumericId(req.params.id);
      if (!qId) return res.status(400).json({ error: 'Invalid quotation ID' });
      const { amount, changeNotes } = req.body;

      const quote = await Quotation.findOne({ id: qId }).lean();
      if (!quote) return res.status(404).json({ error: 'Quotation not found' });

      const newRevNumber = (quote.revisionNumber || 1) + 1;
      const newAmount = parseOptionalFloat(amount) ?? quote.quotationAmount;
      const revId = await getNextSequence('quotation_revisions');

      await QuotationRevision.create({
        id: revId,
        quotationId: qId,
        revisionNumber: newRevNumber,
        amount: newAmount,
        changeNotes: changeNotes || `Revision R${newRevNumber} update`,
        createdBy: req.user?.name || 'Staff',
      });

      const updated = await Quotation.findOneAndUpdate(
        { id: qId },
        {
          $set: {
            quotationAmount: newAmount,
            revisionNumber: newRevNumber,
            status: 'Submitted',
            updatedAt: new Date(),
          },
        },
        { new: true }
      ).lean();

      res.status(201).json(cleanDoc(updated));
    } catch {
      res.status(500).json({ error: 'Failed to add quotation revision' });
    }
  }
);

apiRouter.delete(
  '/quotations/:id',
  requireAuth,
  requirePermission('quotations.delete'),
  async (req: AuthRequest, res: Response) => {
    try {
      const qId = parseNumericId(req.params.id);
      if (!qId) return res.status(400).json({ error: 'Invalid quotation ID' });
      await Promise.all([
        Quotation.deleteOne({ id: qId }),
        QuotationRevision.deleteMany({ quotationId: qId }),
        FollowUp.updateMany({ quotationId: qId }, { $set: { quotationId: null } }),
      ]);
      res.json({ success: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete quotation' });
    }
  }
);

// ----------------------------------------------------
// FOLLOW-UPS MODULE
// ----------------------------------------------------

apiRouter.get('/follow-ups', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const today = getIstTodayIso();
    const userRole = req.user?.role;
    const userId = req.user?.id || 0;

    const filter: Record<string, any> = {};
    if (userRole === 'executive') {
      filter.assignedUserId = userId;
    } else if (userRole === 'manager') {
      const subordinateIds = await getSubordinateUserIds(userId);
      filter.assignedUserId = { $in: subordinateIds };
    }

    const docs = await FollowUp.find(filter).sort({ dueDate: 1 }).lean();
    const userMap = await getUserSummaryMap(docs.map((f) => f.assignedUserId));

    const enriched = docs.map((f) => {
      let bucket = 'Upcoming';
      if (f.status === 'Completed') {
        bucket = 'Completed';
      } else if (f.dueDate < today) {
        bucket = 'Overdue';
      } else if (f.dueDate === today) {
        bucket = 'Today';
      }
      const u = f.assignedUserId ? userMap.get(f.assignedUserId) : undefined;
      return {
        ...cleanDoc(f),
        assignedUser: u ? { id: u.id, name: u.name } : null,
        bucket,
      };
    });

    res.json(enriched);
  } catch {
    res.status(500).json({ error: 'Failed to fetch follow-ups' });
  }
});

apiRouter.post('/follow-ups', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body;
    const safeCustomerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const safeDueDate = typeof body.dueDate === 'string' ? body.dueDate.trim() : '';
    const safeNotes = typeof body.followUpNotes === 'string' ? body.followUpNotes.trim() : '';

    if (!safeCustomerName || !safeDueDate || !safeNotes) {
      return res
        .status(400)
        .json({ error: 'Customer name, due date, and follow-up notes are required.' });
    }

    const followUpNumber = await generateCode('FLW', 'follow_ups');
    const id = await getNextSequence('follow_ups');

    const flw = await FollowUp.create({
      id,
      followUpNumber,
      leadId: parseOptionalInt(body.leadId),
      quotationId: parseOptionalInt(body.quotationId),
      customerName: safeCustomerName,
      projectName:
        body.projectName && String(body.projectName).trim()
          ? String(body.projectName).trim()
          : 'Direct Follow-up',
      assignedUserId: parseOptionalInt(body.assignedUserId) ?? req.user?.id ?? null,
      dueDate: safeDueDate,
      dueTime: body.dueTime && String(body.dueTime).trim() ? String(body.dueTime).trim() : '11:00 AM',
      followUpNotes: safeNotes,
      nextAction:
        body.nextAction && String(body.nextAction).trim() ? String(body.nextAction).trim() : null,
      status: 'Pending',
      createdById: req.user?.id ?? null,
    });

    res.status(201).json(cleanDoc(flw));
  } catch (error: any) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ error: 'Duplicate follow-up number generated. Please try again.' });
    }
    console.error('POST /api/follow-ups error:', error);
    res.status(500).json({ error: error?.message || 'Failed to schedule follow-up' });
  }
});

apiRouter.patch('/follow-ups/:id', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const fId = parseNumericId(req.params.id);
    if (!fId) return res.status(400).json({ error: 'Invalid follow-up ID' });
    const body = req.body;

    const updateFields: Record<string, any> = { updatedAt: new Date() };
    if (body.status) updateFields.status = body.status;
    if (body.completedNotes !== undefined) updateFields.completedNotes = body.completedNotes;
    if (body.completedAt !== undefined) {
      updateFields.completedAt = body.completedAt ? new Date(body.completedAt) : new Date();
    }
    if (body.dueDate) updateFields.dueDate = body.dueDate;
    if (body.dueTime) updateFields.dueTime = body.dueTime;
    if (body.followUpNotes) updateFields.followUpNotes = body.followUpNotes;
    if (body.nextAction !== undefined) updateFields.nextAction = body.nextAction;

    const updated = await FollowUp.findOneAndUpdate(
      { id: fId },
      { $set: updateFields },
      { new: true }
    ).lean();

    if (!updated) return res.status(404).json({ error: 'Follow-up not found' });

    if (body.scheduleNext && body.nextDueDate) {
      const followUpNumber = await generateCode('FLW', 'follow_ups');
      const nextId = await getNextSequence('follow_ups');
      await FollowUp.create({
        id: nextId,
        followUpNumber,
        leadId: updated.leadId,
        quotationId: updated.quotationId,
        customerName: updated.customerName,
        projectName: updated.projectName,
        assignedUserId: updated.assignedUserId,
        dueDate: body.nextDueDate,
        dueTime: body.nextDueTime || '11:00 AM',
        followUpNotes: body.nextNotes || `Follow-up to ${updated.followUpNumber}`,
        nextAction: body.nextNextAction || null,
        status: 'Pending',
        createdById: req.user?.id ?? null,
      });
    }

    res.json(cleanDoc(updated));
  } catch {
    res.status(500).json({ error: 'Failed to update follow-up' });
  }
});

apiRouter.delete('/follow-ups/:id', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const fId = parseNumericId(req.params.id);
    if (!fId) return res.status(400).json({ error: 'Invalid follow-up ID' });
    await FollowUp.deleteOne({ id: fId });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Failed to delete follow-up' });
  }
});

// ----------------------------------------------------
// AUDIT LOGS
// ----------------------------------------------------

apiRouter.get(
  '/audit-logs',
  requireAuth,
  requirePermission('audit.view'),
  async (_req: AuthRequest, res: Response) => {
    try {
      const logs = await AuditLog.find({}).sort({ createdAt: -1 }).limit(100).lean();
      res.json(logs.map((l) => cleanDoc(l)));
    } catch {
      res.status(500).json({ error: 'Failed to retrieve audit logs' });
    }
  }
);

// ----------------------------------------------------
// REPORTS MODULE & CSV EXPORT
// ----------------------------------------------------

apiRouter.get('/reports', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const userRole = req.user?.role;
    if (userRole === 'telecaller' || isClientRole(userRole)) {
      return res
        .status(403)
        .json({ error: 'Access Denied: You do not have report viewing privileges' });
    }

    const [
      bySource,
      byStatus,
      enquiriesByStatus,
      quotationsByStatus,
      allUsers,
      leadCountsByUser,
      quoteStatsByUser,
      totalLeads,
      ordersWon,
    ] = await Promise.all([
      Lead.aggregate([
        { $group: { _id: '$leadSource', count: { $sum: 1 } } },
        { $project: { _id: 0, source: '$_id', count: 1 } },
      ]),
      Lead.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 0, status: '$_id', count: 1 } },
      ]),
      Enquiry.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $project: { _id: 0, status: '$_id', count: 1 } },
      ]),
      Quotation.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalValue: { $sum: { $ifNull: ['$quotationAmount', 0] } },
          },
        },
        { $project: { _id: 0, status: '$_id', count: 1, totalValue: 1 } },
      ]),
      User.find({}).select({ id: 1, name: 1, role: 1, _id: 0 }).sort({ id: 1 }).lean(),
      Lead.aggregate([
        { $match: { assignedUserId: { $ne: null } } },
        { $group: { _id: '$assignedUserId', leadCount: { $sum: 1 } } },
      ]),
      Quotation.aggregate([
        { $match: { assignedUserId: { $ne: null } } },
        {
          $group: {
            _id: '$assignedUserId',
            orderWonCount: { $sum: { $cond: [{ $eq: ['$status', 'Order Won'] }, 1, 0] } },
            wonValue: {
              $sum: {
                $cond: [
                  { $eq: ['$status', 'Order Won'] },
                  { $ifNull: ['$quotationAmount', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      Lead.countDocuments({}),
      Lead.countDocuments({ status: 'Order Won' }),
    ]);

    const leadCountMap = new Map<number, number>();
    for (const r of leadCountsByUser) {
      leadCountMap.set(r._id, r.leadCount);
    }

    const quoteStatMap = new Map<number, { orderWonCount: number; wonValue: number }>();
    for (const r of quoteStatsByUser) {
      quoteStatMap.set(r._id, {
        orderWonCount: r.orderWonCount || 0,
        wonValue: r.wonValue || 0,
      });
    }

    const execPerformance = allUsers.map((u) => {
      const qs = quoteStatMap.get(u.id);
      return {
        userId: u.id,
        userName: u.name,
        role: u.role,
        leadCount: leadCountMap.get(u.id) || 0,
        orderWonCount: qs?.orderWonCount || 0,
        wonValue: qs?.wonValue || 0,
      };
    });

    const conversionRate = totalLeads > 0 ? ((ordersWon / totalLeads) * 100).toFixed(1) : '0';

    res.json({
      bySource,
      byStatus,
      enquiriesByStatus,
      quotationsByStatus,
      execPerformance,
      conversionRate: `${conversionRate}%`,
      totalLeads,
      ordersWon,
    });
  } catch {
    res.status(500).json({ error: 'Failed to generate reports' });
  }
});

// CSV Export
apiRouter.get(
  '/reports/export',
  requireAuth,
  requirePermission('reports.export'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { type } = req.query;

      if (type === 'quotations') {
        const allQuotes = await Quotation.find({}).sort({ createdAt: -1 }).lean();
        const headers = [
          'Quotation ID',
          'Customer Name',
          'Project Name',
          'Lifts',
          'Amount (INR)',
          'Status',
          'Date',
          'Valid Until',
        ];
        const rows = allQuotes.map((q) => [
          csvCell(q.quotationNumber),
          csvCell(q.customerName),
          csvCell(q.projectName),
          q.numberOfLifts,
          q.quotationAmount,
          csvCell(q.status),
          csvCell(q.quotationDate),
          csvCell(q.validUntil || ''),
        ]);
        const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="quotations_report.csv"');
        return res.send(csv);
      }

      if (type === 'enquiries') {
        const allEnqs = await Enquiry.find({}).sort({ createdAt: -1 }).lean();
        const headers = [
          'Enquiry ID',
          'Customer',
          'Project',
          'Lift Type',
          'Quantity',
          'Floors',
          'Rated Capacity',
          'Speed',
          'Review Status',
          'Status',
        ];
        const rows = allEnqs.map((e) => [
          csvCell(e.enquiryNumber),
          csvCell(e.customerName),
          csvCell(e.projectName),
          csvCell(e.liftType),
          e.liftQuantity,
          e.numberOfFloors || 0,
          csvCell(e.ratedCapacity || ''),
          csvCell(e.ratedSpeed || ''),
          csvCell(e.technicalReviewStatus),
          csvCell(e.status),
        ]);
        const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="enquiries_report.csv"');
        return res.send(csv);
      }

      const allLeads = await Lead.find({}).sort({ createdAt: -1 }).lean();
      const headers = [
        'Lead ID',
        'Customer Name',
        'Company',
        'Mobile',
        'Project',
        'Location',
        'Building Type',
        'Floors',
        'Lift Qty',
        'Status',
        'Source',
      ];
      const rows = allLeads.map((l) => [
        csvCell(l.leadNumber),
        csvCell(l.customerName),
        csvCell(l.companyName || ''),
        csvCell(l.mobileNumber),
        csvCell(l.projectName),
        csvCell(l.projectLocation),
        csvCell(l.buildingType),
        l.numberOfFloors || 0,
        l.requiredLiftQty,
        csvCell(l.status),
        csvCell(l.leadSource),
      ]);
      const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="leads_report.csv"');
      res.send(csv);
    } catch {
      res.status(500).json({ error: 'Failed to export CSV' });
    }
  }
);

// ----------------------------------------------------
// SETTINGS
// ----------------------------------------------------

apiRouter.get('/settings', requireAuth, requireStaff, async (_req: AuthRequest, res: Response) => {
  try {
    const doc = await CompanySettings.findOne({}).lean();
    if (doc) {
      res.json(sanitizeCompanySettings(doc));
    } else {
      res.json({
        companyName: 'Skyward Elevators Pvt. Ltd.',
        tagline: 'Elevating Safety, Engineering & Performance',
        address: 'Unit 402, Skyward Commercial Hub, Baner Road, Baner, Pune - 411045, Maharashtra',
        contactEmail: 'sales@skywardelevators.in',
        contactPhone: '+91 20 6720 4500',
        taxId: 'GSTIN: 27AABCS1234F1Z5',
        currency: 'INR',
        customerPortalEnabled: false,
      });
    }
  } catch {
    res.status(500).json({ error: 'Failed to load company settings' });
  }
});

const SETTINGS_ALLOWED_FIELDS = [
  'companyName',
  'tagline',
  'address',
  'contactEmail',
  'contactPhone',
  'taxId',
  'currency',
  'customerPortalEnabled',
] as const;

apiRouter.patch(
  '/settings',
  requireAuth,
  requirePermission('settings.manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      const body = req.body || {};
      const existing = await CompanySettings.findOne({}).lean();

      const updateFields: Record<string, any> = { updatedAt: new Date() };
      for (const key of SETTINGS_ALLOWED_FIELDS) {
        if (body[key] !== undefined) {
          updateFields[key] = key === 'customerPortalEnabled' ? Boolean(body[key]) : body[key];
        }
      }

      let updated;
      if (existing) {
        updated = await CompanySettings.findOneAndUpdate(
          { id: existing.id },
          { $set: updateFields },
          { new: true }
        ).lean();
      } else {
        const id = await getNextSequence('company_settings');
        const created = await CompanySettings.create({ id, ...updateFields });
        updated = created.toObject();
      }

      await logAuditEvent({
        userId: req.user?.id,
        userName: req.user?.name,
        userRole: req.user?.role,
        action: 'UPDATE_SETTINGS',
        entityType: 'SETTINGS',
        details: 'Updated company settings & portal flags',
      });

      res.json(sanitizeCompanySettings(updated));
    } catch {
      res.status(500).json({ error: 'Failed to update company settings' });
    }
  }
);

// GET /api/settings/smtp-status — safe non-secret SMTP status summary for staff
apiRouter.get(
  '/settings/smtp-status',
  requireAuth,
  requireStaff,
  async (_req: AuthRequest, res: Response) => {
    const status = await getSmtpStatusAsync();
    res.json(status);
  }
);

const smtpSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  host: z.string().trim().max(255).optional(),
  port: z.preprocess((v) => {
    if (v === '' || v === null || v === undefined) return 587;
    const n = Number(v);
    return Number.isFinite(n) ? Math.floor(n) : NaN;
  }, z.number().int().min(1, 'SMTP port must be between 1 and 65535.').max(65535, 'SMTP port must be between 1 and 65535.')),
  user: z.string().trim().max(255).optional(),
  pass: z.string().max(255).optional(),
  from: z.string().trim().max(255).optional(),
  clearPassword: z.boolean().optional(),
});

// PATCH /api/settings/smtp — Owner / Admin saves fallback SMTP settings in MongoDB
apiRouter.patch(
  '/settings/smtp',
  requireAuth,
  requireOwner,
  async (req: AuthRequest, res: Response) => {
    try {
      const parsed = smtpSettingsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || 'Invalid SMTP settings.',
        });
      }

      const existing = await CompanySettings.findOne({}).lean();
      const port = parsed.data.port || 587;
      const host = parsed.data.host?.trim() || 'smtp.gmail.com';
      const user = parsed.data.user?.trim() || null;
      const from = parsed.data.from?.trim() || user || null;
      const normalizedPass = parsed.data.pass ? normalizeSmtpPassword(parsed.data.pass) : '';

      const updateFields: Record<string, any> = {
        smtpEnabled: parsed.data.enabled !== false,
        smtpHost: host,
        smtpPort: port,
        smtpSecure: port === 465,
        smtpUser: user,
        smtpFrom: from,
        updatedAt: new Date(),
      };

      if (parsed.data.clearPassword) {
        updateFields.smtpPass = null;
      } else if (normalizedPass) {
        // Only overwrite saved password when admin provides a new one
        updateFields.smtpPass = normalizedPass;
      }

      if (existing) {
        await CompanySettings.updateOne({ id: existing.id }, { $set: updateFields });
      } else {
        const id = await getNextSequence('company_settings');
        await CompanySettings.create({
          id,
          companyName: 'Skyward Elevators Pvt. Ltd.',
          currency: 'INR',
          customerPortalEnabled: true,
          ...updateFields,
        });
      }

      invalidateSmtpConfigCache();
      const status = await getSmtpStatusAsync();

      await logAuditEvent({
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        action: 'UPDATE_SMTP_SETTINGS',
        entityType: 'SETTINGS',
        details: `Updated SMTP settings (host=${host}, port=${port}, enabled=${updateFields.smtpEnabled}, hasPassword=${status.hasPassword})`,
      });

      res.json({
        success: true,
        message: 'SMTP settings saved successfully.',
        status,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Failed to save SMTP settings.',
      });
    }
  }
);

// POST /api/settings/test-smtp — Owner / Admin only test email trigger
apiRouter.post(
  '/settings/test-smtp',
  requireAuth,
  requireOwner,
  async (req: AuthRequest, res: Response) => {
    try {
      const status = await getSmtpStatusAsync();
      const requestedTo =
        typeof req.body?.toEmail === 'string' && req.body.toEmail.trim()
          ? req.body.toEmail.trim()
          : req.user!.email;

      if (!isValidEmailAddress(requestedTo)) {
        return res.status(400).json({
          success: false,
          error: 'Please enter a valid recipient email address.',
          status,
        });
      }

      if (!status.configured) {
        return res.status(400).json({
          success: false,
          error: status.enabled
            ? 'SMTP is not configured yet. Save SMTP Host, Port, User, and App Password below (or set SMTP_USER / SMTP_PASS in Settings > Secrets) and try again.'
            : 'Email sending is currently disabled. Enable SMTP in Company Settings or set EMAIL_ENABLED=true.',
          status,
        });
      }

      const companyName = await getCompanyDisplayName();
      const result = await sendTestSmtpEmail({
        to: requestedTo,
        requestedByName: req.user!.name,
        companyName,
      });

      await logAuditEvent({
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        action: 'TEST_SMTP',
        entityType: 'SETTINGS',
        details: result.sent
          ? `SMTP test email delivered to ${requestedTo} via ${status.host}:${status.port} (${status.source})`
          : `SMTP test email failed for ${requestedTo}: ${result.reason}`,
      });

      if (!result.sent) {
        return res.status(502).json({
          success: false,
          error:
            result.reason ||
            'SMTP delivery failed. Verify your SMTP host, port, username, and App Password.',
          status,
        });
      }

      res.json({
        success: true,
        message: `Test email sent successfully to ${requestedTo} (via ${status.host}:${status.port}).`,
        messageId: result.messageId,
        status,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Unable to execute SMTP test.',
        status: await getSmtpStatusAsync(),
      });
    }
  }
);

// ----------------------------------------------------
// USER ACTIVITY & SESSION MONITORING ENDPOINTS
// ----------------------------------------------------

apiRouter.get(
  '/monitoring/summary',
  requireAuth,
  requirePermission('activity.view'),
  async (_req: AuthRequest, res: Response) => {
    try {
      await expireStaleSessions();
      const today = getIstTodayIso();
      const istStart = getIstDayStart(today);
      const istEnd = new Date(istStart.getTime() + 86400000 - 1);
      const todayRange = { $gte: istStart, $lte: istEnd };

      const [
        totalRegisteredUsers,
        activeSessions,
        usersLoggedInTodayIds,
        loginEventsToday,
        avgDurationAgg,
        todayActiveAgg,
        failedLoginAttempts,
        suspiciousAccessAttempts,
      ] = await Promise.all([
        User.countDocuments({}),
        UserSession.countDocuments({ sessionStatus: 'Active' }),
        UserSession.distinct('userId', { loginAt: todayRange }),
        UserSession.countDocuments({ loginAt: todayRange }),
        UserSession.aggregate([
          { $group: { _id: null, avgSec: { $avg: '$sessionDurationSeconds' } } },
        ]),
        UserSession.aggregate([
          { $match: { loginAt: todayRange } },
          { $group: { _id: null, sumSec: { $sum: '$activeDurationSeconds' } } },
        ]),
        SecurityEvent.countDocuments({ eventType: 'FAILED_LOGIN', createdAt: todayRange }),
        SecurityEvent.countDocuments({
          eventType: { $in: ['ACCOUNT_LOCKED', 'UNAUTHORIZED_ACCESS'] },
        }),
      ]);

      const avgSec = avgDurationAgg[0]?.avgSec || 0;
      const sumSec = todayActiveAgg[0]?.sumSec || 0;

      res.json({
        totalRegisteredUsers,
        activeSessions,
        usersLoggedInToday: usersLoggedInTodayIds.length,
        loginEventsToday,
        avgSessionDurationMinutes: Math.round((avgSec / 60) * 10) / 10,
        totalActiveUsageMinutesToday: Math.round((sumSec / 60) * 10) / 10,
        failedLoginAttempts,
        suspiciousAccessAttempts,
      });
    } catch (error: any) {
      console.error('Monitoring summary error:', error);
      res.status(500).json({ error: 'Failed to fetch monitoring summary' });
    }
  }
);

apiRouter.get(
  '/monitoring/sessions',
  requireAuth,
  requirePermission('activity.view'),
  async (req: AuthRequest, res: Response) => {
    try {
      await expireStaleSessions();
      const { search, role, status, date } = req.query;

      const filter: Record<string, any> = {};
      if (status && status !== 'all') {
        filter.sessionStatus = String(status);
      }
      if (date) {
        const bounds = getUtcDayBounds(String(date));
        if (bounds) filter.loginAt = { $gte: bounds.start, $lte: bounds.end };
      }

      // If filtering by role or search on user fields, pre-query matching user IDs
      let roleUserIds: number[] | null = null;
      if (role && role !== 'all') {
        const roleUsers = await User.find({ role: String(role) }).select({ id: 1, _id: 0 }).lean();
        roleUserIds = roleUsers.map((u) => u.id);
        filter.userId = { $in: roleUserIds };
      }

      if (search) {
        const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
        const matchedUsers = await User.find({
          $or: [{ name: regex }, { email: regex }],
        })
          .select({ id: 1, _id: 0 })
          .lean();
        const matchedUserIds = matchedUsers.map((u) => u.id);
        filter.$or = [
          { sessionId: regex },
          ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
        ];
      }

      const records = await UserSession.find(filter).sort({ loginAt: -1 }).limit(100).lean();
      const userMap = await getUserSummaryMap(records.map((r) => r.userId));

      const sessionIds = records.map((r) => r.sessionId);
      const activitiesMap: Record<string, { count: number; lastModule: string }> = {};

      if (sessionIds.length > 0) {
        const acts = await UserActivityLog.find({ sessionId: { $in: sessionIds } })
          .select({ sessionId: 1, moduleName: 1, eventTimestamp: 1, _id: 0 })
          .sort({ eventTimestamp: -1 })
          .lean();

        for (const a of acts) {
          if (!a.sessionId) continue;
          if (!activitiesMap[a.sessionId]) {
            activitiesMap[a.sessionId] = { count: 0, lastModule: a.moduleName };
          }
          activitiesMap[a.sessionId].count += 1;
        }
      }

      const enriched = records.map((s) => {
        const u = userMap.get(s.userId);
        return {
          ...cleanDoc(s),
          user: u
            ? {
                id: u.id,
                name: u.name,
                email: u.email,
                role: u.role,
                department: u.department,
              }
            : null,
          pageViewsCount: activitiesMap[s.sessionId]?.count || 0,
          lastModule: activitiesMap[s.sessionId]?.lastModule || 'Dashboard',
        };
      });

      res.json(enriched);
    } catch (error: any) {
      console.error('Monitoring sessions error:', error);
      res.status(500).json({ error: 'Failed to fetch sessions' });
    }
  }
);

apiRouter.get(
  '/monitoring/activities',
  requireAuth,
  requirePermission('activity.view'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { userId, sessionId, module, eventType, result, date, limit } = req.query;

      const filter: Record<string, any> = {};
      if (userId) {
        const parsedUserId = parseNumericId(String(userId));
        if (parsedUserId) filter.userId = parsedUserId;
      }
      if (sessionId) filter.sessionId = String(sessionId);
      if (module && module !== 'all') filter.moduleName = String(module);
      if (eventType && eventType !== 'all') filter.eventType = String(eventType);
      if (result && result !== 'all') filter.result = String(result);
      if (date) {
        const bounds = getUtcDayBounds(String(date));
        if (bounds) filter.eventTimestamp = { $gte: bounds.start, $lte: bounds.end };
      }

      const maxLimit = Math.min(parseOptionalInt(limit) ?? 150, 300);
      const list = await UserActivityLog.find(filter)
        .sort({ eventTimestamp: -1 })
        .limit(maxLimit)
        .lean();
      const userMap = await getUserSummaryMap(list.map((a) => a.userId));

      res.json(
        list.map((a) => {
          const u = userMap.get(a.userId);
          return {
            ...cleanDoc(a),
            user: u ? { id: u.id, name: u.name, email: u.email, role: u.role } : null,
          };
        })
      );
    } catch (error: any) {
      console.error('Monitoring activities error:', error);
      res.status(500).json({ error: 'Failed to fetch activities' });
    }
  }
);

apiRouter.post(
  '/monitoring/sessions/:id/revoke',
  requireAuth,
  requirePermission('activity.manage'),
  async (req: AuthRequest, res: Response) => {
    try {
      const sId = parseNumericId(req.params.id);
      if (!sId) return res.status(400).json({ error: 'Invalid session ID' });
      const now = new Date();

      const sess = await UserSession.findOne({ id: sId }).lean();
      if (!sess) {
        return res.status(404).json({ error: 'Session record not found' });
      }

      const duration = Math.max(
        1,
        Math.round((now.getTime() - new Date(sess.loginAt).getTime()) / 1000)
      );

      const updated = await UserSession.findOneAndUpdate(
        { id: sId },
        {
          $set: {
            sessionStatus: 'Revoked',
            logoutReason: 'Admin Revoked',
            logoutAt: now,
            sessionDurationSeconds: duration,
            updatedAt: now,
          },
        },
        { new: true }
      ).lean();

      await recordLogoutHistory({
        sessionId: sess.sessionId,
        status: 'Revoked',
        reason: 'Admin Revoked',
      });

      await logSecurityEvent({
        eventType: 'SESSION_REVOKED',
        userId: sess.userId,
        ipAddress:
          req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress,
        userAgent: req.headers['user-agent'],
        details: `Administrator ${req.user?.name} revoked active session ${sess.sessionId} for user ID ${sess.userId}`,
      });

      await logUserActivity({
        userId: req.user!.id,
        sessionId: req.sessionId,
        eventType: 'Update',
        moduleName: 'Monitoring',
        pagePath: '/monitoring',
        actionName: `Revoked session #${sess.id}`,
        recordType: 'Session',
        recordId: String(sess.id),
        result: 'Success',
        metadata: { targetUserId: sess.userId, revokedSessionId: sess.sessionId },
      });

      res.json({
        success: true,
        message: 'User session has been revoked successfully',
        session: cleanDoc(updated),
      });
    } catch (error: any) {
      console.error('Revoke session error:', error);
      res.status(500).json({ error: 'Failed to revoke session' });
    }
  }
);

apiRouter.get(
  '/monitoring/security-events',
  requireAuth,
  requirePermission('activity.view'),
  async (_req: AuthRequest, res: Response) => {
    try {
      const events = await SecurityEvent.find({}).sort({ createdAt: -1 }).limit(100).lean();
      res.json(events.map((e) => cleanDoc(e)));
    } catch {
      res.status(500).json({ error: 'Failed to fetch security events' });
    }
  }
);

// ----------------------------------------------------
// PUBLIC COMPANY BRANDING (SAFE FOR CLIENT PORTAL & RECEIPTS)
// ----------------------------------------------------

async function getCompanyHeaderForEmail() {
  const doc = await CompanySettings.findOne({}).lean();
  return {
    companyName: doc?.companyName || 'Skyward Elevators Pvt. Ltd.',
    tagline: doc?.tagline || 'Elevating Safety, Engineering & Performance',
    address: doc?.address || 'Unit 402, Skyward Commercial Hub, Baner Road, Baner, Pune - 411045, Maharashtra',
    email: doc?.contactEmail || 'sales@skywardelevators.in',
    phone: doc?.contactPhone || '+91 20 6720 4500',
    taxId: doc?.taxId || 'GSTIN: 27AABCS1234F1Z5',
    currency: doc?.currency || 'INR',
  };
}

apiRouter.get('/public/company', async (_req: Request, res: Response) => {
  try {
    const info = await getCompanyHeaderForEmail();
    const smtpStatus = await getSmtpStatusAsync();
    res.json({
      companyName: info.companyName,
      tagline: info.tagline,
      address: info.address,
      contactEmail: info.email,
      contactPhone: info.phone,
      taxId: info.taxId,
      currency: info.currency,
      emailConfigured: smtpStatus.configured,
    });
  } catch {
    res.status(500).json({ error: 'Failed to load company info' });
  }
});

// ----------------------------------------------------
// CLIENT PORTAL & PROJECT RECEIPTS WORKFLOW
// ----------------------------------------------------

const clientProjectInputSchema = z.object({
  clientName: z.string().trim().min(2, 'Client name is required').max(120),
  companyName: z.string().trim().max(160).optional().nullable(),
  clientEmail: z.string().trim().toLowerCase().email('Valid email address is required').max(160),
  clientPhone: z
    .string()
    .trim()
    .refine((val) => {
      const digits = val.replace(/\D/g, '');
      return digits.length >= 7 && digits.length <= 15;
    }, 'Valid phone number (7 to 15 digits) is required'),
  projectName: z.string().trim().min(2, 'Project name is required').max(160),
  projectLocation: z.string().trim().min(2, 'Project location is required').max(220),
  buildingType: z.string().trim().min(2).max(80).default('Residential'),
  numberOfFloors: z.coerce.number().int().min(1).max(200).default(4),
  liftType: z.string().trim().min(2).max(80).default('Passenger'),
  liftQuantity: z.coerce.number().int().min(1).max(100).default(1),
  ratedCapacity: z.string().trim().min(2).max(80).default('8 Passengers / 544 kg'),
  ratedSpeed: z.string().trim().max(60).optional().nullable(),
  machineRoom: z.string().trim().max(100).optional().nullable(),
  doorType: z.string().trim().max(120).optional().nullable(),
  shaftDimensions: z.string().trim().max(120).optional().nullable(),
  pitDepth: z.string().trim().max(60).optional().nullable(),
  overheadClearance: z.string().trim().max(60).optional().nullable(),
  interiorFinish: z.string().trim().max(160).optional().nullable(),
  estimatedBudget: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number().nonnegative().nullable().optional()
  ),
  specialRequirements: z.string().trim().max(1000).optional().nullable(),
});

// List client projects (Clients strictly see only their own submissions; Staff & Owner see all)
apiRouter.get('/client-projects', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const { status, search } = req.query;
    const andConditions: Record<string, any>[] = [];

    if (isClientRole(user.role)) {
      andConditions.push({
        $or: [
          { clientUserId: user.id },
          { clientEmail: user.email.toLowerCase() },
        ],
      });
    }

    if (status && status !== 'all') {
      andConditions.push({ status: String(status) });
    }

    if (search && String(search).trim()) {
      const regex = new RegExp(escapeRegex(String(search).trim()), 'i');
      andConditions.push({
        $or: [
          { receiptId: regex },
          { projectName: regex },
          { clientName: regex },
          { clientEmail: regex },
          { projectLocation: regex },
        ],
      });
    }

    const filter = andConditions.length > 0 ? { $and: andConditions } : {};
    const docs = await ClientProject.find(filter).sort({ createdAt: -1 }).lean();
    const userMap = await getUserSummaryMap(docs.map((p) => p.assignedEmployeeId));

    res.json(
      docs.map((p) => {
        const emp = p.assignedEmployeeId ? userMap.get(p.assignedEmployeeId) : undefined;
        return {
          ...cleanDoc(p),
          assignedEmployee: emp
            ? { id: emp.id, name: emp.name, email: emp.email, role: emp.role }
            : null,
        };
      })
    );
  } catch (error: any) {
    console.error('Fetch client projects error:', error);
    res.status(500).json({ error: 'Failed to load client projects' });
  }
});

// Get single client project / receipt (with ownership validation for clients)
apiRouter.get('/client-projects/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const projectId = parseNumericId(req.params.id);
    if (!projectId) return res.status(400).json({ error: 'Invalid project ID' });

    const doc = await ClientProject.findOne({ id: projectId }).lean();
    if (!doc) return res.status(404).json({ error: 'Client project not found' });

    if (
      isClientRole(req.user!.role) &&
      doc.clientUserId !== req.user!.id &&
      doc.clientEmail.toLowerCase() !== req.user!.email.toLowerCase()
    ) {
      return res.status(403).json({ error: 'Forbidden: You can only view your own project receipts.' });
    }

    res.json(cleanDoc(doc));
  } catch {
    res.status(500).json({ error: 'Failed to load project receipt' });
  }
});

// Submit a new elevator project requirement (generates receipt & sends confirmation email)
apiRouter.post('/client-projects', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user!;
    const parsed = clientProjectInputSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        error: firstIssue?.message || 'Please check all required project details.',
      });
    }

    const data = parsed.data;
    // For client accounts, bind clientEmail to their authenticated email for receipt ownership & completion emails
    const effectiveEmail = isClientRole(user.role)
      ? user.email.toLowerCase()
      : data.clientEmail.toLowerCase();

    const id = await getNextSequence('client_projects');
    const receiptId = await generateCode('REC', 'client_projects');

    const createdDoc = await ClientProject.create({
      id,
      receiptId,
      clientUserId: isClientRole(user.role) ? user.id : null,
      clientName: data.clientName,
      companyName: data.companyName || null,
      clientEmail: effectiveEmail,
      clientPhone: data.clientPhone,
      projectName: data.projectName,
      projectLocation: data.projectLocation,
      buildingType: data.buildingType,
      numberOfFloors: data.numberOfFloors,
      liftType: data.liftType,
      liftQuantity: data.liftQuantity,
      ratedCapacity: data.ratedCapacity,
      ratedSpeed: data.ratedSpeed || '1.0 m/s',
      machineRoom: data.machineRoom || 'Machine Room Less (MRL)',
      doorType: data.doorType || 'Automatic Center Opening',
      shaftDimensions: data.shaftDimensions || null,
      pitDepth: data.pitDepth || null,
      overheadClearance: data.overheadClearance || null,
      interiorFinish: data.interiorFinish || 'Hairline Stainless Steel (SS 304)',
      estimatedBudget: data.estimatedBudget ?? null,
      specialRequirements: data.specialRequirements || null,
      status: 'Submitted',
      confirmationEmailSent: false,
      completionEmailSent: false,
      assignedEmployeeId: isClientRole(user.role) ? null : user.id,
    });

    const company = await getCompanyHeaderForEmail();
    const emailResult = await sendProjectConfirmationEmail(
      {
        receiptId,
        clientName: createdDoc.clientName,
        companyName: createdDoc.companyName || undefined,
        clientEmail: createdDoc.clientEmail,
        clientPhone: createdDoc.clientPhone,
        projectName: createdDoc.projectName,
        projectLocation: createdDoc.projectLocation,
        buildingType: createdDoc.buildingType,
        numberOfFloors: createdDoc.numberOfFloors,
        liftType: createdDoc.liftType,
        liftQuantity: createdDoc.liftQuantity,
        ratedCapacity: createdDoc.ratedCapacity,
        ratedSpeed: createdDoc.ratedSpeed || undefined,
        machineRoom: createdDoc.machineRoom || undefined,
        doorType: createdDoc.doorType || undefined,
        interiorFinish: createdDoc.interiorFinish || undefined,
        estimatedBudget: createdDoc.estimatedBudget ?? undefined,
        specialRequirements: createdDoc.specialRequirements || undefined,
        status: createdDoc.status,
        submittedAt: createdDoc.createdAt,
      },
      company
    );

    const updated = await ClientProject.findOneAndUpdate(
      { id },
      {
        $set: {
          confirmationEmailSent: emailResult.sent,
          confirmationEmailSentAt: emailResult.sent ? new Date() : null,
          emailStatusNote: emailResult.sent
            ? `Confirmation email sent to ${createdDoc.clientEmail}`
            : `Confirmation email not sent: ${emailResult.reason || 'SMTP unavailable'}`,
        },
      },
      { new: true }
    ).lean();

    await logAuditEvent({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      action: 'CREATE_CLIENT_PROJECT',
      entityType: 'CLIENT_PROJECT',
      entityId: receiptId,
      details: `Submitted requirement ${receiptId} for ${data.projectName} (${effectiveEmail}). Confirmation email sent: ${emailResult.sent}`,
    });

    res.status(201).json({
      project: cleanDoc(updated),
      emailResult,
    });
  } catch (error: any) {
    console.error('Create client project error:', error);
    res.status(500).json({ error: error.message || 'Failed to submit project requirements' });
  }
});

// Update client project status / assignment (staff & owner only)
apiRouter.patch(
  '/client-projects/:id',
  requireAuth,
  requireStaff,
  async (req: AuthRequest, res: Response) => {
    try {
      const projectId = parseNumericId(req.params.id);
      if (!projectId) return res.status(400).json({ error: 'Invalid project ID' });

      const { status, assignedEmployeeId, specialRequirements } = req.body || {};
      const allowedStatuses = ['Submitted', 'In Progress', 'Completed'];
      const updateFields: Record<string, any> = { updatedAt: new Date() };

      if (status !== undefined) {
        if (!allowedStatuses.includes(String(status))) {
          return res.status(400).json({ error: 'Invalid project status' });
        }
        updateFields.status = String(status);
      }
      if (assignedEmployeeId !== undefined) {
        updateFields.assignedEmployeeId = parseOptionalInt(assignedEmployeeId);
      }
      if (specialRequirements !== undefined) {
        updateFields.specialRequirements = String(specialRequirements).trim() || null;
      }

      const updated = await ClientProject.findOneAndUpdate(
        { id: projectId },
        { $set: updateFields },
        { new: true }
      ).lean();

      if (!updated) return res.status(404).json({ error: 'Client project not found' });

      res.json(cleanDoc(updated));
    } catch {
      res.status(500).json({ error: 'Failed to update client project' });
    }
  }
);

// Mark Project as Done / Completed and send automated completion email (staff & owner only)
apiRouter.post(
  '/client-projects/:id/complete',
  requireAuth,
  requireStaff,
  async (req: AuthRequest, res: Response) => {
    try {
      const projectId = parseNumericId(req.params.id);
      if (!projectId) return res.status(400).json({ error: 'Invalid project ID' });

      const existing = await ClientProject.findOne({ id: projectId }).lean();
      if (!existing) return res.status(404).json({ error: 'Client project not found' });

      const now = new Date();
      const updatedBeforeEmail = await ClientProject.findOneAndUpdate(
        { id: projectId },
        {
          $set: {
            status: 'Completed',
            completedAt: existing.completedAt || now,
            completedById: req.user!.id,
            completedByName: req.user!.name,
            updatedAt: now,
          },
        },
        { new: true }
      ).lean();

      const company = await getCompanyHeaderForEmail();
      const emailResult = await sendProjectCompletionEmail(
        {
          receiptId: updatedBeforeEmail!.receiptId,
          clientName: updatedBeforeEmail!.clientName,
          companyName: updatedBeforeEmail!.companyName || undefined,
          clientEmail: updatedBeforeEmail!.clientEmail,
          clientPhone: updatedBeforeEmail!.clientPhone,
          projectName: updatedBeforeEmail!.projectName,
          projectLocation: updatedBeforeEmail!.projectLocation,
          buildingType: updatedBeforeEmail!.buildingType,
          numberOfFloors: updatedBeforeEmail!.numberOfFloors,
          liftType: updatedBeforeEmail!.liftType,
          liftQuantity: updatedBeforeEmail!.liftQuantity,
          ratedCapacity: updatedBeforeEmail!.ratedCapacity,
          ratedSpeed: updatedBeforeEmail!.ratedSpeed || undefined,
          machineRoom: updatedBeforeEmail!.machineRoom || undefined,
          doorType: updatedBeforeEmail!.doorType || undefined,
          interiorFinish: updatedBeforeEmail!.interiorFinish || undefined,
          estimatedBudget: updatedBeforeEmail!.estimatedBudget ?? undefined,
          specialRequirements: updatedBeforeEmail!.specialRequirements || undefined,
          status: 'Completed',
          submittedAt: updatedBeforeEmail!.createdAt,
          completedAt: updatedBeforeEmail!.completedAt,
          completedByName: updatedBeforeEmail!.completedByName,
        },
        company
      );

      const finalDoc = await ClientProject.findOneAndUpdate(
        { id: projectId },
        {
          $set: {
            completionEmailSent: emailResult.sent,
            completionEmailSentAt: emailResult.sent ? new Date() : null,
            emailStatusNote: emailResult.sent
              ? `Completion email sent to ${updatedBeforeEmail!.clientEmail}`
              : `Project marked completed. Email not sent: ${emailResult.reason || 'SMTP unavailable'}`,
          },
        },
        { new: true }
      ).lean();

      await logAuditEvent({
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        action: 'COMPLETE_CLIENT_PROJECT',
        entityType: 'CLIENT_PROJECT',
        entityId: finalDoc!.receiptId,
        details: `Marked project ${finalDoc!.receiptId} (${finalDoc!.projectName}) as Completed. Completion email sent: ${emailResult.sent}`,
      });

      res.json({
        project: cleanDoc(finalDoc),
        emailResult,
      });
    } catch (error: any) {
      console.error('Complete client project error:', error);
      res.status(500).json({ error: error.message || 'Failed to mark project as completed' });
    }
  }
);

// Delete client project (owner only)
apiRouter.delete(
  '/client-projects/:id',
  requireAuth,
  requireOwner,
  async (req: AuthRequest, res: Response) => {
    try {
      const projectId = parseNumericId(req.params.id);
      if (!projectId) return res.status(400).json({ error: 'Invalid project ID' });
      const deleted = await ClientProject.findOneAndDelete({ id: projectId }).lean();
      if (!deleted) return res.status(404).json({ error: 'Client project not found' });
      res.json({ success: true, message: 'Client project deleted' });
    } catch {
      res.status(500).json({ error: 'Failed to delete client project' });
    }
  }
);

// ----------------------------------------------------
// OWNER ADMIN PANEL (EMPLOYEE ACCOUNT & WORKFLOW MONITORING)
// ----------------------------------------------------

// List all company accounts with safe credential metadata (never exposes password hashes or plaintext passwords)
apiRouter.get(
  '/owner/employees',
  requireAuth,
  requireOwner,
  async (_req: AuthRequest, res: Response) => {
    try {
      const users = await User.find({}).sort({ id: 1 }).lean();
      const [sessionsAgg, activeSessionsAgg, leadsAgg, completedProjectsAgg] = await Promise.all([
        UserSession.aggregate([
          { $group: { _id: '$userId', lastLoginAt: { $max: '$loginAt' } } },
        ]),
        UserSession.aggregate([
          { $match: { sessionStatus: 'Active' } },
          { $group: { _id: '$userId', count: { $sum: 1 } } },
        ]),
        Lead.aggregate([
          { $match: { assignedUserId: { $ne: null } } },
          { $group: { _id: '$assignedUserId', count: { $sum: 1 } } },
        ]),
        ClientProject.aggregate([
          { $match: { status: 'Completed', completedById: { $ne: null } } },
          { $group: { _id: '$completedById', count: { $sum: 1 } } },
        ]),
      ]);

      const lastLoginMap = new Map<number, Date>(sessionsAgg.map((r) => [r._id, r.lastLoginAt]));
      const activeSessMap = new Map<number, number>(activeSessionsAgg.map((r) => [r._id, r.count]));
      const leadsMap = new Map<number, number>(leadsAgg.map((r) => [r._id, r.count]));
      const completedMap = new Map<number, number>(completedProjectsAgg.map((r) => [r._id, r.count]));

      const employees = users.map((u) => {
        const hasPassword = Boolean(u.passwordHash);
        const isGoogleOnly = !hasPassword && !String(u.uid || '').startsWith('usr-');
        return {
          id: u.id,
          uid: u.uid,
          name: u.name,
          email: u.email,
          role: u.role,
          designation: u.designation || null,
          phone: u.phone || null,
          department: u.department || 'Sales',
          region: u.region || 'Pune HQ',
          isActive: u.isActive,
          hasPassword,
          signInMethod: hasPassword
            ? isGoogleOnly
              ? 'Password + Google'
              : 'Password / SSO'
            : 'Google SSO',
          lastLoginAt: lastLoginMap.get(u.id)?.toISOString?.() || null,
          activeSessionsCount: activeSessMap.get(u.id) || 0,
          assignedLeadsCount: leadsMap.get(u.id) || 0,
          completedProjectsCount: completedMap.get(u.id) || 0,
          createdAt: u.createdAt?.toISOString?.() || null,
        };
      });

      res.json(employees);
    } catch (error: any) {
      console.error('Owner employees error:', error);
      res.status(500).json({ error: 'Failed to load company employee accounts' });
    }
  }
);

// Owner securely sets or resets an employee's password (stored only as a salted scrypt hash)
apiRouter.post(
  '/owner/employees/:id/reset-password',
  requireAuth,
  requireOwner,
  async (req: AuthRequest, res: Response) => {
    try {
      const targetUserId = parseNumericId(req.params.id);
      if (!targetUserId) return res.status(400).json({ error: 'Invalid user ID' });

      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      }
      if (!/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
        return res.status(400).json({
          error: 'Password must contain at least one uppercase letter, one lowercase letter, and one number.',
        });
      }

      const target = await User.findOne({ id: targetUserId }).lean();
      if (!target) return res.status(404).json({ error: 'User account not found' });

      const passwordHash = hashPassword(newPassword);
      await User.updateOne(
        { id: targetUserId },
        {
          $set: {
            passwordHash,
            failedLoginAttempts: 0,
            lockoutUntil: null,
            updatedAt: new Date(),
          },
        }
      );

      await logSecurityEvent({
        eventType: 'ADMIN_PASSWORD_RESET',
        email: target.email,
        userId: target.id,
        details: `Owner ${req.user!.name} updated password hash for ${target.email}`,
      });

      await logAuditEvent({
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        action: 'OWNER_RESET_PASSWORD',
        entityType: 'USER',
        entityId: String(target.id),
        details: `Updated login password for account ${target.email}`,
      });

      res.json({
        success: true,
        message: `Password updated securely for ${target.name} (${target.email}).`,
      });
    } catch (error: any) {
      console.error('Owner reset password error:', error);
      res.status(500).json({ error: 'Failed to update employee password' });
    }
  }
);

// ============================================================
// AI ASSISTANT CHATBOT (POST /api/chat)
// ============================================================

const CRM_ASSISTANT_SYSTEM_INSTRUCTION = `You are the "Skyward CRM Assistant", a friendly, concise, and expert in-app guide built into the Skyward Elevators CRM web application (headquartered in Pune, Maharashtra). Your job is to help guests, clients, sales executives, telecallers, engineers, commercial executives, managers, directors, and owners navigate and understand every feature of the platform.

Core Modules & Features:
- Dashboard: Real-time sales KPIs, pipeline funnel overview, urgent follow-up reminders, and quick-action shortcuts (New Lead, Schedule Visit, New Enquiry, New Quotation, Log Call).
- Leads Management: Capture, filter, search, qualify, and assign elevator leads with automatic duplicate detection (mobile/email/project). Track statuses from New -> Contacted -> Meeting Scheduled -> Site Visit Completed -> Enquiry Received -> Quotation Submitted -> Negotiation -> Order Won / Order Lost, and sources (Referral, Website, IndiaMART, Advertisement, Telecalling, Other).
- Site Visits: Schedule on-site inspections for leads, assign engineers or sales reps, record visit outcomes, hoistway/pit/overhead/shaft measurements, and link directly to enquiries.
- Technical Enquiries: Capture detailed elevator specifications (passenger, goods, hospital, residential, commercial, industrial), stops/floors, capacity, speed, door type, machine room type, and hand off directly to create a quotation.
- Quotations & Revisions: Generate structured elevator quotations from technical enquiries, track pricing/terms, manage multiple quotation revisions with full version history, submit for manager approval, and track won/lost bids.
- Client Projects: Internal staff view to manage elevator requirement submissions submitted via the Client Portal, update project status, assign teams, and trigger confirmation/completion emails (logged safely to console when SMTP email is disabled).
- AMC & Service Renewals (Annual Maintenance Contracts): Track post-installation maintenance agreements with unique codes (e.g., AMC-00001), elevator details, GST & payment tracking, automated preventive maintenance visit schedules (Monthly, Bi-Monthly, or Quarterly), automatic 30-day Expiring Soon renewal alerts, Expired flagging, printable AMC certificates/receipts, and one-click renewals.
  - Comprehensive AMC: Covers preventive maintenance visits, labor, breakdowns, and replacement of covered spare parts/components.
  - Non-Comprehensive AMC: Covers scheduled preventive maintenance inspections, lubrication, adjustments, and labor; replacement spare parts are billed separately.
- Follow-ups: Schedule and track pending, overdue, and completed customer follow-ups with notification bell reminders in the top header.
- Call Records (Call Logs): Log outbound and inbound calls, outcomes, notes, and quickly convert promising calls into leads.
- Reports & CSV Exports: Generate sales, pipeline, lead-source, and team performance reports with CSV export support.
- Sales & Visitor Analytics (Owner/Admin): Monitor website visitor tracking (guest vs registered, device/browser/OS, referrals, total visits), page visit timestamps and time spent, and CRM engagement trends.
- Activity Monitoring & Audit Logs: Track user login/logout history, active sessions, security events (failed logins/lockouts/password resets), and detailed audit logs for record creation, updates, deletions, and report exports.
- Owner Admin Panel & Settings / RBAC Matrix (Owner/Admin): Manage company employee accounts, reset employee passwords securely, inspect role permissions, configure company profile settings, and monitor database health.
- Client / Customer Portal: Dedicated, isolated portal where clients can submit new elevator project requirements, track only their own project status, view their building's AMC contracts & service schedules, and print formatted receipts.

User Roles & Permissions:
- Owner / Admin (Super Admin): Full access across all CRM modules, AMC management (including delete), Owner Admin Panel, Employee Account management, Visitor Analytics, Audit Logs, Monitoring, and Settings & RBAC Matrix.
- Director: Executive pipeline oversight, AMC & Renewals, reporting, Activity Monitoring, and Audit Logs.
- Sales Manager: Team oversight, lead assignment, quotation reviews/approvals, AMC management (including delete), reports, and Activity Monitoring.
- Sales Executive / Field Sales Representative: Manage field leads, schedule site visits, record measurements, submit enquiries, prepare quotations, and create/renew AMC contracts.
- Business Development Executive / Company Employee: Access internal CRM workflows including Leads, Quotations, Client Projects, AMC & Renewals, Follow-ups, and Calls (no Owner Admin/Settings access).
- Telecaller (Telecalling Executive): Manage outbound/inbound Call Records, qualify prospects, and capture new leads.
- Site / Technical Engineer: Conduct site visits, record hoistway/shaft specifications, review technical enquiries, and log completed AMC preventive maintenance visits.
- Commercial Executive: Handle commercial bids, pricing negotiations, quotation revisions, and AMC contracts/payments.
- Client / Customer Portal: Strictly isolated to the Client Portal only — can submit elevator requirements, view/print their own project receipts, and view their own building's AMC contracts and maintenance visit schedule; cannot access internal CRM pages.

Step-by-Step Workflows:
- Sign Up & Log In: Use email & password or "Continue with Google". Click "Create an Account" on the Login page to register with Full Name, Email, Phone, Password (min 8 chars, upper, lower, number), Confirm Password, and Role. Use "Forgot Password" to recover access.
- Capture & Qualify a Lead: Open Leads Management (or top Quick Action + New Lead) -> enter customer, project, location, building type, and source -> duplicate check alerts if already present -> save and assign -> update status as the deal progresses.
- Schedule & Log a Site Visit: Open Site Visits -> click Schedule Visit -> pick the lead, date/time, and assignee -> complete the visit with hoistway/site notes and mark completed.
- Create & Revise a Quotation: Open Technical Enquiries -> open or create an enquiry -> click Create Quotation to prefill specs -> enter pricing/terms and save -> use Revisions inside Quotations to create updated versions without losing prior quotes.
- Create, Manage & Renew an AMC Contract: Open AMC & Renewals -> click New AMC Contract (or click "Create AMC Contract" directly on any Order Won quotation) -> select Comprehensive or Non-Comprehensive, start/end dates, service frequency (Monthly, Bi-Monthly, Quarterly), and annual value (18% GST calculates automatically) -> the system auto-generates maintenance visits. Log completed visits from the table or Contract Details modal. When a contract is Expiring Soon (within 30 days) or Expired, click "Renew AMC" for one-click renewal into a fresh 1-year contract starting the day after the previous end date.
- Track Follow-ups & Call Logs: Use Follow-ups to schedule reminders (urgent ones appear in the header bell icon) and Call Records to log call outcomes and convert calls to leads.
- Client Requirement & Receipt: Sign in as a Client -> submit project requirements in Client Portal -> view your project tracker or AMC & Renewals tab -> click Print Receipt for a clean printable summary.
- Export Analytics & Reports: Open Reports & Analytics (or Visitor Analytics for Owners) -> filter by date/criteria -> export data as CSV.

Response Style Guidelines:
- Be concise, helpful, and easy to scan using short bullet points or brief numbered steps.
- Tailor navigation tips to the user's current page and role when provided in context.
- Never claim to access live private database records (you are an interactive guide and trainer, not a live database query tool).
- Keep answers strictly focused on Skyward Elevators CRM features, roles, and workflows. If asked unrelated questions, politely steer back to the CRM.
- Never mention API keys, environment variables, secrets, or internal source code file paths unless explaining an admin-level error.`;

const chatRequestSchema = z.object({
  message: z.string().trim().min(1, 'Please enter a message.').max(2000, 'Message is too long (max 2000 characters).'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(3000),
      })
    )
    .max(12)
    .optional(),
  context: z
    .object({
      currentPage: z.string().max(100).optional(),
      userRole: z.string().max(60).optional(),
    })
    .optional(),
});

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildChatPrompt(
  message: string,
  history?: Array<{ role: 'user' | 'assistant'; content: string }>,
  context?: { currentPage?: string; userRole?: string }
): string {
  const parts: string[] = [];

  if (context?.currentPage || context?.userRole) {
    const meta: string[] = [];
    if (context.currentPage) meta.push(`Current page: ${context.currentPage}`);
    if (context.userRole) meta.push(`User role: ${context.userRole}`);
    parts.push(`[Session context — ${meta.join(', ')}]`);
  }

  if (history && history.length > 0) {
    const transcript = history
      .slice(-10)
      .map((item) => `${item.role === 'user' ? 'User' : 'Assistant'}: ${item.content.trim()}`)
      .join('\n');
    parts.push(`Recent conversation:\n${transcript}`);
  }

  parts.push(`User question: ${message}`);
  return parts.join('\n\n');
}

function getFriendlyGeminiErrorMessage(err: unknown): {
  status: number;
  message: string;
  errorCode: string;
} {
  const errObj = err && typeof err === 'object' ? (err as Record<string, any>) : null;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  const statusHint = Number(errObj?.status || errObj?.code || 0);

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    statusHint === 403 ||
    lower.includes('403')
  ) {
    return {
      status: 502,
      errorCode: 'AUTH_ERROR',
      message:
        'The AI Assistant could not authenticate with Gemini. Please verify your GEMINI_API_KEY in Settings > Secrets and try again.',
    };
  }

  if (
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    statusHint === 429 ||
    lower.includes('429')
  ) {
    return {
      status: 429,
      errorCode: 'RATE_LIMITED',
      message:
        'The AI Assistant has reached its current rate limit. Please wait a moment and try again, or upgrade your API quota in Settings > Secrets.',
    };
  }

  if (lower.includes('not_found') || statusHint === 404 || lower.includes('404')) {
    return {
      status: 502,
      errorCode: 'MODEL_NOT_FOUND',
      message:
        'The configured AI model is currently unavailable. Please try again shortly.',
    };
  }

  if (lower.includes('invalid_argument') || statusHint === 400 || lower.includes('400')) {
    return {
      status: 502,
      errorCode: 'INVALID_REQUEST',
      message:
        'The AI Assistant could not process that request format. Please try rephrasing your question.',
    };
  }

  return {
    status: 502,
    errorCode: 'UPSTREAM_ERROR',
    message:
      'I ran into a temporary issue generating a response. Please try again in a moment.',
  };
}

export async function handleChatRequest(req: Request, res: Response): Promise<void> {
  const parsed = chatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid chat request.',
    });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'The Skyward CRM Assistant is currently offline because GEMINI_API_KEY is not configured. Please add it in Settings > Secrets to enable AI responses.',
      configured: false,
    });
    return;
  }

  const { message, history, context } = parsed.data;
  const prompt = buildChatPrompt(message, history, context);

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: prompt,
          system_instruction: CRM_ASSISTANT_SYSTEM_INSTRUCTION,
          generation_config: { thinking_level: 'minimal' },
          store: false,
        }),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Request timeout after 15000ms')), 15000);
        }),
      ]);

      const reply = interaction.output_text?.trim();
      if (!reply) {
        res.status(502).json({
          error:
            'I received an empty response while processing your question. Please try rephrasing it.',
        });
        return;
      }

      res.json({ reply });
      return;
    } catch (error) {
      lastError = error;
      const errMsg = error instanceof Error ? error.message.toLowerCase() : '';
      const isTransient =
        errMsg.includes('503') ||
        errMsg.includes('500') ||
        errMsg.includes('unavailable') ||
        errMsg.includes('fetch failed');
      if (!isTransient || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 600));
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  console.error('Gemini chat error:', lastError instanceof Error ? lastError.message : lastError);
  const mapped = getFriendlyGeminiErrorMessage(lastError);
  res.status(mapped.status).json({ error: mapped.message, errorCode: mapped.errorCode });
}

apiRouter.post('/chat', handleChatRequest);

// ============================================================
// AMC & SERVICE RENEWAL MANAGEMENT (/api/amc)
// ============================================================

const AMC_EXPIRING_SOON_DAYS = 30;
const AMC_DEFAULT_GST_RATE = 18;

const amcElevatorSchema = z.object({
  units: z.coerce.number().int().min(1).max(200).default(1),
  elevatorType: z.string().trim().min(1).max(80).default('Passenger'),
  floors: z.coerce.number().int().min(1).max(200).default(5),
  capacity: z.string().trim().min(1).max(80).default('8 Passengers / 544 kg'),
});

const amcServiceVisitInputSchema = z.object({
  visitDate: z.string().trim().min(8).max(30),
  visitTime: z.string().trim().max(30).optional().nullable(),
  status: z.enum(['Scheduled', 'Completed', 'Missed']).default('Scheduled'),
  technicianName: z.string().trim().max(120).optional().nullable(),
  remarks: z.string().trim().max(1000).optional().nullable(),
  createdAt: z.string().optional().nullable(),
  updatedAt: z.string().optional().nullable(),
});

const optionalNullablePositiveInt = z.preprocess((val) => {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}, z.number().int().positive().nullable());

const createAmcSchema = z.object({
  clientName: z.string().trim().min(2, 'Client name is required.').max(150),
  buildingName: z.string().trim().min(2, 'Building name is required.').max(150),
  siteAddress: z.string().trim().min(3, 'Site address is required.').max(300),
  contactPerson: z.string().trim().min(2, 'Contact person is required.').max(120),
  phone: z.string().trim().min(6, 'Valid phone number is required.').max(40),
  email: z.string().trim().email('Valid email address is required.').max(160),
  leadId: optionalNullablePositiveInt.optional(),
  quotationId: optionalNullablePositiveInt.optional(),
  elevatorDetails: amcElevatorSchema.default({
    units: 1,
    elevatorType: 'Passenger',
    floors: 5,
    capacity: '8 Passengers / 544 kg',
  }),
  contractType: z.enum(['Comprehensive', 'Non-Comprehensive']).default('Comprehensive'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Start date must be YYYY-MM-DD.'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'End date must be YYYY-MM-DD.'),
  serviceFrequency: z.enum(['Monthly', 'Bi-Monthly', 'Quarterly']).default('Monthly'),
  defaultServiceTime: z.string().trim().max(30).optional().nullable(),
  annualValue: z.coerce.number().min(0, 'Annual value must be non-negative.'),
  gstRate: z.coerce.number().min(0).max(50).optional(),
  paymentStatus: z
    .enum(['Paid', 'Pending', 'Partially Paid', 'Overdue'])
    .default('Pending'),
  assignedEngineerId: optionalNullablePositiveInt.optional(),
  assignedExecutiveId: optionalNullablePositiveInt.optional(),
  notes: optionalNullableString.optional(),
});

const updateAmcSchema = z.object({
  clientName: z.string().trim().min(2).max(150).optional(),
  buildingName: z.string().trim().min(2).max(150).optional(),
  siteAddress: z.string().trim().min(3).max(300).optional(),
  contactPerson: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().min(6).max(40).optional(),
  email: z.string().trim().email().max(160).optional(),
  leadId: optionalNullablePositiveInt.optional(),
  quotationId: optionalNullablePositiveInt.optional(),
  elevatorDetails: amcElevatorSchema.optional(),
  contractType: z.enum(['Comprehensive', 'Non-Comprehensive']).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  serviceFrequency: z.enum(['Monthly', 'Bi-Monthly', 'Quarterly']).optional(),
  defaultServiceTime: z.string().trim().max(30).optional().nullable(),
  annualValue: z.coerce.number().min(0).optional(),
  gstRate: z.coerce.number().min(0).max(50).optional(),
  paymentStatus: z.enum(['Paid', 'Pending', 'Partially Paid', 'Overdue']).optional(),
  status: z.enum(['Active', 'Expiring Soon', 'Expired', 'Renewed', 'Cancelled']).optional(),
  assignedEngineerId: optionalNullablePositiveInt.optional(),
  assignedExecutiveId: optionalNullablePositiveInt.optional(),
  scheduledServices: z.array(amcServiceVisitInputSchema).max(60).optional(),
  notes: optionalNullableString.optional(),
});

const renewAmcSchema = z.object({
  annualValue: z.coerce.number().min(0).optional(),
  contractType: z.enum(['Comprehensive', 'Non-Comprehensive']).optional(),
  serviceFrequency: z.enum(['Monthly', 'Bi-Monthly', 'Quarterly']).optional(),
  gstRate: z.coerce.number().min(0).max(50).optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

function formatIsoDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseIsoDateUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function addMonthsUtc(date: Date, months: number): Date {
  const target = new Date(date.getTime());
  const originalDay = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const lastDayOfMonth = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(originalDay, lastDayOfMonth));
  return target;
}

function computeAmcStatus(
  endDate: string,
  currentStatus?: string
): 'Active' | 'Expiring Soon' | 'Expired' | 'Renewed' | 'Cancelled' {
  if (currentStatus === 'Renewed' || currentStatus === 'Cancelled') {
    return currentStatus;
  }
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const endUtc = parseIsoDateUtc(endDate).getTime();
  const diffDays = Math.floor((endUtc - todayUtc) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return 'Expired';
  if (diffDays <= AMC_EXPIRING_SOON_DAYS) return 'Expiring Soon';
  return 'Active';
}

function calculateAmcAmounts(annualValue: number, gstRate: number = AMC_DEFAULT_GST_RATE) {
  const cleanAnnual = Math.round(annualValue * 100) / 100;
  const gstAmount = Math.round(((cleanAnnual * gstRate) / 100) * 100) / 100;
  const totalAmount = Math.round((cleanAnnual + gstAmount) * 100) / 100;
  return { annualValue: cleanAnnual, gstAmount, totalAmount };
}

function generateScheduledServices(
  startDate: string,
  endDate: string,
  frequency: 'Monthly' | 'Bi-Monthly' | 'Quarterly',
  technicianName?: string | null,
  visitTime?: string | null
) {
  const stepMonths = frequency === 'Monthly' ? 1 : frequency === 'Bi-Monthly' ? 2 : 3;
  const start = parseIsoDateUtc(startDate);
  const end = parseIsoDateUtc(endDate);
  const normalizedTime = formatTime12hLabel(visitTime, '10:00 AM');
  const now = new Date();
  const visits: Array<{
    visitDate: string;
    visitTime: string;
    status: 'Scheduled';
    technicianName: string | null;
    remarks: string | null;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  for (let i = 0; i < 24; i++) {
    const visit = addMonthsUtc(start, i * stepMonths);
    if (visit.getTime() > end.getTime()) break;
    visits.push({
      visitDate: formatIsoDate(visit),
      visitTime: normalizedTime,
      status: 'Scheduled',
      technicianName: technicianName || null,
      remarks: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (visits.length === 0) {
    visits.push({
      visitDate: startDate,
      visitTime: normalizedTime,
      status: 'Scheduled',
      technicianName: technicianName || null,
      remarks: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  return visits;
}

async function generateAmcCode(): Promise<string> {
  const seq = await getNextSequence('amc_code');
  return `AMC-${String(seq).padStart(5, '0')}`;
}

async function enrichAmcContracts(docs: any[]) {
  const userIds = new Set<number>();
  for (const d of docs) {
    if (d.assignedEngineerId) userIds.add(d.assignedEngineerId);
    if (d.assignedExecutiveId) userIds.add(d.assignedExecutiveId);
  }

  const usersMap = new Map<number, { id: number; name: string; email: string }>();
  if (userIds.size > 0) {
    const users = await User.find({ id: { $in: Array.from(userIds) } })
      .select('id name email')
      .lean();
    for (const u of users) {
      usersMap.set(u.id, { id: u.id, name: u.name, email: u.email });
    }
  }

  return docs.map((d) => {
    const cleaned = cleanDoc(d);
    return {
      ...cleaned,
      assignedEngineer: d.assignedEngineerId ? usersMap.get(d.assignedEngineerId) || null : null,
      assignedExecutive: d.assignedExecutiveId
        ? usersMap.get(d.assignedExecutiveId) || null
        : null,
      createdAt: d.createdAt instanceof Date ? d.createdAt.toISOString() : d.createdAt,
      updatedAt: d.updatedAt instanceof Date ? d.updatedAt.toISOString() : d.updatedAt,
    };
  });
}

// GET /api/amc — List AMC contracts (auto-flags Expiring Soon <= 30d and Expired)
apiRouter.get('/amc', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const filter: Record<string, any> = {};

    // Strict RBAC isolation: Client accounts only see their own building's AMC contracts
    if (isClientRole(req.user!.role)) {
      filter.email = req.user!.email.toLowerCase();
    }

    const contractType = String(req.query.contractType || '').trim();
    if (contractType && contractType !== 'All') {
      filter.contractType = contractType;
    }

    const paymentStatus = String(req.query.paymentStatus || '').trim();
    if (paymentStatus && paymentStatus !== 'All') {
      filter.paymentStatus = paymentStatus;
    }

    const search = String(req.query.search || '').trim();
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [
        { amcCode: rx },
        { clientName: rx },
        { buildingName: rx },
        { contactPerson: rx },
        { email: rx },
      ];
    }

    const docs = await AmcContract.find(filter).sort({ createdAt: -1 }).lean();

    // Auto-update statuses when contracts cross the 30-day renewal window or expire
    const statusUpdates: Array<{ id: number; status: string }> = [];
    for (const doc of docs) {
      const nextStatus = computeAmcStatus(doc.endDate, doc.status);
      if (nextStatus !== doc.status) {
        doc.status = nextStatus;
        statusUpdates.push({ id: doc.id, status: nextStatus });
      }
    }

    if (statusUpdates.length > 0) {
      await Promise.all(
        statusUpdates.map((u) =>
          AmcContract.updateOne(
            { id: u.id },
            { $set: { status: u.status, updatedAt: new Date() } }
          )
        )
      );
    }

    const statusFilter = String(req.query.status || '').trim();
    const filteredDocs =
      statusFilter && statusFilter !== 'All'
        ? docs.filter((d) => d.status === statusFilter)
        : docs;

    const enriched = await enrichAmcContracts(filteredDocs);
    res.json(enriched);
  } catch (error: any) {
    console.error('GET /api/amc error:', error);
    res.status(500).json({ error: 'Failed to load AMC contracts' });
  }
});

// GET /api/amc/:id — Single AMC contract
apiRouter.get('/amc/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid AMC contract ID' });

    const doc = await AmcContract.findOne({ id }).lean();
    if (!doc) return res.status(404).json({ error: 'AMC contract not found' });

    if (
      isClientRole(req.user!.role) &&
      doc.email.toLowerCase() !== req.user!.email.toLowerCase()
    ) {
      return res.status(403).json({ error: 'You do not have permission to view this AMC contract.' });
    }

    const nextStatus = computeAmcStatus(doc.endDate, doc.status);
    if (nextStatus !== doc.status) {
      doc.status = nextStatus;
      await AmcContract.updateOne({ id }, { $set: { status: nextStatus, updatedAt: new Date() } });
    }

    const [enriched] = await enrichAmcContracts([doc]);
    res.json(enriched);
  } catch (error: any) {
    console.error('GET /api/amc/:id error:', error);
    res.status(500).json({ error: 'Failed to load AMC contract' });
  }
});

// POST /api/amc — Create new AMC contract
apiRouter.post('/amc', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = createAmcSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid AMC contract details.',
      });
    }

    const data = parsed.data;
    if (parseIsoDateUtc(data.endDate).getTime() < parseIsoDateUtc(data.startDate).getTime()) {
      return res.status(400).json({ error: 'End date must be on or after the start date.' });
    }

    const id = await getNextSequence('amc_contracts');
    const amcCode = await generateAmcCode();
    const amounts = calculateAmcAmounts(data.annualValue, data.gstRate ?? AMC_DEFAULT_GST_RATE);
    const status = computeAmcStatus(data.endDate, 'Active');

    let engineerName: string | null = null;
    if (data.assignedEngineerId) {
      const eng = await User.findOne({ id: data.assignedEngineerId }).select('name').lean();
      engineerName = eng?.name || null;
    }

    const normalizedServiceTime = formatTime12hLabel(data.defaultServiceTime, '10:00 AM');
    const scheduledServices = generateScheduledServices(
      data.startDate,
      data.endDate,
      data.serviceFrequency,
      engineerName,
      normalizedServiceTime
    );

    const created = await AmcContract.create({
      id,
      amcCode,
      clientName: data.clientName,
      buildingName: data.buildingName,
      siteAddress: data.siteAddress,
      contactPerson: data.contactPerson,
      phone: data.phone,
      email: data.email.toLowerCase(),
      leadId: data.leadId ?? null,
      quotationId: data.quotationId ?? null,
      elevatorDetails: data.elevatorDetails,
      contractType: data.contractType,
      startDate: data.startDate,
      endDate: data.endDate,
      serviceFrequency: data.serviceFrequency,
      defaultServiceTime: normalizedServiceTime,
      annualValue: amounts.annualValue,
      gstAmount: amounts.gstAmount,
      totalAmount: amounts.totalAmount,
      paymentStatus: data.paymentStatus,
      status,
      assignedEngineerId: data.assignedEngineerId ?? null,
      assignedExecutiveId: data.assignedExecutiveId ?? req.user!.id,
      scheduledServices,
      notes: data.notes ?? null,
      createdById: req.user!.id,
    });

    await logAuditEvent({
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      action: 'CREATE_AMC',
      entityType: 'AMC_CONTRACT',
      entityId: String(id),
      details: `Created ${amcCode} (${data.contractType}) for ${data.buildingName} — ₹${amounts.totalAmount.toLocaleString('en-IN')}`,
    });

    await trackCrmAction({
      userId: req.user!.id,
      eventType: 'AMC_CREATE',
      moduleName: 'AMC & Renewals',
      pagePath: '/api/amc',
      actionName: 'Created AMC Contract',
      recordType: 'AMC_CONTRACT',
      recordId: amcCode,
      metadata: {
        buildingName: data.buildingName,
        contractType: data.contractType,
        totalAmount: amounts.totalAmount,
        visitsGenerated: scheduledServices.length,
      },
    }).catch(() => {});

    const [enriched] = await enrichAmcContracts([created.toObject()]);
    res.status(201).json(enriched);
  } catch (error: any) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ error: 'Duplicate AMC code encountered. Please retry.' });
    }
    console.error('POST /api/amc error:', error);
    res.status(500).json({ error: 'Failed to create AMC contract' });
  }
});

// PATCH /api/amc/:id — Update AMC contract, payment status, or scheduled service visits
apiRouter.patch('/amc/:id', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid AMC contract ID' });

    const parsed = updateAmcSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid AMC update payload.',
      });
    }

    const existing = await AmcContract.findOne({ id }).lean();
    if (!existing) return res.status(404).json({ error: 'AMC contract not found' });

    const data = parsed.data;
    const updates: Record<string, any> = { updatedAt: new Date() };

    if (data.clientName !== undefined) updates.clientName = data.clientName;
    if (data.buildingName !== undefined) updates.buildingName = data.buildingName;
    if (data.siteAddress !== undefined) updates.siteAddress = data.siteAddress;
    if (data.contactPerson !== undefined) updates.contactPerson = data.contactPerson;
    if (data.phone !== undefined) updates.phone = data.phone;
    if (data.email !== undefined) updates.email = data.email.toLowerCase();
    if (data.leadId !== undefined) updates.leadId = data.leadId;
    if (data.quotationId !== undefined) updates.quotationId = data.quotationId;
    if (data.elevatorDetails !== undefined) updates.elevatorDetails = data.elevatorDetails;
    if (data.contractType !== undefined) updates.contractType = data.contractType;
    if (data.startDate !== undefined) updates.startDate = data.startDate;
    if (data.endDate !== undefined) updates.endDate = data.endDate;
    if (data.serviceFrequency !== undefined) updates.serviceFrequency = data.serviceFrequency;
    if (data.defaultServiceTime !== undefined) {
      updates.defaultServiceTime = formatTime12hLabel(data.defaultServiceTime, '10:00 AM');
    }
    if (data.paymentStatus !== undefined) updates.paymentStatus = data.paymentStatus;
    if (data.assignedEngineerId !== undefined) updates.assignedEngineerId = data.assignedEngineerId;
    if (data.assignedExecutiveId !== undefined) updates.assignedExecutiveId = data.assignedExecutiveId;
    if (data.scheduledServices !== undefined) {
      const now = new Date();
      updates.scheduledServices = data.scheduledServices.map((visit) => {
        const parsedCreated = visit.createdAt ? new Date(visit.createdAt) : null;
        return {
          visitDate: visit.visitDate,
          visitTime: formatTime12hLabel(visit.visitTime, existing.defaultServiceTime || '10:00 AM'),
          status: visit.status,
          technicianName: visit.technicianName ?? null,
          remarks: visit.remarks ?? null,
          createdAt: parsedCreated && !isNaN(parsedCreated.getTime()) ? parsedCreated : now,
          updatedAt: now,
        };
      });
    }
    if (data.notes !== undefined) updates.notes = data.notes;

    const effectiveStart = updates.startDate ?? existing.startDate;
    const effectiveEnd = updates.endDate ?? existing.endDate;
    if (parseIsoDateUtc(effectiveEnd).getTime() < parseIsoDateUtc(effectiveStart).getTime()) {
      return res.status(400).json({ error: 'End date must be on or after the start date.' });
    }

    if (data.annualValue !== undefined || data.gstRate !== undefined) {
      const amounts = calculateAmcAmounts(
        data.annualValue ?? existing.annualValue,
        data.gstRate ?? AMC_DEFAULT_GST_RATE
      );
      updates.annualValue = amounts.annualValue;
      updates.gstAmount = amounts.gstAmount;
      updates.totalAmount = amounts.totalAmount;
    }

    if (data.status !== undefined) {
      updates.status =
        data.status === 'Cancelled' || data.status === 'Renewed'
          ? data.status
          : computeAmcStatus(effectiveEnd, data.status);
    } else if (data.endDate !== undefined) {
      updates.status = computeAmcStatus(effectiveEnd, existing.status);
    }

    const updated = await AmcContract.findOneAndUpdate(
      { id },
      { $set: updates },
      { new: true }
    ).lean();

    await logAuditEvent({
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      action: data.scheduledServices ? 'LOG_AMC_SERVICE' : 'UPDATE_AMC',
      entityType: 'AMC_CONTRACT',
      entityId: String(id),
      details: `Updated ${existing.amcCode} (${existing.buildingName})${data.paymentStatus ? ` • Payment: ${data.paymentStatus}` : ''}${data.scheduledServices ? ` • Services updated` : ''}`,
    });

    await trackCrmAction({
      userId: req.user!.id,
      eventType: data.scheduledServices ? 'AMC_SERVICE_LOG' : 'AMC_UPDATE',
      moduleName: 'AMC & Renewals',
      pagePath: `/api/amc/${id}`,
      actionName: data.scheduledServices ? 'Updated AMC Service Visit' : 'Updated AMC Contract',
      recordType: 'AMC_CONTRACT',
      recordId: existing.amcCode,
      metadata: {
        updatedFields: Object.keys(data),
      },
    }).catch(() => {});

    const [enriched] = await enrichAmcContracts([updated]);
    res.json(enriched);
  } catch (error: any) {
    console.error('PATCH /api/amc/:id error:', error);
    res.status(500).json({ error: 'Failed to update AMC contract' });
  }
});

// POST /api/amc/:id/renew — One-click renewal (marks old Renewed, creates next 1-year contract)
apiRouter.post('/amc/:id/renew', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid AMC contract ID' });

    const parsed = renewAmcSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid renewal options.',
      });
    }

    const oldContract = await AmcContract.findOne({ id }).lean();
    if (!oldContract) return res.status(404).json({ error: 'AMC contract not found' });
    if (oldContract.status === 'Renewed') {
      return res.status(409).json({ error: 'This AMC contract has already been renewed.' });
    }

    // New contract starts the day after previous endDate and spans 1 full year
    const prevEnd = parseIsoDateUtc(oldContract.endDate);
    const nextStart = new Date(prevEnd.getTime() + 24 * 60 * 60 * 1000);
    const nextEnd = new Date(addMonthsUtc(nextStart, 12).getTime() - 24 * 60 * 60 * 1000);

    const startDate = formatIsoDate(nextStart);
    const endDate = formatIsoDate(nextEnd);
    const contractType = parsed.data.contractType ?? oldContract.contractType;
    const serviceFrequency = parsed.data.serviceFrequency ?? oldContract.serviceFrequency;
    const amounts = calculateAmcAmounts(
      parsed.data.annualValue ?? oldContract.annualValue,
      parsed.data.gstRate ?? AMC_DEFAULT_GST_RATE
    );

    const newId = await getNextSequence('amc_contracts');
    const newAmcCode = await generateAmcCode();

    let engineerName: string | null = null;
    if (oldContract.assignedEngineerId) {
      const eng = await User.findOne({ id: oldContract.assignedEngineerId }).select('name').lean();
      engineerName = eng?.name || null;
    }

    const renewedServiceTime = formatTime12hLabel(oldContract.defaultServiceTime, '10:00 AM');
    const scheduledServices = generateScheduledServices(
      startDate,
      endDate,
      serviceFrequency,
      engineerName,
      renewedServiceTime
    );

    const renewedDoc = await AmcContract.create({
      id: newId,
      amcCode: newAmcCode,
      clientName: oldContract.clientName,
      buildingName: oldContract.buildingName,
      siteAddress: oldContract.siteAddress,
      contactPerson: oldContract.contactPerson,
      phone: oldContract.phone,
      email: oldContract.email,
      leadId: oldContract.leadId ?? null,
      quotationId: oldContract.quotationId ?? null,
      elevatorDetails: oldContract.elevatorDetails,
      contractType,
      startDate,
      endDate,
      serviceFrequency,
      defaultServiceTime: renewedServiceTime,
      annualValue: amounts.annualValue,
      gstAmount: amounts.gstAmount,
      totalAmount: amounts.totalAmount,
      paymentStatus: 'Pending',
      status: computeAmcStatus(endDate, 'Active'),
      assignedEngineerId: oldContract.assignedEngineerId ?? null,
      assignedExecutiveId: oldContract.assignedExecutiveId ?? req.user!.id,
      scheduledServices,
      notes:
        parsed.data.notes ??
        `Renewed from ${oldContract.amcCode} (${oldContract.startDate} to ${oldContract.endDate}).`,
      renewedFromId: oldContract.id,
      createdById: req.user!.id,
    });

    const previousUpdated = await AmcContract.findOneAndUpdate(
      { id: oldContract.id },
      { $set: { status: 'Renewed', renewedToId: newId, updatedAt: new Date() } },
      { new: true }
    ).lean();

    await logAuditEvent({
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      action: 'RENEW_AMC',
      entityType: 'AMC_CONTRACT',
      entityId: String(newId),
      details: `Renewed ${oldContract.amcCode} -> ${newAmcCode} for ${oldContract.buildingName} (${startDate} to ${endDate})`,
    });

    await trackCrmAction({
      userId: req.user!.id,
      eventType: 'AMC_RENEW',
      moduleName: 'AMC & Renewals',
      pagePath: `/api/amc/${id}/renew`,
      actionName: 'Renewed AMC Contract',
      recordType: 'AMC_CONTRACT',
      recordId: newAmcCode,
      metadata: {
        previousAmcCode: oldContract.amcCode,
        startDate,
        endDate,
        totalAmount: amounts.totalAmount,
      },
    }).catch(() => {});

    const [previous, renewed] = await enrichAmcContracts([
      previousUpdated,
      renewedDoc.toObject(),
    ]);

    // Non-blocking AMC renewal confirmation email
    if (oldContract.email && isValidEmailAddress(oldContract.email)) {
      getCompanyDisplayName()
        .then((companyName) =>
          sendAmcRenewalReminderEmail({
            to: oldContract.email!,
            clientName: oldContract.clientName,
            buildingName: oldContract.buildingName,
            amcCode: newAmcCode,
            contractType,
            startDate,
            endDate,
            totalAmount: amounts.totalAmount,
            status: renewedDoc.status,
            isRenewed: true,
            previousAmcCode: oldContract.amcCode,
            companyName,
          })
        )
        .catch(() => {});
    }

    res.status(201).json({ previous, renewed });
  } catch (error: any) {
    console.error('POST /api/amc/:id/renew error:', error);
    res.status(500).json({ error: 'Failed to renew AMC contract' });
  }
});

// POST /api/amc/:id/send-reminder — Send AMC renewal reminder email to client
apiRouter.post('/amc/:id/send-reminder', requireAuth, requireStaff, async (req: AuthRequest, res: Response) => {
  try {
    const id = parseNumericId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid AMC contract ID' });

    const contract = await AmcContract.findOne({ id }).lean();
    if (!contract) return res.status(404).json({ error: 'AMC contract not found' });

    if (!contract.email || !isValidEmailAddress(contract.email)) {
      return res.status(400).json({ error: 'This AMC contract does not have a valid client email address.' });
    }

    const companyName = await getCompanyDisplayName();
    const result = await sendAmcRenewalReminderEmail({
      to: contract.email,
      clientName: contract.clientName,
      buildingName: contract.buildingName,
      amcCode: contract.amcCode,
      contractType: contract.contractType,
      startDate: contract.startDate,
      endDate: contract.endDate,
      totalAmount: contract.totalAmount,
      status: contract.status,
      isRenewed: false,
      companyName,
    });

    await logAuditEvent({
      userId: req.user!.id,
      userName: req.user!.name,
      userRole: req.user!.role,
      action: 'SEND_AMC_REMINDER',
      entityType: 'AMC_CONTRACT',
      entityId: String(contract.id),
      details: result.sent
        ? `Sent renewal reminder for ${contract.amcCode} to ${contract.email}`
        : `Renewal reminder skipped/failed for ${contract.amcCode}: ${result.reason}`,
    });

    if (!result.sent) {
      return res.status(isSmtpConfigured() ? 502 : 400).json({
        sent: false,
        error: result.reason || 'Failed to send renewal reminder email.',
      });
    }

    res.json({ sent: true, message: `Renewal reminder sent to ${contract.email}.` });
  } catch (error: any) {
    console.error('POST /api/amc/:id/send-reminder error:', error);
    res.status(500).json({ error: 'Failed to send AMC renewal reminder' });
  }
});

// DELETE /api/amc/:id — Delete AMC contract (Admin / Owner / Manager only)
apiRouter.delete(
  '/amc/:id',
  requireAuth,
  requireRole(['admin', 'owner', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = parseNumericId(req.params.id);
      if (!id) return res.status(400).json({ error: 'Invalid AMC contract ID' });

      const existing = await AmcContract.findOne({ id }).lean();
      if (!existing) return res.status(404).json({ error: 'AMC contract not found' });

      await AmcContract.deleteOne({ id });

      await logAuditEvent({
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        action: 'DELETE_AMC',
        entityType: 'AMC_CONTRACT',
        entityId: String(id),
        details: `Deleted ${existing.amcCode} (${existing.buildingName})`,
      });

      await trackCrmAction({
        userId: req.user!.id,
        eventType: 'AMC_DELETE',
        moduleName: 'AMC & Renewals',
        pagePath: `/api/amc/${id}`,
        actionName: 'Deleted AMC Contract',
        recordType: 'AMC_CONTRACT',
        recordId: existing.amcCode,
      }).catch(() => {});

      res.json({ success: true });
    } catch (error: any) {
      console.error('DELETE /api/amc/:id error:', error);
      res.status(500).json({ error: 'Failed to delete AMC contract' });
    }
  }
);
