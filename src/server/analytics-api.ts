import express, { Request, Response } from 'express';
import { z } from 'zod';
import { cleanDoc, escapeRegex, getNextSequence } from '../db/index.ts';
import {
  User,
  WebsiteVisitor,
  VisitorSession,
  PageVisitLog,
  LoginHistory,
  UserActivityLog,
  UserSession,
} from '../db/schema.ts';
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
  const flags = isHttps
    ? 'Path=/; HttpOnly; SameSite=None; Secure; Partitioned'
    : 'Path=/; HttpOnly; SameSite=Lax';
  res.setHeader('Set-Cookie', [
    `crm_vid=${encodeURIComponent(visitorId)}; Max-Age=31536000; ${flags}`,
    `crm_vsid=${encodeURIComponent(sessionId)}; Max-Age=86400; ${flags}`,
  ]);
}

function getIdsFromRequest(
  req: Request,
  body: any
): { visitorId: string | null; sessionId: string | null } {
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

async function getUserMapByIds(
  ids: Array<number | null | undefined>
): Promise<Map<number, { name: string; email: string; role: string }>> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id): id is number => typeof id === 'number' && Number.isFinite(id)))
  );
  const map = new Map<number, { name: string; email: string; role: string }>();
  if (uniqueIds.length === 0) return map;

  const docs = await User.find({ id: { $in: uniqueIds } })
    .select({ id: 1, name: 1, email: 1, role: 1, _id: 0 })
    .lean();
  for (const u of docs) {
    map.set(u.id, { name: u.name, email: u.email, role: u.role });
  }
  return map;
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

    // Deduplicate rapid repeated page-view events
    const prev = await PageVisitLog.findOne({ sessionId }).sort({ visitedAt: -1 }).lean();

    if (prev) {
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

      if (!prev.exitedAt) {
        const spent = Math.max(1, Math.min(Math.round(elapsedMs / 1000), 3600));
        await PageVisitLog.updateOne(
          { id: prev.id },
          { $set: { exitedAt: now, timeSpentSeconds: spent } }
        );
      }
    }

    const cleanRef = sanitizeReferral(parsed.data.referrerUrl, req.headers.host as string);
    const newId = await getNextSequence('page_visit_logs');
    await PageVisitLog.create({
      id: newId,
      visitorId,
      sessionId,
      userId,
      pageName,
      pageUrl,
      visitedAt: now,
      timeSpentSeconds: 0,
      referrerUrl: cleanRef,
    });

    await VisitorSession.updateOne(
      { sessionId },
      {
        $inc: { pageViewsCount: 1 },
        $set: {
          lastActivityAt: now,
          ...(userId ? { userId } : {}),
          updatedAt: now,
        },
      }
    );

    setTrackingCookies(req, res, visitorId, sessionId);
    res.json({
      visitorId,
      sessionId,
      pageViewId: newId,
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
      const pv = await PageVisitLog.findOne({ id: parsed.data.pageViewId }).lean();
      if (pv && (!sessionId || pv.sessionId === sessionId)) {
        const computed = Math.max(
          0,
          Math.round((now.getTime() - new Date(pv.visitedAt).getTime()) / 1000)
        );
        const spent = Math.min(Math.max(computed, parsed.data.timeSpentSeconds || 0), 7200);
        await PageVisitLog.updateOne(
          { id: pv.id },
          { $set: { exitedAt: now, timeSpentSeconds: spent } }
        );
      }
    }

    if (sessionId) {
      const vs = await VisitorSession.findOne({ sessionId }).lean();
      if (vs && vs.status === 'Active') {
        const duration = Math.max(
          vs.durationSeconds,
          Math.round((now.getTime() - new Date(vs.startedAt).getTime()) / 1000)
        );
        await VisitorSession.updateOne(
          { id: vs.id },
          { $set: { lastActivityAt: now, durationSeconds: duration, updatedAt: now } }
        );
      }
    }

    res.json({ success: true });
  } catch {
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

    const vs = await VisitorSession.findOne({ sessionId, visitorId }).lean();
    if (!vs) {
      return res.json({ status: 'missing' });
    }

    const duration = Math.max(
      vs.durationSeconds,
      Math.round((now.getTime() - new Date(vs.startedAt).getTime()) / 1000)
    );
    const addedActive = Math.min(Math.max(parsed.data.activeSeconds || 0, 0), 60);

    await VisitorSession.updateOne(
      { id: vs.id },
      {
        $set: {
          status: 'Active',
          endedAt: null,
          lastActivityAt: now,
          durationSeconds: duration,
          activeSeconds: vs.activeSeconds + addedActive,
          ...(userId ? { userId } : {}),
          updatedAt: now,
        },
      }
    );

    await WebsiteVisitor.updateOne(
      { visitorId },
      {
        $set: {
          isOnline: true,
          lastHeartbeatAt: now,
          lastVisitAt: now,
          ...(userId ? { userId, visitorType: 'Registered User' } : {}),
          updatedAt: now,
        },
      }
    );

    if (parsed.data.pageViewId) {
      const pv = await PageVisitLog.findOne({ id: parsed.data.pageViewId })
        .select({ id: 1, visitedAt: 1, sessionId: 1 })
        .lean();
      if (pv && pv.sessionId === sessionId) {
        const spent = Math.max(
          1,
          Math.min(Math.round((now.getTime() - new Date(pv.visitedAt).getTime()) / 1000), 7200)
        );
        await PageVisitLog.updateOne({ id: pv.id }, { $set: { timeSpentSeconds: spent } });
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
      UserActivityLog.find({ userId: uid }).sort({ eventTimestamp: -1 }).limit(50).lean(),
      LoginHistory.find({ userId: uid }).sort({ loginAt: -1 }).limit(20).lean(),
    ]);
    res.json({
      activities: logs.map((l) => cleanDoc(l)),
      loginHistory: logins.map((l) => cleanDoc(l)),
    });
  } catch {
    res.status(500).json({ error: 'Failed to load your activity history' });
  }
});

