import express, { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  users,
  websiteVisitors,
  visitorSessions,
  pageVisitLogs,
  loginHistory,
  userActivityLogs,
  userSessions,
} from '../db/schema.ts';
import { eq, and, desc, sql, gte, lte, or, ilike, inArray } from 'drizzle-orm';
import { requireAuth, requireRole, AuthRequest } from '../middleware/auth.ts';
import {
  expireStaleSessions,
  parseCookieHeader,
  resolveOptionalUserId,
  sanitizeReferral,
  sanitizeVisitorId,
  upsertVisitorAndSession,
} from './tracking.ts';

export const analyticsRouter = express.Router();

// Zod validation schemas for incoming tracking payloads
const visitSchema = z.object({
  visitorId: z.string().max(80).optional().nullable(),
  sessionId: z.string().max(80).optional().nullable(),
  landingPage: z.string().max(200).optional().nullable(),
  referrer: z.string().max(500).optional().nullable(),
});

const pageViewSchema = z.object({
  visitorId: z.string().max(80).optional().nullable(),
  sessionId: z.string().max(80).optional().nullable(),
  pageName: z.string().min(1).max(120),
  pageUrl: z.string().min(1).max(200),
  referrerUrl: z.string().max(300).optional().nullable(),
});

const pageLeaveSchema = z.object({
  visitorId: z.string().max(80).optional().nullable(),
  sessionId: z.string().max(80).optional().nullable(),
  pageViewId: z.number().int().positive().optional().nullable(),
  timeSpentSeconds: z.number().int().min(0).max(86400).optional().nullable(),
});

const heartbeatSchema = z.object({
  visitorId: z.string().max(80).optional().nullable(),
  sessionId: z.string().max(80).optional().nullable(),
  activeSeconds: z.number().int().min(0).max(120).optional().default(0),
  pageViewId: z.number().int().positive().optional().nullable(),
});

function setTrackingCookies(req: Request, res: Response, visitorId: string, sessionId: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const flags = isHttps ? 'Path=/; HttpOnly; SameSite=None; Secure; Partitioned' : 'Path=/; HttpOnly; SameSite=Lax';
  res.setHeader('Set-Cookie', [
    `crm_vid=${encodeURIComponent(visitorId)}; Max-Age=31536000; ${flags}`,
    `crm_vsid=${encodeURIComponent(sessionId)}; Max-Age=86400; ${flags}`,
  ]);
}

function getIdsFromRequest(req: Request, body: any): { visitorId: string | null; sessionId: string | null } {
  const cookies = parseCookieHeader(req.headers.cookie);
  const visitorId =
    sanitizeVisitorId(body?.visitorId) ||
    sanitizeVisitorId(req.headers['x-visitor-id'] as string) ||
    sanitizeVisitorId(cookies.crm_vid);
  const sessionId =
    sanitizeVisitorId(body?.sessionId) ||
    sanitizeVisitorId(req.headers['x-visitor-session-id'] as string) ||
    sanitizeVisitorId(cookies.crm_vsid);
  return { visitorId, sessionId };
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

// Background sweep every 60s so closed tabs automatically go offline
const expiryTimer = setInterval(() => {
  expireStaleSessions(true).catch(() => {});
}, 60_000);
if (typeof expiryTimer.unref === 'function') {
  expiryTimer.unref();
}

// ====================================================================
// PUBLIC / AUTH-OPTIONAL TRACKING ENDPOINTS (Guest + Registered Users)
// ====================================================================

analyticsRouter.post('/tracking/visit', async (req: Request, res: Response) => {
  try {
    const parsed = visitSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid visit payload' });
    }

    await expireStaleSessions();
    const { visitorId: reqVid, sessionId: reqSid } = getIdsFromRequest(req, parsed.data);
    const userId = await resolveOptionalUserId(req);

    const result = await upsertVisitorAndSession({
      visitorId: reqVid,
      sessionId: reqSid,
      userId,
      landingPage: parsed.data.landingPage || '/',
      referrer: parsed.data.referrer || (req.headers.referer as string) || null,
      req,
    });

    setTrackingCookies(req, res, result.visitorId, result.sessionId);
    res.json(result);
  } catch (err: any) {
    console.error('Tracking visit error:', err);
    res.status(500).json({ error: 'Failed to record visit' });
  }
});

