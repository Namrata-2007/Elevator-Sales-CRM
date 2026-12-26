import crypto from 'crypto';
import { Request } from 'express';
import { db } from '../db/index.ts';
import {
  websiteVisitors,
  visitorSessions,
  pageVisitLogs,
  loginHistory,
  userSessions,
  userActivityLogs,
} from '../db/schema.ts';
import { eq, and, lt, desc, ne, sql, inArray } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';

// Thresholds for automatic session expiration
export const VISITOR_IDLE_EXPIRE_MS = 2 * 60 * 1000; // 2 minutes without heartbeat -> offline / expired
export const AUTH_IDLE_EXPIRE_MS = 15 * 60 * 1000; // 15 minutes idle for authenticated CRM sessions

// Keys stripped from activity metadata to avoid storing sensitive data
const SENSITIVE_KEY_PATTERN = /(password|passwd|secret|token|authorization|cookie|apikey|api_key|verificationcode|pin|creditcard|cardnumber|cvv|ssn)/i;

export function sanitizeMetadata(input: any, depth = 0): any {
  if (input === null || input === undefined) return null;
  if (depth > 3) return '[truncated]';
  if (typeof input === 'string') return input.slice(0, 500);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => sanitizeMetadata(item, depth + 1));
  }
  if (typeof input === 'object') {
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(input)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = '[redacted]';
      } else {
        clean[k] = sanitizeMetadata(v, depth + 1);
      }
    }
    return clean;
  }
  return String(input).slice(0, 200);
}

export function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return fwd[0].trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function parseUserAgent(uaRaw?: string | null): {
  browserName: string;
  operatingSystem: string;
  deviceType: 'Desktop' | 'Mobile' | 'Tablet';
  userAgent: string;
} {
  const ua = (uaRaw || '').slice(0, 400);
  let browserName = 'Unknown';
  if (/Edg\//i.test(ua)) browserName = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browserName = 'Opera';
  else if (/Firefox\//i.test(ua) || /FxiOS/i.test(ua)) browserName = 'Firefox';
  else if (/Chrome\//i.test(ua) || /CriOS/i.test(ua)) browserName = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserName = 'Safari';
  else if (/MSIE|Trident/i.test(ua)) browserName = 'Internet Explorer';
  else if (/curl|node|fetch|python/i.test(ua)) browserName = 'Automated Client';

  let operatingSystem = 'Unknown';
  if (/Windows NT/i.test(ua)) operatingSystem = 'Windows';
  else if (/CrOS/i.test(ua)) operatingSystem = 'ChromeOS';
  else if (/Android/i.test(ua)) operatingSystem = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) operatingSystem = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) operatingSystem = 'macOS';
  else if (/Linux/i.test(ua)) operatingSystem = 'Linux';

  let deviceType: 'Desktop' | 'Mobile' | 'Tablet' = 'Desktop';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = 'Tablet';
  } else if (/Mobile|iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry/i.test(ua)) {
    deviceType = 'Mobile';
  }

  return { browserName, operatingSystem, deviceType, userAgent: ua };
}

export function sanitizeReferral(referrer?: string | null, currentHost?: string | null): string {
  if (!referrer || typeof referrer !== 'string' || !referrer.trim()) return 'Direct';
  try {
    const parsed = new URL(referrer.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Direct';
    const host = parsed.hostname.toLowerCase();
    if (currentHost && host === currentHost.split(':')[0].toLowerCase()) {
      return 'Internal';
    }
    if (host.includes('google.')) return 'Google Search';
    if (host.includes('bing.')) return 'Bing Search';
    if (host.includes('linkedin.')) return 'LinkedIn';
    if (host.includes('facebook.') || host.includes('fb.')) return 'Facebook';
    if (host.includes('indiamart.')) return 'IndiaMART';
    return host.slice(0, 120);
  } catch {
    return 'Direct';
  }
}

export function sanitizeVisitorId(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{8,80}$/.test(trimmed)) return trimmed;
  return null;
}

export function generateVisitorId(): string {
  return `vis_${crypto.randomBytes(16).toString('hex')}`;
}