// ====================================================================
// ADMIN-ONLY VISITOR ANALYTICS & MANAGEMENT ENDPOINTS
// ====================================================================

analyticsRouter.get(
  '/analytics/overview',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      await expireStaleSessions(true);

      const range = String(req.query.range || '30d');
      const startDateStr = req.query.startDate ? String(req.query.startDate) : null;
      const endDateStr = req.query.endDate ? String(req.query.endDate) : null;

      const now = new Date();
      const todayStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
      );
      const todayEnd = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
      );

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

      const sessionMatch: Record<string, any> = {};
      if (startFilter || endFilter) {
        sessionMatch.startedAt = {};
        if (startFilter) sessionMatch.startedAt.$gte = startFilter;
        if (endFilter) sessionMatch.startedAt.$lte = endFilter;
      }

      const pageMatch: Record<string, any> = {};
      if (startFilter || endFilter) {
        pageMatch.visitedAt = {};
        if (startFilter) pageMatch.visitedAt.$gte = startFilter;
        if (endFilter) pageMatch.visitedAt.$lte = endFilter;
      }

      const [
        totalVisitors,
        registeredVisitors,
        guestVisitors,
        onlineVisitors,
        totalRegisteredUsers,
        onlineUserIds,
        activeTodayUserIds,
        sessionAgg,
        pageAgg,
        totalLogins,
        failedLogins,
        mostVisitedPagesRaw,
        dailyRaw,
        weeklyRaw,
        monthlyRaw,
        deviceBreakdown,
        browserBreakdown,
        osBreakdown,
        referralBreakdown,
        onlineVisitorsDocs,
        recentActivityDocs,
      ] = await Promise.all([
        WebsiteVisitor.countDocuments({}),
        WebsiteVisitor.countDocuments({ visitorType: 'Registered User' }),
        WebsiteVisitor.countDocuments({ visitorType: 'Guest' }),
        WebsiteVisitor.countDocuments({ isOnline: true }),
        User.countDocuments({}),
        UserSession.distinct('userId', { sessionStatus: 'Active' }),
        VisitorSession.distinct('userId', {
          userId: { $ne: null },
          lastActivityAt: { $gte: todayStart, $lte: todayEnd },
        }),
        VisitorSession.aggregate([
          { $match: sessionMatch },
          {
            $group: {
              _id: null,
              totalSessions: { $sum: 1 },
              avgDurationSec: { $avg: '$durationSeconds' },
              activeSessionsNow: {
                $sum: { $cond: [{ $eq: ['$status', 'Active'] }, 1, 0] },
              },
            },
          },
        ]),
        PageVisitLog.aggregate([
          { $match: pageMatch },
          {
            $group: {
              _id: null,
              totalPageViews: { $sum: 1 },
              avgTimeOnPageSec: { $avg: '$timeSpentSeconds' },
            },
          },
        ]),
        LoginHistory.countDocuments({ loginStatus: { $ne: 'Failed' } }),
        LoginHistory.countDocuments({ loginStatus: 'Failed' }),
        PageVisitLog.aggregate([
          { $match: pageMatch },
          {
            $group: {
              _id: { pageName: '$pageName', pageUrl: '$pageUrl' },
              views: { $sum: 1 },
              uniqueVisitorsSet: { $addToSet: '$visitorId' },
              avgTimeSpentSeconds: { $avg: '$timeSpentSeconds' },
            },
          },
          {
            $project: {
              _id: 0,
              pageName: '$_id.pageName',
              pageUrl: '$_id.pageUrl',
              views: 1,
              uniqueVisitors: { $size: '$uniqueVisitorsSet' },
              avgTimeSpentSeconds: { $round: [{ $ifNull: ['$avgTimeSpentSeconds', 0] }, 0] },
            },
          },
          { $sort: { views: -1 } },
          { $limit: 10 },
        ]),
        VisitorSession.aggregate([
          { $match: { startedAt: { $gte: new Date(now.getTime() - 30 * 86400_000) } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$startedAt' } },
              visitorsSet: { $addToSet: '$visitorId' },
              sessions: { $sum: 1 },
              pageViews: { $sum: '$pageViewsCount' },
            },
          },
          {
            $project: {
              _id: 0,
              label: '$_id',
              visitors: { $size: '$visitorsSet' },
              sessions: 1,
              pageViews: 1,
            },
          },
          { $sort: { label: 1 } },
        ]),
        VisitorSession.aggregate([
          { $match: { startedAt: { $gte: new Date(now.getTime() - 84 * 86400_000) } } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: '%Y-%m-%d',
                  date: { $dateTrunc: { date: '$startedAt', unit: 'week' } },
                },
              },
              visitorsSet: { $addToSet: '$visitorId' },
              sessions: { $sum: 1 },
              pageViews: { $sum: '$pageViewsCount' },
            },
          },
          {
            $project: {
              _id: 0,
              label: '$_id',
              visitors: { $size: '$visitorsSet' },
              sessions: 1,
              pageViews: 1,
            },
          },
          { $sort: { label: 1 } },
        ]),
        VisitorSession.aggregate([
          { $match: { startedAt: { $gte: new Date(now.getTime() - 365 * 86400_000) } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m', date: '$startedAt' } },
              visitorsSet: { $addToSet: '$visitorId' },
              sessions: { $sum: 1 },
              pageViews: { $sum: '$pageViewsCount' },
            },
          },
          {
            $project: {
              _id: 0,
              label: '$_id',
              visitors: { $size: '$visitorsSet' },
              sessions: 1,
              pageViews: 1,
            },
          },
          { $sort: { label: 1 } },
        ]),
        WebsiteVisitor.aggregate([
          { $group: { _id: '$deviceType', value: { $sum: 1 } } },
          { $project: { _id: 0, name: { $ifNull: ['$_id', 'Desktop'] }, value: 1 } },
          { $sort: { value: -1 } },
        ]),
        WebsiteVisitor.aggregate([
          { $group: { _id: '$browserName', value: { $sum: 1 } } },
          { $project: { _id: 0, name: { $ifNull: ['$_id', 'Unknown'] }, value: 1 } },
          { $sort: { value: -1 } },
          { $limit: 8 },
        ]),
        WebsiteVisitor.aggregate([
          { $group: { _id: '$operatingSystem', value: { $sum: 1 } } },
          { $project: { _id: 0, name: { $ifNull: ['$_id', 'Unknown'] }, value: 1 } },
          { $sort: { value: -1 } },
          { $limit: 8 },
        ]),
        WebsiteVisitor.aggregate([
          { $group: { _id: '$referralSource', value: { $sum: 1 } } },
          { $project: { _id: 0, name: { $ifNull: ['$_id', 'Direct'] }, value: 1 } },
          { $sort: { value: -1 } },
          { $limit: 8 },
        ]),
        WebsiteVisitor.find({ isOnline: true }).sort({ lastHeartbeatAt: -1 }).limit(20).lean(),
        UserActivityLog.find({}).sort({ eventTimestamp: -1 }).limit(12).lean(),
      ]);

      const userMap = await getUserMapByIds([
        ...onlineVisitorsDocs.map((v) => v.userId),
        ...recentActivityDocs.map((a) => a.userId),
      ]);

      const sessionStats = sessionAgg[0] || {
        totalSessions: 0,
        avgDurationSec: 0,
        activeSessionsNow: 0,
      };
      const pageStats = pageAgg[0] || { totalPageViews: 0, avgTimeOnPageSec: 0 };

      res.json({
        kpis: {
          totalVisitors,
          registeredVisitors,
          totalRegisteredUsers,
          guestVisitors,
          onlineVisitors,
          onlineUsers: onlineUserIds.length,
          activeUsersToday: activeTodayUserIds.length,
          totalSessions: sessionStats.totalSessions || 0,
          activeSessionsNow: sessionStats.activeSessionsNow || 0,
          avgSessionDurationSeconds: Math.round(sessionStats.avgDurationSec || 0),
          totalPageViews: pageStats.totalPageViews || 0,
          avgTimeOnPageSeconds: Math.round(pageStats.avgTimeOnPageSec || 0),
          totalLogins,
          failedLogins,
        },
        mostVisitedPages: mostVisitedPagesRaw,
        dailyTraffic: dailyRaw,
        weeklyTraffic: weeklyRaw,
        monthlyTraffic: monthlyRaw,
        deviceBreakdown,
        browserBreakdown,
        osBreakdown,
        referralBreakdown,
        onlineList: onlineVisitorsDocs.map((v) => {
          const u = v.userId ? userMap.get(v.userId) : undefined;
          return {
            visitorId: v.visitorId,
            visitorType: v.visitorType,
            userId: v.userId,
            userName: u?.name || null,
            email: u?.email || null,
            role: u?.role || null,
            deviceType: v.deviceType,
            browserName: v.browserName,
            operatingSystem: v.operatingSystem,
            lastHeartbeatAt: v.lastHeartbeatAt,
            lastSessionId: v.lastSessionId,
          };
        }),
        recentActivities: recentActivityDocs.map((a) => {
          const u = a.userId ? userMap.get(a.userId) : undefined;
          return {
            id: a.id,
            eventType: a.eventType,
            moduleName: a.moduleName,
            actionName: a.actionName,
            recordType: a.recordType,
            recordId: a.recordId,
            result: a.result,
            eventTimestamp: a.eventTimestamp,
            userName: u?.name || null,
            userRole: u?.role || null,
          };
        }),
      });
    } catch (err: any) {
      console.error('Analytics overview error:', err);
      res.status(500).json({ error: 'Failed to load analytics overview' });
    }
  }
);