analyticsRouter.post('/tracking/page-view', async (req: Request, res: Response) => {
  try {
    const parsed = pageViewSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid page view payload' });
    }

    await expireStaleSessions();
    const { visitorId: reqVid, sessionId: reqSid } = getIdsFromRequest(req, parsed.data);
    const userId = await resolveOptionalUserId(req);

    // Ensure valid visitor & session rows exist before inserting FK page visit
    const { visitorId, sessionId } = await upsertVisitorAndSession({
      visitorId: reqVid,
      sessionId: reqSid,
      userId,
      landingPage: parsed.data.pageUrl,
      referrer: parsed.data.referrerUrl || null,
      req,
    });

    const now = new Date();
    const pageUrl = parsed.data.pageUrl.slice(0, 200);
    const pageName = parsed.data.pageName.slice(0, 120);

    // Deduplicate rapid repeated page-view events (e.g., StrictMode double-mount or quick re-click)
    const latestRows = await db
      .select()
      .from(pageVisitLogs)
      .where(eq(pageVisitLogs.sessionId, sessionId))
      .orderBy(desc(pageVisitLogs.visitedAt))
      .limit(1);

    if (latestRows.length > 0) {
      const prev = latestRows[0];
      const elapsedMs = now.getTime() - new Date(prev.visitedAt).getTime();
      if (prev.pageUrl === pageUrl && elapsedMs < 3000) {
        setTrackingCookies(req, res, visitorId, sessionId);
        return res.json({
          visitorId,
          sessionId,
          pageViewId: prev.id,
          deduplicated: true,
        });
      }

      // Close previous page visit with real elapsed duration
      if (!prev.exitedAt) {
        const spent = Math.max(1, Math.min(Math.round(elapsedMs / 1000), 3600));
        await db
          .update(pageVisitLogs)
          .set({ exitedAt: now, timeSpentSeconds: spent })
          .where(eq(pageVisitLogs.id, prev.id));
      }
    }

    const cleanRef = sanitizeReferral(parsed.data.referrerUrl, req.headers.host as string);

    const [created] = await db
      .insert(pageVisitLogs)
      .values({
        visitorId,
        sessionId,
        userId,
        pageName,
        pageUrl,
        visitedAt: now,
        timeSpentSeconds: 0,
        referrerUrl: cleanRef,
        createdAt: now,
      })
      .returning({ id: pageVisitLogs.id });

    await db
      .update(visitorSessions)
      .set({
        pageViewsCount: sql`${visitorSessions.pageViewsCount} + 1`,
        lastActivityAt: now,
        ...(userId ? { userId } : {}),
        updatedAt: now,
      })
      .where(eq(visitorSessions.sessionId, sessionId));

    setTrackingCookies(req, res, visitorId, sessionId);
    res.json({
      visitorId,
      sessionId,
      pageViewId: created.id,
      deduplicated: false,
    });
  } catch (err: any) {
    console.error('Tracking page-view error:', err);
    res.status(500).json({ error: 'Failed to record page view' });
  }
});

analyticsRouter.post('/tracking/page-leave', async (req: Request, res: Response) => {
  try {
    const parsed = pageLeaveSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid page leave payload' });
    }

    const { sessionId } = getIdsFromRequest(req, parsed.data);
    const now = new Date();

    if (parsed.data.pageViewId) {
      const [pv] = await db
        .select()
        .from(pageVisitLogs)
        .where(eq(pageVisitLogs.id, parsed.data.pageViewId))
        .limit(1);

      if (pv && (!sessionId || pv.sessionId === sessionId)) {
        const computed = Math.max(0, Math.round((now.getTime() - new Date(pv.visitedAt).getTime()) / 1000));
        const spent = Math.min(Math.max(computed, parsed.data.timeSpentSeconds || 0), 7200);
        await db
          .update(pageVisitLogs)
          .set({ exitedAt: now, timeSpentSeconds: spent })
          .where(eq(pageVisitLogs.id, pv.id));
      }
    }

    if (sessionId) {
      const [vs] = await db
        .select()
        .from(visitorSessions)
        .where(eq(visitorSessions.sessionId, sessionId))
        .limit(1);
      if (vs && vs.status === 'Active') {
        const duration = Math.max(vs.durationSeconds, Math.round((now.getTime() - new Date(vs.startedAt).getTime()) / 1000));
        await db
          .update(visitorSessions)
          .set({ lastActivityAt: now, durationSeconds: duration, updatedAt: now })
          .where(eq(visitorSessions.id, vs.id));
      }
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to update page duration' });
  }
});

analyticsRouter.post('/tracking/heartbeat', async (req: Request, res: Response) => {
  try {
    const parsed = heartbeatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid heartbeat payload' });
    }

    await expireStaleSessions();
    const { visitorId, sessionId } = getIdsFromRequest(req, parsed.data);
    if (!visitorId || !sessionId) {
      return res.json({ status: 'no-session' });
    }

    const userId = await resolveOptionalUserId(req);
    const now = new Date();

    const [vs] = await db
      .select()
      .from(visitorSessions)
      .where(and(eq(visitorSessions.sessionId, sessionId), eq(visitorSessions.visitorId, visitorId)))
      .limit(1);

    if (!vs) {
      return res.json({ status: 'missing' });
    }

    const duration = Math.max(vs.durationSeconds, Math.round((now.getTime() - new Date(vs.startedAt).getTime()) / 1000));
    const addedActive = Math.min(Math.max(parsed.data.activeSeconds || 0, 0), 60);

    await db
      .update(visitorSessions)
      .set({
        status: 'Active',
        endedAt: null,
        lastActivityAt: now,
        durationSeconds: duration,
        activeSeconds: vs.activeSeconds + addedActive,
        ...(userId ? { userId } : {}),
        updatedAt: now,
      })
      .where(eq(visitorSessions.id, vs.id));

    await db
      .update(websiteVisitors)
      .set({
        isOnline: true,
        lastHeartbeatAt: now,
        lastVisitAt: now,
        ...(userId ? { userId, visitorType: 'Registered User' } : {}),
        updatedAt: now,
      })
      .where(eq(websiteVisitors.visitorId, visitorId));

    // Keep current open page visit duration ticking up accurately
    if (parsed.data.pageViewId) {
      const [pv] = await db
        .select({ id: pageVisitLogs.id, visitedAt: pageVisitLogs.visitedAt, sessionId: pageVisitLogs.sessionId })
        .from(pageVisitLogs)
        .where(eq(pageVisitLogs.id, parsed.data.pageViewId))
        .limit(1);
      if (pv && pv.sessionId === sessionId) {
        const spent = Math.max(1, Math.min(Math.round((now.getTime() - new Date(pv.visitedAt).getTime()) / 1000), 7200));
        await db
          .update(pageVisitLogs)
          .set({ timeSpentSeconds: spent })
          .where(eq(pageVisitLogs.id, pv.id));
      }
    }

    res.json({ status: 'Active', durationSeconds: duration });
  } catch (err: any) {
    console.error('Tracking heartbeat error:', err);
    res.status(500).json({ error: 'Heartbeat failed' });
  }
});

