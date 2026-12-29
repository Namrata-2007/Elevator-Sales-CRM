import { Request, Response, NextFunction } from 'express';
import { verifyFirebaseIdToken } from '../lib/firebase-admin.ts';
import { getNextSequence } from '../db/index.ts';
import {
  User,
  RolePermission,
  AuditLog,
  UserSession,
  UserActivityLog,
  SecurityEvent,
} from '../db/schema.ts';
import { UserRole, isOwnerRole, isClientRole } from '../types/crm.ts';

export interface AuthUser {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  phone?: string | null;
  department?: string | null;
  region?: string | null;
  reportingManagerId?: number | null;
  isActive: boolean;
  permissions: string[];
}

export interface AuthRequest extends Request {
  user?: AuthUser;
  sessionId?: string;
  sessionRecordId?: number;
}

// Helper to load effective permissions for a user
export async function loadUserPermissions(
  role: string,
  customPermissionsJson?: string | null
): Promise<string[]> {
  try {
    const defaultPerms = await RolePermission.find({ role, granted: true })
      .select({ permission: 1, _id: 0 })
      .lean();

    const permsSet = new Set<string>(defaultPerms.map((p) => p.permission));

    // Owner & Admin always get all permissions by default
    if (isOwnerRole(role)) {
      [
        'leads.view_all',
        'leads.read',
        'leads.create',
        'leads.update',
        'leads.delete',
        'leads.assign',
        'visits.view_all',
        'visits.create',
        'visits.update',
        'visits.delete',
        'enquiries.view_all',
        'enquiries.create',
        'enquiries.update_technical',
        'enquiries.review',
        'quotations.view_all',
        'quotations.create',
        'quotations.revise',
        'quotations.approve',
        'quotations.delete',
        'calls.view',
        'calls.create',
        'reports.view_company',
        'reports.view_team',
        'reports.export',
        'users.manage',
        'settings.manage',
        'audit.view',
        'activity.view',
        'activity.manage',
        'client_projects.view',
        'client_projects.manage',
        'owner.dashboard',
      ].forEach((p) => permsSet.add(p));
    } else if (role === 'employee' || role === 'executive') {
      [
        'leads.read',
        'leads.create',
        'leads.update',
        'visits.create',
        'visits.update',
        'enquiries.create',
        'quotations.create',
        'calls.view',
        'calls.create',
        'client_projects.view',
        'client_projects.manage',
      ].forEach((p) => permsSet.add(p));
    } else if (role === 'manager') {
      [
        'leads.view_all',
        'leads.read',
        'leads.create',
        'leads.update',
        'leads.assign',
        'visits.view_all',
        'visits.create',
        'visits.update',
        'enquiries.view_all',
        'enquiries.create',
        'quotations.view_all',
        'quotations.create',
        'quotations.revise',
        'quotations.approve',
        'calls.view',
        'calls.create',
        'reports.view_team',
        'reports.export',
        'client_projects.view',
        'client_projects.manage',
      ].forEach((p) => permsSet.add(p));
    } else if (role === 'telecaller') {
      [
        'leads.read',
        'leads.create',
        'leads.update',
        'calls.view',
        'calls.create',
        'client_projects.view',
      ].forEach((p) => permsSet.add(p));
    } else if (role === 'director') {
      [
        'leads.view_all',
        'leads.read',
        'leads.create',
        'leads.update',
        'visits.view_all',
        'enquiries.view_all',
        'quotations.view_all',
        'quotations.approve',
        'reports.view_company',
        'reports.view_team',
        'reports.export',
        'client_projects.view',
        'client_projects.manage',
      ].forEach((p) => permsSet.add(p));
    } else if (role === 'commercial') {
      [
        'leads.read',
        'leads.create',
        'quotations.view_all',
        'quotations.create',
        'quotations.revise',
        'client_projects.view',
        'client_projects.manage',
      ].forEach((p) => permsSet.add(p));
    } else if (role === 'engineer') {
      permsSet.add('leads.read');
      permsSet.add('client_projects.view');
      permsSet.add('client_projects.manage');
    } else if (isClientRole(role)) {
      // Clients are strictly isolated to the Client Portal
      permsSet.clear();
      permsSet.add('client_portal.access');
    }

    if (customPermissionsJson) {
      try {
        const overrides = JSON.parse(customPermissionsJson);
        if (Array.isArray(overrides)) {
          overrides.forEach((p) => permsSet.add(p));
        }
      } catch {
        // ignore parse error
      }
    }

    return Array.from(permsSet);
  } catch (err) {
    console.error('Error loading permissions:', err);
    return [];
  }
}