// Visitor Management Table
analyticsRouter.get(
  '/analytics/visitors',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      await expireStaleSessions();

      const search = String(req.query.search || '').trim();
      const type = String(req.query.type || 'all');
      const status = String(req.query.status || 'all');
      const startDate = req.query.startDate ? String(req.query.startDate) : '';
      const endDate = req.query.endDate ? String(req.query.endDate) : '';

      const filter: Record<string, any> = {};
      if (type === 'Guest' || type === 'Registered User') {
        filter.visitorType = type;
      }
      if (status === 'online') {
        filter.isOnline = true;
      } else if (status === 'offline') {
        filter.isOnline = false;
      }
      if (startDate || endDate) {
        filter.lastVisitAt = {};
        if (startDate) filter.lastVisitAt.$gte = new Date(`${startDate}T00:00:00.000Z`);
        if (endDate) filter.lastVisitAt.$lte = new Date(`${endDate}T23:59:59.999Z`);
      }

      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        const matchedUsers = await User.find({
          $or: [{ name: regex }, { email: regex }],
        })
          .select({ id: 1, _id: 0 })
          .lean();
        const matchedUserIds = matchedUsers.map((u) => u.id);

        filter.$or = [
          { visitorId: regex },
          { browserName: regex },
          { deviceType: regex },
          { operatingSystem: regex },
          ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
        ];
      }

      const rows = await WebsiteVisitor.find(filter)
        .sort({ isOnline: -1, lastVisitAt: -1 })
        .limit(200)
        .lean();

      const userMap = await getUserMapByIds(rows.map((r) => r.userId));
      const visitorIds = rows.map((r) => r.visitorId);
      const sessionStatsMap: Record<
        string,
        { sessions: number; pageViews: number; totalDuration: number }
      > = {};

      if (visitorIds.length > 0) {
        const stats = await VisitorSession.aggregate([
          { $match: { visitorId: { $in: visitorIds } } },
          {
            $group: {
              _id: '$visitorId',
              sessions: { $sum: 1 },
              pageViews: { $sum: '$pageViewsCount' },
              totalDuration: { $sum: '$durationSeconds' },
            },
          },
        ]);

        for (const s of stats) {
          sessionStatsMap[s._id] = {
            sessions: s.sessions,
            pageViews: s.pageViews,
            totalDuration: s.totalDuration,
          };
        }
      }

      res.json(
        rows.map((r) => {
          const u = r.userId ? userMap.get(r.userId) : undefined;
          return {
            id: r.id,
            visitorId: r.visitorId,
            userId: r.userId,
            userName: u?.name || null,
            email: u?.email || null,
            userRole: u?.role || null,
            visitorType: r.visitorType,
            firstVisitAt: r.firstVisitAt,
            lastVisitAt: r.lastVisitAt,
            totalVisits: r.totalVisits,
            browserName: r.browserName,
            operatingSystem: r.operatingSystem,
            deviceType: r.deviceType,
            lastSessionId: r.lastSessionId,
            referralSource: r.referralSource,
            isOnline: r.isOnline,
            lastHeartbeatAt: r.lastHeartbeatAt,
            totalSessions: sessionStatsMap[r.visitorId]?.sessions || 0,
            totalPageViews: sessionStatsMap[r.visitorId]?.pageViews || 0,
            totalDurationSeconds: sessionStatsMap[r.visitorId]?.totalDuration || 0,
          };
        })
      );
    } catch (err: any) {
      console.error('Analytics visitors error:', err);
      res.status(500).json({ error: 'Failed to load visitors' });
    }
  }
);