// Authenticated user can view ONLY their own activity log
analyticsRouter.get('/tracking/my-activity', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const uid = req.user!.id;
    const [logs, logins] = await Promise.all([
      db
        .select()
        .from(userActivityLogs)
        .where(eq(userActivityLogs.userId, uid))
        .orderBy(desc(userActivityLogs.eventTimestamp))
        .limit(50),
      db
        .select()
        .from(loginHistory)
        .where(eq(loginHistory.userId, uid))
        .orderBy(desc(loginHistory.loginAt))
        .limit(20),
    ]);
    res.json({ activities: logs, loginHistory: logins });
  } catch {
    res.status(500).json({ error: 'Failed to load your activity history' });
  }
});

// ====================================================================
// ADMIN-ONLY VISITOR ANALYTICS & MANAGEMENT ENDPOINTS
// ====================================================================

analyticsRouter.get('/analytics/overview', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    await expireStaleSessions(true);

    const range = String(req.query.range || '30d');
    const startDateStr = req.query.startDate ? String(req.query.startDate) : null;
    const endDateStr = req.query.endDate ? String(req.query.endDate) : null;

    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];

    let startFilter: Date | null = null;
    let endFilter: Date | null = null;

    if (startDateStr) {
      const d = new Date(`${startDateStr}T00:00:00.000Z`);
      if (!isNaN(d.getTime())) startFilter = d;
    } else if (range === '7d') {
      startFilter = new Date(now.getTime() - 7 * 86400_000);
    } else if (range === '30d') {
      startFilter = new Date(now.getTime() - 30 * 86400_000);
    } else if (range === '90d') {
      startFilter = new Date(now.getTime() - 90 * 86400_000);
    }

    if (endDateStr) {
      const d = new Date(`${endDateStr}T23:59:59.999Z`);
      if (!isNaN(d.getTime())) endFilter = d;
    }

    const sessionConds = [];
    if (startFilter) sessionConds.push(gte(visitorSessions.startedAt, startFilter));
    if (endFilter) sessionConds.push(lte(visitorSessions.startedAt, endFilter));
    const sessionWhere = sessionConds.length ? and(...sessionConds) : undefined;

    const pageConds = [];
    if (startFilter) pageConds.push(gte(pageVisitLogs.visitedAt, startFilter));
    if (endFilter) pageConds.push(lte(pageVisitLogs.visitedAt, endFilter));
    const pageWhere = pageConds.length ? and(...pageConds) : undefined;

    // 1. Core Summary KPIs (real DB records)
    const [visitorTotals] = await db
      .select({
        totalVisitors: sql<number>`count(*)::int`,
        registeredVisitors: sql<number>`count(*) filter (where ${websiteVisitors.visitorType} = 'Registered User')::int`,
        guestVisitors: sql<number>`count(*) filter (where ${websiteVisitors.visitorType} = 'Guest')::int`,
        onlineVisitors: sql<number>`count(*) filter (where ${websiteVisitors.isOnline} = true)::int`,
      })
      .from(websiteVisitors);

    const [registeredUsersCount] = await db.select({ count: sql<number>`count(*)::int` }).from(users);

    const [onlineUsersNow] = await db
      .select({ count: sql<number>`count(distinct ${userSessions.userId})::int` })
      .from(userSessions)
      .where(eq(userSessions.sessionStatus, 'Active'));

    const [activeUsersToday] = await db
      .select({ count: sql<number>`count(distinct ${visitorSessions.userId})::int` })
      .from(visitorSessions)
      .where(and(sql`${visitorSessions.userId} IS NOT NULL`, sql`DATE(${visitorSessions.lastActivityAt}) = ${todayStr}::date`));

    const [sessionStats] = await db
      .select({
        totalSessions: sql<number>`count(*)::int`,
        avgDurationSec: sql<number>`coalesce(avg(${visitorSessions.durationSeconds}), 0)::float`,
        activeSessionsNow: sql<number>`count(*) filter (where ${visitorSessions.status} = 'Active')::int`,
      })
      .from(visitorSessions)
      .where(sessionWhere);

    const [pageStats] = await db
      .select({
        totalPageViews: sql<number>`count(*)::int`,
        avgTimeOnPageSec: sql<number>`coalesce(avg(${pageVisitLogs.timeSpentSeconds}), 0)::float`,
      })
      .from(pageVisitLogs)
      .where(pageWhere);

    const [loginStats] = await db
      .select({
        totalLogins: sql<number>`count(*) filter (where ${loginHistory.loginStatus} != 'Failed')::int`,
        failedLogins: sql<number>`count(*) filter (where ${loginHistory.loginStatus} = 'Failed')::int`,
      })
      .from(loginHistory);

    // 2. Most Visited Pages
    const mostVisitedPages = await db
      .select({
        pageName: pageVisitLogs.pageName,
        pageUrl: pageVisitLogs.pageUrl,
        views: sql<number>`count(*)::int`,
        uniqueVisitors: sql<number>`count(distinct ${pageVisitLogs.visitorId})::int`,
        avgTimeSpentSeconds: sql<number>`round(coalesce(avg(${pageVisitLogs.timeSpentSeconds}), 0))::int`,
      })
      .from(pageVisitLogs)
      .where(pageWhere)
      .groupBy(pageVisitLogs.pageName, pageVisitLogs.pageUrl)
      .orderBy(sql`count(*) desc`)
      .limit(10);

    // 3. Daily, Weekly, Monthly Traffic
    const dailyRows = await db.execute(sql`
      SELECT
        to_char(date_trunc('day', started_at), 'YYYY-MM-DD') AS bucket,
        count(distinct visitor_id)::int AS visitors,
        count(*)::int AS sessions,
        coalesce(sum(page_views_count), 0)::int AS page_views
      FROM visitor_sessions
      WHERE started_at >= NOW() - INTERVAL '30 days'
      GROUP BY 1
      ORDER BY 1 ASC
    `);

    const weeklyRows = await db.execute(sql`
      SELECT
        to_char(date_trunc('week', started_at), 'YYYY-MM-DD') AS bucket,
        count(distinct visitor_id)::int AS visitors,
        count(*)::int AS sessions,
        coalesce(sum(page_views_count), 0)::int AS page_views
      FROM visitor_sessions
      WHERE started_at >= NOW() - INTERVAL '12 weeks'
      GROUP BY 1
      ORDER BY 1 ASC
    `);

    const monthlyRows = await db.execute(sql`
      SELECT
        to_char(date_trunc('month', started_at), 'YYYY-MM') AS bucket,
        count(distinct visitor_id)::int AS visitors,
        count(*)::int AS sessions,
        coalesce(sum(page_views_count), 0)::int AS page_views
      FROM visitor_sessions
      WHERE started_at >= NOW() - INTERVAL '12 months'
      GROUP BY 1
      ORDER BY 1 ASC
    `);

    // 4. Device, Browser, OS, Referral Breakdowns
    const deviceBreakdown = await db
      .select({
        name: websiteVisitors.deviceType,
        value: sql<number>`count(*)::int`,
      })
      .from(websiteVisitors)
      .groupBy(websiteVisitors.deviceType)
      .orderBy(sql`count(*) desc`);

    const browserBreakdown = await db
      .select({
        name: websiteVisitors.browserName,
        value: sql<number>`count(*)::int`,
      })
      .from(websiteVisitors)
      .groupBy(websiteVisitors.browserName)
      .orderBy(sql`count(*) desc`)
      .limit(8);

    const osBreakdown = await db
      .select({
        name: websiteVisitors.operatingSystem,
        value: sql<number>`count(*)::int`,
      })
      .from(websiteVisitors)
      .groupBy(websiteVisitors.operatingSystem)
      .orderBy(sql`count(*) desc`)
      .limit(8);

    const referralBreakdown = await db
      .select({
        name: websiteVisitors.referralSource,
        value: sql<number>`count(*)::int`,
      })
      .from(websiteVisitors)
      .groupBy(websiteVisitors.referralSource)
      .orderBy(sql`count(*) desc`)
      .limit(8);

    // 5. Currently Online Visitors & Users
    const onlineList = await db
      .select({
        visitorId: websiteVisitors.visitorId,
        visitorType: websiteVisitors.visitorType,
        userId: websiteVisitors.userId,
        userName: users.name,
        email: users.email,
        role: users.role,
        deviceType: websiteVisitors.deviceType,
        browserName: websiteVisitors.browserName,
        operatingSystem: websiteVisitors.operatingSystem,
        lastHeartbeatAt: websiteVisitors.lastHeartbeatAt,
        lastSessionId: websiteVisitors.lastSessionId,
      })
      .from(websiteVisitors)
      .leftJoin(users, eq(websiteVisitors.userId, users.id))
      .where(eq(websiteVisitors.isOnline, true))
      .orderBy(desc(websiteVisitors.lastHeartbeatAt))
      .limit(20);

    // 6. Recent Activity feed (non-heartbeat)
    const recentActivities = await db
      .select({
        id: userActivityLogs.id,
        eventType: userActivityLogs.eventType,
        moduleName: userActivityLogs.moduleName,
        actionName: userActivityLogs.actionName,
        recordType: userActivityLogs.recordType,
        recordId: userActivityLogs.recordId,
        result: userActivityLogs.result,
        eventTimestamp: userActivityLogs.eventTimestamp,
        userName: users.name,
        userRole: users.role,
      })
      .from(userActivityLogs)
      .leftJoin(users, eq(userActivityLogs.userId, users.id))
      .orderBy(desc(userActivityLogs.eventTimestamp))
      .limit(12);

    res.json({
      kpis: {
        totalVisitors: visitorTotals?.totalVisitors || 0,
        registeredVisitors: visitorTotals?.registeredVisitors || 0,
        totalRegisteredUsers: registeredUsersCount?.count || 0,
        guestVisitors: visitorTotals?.guestVisitors || 0,
        onlineVisitors: visitorTotals?.onlineVisitors || 0,
        onlineUsers: onlineUsersNow?.count || 0,
        activeUsersToday: activeUsersToday?.count || 0,
        totalSessions: sessionStats?.totalSessions || 0,
        activeSessionsNow: sessionStats?.activeSessionsNow || 0,
        avgSessionDurationSeconds: Math.round(sessionStats?.avgDurationSec || 0),
        totalPageViews: pageStats?.totalPageViews || 0,
        avgTimeOnPageSeconds: Math.round(pageStats?.avgTimeOnPageSec || 0),
        totalLogins: loginStats?.totalLogins || 0,
        failedLogins: loginStats?.failedLogins || 0,
      },
      mostVisitedPages,
      dailyTraffic: dailyRows.rows.map((r: any) => ({
        label: r.bucket,
        visitors: Number(r.visitors || 0),
        sessions: Number(r.sessions || 0),
        pageViews: Number(r.page_views || 0),
      })),
      weeklyTraffic: weeklyRows.rows.map((r: any) => ({
        label: r.bucket,
        visitors: Number(r.visitors || 0),
        sessions: Number(r.sessions || 0),
        pageViews: Number(r.page_views || 0),
      })),
      monthlyTraffic: monthlyRows.rows.map((r: any) => ({
        label: r.bucket,
        visitors: Number(r.visitors || 0),
        sessions: Number(r.sessions || 0),
        pageViews: Number(r.page_views || 0),
      })),
      deviceBreakdown,
      browserBreakdown,
      osBreakdown,
      referralBreakdown: referralBreakdown.map((r) => ({ name: r.name || 'Direct', value: r.value })),
      onlineList,
      recentActivities,
    });
  } catch (err: any) {
    console.error('Analytics overview error:', err);
    res.status(500).json({ error: 'Failed to load analytics overview' });
  }
});