// Log audit event helper
export async function logAuditEvent(params: {
  userId?: number | null;
  userName?: string | null;
  userRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string | null;
  ipAddress?: string | null;
}) {
  try {
    const id = await getNextSequence('audit_logs');
    await AuditLog.create({
      id,
      userId: params.userId || null,
      userName: params.userName || 'System',
      userRole: params.userRole || 'admin',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId || null,
      details: params.details || null,
      ipAddress: params.ipAddress || null,
    });
  } catch (err) {
    console.error('Failed to log audit event:', err);
  }
}

// Log user activity (Feature: Track Which Pages and Modules Each User Visits)
export async function logUserActivity(params: {
  userId: number;
  sessionId?: string | null;
  eventType: string;
  moduleName: string;
  pagePath: string;
  actionName: string;
  recordType?: string | null;
  recordId?: string | null;
  result?: 'Success' | 'Denied' | 'Failed';
  metadata?: any;
}) {
  try {
    const metaStr = params.metadata
      ? typeof params.metadata === 'string'
        ? params.metadata
        : JSON.stringify(params.metadata)
      : null;
    const id = await getNextSequence('user_activity_logs');
    await UserActivityLog.create({
      id,
      userId: params.userId,
      sessionId: params.sessionId || null,
      eventType: params.eventType,
      moduleName: params.moduleName,
      pagePath: params.pagePath,
      actionName: params.actionName,
      recordType: params.recordType || null,
      recordId: params.recordId ? String(params.recordId) : null,
      eventTimestamp: new Date(),
      result: params.result || 'Success',
      metadata: metaStr,
    });
  } catch (err) {
    console.error('Failed to log user activity:', err);
  }
}

// Log security event (Feature: Security events tracking)
export async function logSecurityEvent(params: {
  eventType: string;
  email?: string | null;
  userId?: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: string | null;
}) {
  try {
    const id = await getNextSequence('security_events');
    await SecurityEvent.create({
      id,
      eventType: params.eventType,
      email: params.email || null,
      userId: params.userId || null,
      ipAddress: params.ipAddress || null,
      userAgent: params.userAgent || null,
      details: params.details || null,
    });
  } catch (err) {
    console.error('Failed to log security event:', err);
  }
}