// Single Visitor Detail
analyticsRouter.get(
  '/analytics/visitors/:visitorId',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      await expireStaleSessions();
      const visitorId = sanitizeVisitorId(req.params.visitorId);
      if (!visitorId) {
        return res.status(400).json({ error: 'Invalid visitor ID' });
      }

      const v = await WebsiteVisitor.findOne({ visitorId }).lean();
      if (!v) {
        return res.status(404).json({ error: 'Visitor not found' });
      }

      const userMap = await getUserMapByIds([v.userId]);
      const u = v.userId ? userMap.get(v.userId) : undefined;

      const [sessions, pageViews, logins, activities] = await Promise.all([
        VisitorSession.find({ visitorId }).sort({ startedAt: -1 }).limit(50).lean(),
        PageVisitLog.find({ visitorId }).sort({ visitedAt: -1 }).limit(100).lean(),
        LoginHistory.find(
          v.userId ? { $or: [{ visitorId }, { userId: v.userId }] } : { visitorId }
        )
          .sort({ loginAt: -1 })
          .limit(50)
          .lean(),
        UserActivityLog.find(
          v.userId ? { $or: [{ visitorId }, { userId: v.userId }] } : { visitorId }
        )
          .sort({ eventTimestamp: -1 })
          .limit(v.userId ? 100 : 50)
          .lean(),
      ]);

      res.json({
        visitor: {
          id: v.id,
          visitorId: v.visitorId,
          userId: v.userId,
          userName: u?.name || null,
          email: u?.email || null,
          userRole: u?.role || null,
          visitorType: v.visitorType,
          firstVisitAt: v.firstVisitAt,
          lastVisitAt: v.lastVisitAt,
          totalVisits: v.totalVisits,
          browserName: v.browserName,
          operatingSystem: v.operatingSystem,
          deviceType: v.deviceType,
          lastSessionId: v.lastSessionId,
          referralSource: v.referralSource,
          isOnline: v.isOnline,
          lastHeartbeatAt: v.lastHeartbeatAt,
        },
        sessions: sessions.map((s) => cleanDoc(s)),
        pageViews: pageViews.map((p) => cleanDoc(p)),
        loginHistory: logins.map((l) => cleanDoc(l)),
        activities: activities.map((a) => cleanDoc(a)),
      });
    } catch (err: any) {
      console.error('Visitor detail error:', err);
      res.status(500).json({ error: 'Failed to load visitor details' });
    }
  }
);