// Visitor Management Table
analyticsRouter.get('/analytics/visitors', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    await expireStaleSessions();

    const search = String(req.query.search || '').trim();
    const type = String(req.query.type || 'all');
    const status = String(req.query.status || 'all');
    const startDate = req.query.startDate ? String(req.query.startDate) : '';
    const endDate = req.query.endDate ? String(req.query.endDate) : '';

    const conditions = [];
    if (type === 'Guest' || type === 'Registered User') {
      conditions.push(eq(websiteVisitors.visitorType, type));
    }
    if (status === 'online') {
      conditions.push(eq(websiteVisitors.isOnline, true));
    } else if (status === 'offline') {
      conditions.push(eq(websiteVisitors.isOnline, false));
    }
    if (startDate) {
      conditions.push(gte(websiteVisitors.lastVisitAt, new Date(`${startDate}T00:00:00.000Z`)));
    }
    if (endDate) {
      conditions.push(lte(websiteVisitors.lastVisitAt, new Date(`${endDate}T23:59:59.999Z`)));
    }
    if (search) {
      const q = `%${search}%`;
      conditions.push(
        or(
          ilike(websiteVisitors.visitorId, q),
          ilike(users.name, q),
          ilike(users.email, q),
          ilike(websiteVisitors.browserName, q),
          ilike(websiteVisitors.deviceType, q),
          ilike(websiteVisitors.operatingSystem, q)
        )
      );
    }

    const rows = await db
      .select({
        id: websiteVisitors.id,
        visitorId: websiteVisitors.visitorId,
        userId: websiteVisitors.userId,
        userName: users.name,
        email: users.email,
        userRole: users.role,
        visitorType: websiteVisitors.visitorType,
        firstVisitAt: websiteVisitors.firstVisitAt,
        lastVisitAt: websiteVisitors.lastVisitAt,
        totalVisits: websiteVisitors.totalVisits,
        browserName: websiteVisitors.browserName,
        operatingSystem: websiteVisitors.operatingSystem,
        deviceType: websiteVisitors.deviceType,
        lastSessionId: websiteVisitors.lastSessionId,
        referralSource: websiteVisitors.referralSource,
        isOnline: websiteVisitors.isOnline,
        lastHeartbeatAt: websiteVisitors.lastHeartbeatAt,
      })
      .from(websiteVisitors)
      .leftJoin(users, eq(websiteVisitors.userId, users.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(websiteVisitors.isOnline), desc(websiteVisitors.lastVisitAt))
      .limit(200);

    const visitorIds = rows.map((r) => r.visitorId);
    const sessionStatsMap: Record<string, { sessions: number; pageViews: number; totalDuration: number }> = {};

    if (visitorIds.length > 0) {
      const stats = await db
        .select({
          visitorId: visitorSessions.visitorId,
          sessions: sql<number>`count(*)::int`,
          pageViews: sql<number>`coalesce(sum(${visitorSessions.pageViewsCount}), 0)::int`,
          totalDuration: sql<number>`coalesce(sum(${visitorSessions.durationSeconds}), 0)::int`,
        })
        .from(visitorSessions)
        .where(inArray(visitorSessions.visitorId, visitorIds))
        .groupBy(visitorSessions.visitorId);

      for (const s of stats) {
        sessionStatsMap[s.visitorId] = {
          sessions: s.sessions,
          pageViews: s.pageViews,
          totalDuration: s.totalDuration,
        };
      }
    }

    res.json(
      rows.map((r) => ({
        ...r,
        totalSessions: sessionStatsMap[r.visitorId]?.sessions || 0,
        totalPageViews: sessionStatsMap[r.visitorId]?.pageViews || 0,
        totalDurationSeconds: sessionStatsMap[r.visitorId]?.totalDuration || 0,
      }))
    );
  } catch (err: any) {
    console.error('Analytics visitors error:', err);
    res.status(500).json({ error: 'Failed to load visitors' });
  }
});