export function generateVisitorSessionId(): string {
  return `vs_${crypto.randomBytes(16).toString('hex')}`;
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

/**
 * Resolve optional userId if request carries a valid active Bearer session token.
 * Never throws or blocks guest visitor tracking.
 */
export async function resolveOptionalUserId(req: Request): Promise<number | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    if (token.startsWith('sess_')) {
      const [sess] = await db
        .select({ userId: userSessions.userId, sessionStatus: userSessions.sessionStatus })
        .from(userSessions)
        .where(eq(userSessions.sessionId, token))
        .limit(1);
      if (sess && sess.sessionStatus === 'Active') {
        return sess.userId;
      }
      return null;
    }

    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded?.uid) return null;
    const { users } = await import('../db/schema.ts');
    const [u] = await db
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);
    return u && u.isActive ? u.id : null;
  } catch {
    return null;
  }
}

/**
 * Expire stale visitor sessions, mark disconnected visitors offline,
 * and close stale page visits + login history rows accurately.
 */
let lastExpiryRunMs = 0;
export async function expireStaleSessions(force = false): Promise<void> {
  const nowMs = Date.now();
  if (!force && nowMs - lastExpiryRunMs < 30_000) return;
  lastExpiryRunMs = nowMs;

  const now = new Date(nowMs);
  const visitorCutoff = new Date(nowMs - VISITOR_IDLE_EXPIRE_MS);
  const authCutoff = new Date(nowMs - AUTH_IDLE_EXPIRE_MS);

  try {
    // 1. Expire visitor sessions with no heartbeat for > VISITOR_IDLE_EXPIRE_MS
    const staleVisitorSessions = await db
      .select({
        id: visitorSessions.id,
        sessionId: visitorSessions.sessionId,
        visitorId: visitorSessions.visitorId,
        startedAt: visitorSessions.startedAt,
        lastActivityAt: visitorSessions.lastActivityAt,
      })
      .from(visitorSessions)
      .where(and(eq(visitorSessions.status, 'Active'), lt(visitorSessions.lastActivityAt, visitorCutoff)))
      .limit(200);

    for (const s of staleVisitorSessions) {
      const ended = new Date(s.lastActivityAt);
      const duration = Math.max(1, Math.round((ended.getTime() - new Date(s.startedAt).getTime()) / 1000));
      await db
        .update(visitorSessions)
        .set({
          status: 'Expired',
          endReason: 'Heartbeat Timeout',
          endedAt: ended,
          durationSeconds: duration,
          updatedAt: now,
        })
        .where(eq(visitorSessions.id, s.id));

      // Close any dangling open page visit for this session
      const openPages = await db
        .select({ id: pageVisitLogs.id, visitedAt: pageVisitLogs.visitedAt })
        .from(pageVisitLogs)
        .where(and(eq(pageVisitLogs.sessionId, s.sessionId), sql`${pageVisitLogs.exitedAt} IS NULL`))
        .limit(10);

      for (const pv of openPages) {
        const spent = Math.max(1, Math.round((ended.getTime() - new Date(pv.visitedAt).getTime()) / 1000));
        await db
          .update(pageVisitLogs)
          .set({
            exitedAt: ended,
            timeSpentSeconds: Math.min(spent, 3600),
          })
          .where(eq(pageVisitLogs.id, pv.id));
      }
    }

    // 2. Mark visitors offline if their heartbeat is stale and they have no active session
    const staleOnlineVisitors = await db
      .select({ id: websiteVisitors.id, visitorId: websiteVisitors.visitorId })
      .from(websiteVisitors)
      .where(and(eq(websiteVisitors.isOnline, true), lt(websiteVisitors.lastHeartbeatAt, visitorCutoff)))
      .limit(200);

    if (staleOnlineVisitors.length > 0) {
      const vIds = staleOnlineVisitors.map((v) => v.visitorId);
      const stillActive = await db
        .select({ visitorId: visitorSessions.visitorId })
        .from(visitorSessions)
        .where(and(inArray(visitorSessions.visitorId, vIds), eq(visitorSessions.status, 'Active')));
      const activeSet = new Set(stillActive.map((a) => a.visitorId));
      const toOffline = vIds.filter((vid) => !activeSet.has(vid));
      if (toOffline.length > 0) {
        await db
          .update(websiteVisitors)
          .set({ isOnline: false, updatedAt: now })
          .where(inArray(websiteVisitors.visitorId, toOffline));
      }
    }

    // 3. Expire authenticated user_sessions + login_history idle > 15 minutes
    const staleAuthSessions = await db
      .select({
        id: userSessions.id,
        sessionId: userSessions.sessionId,
        loginAt: userSessions.loginAt,
        lastActivityAt: userSessions.lastActivityAt,
      })
      .from(userSessions)
      .where(and(eq(userSessions.sessionStatus, 'Active'), lt(userSessions.lastActivityAt, authCutoff)))
      .limit(100);

    for (const as of staleAuthSessions) {
      const ended = new Date(as.lastActivityAt);
      const duration = Math.max(1, Math.round((ended.getTime() - new Date(as.loginAt).getTime()) / 1000));
      await db
        .update(userSessions)
        .set({
          sessionStatus: 'Expired',
          logoutReason: 'Idle Timeout',
          logoutAt: ended,
          sessionDurationSeconds: duration,
          updatedAt: now,
        })
        .where(eq(userSessions.id, as.id));

      await db
        .update(loginHistory)
        .set({
          loginStatus: 'Expired',
          logoutAt: ended,
          sessionDurationSeconds: duration,
          updatedAt: now,
        })
        .where(and(eq(loginHistory.sessionId, as.sessionId), eq(loginHistory.loginStatus, 'Active')));
    }
  } catch (err) {
    console.error('Session expiry sweep error:', err);
  }
}