// Login History Table
analyticsRouter.get(
  '/analytics/login-history',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      await expireStaleSessions();

      const search = String(req.query.search || '').trim();
      const status = String(req.query.status || 'all');
      const startDate = req.query.startDate ? String(req.query.startDate) : '';
      const endDate = req.query.endDate ? String(req.query.endDate) : '';

      const filter: Record<string, any> = {};
      if (status && status !== 'all') {
        filter.loginStatus = status;
      }
      if (startDate || endDate) {
        filter.loginAt = {};
        if (startDate) filter.loginAt.$gte = new Date(`${startDate}T00:00:00.000Z`);
        if (endDate) filter.loginAt.$lte = new Date(`${endDate}T23:59:59.999Z`);
      }
      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        filter.$or = [{ userName: regex }, { email: regex }, { ipAddress: regex }];
      }

      const rows = await LoginHistory.find(filter).sort({ loginAt: -1 }).limit(200).lean();
      res.json(rows.map((r) => cleanDoc(r)));
    } catch (err: any) {
      console.error('Login history error:', err);
      res.status(500).json({ error: 'Failed to load login history' });
    }
  }
);

// Page Views Log Table
analyticsRouter.get(
  '/analytics/page-views',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      const search = String(req.query.search || '').trim();
      const startDate = req.query.startDate ? String(req.query.startDate) : '';
      const endDate = req.query.endDate ? String(req.query.endDate) : '';

      const filter: Record<string, any> = {};
      if (startDate || endDate) {
        filter.visitedAt = {};
        if (startDate) filter.visitedAt.$gte = new Date(`${startDate}T00:00:00.000Z`);
        if (endDate) filter.visitedAt.$lte = new Date(`${endDate}T23:59:59.999Z`);
      }
      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        const matchedUsers = await User.find({ $or: [{ name: regex }, { email: regex }] })
          .select({ id: 1, _id: 0 })
          .lean();
        const matchedUserIds = matchedUsers.map((u) => u.id);

        filter.$or = [
          { pageName: regex },
          { pageUrl: regex },
          { visitorId: regex },
          ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
        ];
      }

      const rows = await PageVisitLog.find(filter).sort({ visitedAt: -1 }).limit(200).lean();
      const userMap = await getUserMapByIds(rows.map((r) => r.userId));

      res.json(
        rows.map((r) => {
          const u = r.userId ? userMap.get(r.userId) : undefined;
          return {
            id: r.id,
            visitorId: r.visitorId,
            sessionId: r.sessionId,
            userId: r.userId,
            userName: u?.name || null,
            email: u?.email || null,
            pageName: r.pageName,
            pageUrl: r.pageUrl,
            visitedAt: r.visitedAt,
            exitedAt: r.exitedAt,
            timeSpentSeconds: r.timeSpentSeconds,
            referrerUrl: r.referrerUrl,
          };
        })
      );
    } catch (err: any) {
      console.error('Page views error:', err);
      res.status(500).json({ error: 'Failed to load page visits' });
    }
  }
);