// Single Visitor Detail (Sessions, Login History, Page Visits, Activities)
analyticsRouter.get('/analytics/visitors/:visitorId', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    await expireStaleSessions();
    const visitorId = sanitizeVisitorId(req.params.visitorId);
    if (!visitorId) {
      return res.status(400).json({ error: 'Invalid visitor ID' });
    }

    const [visitor] = await db
      .select({
        id: websiteVisitors.id,
        visitorId: websiteVisitors.visitorId,
        userId: websiteVisitors.userId,
        userName: users.name,
        email: users.email,
        userRole: users.role,
        visitorType: websiteVisitors.visitorType,
        firstVisitAt: websiteVisitors.firstVisitAt,
        lastVisitAt: websiteVisitors.lastVisitAt,
        totalVisits: websiteVisitors.totalVisits,
        browserName: websiteVisitors.browserName,
        operatingSystem: websiteVisitors.operatingSystem,
        deviceType: websiteVisitors.deviceType,
        lastSessionId: websiteVisitors.lastSessionId,
        referralSource: websiteVisitors.referralSource,
        isOnline: websiteVisitors.isOnline,
        lastHeartbeatAt: websiteVisitors.lastHeartbeatAt,
      })
      .from(websiteVisitors)
      .leftJoin(users, eq(websiteVisitors.userId, users.id))
      .where(eq(websiteVisitors.visitorId, visitorId))
      .limit(1);

    if (!visitor) {
      return res.status(404).json({ error: 'Visitor not found' });
    }

    const [sessions, pageViews, logins, activities] = await Promise.all([
      db
        .select()
        .from(visitorSessions)
        .where(eq(visitorSessions.visitorId, visitorId))
        .orderBy(desc(visitorSessions.startedAt))
        .limit(50),
      db
        .select()
        .from(pageVisitLogs)
        .where(eq(pageVisitLogs.visitorId, visitorId))
        .orderBy(desc(pageVisitLogs.visitedAt))
        .limit(100),
      visitor.userId
        ? db
            .select()
            .from(loginHistory)
            .where(or(eq(loginHistory.visitorId, visitorId), eq(loginHistory.userId, visitor.userId)))
            .orderBy(desc(loginHistory.loginAt))
            .limit(50)
        : db
            .select()
            .from(loginHistory)
            .where(eq(loginHistory.visitorId, visitorId))
            .orderBy(desc(loginHistory.loginAt))
            .limit(50),
      visitor.userId
        ? db
            .select()
            .from(userActivityLogs)
            .where(or(eq(userActivityLogs.visitorId, visitorId), eq(userActivityLogs.userId, visitor.userId)))
            .orderBy(desc(userActivityLogs.eventTimestamp))
            .limit(100)
        : db
            .select()
            .from(userActivityLogs)
            .where(eq(userActivityLogs.visitorId, visitorId))
            .orderBy(desc(userActivityLogs.eventTimestamp))
            .limit(50),
    ]);

    res.json({ visitor, sessions, pageViews, loginHistory: logins, activities });
  } catch (err: any) {
    console.error('Visitor detail error:', err);
    res.status(500).json({ error: 'Failed to load visitor details' });
  }
});