// Maximum idle timeout in milliseconds (15 minutes)
const MAX_IDLE_MS = 15 * 60 * 1000;
// Maximum absolute session lifetime (12 hours)
const MAX_SESSION_MS = 12 * 60 * 60 * 1000;

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  const headerSessionId = ((req.headers['x-session-id'] as string) || '').trim();

  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else if (headerSessionId) {
    token = headerSessionId;
  }

  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid token header' });
  }

  try {
    let targetUser: any = null;
    let sessionRecord: any = null;
    const now = new Date();

    // 1. Session Token Authentication (`sess_...`)
    if (token.startsWith('sess_')) {
      sessionRecord = await UserSession.findOne({ sessionId: token }).lean();

      if (sessionRecord) {
        if (sessionRecord.sessionStatus === 'Logged Out') {
          return res.status(401).json({ error: 'Session has been logged out. Please sign in again.' });
        }
        if (sessionRecord.sessionStatus === 'Revoked') {
          return res.status(401).json({ error: 'Session was revoked by an administrator.' });
        }
        if (sessionRecord.sessionStatus === 'Expired') {
          return res.status(401).json({
            error: 'Session has expired due to inactivity. Please sign in again.',
          });
        }

        const lastAct = new Date(sessionRecord.lastActivityAt).getTime();
        const loginAt = new Date(sessionRecord.loginAt).getTime();
        const idleTime = now.getTime() - lastAct;
        const totalLife = now.getTime() - loginAt;

        if (idleTime > MAX_IDLE_MS || totalLife > MAX_SESSION_MS) {
          const duration = Math.max(1, Math.round((lastAct - loginAt) / 1000));
          await UserSession.updateOne(
            { id: sessionRecord.id },
            {
              $set: {
                sessionStatus: 'Expired',
                logoutReason: idleTime > MAX_IDLE_MS ? 'Idle Timeout' : 'Session Expired',
                logoutAt: now,
                sessionDurationSeconds: duration,
                updatedAt: now,
              },
            }
          );

          await logUserActivity({
            userId: sessionRecord.userId,
            sessionId: sessionRecord.sessionId,
            eventType: 'Logout',
            moduleName: 'Authentication',
            pagePath: '/api/auth/session',
            actionName: 'Session Expired (Idle Timeout)',
            result: 'Success',
            metadata: { idleMinutes: Math.round(idleTime / 60000) },
          });

          return res.status(401).json({
            error: 'Session has expired due to inactivity. Please sign in again.',
          });
        }

        targetUser = await User.findOne({ id: sessionRecord.userId }).select('-passwordHash').lean();
      }
    }

    // 2. Firebase Auth ID Token Verification
    if (!targetUser && !token.startsWith('sess_')) {
      try {
        const decodedToken = await verifyFirebaseIdToken(token);
        const { uid, email, name } = decodedToken;
        const safeEmail = (email || `${uid}@skywardelevators.in`).trim().toLowerCase();
        const safeName = name || safeEmail.split('@')[0];

        targetUser = await User.findOne({ uid }).select('-passwordHash').lean();
        if (!targetUser) {
          const existingByEmail = await User.findOne({ email: safeEmail })
            .select('-passwordHash')
            .lean();

          if (existingByEmail) {
            await User.updateOne({ id: existingByEmail.id }, { $set: { uid, updatedAt: now } });
            targetUser = { ...existingByEmail, uid };
          } else {
            const newId = await getNextSequence('users');
            const created = await User.create({
              id: newId,
              uid,
              email: safeEmail,
              name: safeName,
              role: 'client',
              designation: 'Builder / Client / Customer',
              department: 'Client Portal',
              isActive: true,
            });
            targetUser = created.toObject();
            delete targetUser.passwordHash;
          }
        }
      } catch (verifyErr: any) {
        console.warn('Firebase ID token verification failed:', verifyErr?.message || verifyErr);
      }
    }

    if (!targetUser) {
      return res.status(401).json({
        error: 'Unauthorized: Invalid or expired authentication session. Please sign in again.',
      });
    }

    // Reject deactivated users immediately
    if (!targetUser.isActive) {
      if (sessionRecord) {
        await UserSession.updateOne(
          { id: sessionRecord.id },
          {
            $set: {
              sessionStatus: 'Revoked',
              logoutReason: 'Admin Revoked',
              logoutAt: now,
              updatedAt: now,
            },
          }
        );
      }
      return res.status(403).json({
        error: 'This account has been deactivated. Please contact your system administrator.',
      });
    }

    // Ensure an active session record exists in user_sessions for verified Firebase Auth sessions
    if (!sessionRecord) {
      if (headerSessionId && headerSessionId.startsWith('sess_')) {
        const byHeader = await UserSession.findOne({
          sessionId: headerSessionId,
          userId: targetUser.id,
          sessionStatus: 'Active',
        }).lean();
        if (byHeader) {
          sessionRecord = byHeader;
        }
      }

      if (!sessionRecord) {
        const existingActive = await UserSession.findOne({
          userId: targetUser.id,
          sessionStatus: 'Active',
        }).lean();

        if (existingActive) {
          sessionRecord = existingActive;
        } else {
          const ip =
            req.headers['x-forwarded-for']?.toString().split(',')[0] ||
            req.socket.remoteAddress ||
            '127.0.0.1';
          const ua = req.headers['user-agent'] || 'Browser Client';
          const freshSessId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
          const newId = await getNextSequence('user_sessions');
          const created = await UserSession.create({
            id: newId,
            userId: targetUser.id,
            sessionId: freshSessId,
            loginAt: now,
            lastActivityAt: now,
            sessionStatus: 'Active',
            ipAddress: ip,
            userAgent: ua,
          });
          sessionRecord = created.toObject();
        }
      }
    }

    // Update last activity timestamp on active session
    if (sessionRecord && sessionRecord.sessionStatus === 'Active') {
      const loginTime = new Date(sessionRecord.loginAt).getTime();
      const currentDuration = Math.max(1, Math.round((now.getTime() - loginTime) / 1000));
      await UserSession.updateOne(
        { id: sessionRecord.id },
        {
          $set: {
            lastActivityAt: now,
            sessionDurationSeconds: currentDuration,
            updatedAt: now,
          },
        }
      );
    }

    const permissions = await loadUserPermissions(targetUser.role, targetUser.customPermissions);

    req.user = {
      id: targetUser.id,
      uid: targetUser.uid,
      email: targetUser.email,
      name: targetUser.name,
      role: targetUser.role as UserRole,
      phone: targetUser.phone,
      department: targetUser.department,
      region: targetUser.region,
      reportingManagerId: targetUser.reportingManagerId,
      isActive: targetUser.isActive,
      permissions,
    };
    req.sessionId = sessionRecord ? sessionRecord.sessionId : token;
    req.sessionRecordId = sessionRecord ? sessionRecord.id : undefined;

    next();
  } catch (error) {
    console.error('Authentication verification error:', error);
    return res.status(401).json({ error: 'Unauthorized: Authentication failed' });
  }
};