// User Activity Logs Table
analyticsRouter.get(
  '/analytics/activities',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      const search = String(req.query.search || '').trim();
      const eventType = String(req.query.eventType || 'all');
      const moduleName = String(req.query.module || 'all');
      const startDate = req.query.startDate ? String(req.query.startDate) : '';
      const endDate = req.query.endDate ? String(req.query.endDate) : '';

      const filter: Record<string, any> = {};
      if (eventType !== 'all') filter.eventType = eventType;
      if (moduleName !== 'all') filter.moduleName = moduleName;
      if (startDate || endDate) {
        filter.eventTimestamp = {};
        if (startDate) filter.eventTimestamp.$gte = new Date(`${startDate}T00:00:00.000Z`);
        if (endDate) filter.eventTimestamp.$lte = new Date(`${endDate}T23:59:59.999Z`);
      }
      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        const matchedUsers = await User.find({ $or: [{ name: regex }, { email: regex }] })
          .select({ id: 1, _id: 0 })
          .lean();
        const matchedUserIds = matchedUsers.map((u) => u.id);

        filter.$or = [
          { actionName: regex },
          { moduleName: regex },
          { recordId: regex },
          ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
        ];
      }

      const rows = await UserActivityLog.find(filter)
        .sort({ eventTimestamp: -1 })
        .limit(250)
        .lean();
      const userMap = await getUserMapByIds(rows.map((r) => r.userId));

      res.json(
        rows.map((r) => {
          const u = r.userId ? userMap.get(r.userId) : undefined;
          return {
            id: r.id,
            userId: r.userId,
            visitorId: r.visitorId,
            sessionId: r.sessionId,
            eventType: r.eventType,
            moduleName: r.moduleName,
            pagePath: r.pagePath,
            actionName: r.actionName,
            recordType: r.recordType,
            recordId: r.recordId,
            eventTimestamp: r.eventTimestamp,
            result: r.result,
            metadata: r.metadata,
            userName: u?.name || null,
            email: u?.email || null,
            userRole: u?.role || null,
          };
        })
      );
    } catch (err: any) {
      console.error('Activities error:', err);
      res.status(500).json({ error: 'Failed to load user activities' });
    }
  }
);