// Login History Table
analyticsRouter.get('/analytics/login-history', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    await expireStaleSessions();

    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'all');
    const startDate = req.query.startDate ? String(req.query.startDate) : '';
    const endDate = req.query.endDate ? String(req.query.endDate) : '';

    const conditions = [];
    if (status && status !== 'all') {
      conditions.push(eq(loginHistory.loginStatus, status));
    }
    if (startDate) {
      conditions.push(gte(loginHistory.loginAt, new Date(`${startDate}T00:00:00.000Z`)));
    }
    if (endDate) {
      conditions.push(lte(loginHistory.loginAt, new Date(`${endDate}T23:59:59.999Z`)));
    }
    if (search) {
      const q = `%${search}%`;
      conditions.push(
        or(
          ilike(loginHistory.userName, q),
          ilike(loginHistory.email, q),
          ilike(loginHistory.ipAddress, q)
        )
      );
    }

    const rows = await db
      .select()
      .from(loginHistory)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(loginHistory.loginAt))
      .limit(200);

    res.json(rows);
  } catch (err: any) {
    console.error('Login history error:', err);
    res.status(500).json({ error: 'Failed to load login history' });
  }
});

// Page Views Log Table
analyticsRouter.get('/analytics/page-views', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    const search = String(req.query.search || '').trim();
    const startDate = req.query.startDate ? String(req.query.startDate) : '';
    const endDate = req.query.endDate ? String(req.query.endDate) : '';

    const conditions = [];
    if (startDate) {
      conditions.push(gte(pageVisitLogs.visitedAt, new Date(`${startDate}T00:00:00.000Z`)));
    }
    if (endDate) {
      conditions.push(lte(pageVisitLogs.visitedAt, new Date(`${endDate}T23:59:59.999Z`)));
    }
    if (search) {
      const q = `%${search}%`;
      conditions.push(
        or(
          ilike(pageVisitLogs.pageName, q),
          ilike(pageVisitLogs.pageUrl, q),
          ilike(pageVisitLogs.visitorId, q),
          ilike(users.name, q),
          ilike(users.email, q)
        )
      );
    }

    const rows = await db
      .select({
        id: pageVisitLogs.id,
        visitorId: pageVisitLogs.visitorId,
        sessionId: pageVisitLogs.sessionId,
        userId: pageVisitLogs.userId,
        userName: users.name,
        email: users.email,
        pageName: pageVisitLogs.pageName,
        pageUrl: pageVisitLogs.pageUrl,
        visitedAt: pageVisitLogs.visitedAt,
        exitedAt: pageVisitLogs.exitedAt,
        timeSpentSeconds: pageVisitLogs.timeSpentSeconds,
        referrerUrl: pageVisitLogs.referrerUrl,
      })
      .from(pageVisitLogs)
      .leftJoin(users, eq(pageVisitLogs.userId, users.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(pageVisitLogs.visitedAt))
      .limit(200);

    res.json(rows);
  } catch (err: any) {
    console.error('Page views error:', err);
    res.status(500).json({ error: 'Failed to load page visits' });
  }
});

