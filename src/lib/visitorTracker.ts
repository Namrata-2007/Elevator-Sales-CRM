// Lightweight client-side bridge to the database-backed visitor tracking API.
// All visitor profiles, sessions, page views, and analytics live in PostgreSQL.

const VISITOR_ID_KEY = 'crm_visitor_id_hint';
const VISITOR_SESSION_KEY = 'crm_visitor_session_hint';
const TOKEN_KEY = 'elevator_crm_token';

let cachedVisitorId: string | null = null;
let cachedSessionId: string | null = null;
let activePageViewId: number | null = null;
let activePageUrl: string | null = null;
let activePageStartedAt = 0;
let lastInteractionAt = Date.now();
let initPromise: Promise<void> | null = null;
let heartbeatTimer: number | null = null;
let lifecycleBound = false;

function readHint(key: string): string | null {
  try {
    return sessionStorage.getItem(key) || (key === VISITOR_ID_KEY ? localStorage.getItem(key) : null);
  } catch {
    return null;
  }
}

function writeHint(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
    if (key === VISITOR_ID_KEY) {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage restriction
  }
}

export function getVisitorIdHint(): string | null {
  if (!cachedVisitorId) cachedVisitorId = readHint(VISITOR_ID_KEY);
  return cachedVisitorId;
}

export function getVisitorSessionIdHint(): string | null {
  if (!cachedSessionId) cachedSessionId = readHint(VISITOR_SESSION_KEY);
  return cachedSessionId;
}

function getAuthHeader(): Record<string, string> {
  try {
    const token = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function getTrackingHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...getAuthHeader(),
  };
  const vid = getVisitorIdHint();
  const vsid = getVisitorSessionIdHint();
  if (vid) headers['x-visitor-id'] = vid;
  if (vsid) headers['x-visitor-session-id'] = vsid;
  return headers;
}

function bindLifecycleListeners() {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;

  const markActive = () => {
    lastInteractionAt = Date.now();
  };

  window.addEventListener('mousemove', markActive, { passive: true });
  window.addEventListener('keydown', markActive, { passive: true });
  window.addEventListener('click', markActive, { passive: true });
  window.addEventListener('scroll', markActive, { passive: true });

  const sendPageLeaveBeacon = () => {
    if (!activePageViewId && !getVisitorSessionIdHint()) return;
    const elapsedSec = activePageStartedAt
      ? Math.max(1, Math.round((Date.now() - activePageStartedAt) / 1000))
      : 0;
    const payload = JSON.stringify({
      visitorId: getVisitorIdHint(),
      sessionId: getVisitorSessionIdHint(),
      pageViewId: activePageViewId,
      timeSpentSeconds: elapsedSec,
    });
    try {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon('/api/tracking/page-leave', blob);
    } catch {
      // non-blocking fallback
    }
  };

  window.addEventListener('pagehide', sendPageLeaveBeacon);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      sendPageLeaveBeacon();
    } else {
      lastInteractionAt = Date.now();
      sendTrackingHeartbeat();
    }
  });
}

export async function initVisitorTracking(landingPage: string = '/'): Promise<void> {
  if (typeof window === 'undefined') return;
  bindLifecycleListeners();

  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const res = await fetch('/api/tracking/visit', {
        method: 'POST',
        headers: getTrackingHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({
          visitorId: getVisitorIdHint(),
          sessionId: getVisitorSessionIdHint(),
          landingPage,
          referrer: document.referrer || null,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.visitorId) {
          cachedVisitorId = data.visitorId;
          writeHint(VISITOR_ID_KEY, data.visitorId);
        }
        if (data.sessionId) {
          cachedSessionId = data.sessionId;
          writeHint(VISITOR_SESSION_KEY, data.sessionId);
        }
      }
    } catch {
      // tracking should never block app UX
    } finally {
      startTrackingHeartbeat();
    }
  })();

  return initPromise;
}

export async function sendTrackingHeartbeat(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!getVisitorIdHint() || !getVisitorSessionIdHint()) return;
  if (document.visibilityState !== 'visible') return;

  const isRecentlyActive = Date.now() - lastInteractionAt < 60_000;
  try {
    const res = await fetch('/api/tracking/heartbeat', {
      method: 'POST',
      headers: getTrackingHeaders(),
      credentials: 'same-origin',
      body: JSON.stringify({
        visitorId: getVisitorIdHint(),
        sessionId: getVisitorSessionIdHint(),
        activeSeconds: isRecentlyActive ? 30 : 0,
        pageViewId: activePageViewId,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.status === 'missing') {
        initPromise = null;
        cachedSessionId = null;
        await initVisitorTracking(activePageUrl || '/');
      }
    }
  } catch {
    // non-blocking
  }
}

function startTrackingHeartbeat() {
  if (heartbeatTimer !== null || typeof window === 'undefined') return;
  heartbeatTimer = window.setInterval(() => {
    sendTrackingHeartbeat();
  }, 30_000);
}

let lastTrackedUrl = '';
let lastTrackedTime = 0;

export async function recordPageVisit(pageName: string, pageUrl: string): Promise<void> {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  // Deduplicate rapid double renders (React StrictMode / duplicate click)
  if (lastTrackedUrl === pageUrl && now - lastTrackedTime < 2500) {
    return;
  }
  lastTrackedUrl = pageUrl;
  lastTrackedTime = now;

  try {
    await initVisitorTracking(pageUrl);
    const prevUrl = activePageUrl;
    const res = await fetch('/api/tracking/page-view', {
      method: 'POST',
      headers: getTrackingHeaders(),
      credentials: 'same-origin',
      body: JSON.stringify({
        visitorId: getVisitorIdHint(),
        sessionId: getVisitorSessionIdHint(),
        pageName,
        pageUrl,
        referrerUrl: prevUrl || document.referrer || null,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.visitorId) {
        cachedVisitorId = data.visitorId;
        writeHint(VISITOR_ID_KEY, data.visitorId);
      }
      if (data.sessionId) {
        cachedSessionId = data.sessionId;
        writeHint(VISITOR_SESSION_KEY, data.sessionId);
      }
      if (data.pageViewId) {
        activePageViewId = data.pageViewId;
        activePageUrl = pageUrl;
        activePageStartedAt = now;
      }
    }
  } catch {
    // non-blocking
  }
}