// Admin CSV Export for Visitor Analytics
analyticsRouter.get(
  '/analytics/export',
  requireAuth,
  requireRole(['admin', 'owner']),
  async (req: AuthRequest, res: Response) => {
    try {
      const type = String(req.query.type || 'visitors');

      if (type === 'login-history') {
        const rows = await LoginHistory.find({}).sort({ loginAt: -1 }).limit(500).lean();
        const headers = [
          'User Name',
          'Email',
          'Status',
          'Provider',
          'Login Time',
          'Logout Time',
          'Duration (s)',
          'IP Address',
        ];
        const lines = rows.map((r) =>
          [
            escapeCsvCell(r.userName),
            escapeCsvCell(r.email),
            escapeCsvCell(r.loginStatus),
            escapeCsvCell(r.authProvider),
            escapeCsvCell(r.loginAt ? new Date(r.loginAt).toISOString() : ''),
            escapeCsvCell(r.logoutAt ? new Date(r.logoutAt).toISOString() : ''),
            r.sessionDurationSeconds,
            escapeCsvCell(r.ipAddress || ''),
          ].join(',')
        );
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="login_history.csv"');
        return res.send([headers.join(','), ...lines].join('\n'));
      }

      if (type === 'page-views') {
        const rows = await PageVisitLog.find({}).sort({ visitedAt: -1 }).limit(500).lean();
        const userMap = await getUserMapByIds(rows.map((r) => r.userId));
        const headers = [
          'Page Name',
          'Page URL',
          'Visitor ID',
          'User Name',
          'Visited At',
          'Time Spent (s)',
        ];
        const lines = rows.map((r) => {
          const u = r.userId ? userMap.get(r.userId) : undefined;
          return [
            escapeCsvCell(r.pageName),
            escapeCsvCell(r.pageUrl),
            escapeCsvCell(r.visitorId),
            escapeCsvCell(u?.name || 'Guest'),
            escapeCsvCell(r.visitedAt ? new Date(r.visitedAt).toISOString() : ''),
            r.timeSpentSeconds,
          ].join(',');
        });
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="page_visits.csv"');
        return res.send([headers.join(','), ...lines].join('\n'));
      }

      if (type === 'activities') {
        const rows = await UserActivityLog.find({}).sort({ eventTimestamp: -1 }).limit(500).lean();
        const userMap = await getUserMapByIds(rows.map((r) => r.userId));
        const headers = [
          'Timestamp',
          'User',
          'Event Type',
          'Module',
          'Action',
          'Record ID',
          'Result',
        ];
        const lines = rows.map((r) => {
          const u = r.userId ? userMap.get(r.userId) : undefined;
          return [
            escapeCsvCell(r.eventTimestamp ? new Date(r.eventTimestamp).toISOString() : ''),
            escapeCsvCell(u?.name || ''),
            escapeCsvCell(r.eventType),
            escapeCsvCell(r.moduleName),
            escapeCsvCell(r.actionName),
            escapeCsvCell(r.recordId || ''),
            escapeCsvCell(r.result),
          ].join(',');
        });
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="user_activities.csv"');
        return res.send([headers.join(','), ...lines].join('\n'));
      }

      const rows = await WebsiteVisitor.find({}).sort({ lastVisitAt: -1 }).limit(500).lean();
      const userMap = await getUserMapByIds(rows.map((r) => r.userId));
      const headers = [
        'Visitor ID',
        'Visitor Name',
        'Email',
        'Visitor Type',
        'Device',
        'Browser',
        'OS',
        'First Visit',
        'Last Visit',
        'Total Visits',
        'Status',
      ];
      const lines = rows.map((r) => {
        const u = r.userId ? userMap.get(r.userId) : undefined;
        return [
          escapeCsvCell(r.visitorId),
          escapeCsvCell(u?.name || 'Guest Visitor'),
          escapeCsvCell(u?.email || ''),
          escapeCsvCell(r.visitorType),
          escapeCsvCell(r.deviceType),
          escapeCsvCell(r.browserName),
          escapeCsvCell(r.operatingSystem),
          escapeCsvCell(r.firstVisitAt ? new Date(r.firstVisitAt).toISOString() : ''),
          escapeCsvCell(r.lastVisitAt ? new Date(r.lastVisitAt).toISOString() : ''),
          r.totalVisits,
          escapeCsvCell(r.isOnline ? 'Online' : 'Offline'),
        ].join(',');
      });

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="website_visitors.csv"');
      res.send([headers.join(','), ...lines].join('\n'));
    } catch (err: any) {
      console.error('Analytics export error:', err);
      res.status(500).json({ error: 'Failed to export analytics CSV' });
    }
  }
);