// User Activity Logs Table
analyticsRouter.get('/analytics/activities', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    const search = String(req.query.search || '').trim();
    const eventType = String(req.query.eventType || 'all');
    const moduleName = String(req.query.module || 'all');
    const startDate = req.query.startDate ? String(req.query.startDate) : '';
    const endDate = req.query.endDate ? String(req.query.endDate) : '';

    const conditions = [];
    if (eventType !== 'all') conditions.push(eq(userActivityLogs.eventType, eventType));
    if (moduleName !== 'all') conditions.push(eq(userActivityLogs.moduleName, moduleName));
    if (startDate) {
      conditions.push(gte(userActivityLogs.eventTimestamp, new Date(`${startDate}T00:00:00.000Z`)));
    }
    if (endDate) {
      conditions.push(lte(userActivityLogs.eventTimestamp, new Date(`${endDate}T23:59:59.999Z`)));
    }
    if (search) {
      const q = `%${search}%`;
      conditions.push(
        or(
          ilike(userActivityLogs.actionName, q),
          ilike(userActivityLogs.moduleName, q),
          ilike(userActivityLogs.recordId, q),
          ilike(users.name, q),
          ilike(users.email, q)
        )
      );
    }

    const rows = await db
      .select({
        id: userActivityLogs.id,
        userId: userActivityLogs.userId,
        visitorId: userActivityLogs.visitorId,
        sessionId: userActivityLogs.sessionId,
        eventType: userActivityLogs.eventType,
        moduleName: userActivityLogs.moduleName,
        pagePath: userActivityLogs.pagePath,
        actionName: userActivityLogs.actionName,
        recordType: userActivityLogs.recordType,
        recordId: userActivityLogs.recordId,
        eventTimestamp: userActivityLogs.eventTimestamp,
        result: userActivityLogs.result,
        metadata: userActivityLogs.metadata,
        userName: users.name,
        email: users.email,
        userRole: users.role,
      })
      .from(userActivityLogs)
      .leftJoin(users, eq(userActivityLogs.userId, users.id))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(userActivityLogs.eventTimestamp))
      .limit(250);

    res.json(rows);
  } catch (err: any) {
    console.error('Activities error:', err);
    res.status(500).json({ error: 'Failed to load user activities' });
  }
});