export const requirePermission = (permission: string) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    if (isOwnerRole(req.user.role)) {
      return next();
    }

    if (!req.user.permissions.includes(permission)) {
      await logUserActivity({
        userId: req.user.id,
        sessionId: req.sessionId,
        eventType: 'Access Denied',
        moduleName: 'Authorization',
        pagePath: req.originalUrl || req.path,
        actionName: `Attempted action requiring permission '${permission}'`,
        result: 'Denied',
        metadata: { role: req.user.role, requiredPermission: permission },
      });

      await logSecurityEvent({
        eventType: 'UNAUTHORIZED_ACCESS',
        email: req.user.email,
        userId: req.user.id,
        ipAddress:
          req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress,
        userAgent: req.headers['user-agent'],
        details: `User '${req.user.email}' (role: ${req.user.role}) denied access to ${req.originalUrl}. Missing '${permission}'.`,
      });

      return res.status(403).json({
        error: `Forbidden: You do not possess the required permission '${permission}'. Job position '${req.user.role}' lacks this authority.`,
      });
    }

    next();
  };
};

export const requireRole = (allowedRoles: UserRole[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required' });
    }

    if (isOwnerRole(req.user.role)) {
      return next();
    }

    if (!allowedRoles.includes(req.user.role)) {
      await logUserActivity({
        userId: req.user.id,
        sessionId: req.sessionId,
        eventType: 'Access Denied',
        moduleName: 'Role Guard',
        pagePath: req.originalUrl || req.path,
        actionName: `Attempted action requiring roles [${allowedRoles.join(', ')}]`,
        result: 'Denied',
        metadata: { role: req.user.role, allowedRoles },
      });

      await logSecurityEvent({
        eventType: 'UNAUTHORIZED_ACCESS',
        email: req.user.email,
        userId: req.user.id,
        ipAddress:
          req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress,
        userAgent: req.headers['user-agent'],
        details: `User '${req.user.email}' (role: ${req.user.role}) attempted action requiring [${allowedRoles.join(', ')}].`,
      });

      return res.status(403).json({
        error: `Forbidden: Job position '${req.user.role}' is not authorized. Allowed roles: [${allowedRoles.join(', ')}]`,
      });
    }

    next();
  };
};

export const requireOwner = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  if (!isOwnerRole(req.user.role)) {
    return res.status(403).json({
      error: 'Forbidden: Only the Company Owner / Administrator can access this resource.',
    });
  }
  next();
};

export const requireStaff = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required' });
  }
  if (isClientRole(req.user.role)) {
    return res.status(403).json({
      error: 'Forbidden: Client accounts can only access the Client Portal.',
    });
  }
  next();
};