/**
 * Create or update a visitor profile and active browsing session without duplicating records.
 */
export async function upsertVisitorAndSession(params: {
  visitorId?: string | null;
  sessionId?: string | null;
  userId?: number | null;
  landingPage?: string | null;
  referrer?: string | null;
  req: Request;
}): Promise<{ visitorId: string; sessionId: string; isNewVisitor: boolean; isNewSession: boolean }> {
  const now = new Date();
  const uaInfo = parseUserAgent(params.req.headers['user-agent'] as string);
  const ip = getClientIp(params.req);
  const cleanRef = sanitizeReferral(params.referrer, params.req.headers.host as string);
  const referralSource = cleanRef === 'Internal' ? 'Direct' : cleanRef;
  const landingPage = (params.landingPage || '/').slice(0, 200);

  let visitorId = sanitizeVisitorId(params.visitorId) || generateVisitorId();
  let isNewVisitor = false;
  let isNewSession = false;

  const existingVisitorRows = await db
    .select()
    .from(websiteVisitors)
    .where(eq(websiteVisitors.visitorId, visitorId))
    .limit(1);

  if (existingVisitorRows.length === 0) {
    isNewVisitor = true;
    await db.insert(websiteVisitors).values({
      visitorId,
      userId: params.userId || null,
      visitorType: params.userId ? 'Registered User' : 'Guest',
      firstVisitAt: now,
      lastVisitAt: now,
      totalVisits: 1,
      browserName: uaInfo.browserName,
      operatingSystem: uaInfo.operatingSystem,
      deviceType: uaInfo.deviceType,
      referralSource,
      isOnline: true,
      lastHeartbeatAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }

  let sessionId = sanitizeVisitorId(params.sessionId);
  let activeSession: typeof visitorSessions.$inferSelect | null = null;

  if (sessionId) {
    const existingSess = await db
      .select()
      .from(visitorSessions)
      .where(and(eq(visitorSessions.sessionId, sessionId), eq(visitorSessions.visitorId, visitorId)))
      .limit(1);

    if (
      existingSess.length > 0 &&
      existingSess[0].status === 'Active' &&
      now.getTime() - new Date(existingSess[0].lastActivityAt).getTime() <= VISITOR_IDLE_EXPIRE_MS
    ) {
      activeSession = existingSess[0];
    }
  }

  if (activeSession) {
    const duration = Math.max(
      activeSession.durationSeconds,
      Math.round((now.getTime() - new Date(activeSession.startedAt).getTime()) / 1000)
    );
    await db
      .update(visitorSessions)
      .set({
        lastActivityAt: now,
        durationSeconds: duration,
        ...(params.userId ? { userId: params.userId } : {}),
        updatedAt: now,
      })
      .where(eq(visitorSessions.id, activeSession.id));
    sessionId = activeSession.sessionId;
  } else {
    isNewSession = true;
    sessionId = generateVisitorSessionId();
    await db.insert(visitorSessions).values({
      sessionId,
      visitorId,
      userId: params.userId || null,
      startedAt: now,
      lastActivityAt: now,
      durationSeconds: 0,
      activeSeconds: 0,
      status: 'Active',
      browserName: uaInfo.browserName,
      operatingSystem: uaInfo.operatingSystem,
      deviceType: uaInfo.deviceType,
      referralSource,
      landingPage,
      ipAddress: ip,
      userAgent: uaInfo.userAgent,
      pageViewsCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Update visitor profile cleanly; increment totalVisits only on a new session for existing visitors
  if (!isNewVisitor) {
    const existing = existingVisitorRows[0];
    await db
      .update(websiteVisitors)
      .set({
        ...(params.userId ? { userId: params.userId, visitorType: 'Registered User' } : {}),
        lastVisitAt: now,
        lastHeartbeatAt: now,
        isOnline: true,
        lastSessionId: sessionId,
        browserName: uaInfo.browserName,
        operatingSystem: uaInfo.operatingSystem,
        deviceType: uaInfo.deviceType,
        ...(isNewSession ? { totalVisits: (existing.totalVisits || 1) + 1 } : {}),
        ...(existing.referralSource === 'Direct' && referralSource !== 'Direct'
          ? { referralSource }
          : {}),
        updatedAt: now,
      })
      .where(eq(websiteVisitors.id, existing.id));
  } else {
    await db
      .update(websiteVisitors)
      .set({ lastSessionId: sessionId, updatedAt: now })
      .where(eq(websiteVisitors.visitorId, visitorId));
  }

  return { visitorId, sessionId, isNewVisitor, isNewSession };
}

/**
 * Link an authenticated user login event into login_history, website_visitors, and visitor_sessions.
 */
export async function recordLoginHistory(params: {
  userId?: number | null;
  userName: string;
  email: string;
  sessionId?: string | null;
  visitorId?: string | null;
  visitorSessionId?: string | null;
  loginStatus: 'Active' | 'Failed';
  authProvider: 'password' | 'firebase' | 'role_switch';
  failureReason?: string | null;
  req: Request;
}): Promise<void> {
  try {
    const now = new Date();
    const ip = getClientIp(params.req);
    const ua = String(params.req.headers['user-agent'] || 'Unknown').slice(0, 400);
    const cleanVisitorId = sanitizeVisitorId(params.visitorId);
    const cleanVisitorSessionId = sanitizeVisitorId(params.visitorSessionId);

    await db.insert(loginHistory).values({
      userId: params.userId || null,
      visitorId: cleanVisitorId,
      userName: params.userName,
      email: params.email,
      sessionId: params.sessionId || null,
      loginAt: now,
      sessionDurationSeconds: 0,
      loginStatus: params.loginStatus,
      authProvider: params.authProvider,
      ipAddress: ip,
      userAgent: ua,
      failureReason: params.failureReason || null,
      createdAt: now,
      updatedAt: now,
    });

    // If login succeeded and visitorId exists, upgrade visitor profile to Registered User
    if (params.loginStatus === 'Active' && params.userId) {
      if (cleanVisitorId) {
        await db
          .update(websiteVisitors)
          .set({
            userId: params.userId,
            visitorType: 'Registered User',
            isOnline: true,
            lastVisitAt: now,
            lastHeartbeatAt: now,
            updatedAt: now,
          })
          .where(eq(websiteVisitors.visitorId, cleanVisitorId));
      }
      if (cleanVisitorSessionId) {
        await db
          .update(visitorSessions)
          .set({
            userId: params.userId,
            lastActivityAt: now,
            status: 'Active',
            updatedAt: now,
          })
          .where(eq(visitorSessions.sessionId, cleanVisitorSessionId));
      }
    }
  } catch (err) {
    console.error('Failed to record login history:', err);
  }
}

/**
 * Update login_history and visitor_sessions when a user logs out or their session is revoked.
 */
export async function recordLogoutHistory(params: {
  sessionId?: string | null;
  visitorSessionId?: string | null;
  visitorId?: string | null;
  status: 'Logged Out' | 'Expired' | 'Revoked';
  reason: string;
}): Promise<void> {
  try {
    const now = new Date();
    if (params.sessionId) {
      const rows = await db
        .select()
        .from(loginHistory)
        .where(and(eq(loginHistory.sessionId, params.sessionId), eq(loginHistory.loginStatus, 'Active')))
        .orderBy(desc(loginHistory.loginAt))
        .limit(1);

      if (rows.length > 0) {
        const lh = rows[0];
        const duration = Math.max(1, Math.round((now.getTime() - new Date(lh.loginAt).getTime()) / 1000));
        await db
          .update(loginHistory)
          .set({
            loginStatus: params.status,
            logoutAt: now,
            sessionDurationSeconds: duration,
            updatedAt: now,
          })
          .where(eq(loginHistory.id, lh.id));
      }
    }

    const cleanVisitorSessionId = sanitizeVisitorId(params.visitorSessionId);
    if (cleanVisitorSessionId) {
      const vsRows = await db
        .select()
        .from(visitorSessions)
        .where(eq(visitorSessions.sessionId, cleanVisitorSessionId))
        .limit(1);

      if (vsRows.length > 0 && vsRows[0].status === 'Active') {
        const vs = vsRows[0];
        const duration = Math.max(1, Math.round((now.getTime() - new Date(vs.startedAt).getTime()) / 1000));
        await db
          .update(visitorSessions)
          .set({
            status: params.status,
            endReason: params.reason,
            endedAt: now,
            lastActivityAt: now,
            durationSeconds: duration,
            updatedAt: now,
          })
          .where(eq(visitorSessions.id, vs.id));

        // Close open page visit rows for this session
        const openPages = await db
          .select({ id: pageVisitLogs.id, visitedAt: pageVisitLogs.visitedAt })
          .from(pageVisitLogs)
          .where(and(eq(pageVisitLogs.sessionId, cleanVisitorSessionId), sql`${pageVisitLogs.exitedAt} IS NULL`))
          .limit(10);

        for (const pv of openPages) {
          const spent = Math.max(1, Math.round((now.getTime() - new Date(pv.visitedAt).getTime()) / 1000));
          await db
            .update(pageVisitLogs)
            .set({ exitedAt: now, timeSpentSeconds: Math.min(spent, 3600) })
            .where(eq(pageVisitLogs.id, pv.id));
        }

        const otherActive = await db
          .select({ id: visitorSessions.id })
          .from(visitorSessions)
          .where(
            and(
              eq(visitorSessions.visitorId, vs.visitorId),
              eq(visitorSessions.status, 'Active'),
              ne(visitorSessions.id, vs.id)
            )
          )
          .limit(1);

        if (otherActive.length === 0) {
          await db
            .update(websiteVisitors)
            .set({ isOnline: false, updatedAt: now })
            .where(eq(websiteVisitors.visitorId, vs.visitorId));
        }
      }
    }
  } catch (err) {
    console.error('Failed to record logout history:', err);
  }
}

/**
 * Helper to log real business activity safely with metadata sanitization.
 */
export async function trackCrmAction(params: {
  userId?: number | null;
  sessionId?: string | null;
  visitorId?: string | null;
  eventType: string;
  moduleName: string;
  pagePath: string;
  actionName: string;
  recordType?: string | null;
  recordId?: string | number | null;
  result?: 'Success' | 'Denied' | 'Failed';
  metadata?: any;
}): Promise<void> {
  if (!params.userId) return;
  try {
    const cleanMeta = params.metadata ? JSON.stringify(sanitizeMetadata(params.metadata)) : null;
    await db.insert(userActivityLogs).values({
      userId: params.userId,
      visitorId: sanitizeVisitorId(params.visitorId),
      sessionId: params.sessionId || null,
      eventType: params.eventType,
      moduleName: params.moduleName,
      pagePath: params.pagePath.slice(0, 200),
      actionName: params.actionName.slice(0, 300),
      recordType: params.recordType || null,
      recordId: params.recordId !== undefined && params.recordId !== null ? String(params.recordId) : null,
      result: params.result || 'Success',
      metadata: cleanMeta,
    });
  } catch (err) {
    console.error('Failed to track CRM action:', err);
  }
}