// Admin CSV Export for Visitor Analytics
analyticsRouter.get('/analytics/export', requireAuth, requireRole(['admin']), async (req: AuthRequest, res: Response) => {
  try {
    const type = String(req.query.type || 'visitors');

    if (type === 'login-history') {
      const rows = await db.select().from(loginHistory).orderBy(desc(loginHistory.loginAt)).limit(500);
      const headers = ['User Name', 'Email', 'Status', 'Provider', 'Login Time', 'Logout Time', 'Duration (s)', 'IP Address'];
      const lines = rows.map((r) => [
        escapeCsvCell(r.userName),
        escapeCsvCell(r.email),
        escapeCsvCell(r.loginStatus),
        escapeCsvCell(r.authProvider),
        escapeCsvCell(r.loginAt?.toISOString() || ''),
        escapeCsvCell(r.logoutAt?.toISOString() || ''),
        r.sessionDurationSeconds,
        escapeCsvCell(r.ipAddress || ''),
      ].join(','));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="login_history.csv"');
      return res.send([headers.join(','), ...lines].join('\n'));
    }

    if (type === 'page-views') {
      const rows = await db
        .select({
          pageName: pageVisitLogs.pageName,
          pageUrl: pageVisitLogs.pageUrl,
          visitorId: pageVisitLogs.visitorId,
          userName: users.name,
          visitedAt: pageVisitLogs.visitedAt,
          timeSpentSeconds: pageVisitLogs.timeSpentSeconds,
        })
        .from(pageVisitLogs)
        .leftJoin(users, eq(pageVisitLogs.userId, users.id))
        .orderBy(desc(pageVisitLogs.visitedAt))
        .limit(500);
      const headers = ['Page Name', 'Page URL', 'Visitor ID', 'User Name', 'Visited At', 'Time Spent (s)'];
      const lines = rows.map((r) => [
        escapeCsvCell(r.pageName),
        escapeCsvCell(r.pageUrl),
        escapeCsvCell(r.visitorId),
        escapeCsvCell(r.userName || 'Guest'),
        escapeCsvCell(r.visitedAt?.toISOString() || ''),
        r.timeSpentSeconds,
      ].join(','));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="page_visits.csv"');
      return res.send([headers.join(','), ...lines].join('\n'));
    }

    if (type === 'activities') {
      const rows = await db
        .select({
          timestamp: userActivityLogs.eventTimestamp,
          userName: users.name,
          eventType: userActivityLogs.eventType,
          moduleName: userActivityLogs.moduleName,
          actionName: userActivityLogs.actionName,
          recordId: userActivityLogs.recordId,
          result: userActivityLogs.result,
        })
        .from(userActivityLogs)
        .leftJoin(users, eq(userActivityLogs.userId, users.id))
        .orderBy(desc(userActivityLogs.eventTimestamp))
        .limit(500);
      const headers = ['Timestamp', 'User', 'Event Type', 'Module', 'Action', 'Record ID', 'Result'];
      const lines = rows.map((r) => [
        escapeCsvCell(r.timestamp?.toISOString() || ''),
        escapeCsvCell(r.userName || ''),
        escapeCsvCell(r.eventType),
        escapeCsvCell(r.moduleName),
        escapeCsvCell(r.actionName),
        escapeCsvCell(r.recordId || ''),
        escapeCsvCell(r.result),
      ].join(','));
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="user_activities.csv"');
      return res.send([headers.join(','), ...lines].join('\n'));
    }

    const rows = await db
      .select({
        visitorId: websiteVisitors.visitorId,
        userName: users.name,
        email: users.email,
        visitorType: websiteVisitors.visitorType,
        deviceType: websiteVisitors.deviceType,
        browserName: websiteVisitors.browserName,
        operatingSystem: websiteVisitors.operatingSystem,
        firstVisitAt: websiteVisitors.firstVisitAt,
        lastVisitAt: websiteVisitors.lastVisitAt,
        totalVisits: websiteVisitors.totalVisits,
        isOnline: websiteVisitors.isOnline,
      })
      .from(websiteVisitors)
      .leftJoin(users, eq(websiteVisitors.userId, users.id))
      .orderBy(desc(websiteVisitors.lastVisitAt))
      .limit(500);

    const headers = ['Visitor ID', 'Visitor Name', 'Email', 'Visitor Type', 'Device', 'Browser', 'OS', 'First Visit', 'Last Visit', 'Total Visits', 'Status'];
    const lines = rows.map((r) => [
      escapeCsvCell(r.visitorId),
      escapeCsvCell(r.userName || 'Guest Visitor'),
      escapeCsvCell(r.email || ''),
      escapeCsvCell(r.visitorType),
      escapeCsvCell(r.deviceType),
      escapeCsvCell(r.browserName),
      escapeCsvCell(r.operatingSystem),
      escapeCsvCell(r.firstVisitAt?.toISOString() || ''),
      escapeCsvCell(r.lastVisitAt?.toISOString() || ''),
      r.totalVisits,
      escapeCsvCell(r.isOnline ? 'Online' : 'Offline'),
    ].join(','));

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="website_visitors.csv"');
    res.send([headers.join(','), ...lines].join('\n'));
  } catch (err: any) {
    console.error('Analytics export error:', err);
    res.status(500).json({ error: 'Failed to export analytics CSV' });
  }
});
