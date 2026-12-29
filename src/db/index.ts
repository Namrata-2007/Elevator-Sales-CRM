import mongoose from 'mongoose';
import { Counter, CompanySettings, User } from './schema.ts';

export type DatabaseStatus =
  | 'connected'
  | 'connecting'
  | 'not_configured'
  | 'ip_whitelist_or_unreachable'
  | 'auth_failed'
  | 'error';

declare global {
  var _mongooseConn: typeof mongoose | undefined;
  var _mongoosePromise: Promise<typeof mongoose> | undefined;
  var _mongooseListenersAttached: boolean | undefined;
  var _mongooseReconnectTimer: ReturnType<typeof setTimeout> | undefined;
  var _mongooseReconnectDelayMs: number | undefined;
  var _mongooseLastErrorKind: DatabaseStatus | undefined;
  var _mongooseLastErrorLogged: string | undefined;
  var _mongooseHasPlaceholderPassword: boolean | undefined;
  var _skywardBrandMigrated: boolean | undefined;
}

const MIN_RECONNECT_DELAY_MS = 15_000;
const MAX_RECONNECT_DELAY_MS = 60_000;

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function encodeComponentPreservingPct(value: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(value));
  } catch {
    return encodeURIComponent(value);
  }
}

/**
 * Normalizes a MongoDB connection URI without ever logging or exposing it.
 * - Strips accidental whitespace or wrapping quotes from secret values.
 * - Safely URL-encodes unencoded special characters inside username/password
 *   (e.g., @, #, $, %, :, /, ?) that otherwise cause Atlas "bad auth" errors.
 */
function normalizeMongoUri(raw: string): { uri: string; hasPlaceholder: boolean } {
  const cleaned = stripWrappingQuotes(raw);
  const schemeMatch = cleaned.match(/^(mongodb(?:\+srv)?:\/\/)(.*)$/i);
  if (!schemeMatch) {
    return { uri: cleaned, hasPlaceholder: false };
  }

  const scheme = schemeMatch[1];
  const rest = schemeMatch[2];

  // Separate host/path/query by finding the first '/' or '?' after the authority segment
  // only after locating the last '@' that precedes the path/query.
  const firstSlash = rest.indexOf('/');
  const firstQuery = rest.indexOf('?');
  let authorityEnd = rest.length;
  if (firstSlash !== -1) authorityEnd = Math.min(authorityEnd, firstSlash);
  if (firstQuery !== -1) authorityEnd = Math.min(authorityEnd, firstQuery);

  // Use the last '@' inside the authority portion so passwords containing '@' still parse.
  // If a password also contained a raw '/', check whether another '@' exists before '?'.
  let atIdx = rest.lastIndexOf('@', authorityEnd - 1);
  if (atIdx === -1 && firstQuery !== -1) {
    const fallbackAt = rest.lastIndexOf('@', firstQuery - 1);
    if (fallbackAt !== -1) {
      atIdx = fallbackAt;
      const nextSlashAfterAt = rest.indexOf('/', atIdx + 1);
      authorityEnd =
        nextSlashAfterAt !== -1 ? Math.min(nextSlashAfterAt, firstQuery) : firstQuery;
    }
  } else if (atIdx === -1) {
    const fallbackAt = rest.lastIndexOf('@');
    if (fallbackAt !== -1) {
      atIdx = fallbackAt;
      const nextSlashAfterAt = rest.indexOf('/', atIdx + 1);
      authorityEnd = nextSlashAfterAt !== -1 ? nextSlashAfterAt : rest.length;
    }
  }

  if (atIdx === -1) {
    return { uri: cleaned, hasPlaceholder: false };
  }

  const userInfo = rest.slice(0, atIdx);
  const hostAndRemainder = rest.slice(atIdx + 1);
  const colonIdx = userInfo.indexOf(':');
  if (colonIdx === -1) {
    const encodedUser = encodeComponentPreservingPct(userInfo);
    return { uri: `${scheme}${encodedUser}@${hostAndRemainder}`, hasPlaceholder: false };
  }

  const rawUser = userInfo.slice(0, colonIdx);
  const rawPass = userInfo.slice(colonIdx + 1);
  const lowerPass = rawPass.toLowerCase();
  const hasPlaceholder =
    lowerPass === '<db_password>' ||
    lowerPass === '<password>' ||
    /^<.+>$/.test(rawPass.trim());

  const encodedUser = encodeComponentPreservingPct(rawUser);
  const encodedPass = encodeComponentPreservingPct(rawPass);

  return {
    uri: `${scheme}${encodedUser}:${encodedPass}@${hostAndRemainder}`,
    hasPlaceholder,
  };
}

function hasMongoUri(): boolean {
  return Boolean(process.env.MONGODB_URI?.trim());
}

function classifyConnectionError(err: unknown): DatabaseStatus {
  const errObj = err && typeof err === 'object' ? (err as Record<string, any>) : null;
  const name = String(errObj?.name ?? '').toLowerCase();
  const message = err instanceof Error ? err.message : String(err ?? '');
  const lower = message.toLowerCase();
  const reason = errObj?.reason ? String(errObj.reason.type ?? '').toLowerCase() : '';

  if (
    lower.includes('authentication failed') ||
    lower.includes('bad auth') ||
    lower.includes('auth failed') ||
    errObj?.code === 18 ||
    errObj?.code === 8000
  ) {
    return 'auth_failed';
  }

  if (
    name.includes('serverselection') ||
    name.includes('network') ||
    name.includes('timeout') ||
    reason.includes('replicasetnoprimary') ||
    lower.includes('whitelist') ||
    lower.includes('could not connect to any servers') ||
    lower.includes('server selection timed out') ||
    lower.includes('ssl alert number 80') ||
    lower.includes('tlsv1 alert internal error') ||
    lower.includes('querysrv') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('network') ||
    lower.includes('ip address')
  ) {
    return 'ip_whitelist_or_unreachable';
  }

  return 'error';
}

function clearReconnectTimer(): void {
  if (global._mongooseReconnectTimer) {
    clearTimeout(global._mongooseReconnectTimer);
    global._mongooseReconnectTimer = undefined;
  }
}

function attachConnectionListeners(): void {
  if (global._mongooseListenersAttached) return;
  global._mongooseListenersAttached = true;

  mongoose.connection.on('connected', () => {
    clearReconnectTimer();
    global._mongooseReconnectDelayMs = MIN_RECONNECT_DELAY_MS;
    global._mongooseLastErrorKind = undefined;
    global._mongooseLastErrorLogged = undefined;
  });

  mongoose.connection.on('disconnected', () => {
    global._mongooseConn = undefined;
    if (
      hasMongoUri() &&
      !global._mongoosePromise &&
      global._mongooseLastErrorKind !== 'auth_failed'
    ) {
      scheduleDatabaseReconnect();
    }
  });

  mongoose.connection.on('error', (err) => {
    const kind = classifyConnectionError(err);
    global._mongooseLastErrorKind = kind;
    // Avoid spamming repeated identical driver errors while disconnected.
    if (global._mongooseLastErrorLogged !== kind) {
      global._mongooseLastErrorLogged = kind;
      console.warn(`MongoDB Atlas connection warning (${kind}): ${getDatabaseUnavailableMessage()}`);
    }
  });
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export function getDatabaseStatus(): DatabaseStatus {
  if (isDatabaseConnected()) return 'connected';
  if (!hasMongoUri()) return 'not_configured';
  if (global._mongoosePromise || mongoose.connection.readyState === 2) {
    return global._mongooseLastErrorKind ?? 'connecting';
  }
  return global._mongooseLastErrorKind ?? 'ip_whitelist_or_unreachable';
}

export function getDatabaseUnavailableMessage(): string {
  const status = getDatabaseStatus();
  switch (status) {
    case 'not_configured':
      return 'Database is not configured. Set MONGODB_URI to your MongoDB Atlas connection string and restart the server.';
    case 'auth_failed':
      if (global._mongooseHasPlaceholderPassword) {
        return 'MongoDB Atlas authentication failed because MONGODB_URI still contains a placeholder password (like <db_password>). Replace it with your real Database Access password (without < or > brackets) in Settings > Secrets and restart the server.';
      }
      return 'MongoDB Atlas authentication failed. In MongoDB Atlas -> Security -> Database Access, verify the username, reset the user password if unsure (and click Update User), ensure the user has "Read and write to any database" permissions, then update MONGODB_URI in Settings > Secrets and restart.';
    case 'ip_whitelist_or_unreachable':
      return 'MongoDB Atlas cluster is unreachable. In MongoDB Atlas go to Security -> Network Access -> IP Access List, allow 0.0.0.0/0 (or your host outbound IP), and confirm your cluster is not paused. The server will retry automatically.';
    case 'connecting':
      return 'Connecting to MongoDB Atlas. Please retry in a moment.';
    default:
      return 'Database is temporarily unavailable. Please verify your MongoDB Atlas cluster status and try again.';
  }
}

export function scheduleDatabaseReconnect(): void {
  const status = getDatabaseStatus();
  if (
    !hasMongoUri() ||
    isDatabaseConnected() ||
    global._mongooseReconnectTimer ||
    status === 'auth_failed' ||
    status === 'not_configured'
  ) {
    return;
  }

  const delay = global._mongooseReconnectDelayMs ?? MIN_RECONNECT_DELAY_MS;
  global._mongooseReconnectDelayMs = Math.min(delay * 2, MAX_RECONNECT_DELAY_MS);

  global._mongooseReconnectTimer = setTimeout(async () => {
    global._mongooseReconnectTimer = undefined;
    if (!hasMongoUri() || isDatabaseConnected()) return;
    try {
      await connectDatabase();
    } catch {
      scheduleDatabaseReconnect();
    }
  }, delay);

  // Do not prevent graceful process shutdown.
  if (typeof global._mongooseReconnectTimer.unref === 'function') {
    global._mongooseReconnectTimer.unref();
  }
}

export async function connectDatabase(): Promise<typeof mongoose> {
  if (global._mongooseConn && mongoose.connection.readyState === 1) {
    return global._mongooseConn;
  }

  const rawUri = process.env.MONGODB_URI?.trim();
  if (!rawUri) {
    global._mongooseLastErrorKind = 'not_configured';
    global._mongooseHasPlaceholderPassword = false;
    throw new Error(
      'MONGODB_URI environment variable is required to connect to MongoDB Atlas.'
    );
  }

  const { uri, hasPlaceholder } = normalizeMongoUri(rawUri);
  global._mongooseHasPlaceholderPassword = hasPlaceholder;

  attachConnectionListeners();

  if (!global._mongoosePromise) {
    mongoose.set('strictQuery', true);
    global._mongoosePromise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 10,
      })
      .then((conn) => {
        clearReconnectTimer();
        global._mongooseReconnectDelayMs = MIN_RECONNECT_DELAY_MS;
        global._mongooseLastErrorKind = undefined;
        global._mongooseLastErrorLogged = undefined;
        global._mongooseHasPlaceholderPassword = false;
        console.log('Connected to MongoDB Atlas');
        if (!global._skywardBrandMigrated) {
          global._skywardBrandMigrated = true;
          migrateLegacyBrandDefaults().catch((err) => {
            console.warn('Legacy brand migration warning:', err?.message || err);
          });
        }
        return conn;
      })
      .catch((err) => {
        global._mongoosePromise = undefined;
        global._mongooseConn = undefined;
        global._mongooseLastErrorKind = classifyConnectionError(err);
        throw err;
      });
  }

  global._mongooseConn = await global._mongoosePromise;
  return global._mongooseConn;
}

export async function disconnectDatabase(): Promise<void> {
  clearReconnectTimer();
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  global._mongooseConn = undefined;
  global._mongoosePromise = undefined;
}

/**
 * Safely migrates exact untouched legacy Apex / Bengaluru placeholder defaults
 * to Skyward Elevators / Pune, Maharashtra without overwriting custom records.
 */
async function migrateLegacyBrandDefaults(): Promise<void> {
  const settings = await CompanySettings.findOne({});
  if (settings) {
    let changed = false;
    if (
      settings.companyName === 'Apex Elevators & Escalators Ltd.' ||
      settings.companyName === 'Apex Vertical Systems Pvt. Ltd.'
    ) {
      settings.companyName = 'Skyward Elevators Pvt. Ltd.';
      changed = true;
    }
    if (settings.address === 'Plot 42, Metro Industrial Estate, Phase II, Bengaluru') {
      settings.address =
        'Unit 402, Skyward Commercial Hub, Baner Road, Baner, Pune - 411045, Maharashtra';
      changed = true;
    }
    if (settings.contactEmail === 'sales@apexelevators.com') {
      settings.contactEmail = 'sales@skywardelevators.in';
      changed = true;
    }
    if (settings.contactPhone === '+91 98201 55678') {
      settings.contactPhone = '+91 20 6720 4500';
      changed = true;
    }
    if (settings.taxId === 'GSTIN: 29AABCA1234F1Z9') {
      settings.taxId = 'GSTIN: 27AABCS1234F1Z5';
      changed = true;
    }
    if (changed) {
      await settings.save();
    }
  }

  await User.updateMany({ region: 'Bengaluru HQ' }, { $set: { region: 'Pune HQ' } });
}

/**
 * Generates sequential numeric IDs for collections so existing REST route params
 * like /api/leads/:id and foreign key references remain numeric and compatible.
 */
export async function getNextSequence(name: string): Promise<number> {
  const counter = await Counter.findByIdAndUpdate(
    name,
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean<{ _id: string; seq: number }>();

  return counter.seq;
}

/**
 * Ensures a counter is at least `minValue` (never moves backwards) so
 * auto-generated IDs/codes recover cleanly from pre-seeded or imported records.
 */
export async function syncSequenceAtLeast(name: string, minValue: number): Promise<void> {
  if (!Number.isFinite(minValue) || minValue <= 0) return;
  await Counter.findByIdAndUpdate(
    name,
    { $max: { seq: Math.floor(minValue) } },
    { upsert: true, setDefaultsOnInsert: true }
  );
}

/**
 * Escapes regex metacharacters from untrusted user input to avoid ReDoS and
 * unintended regex injection inside MongoDB $regex filters.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strictly parses a positive integer route parameter.
 */
export function parseNumericId(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return null;
  }
  const num = Number(raw.trim());
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

/**
 * Removes Mongoose internal metadata (_id, __v) from plain/lean objects.
 */
export function cleanDoc<T = Record<string, any>>(doc: any): T {
  if (!doc) return doc;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  delete plain._id;
  delete plain.__v;
  return plain as T;
}

/**
 * Helper to detect MongoDB duplicate key error (E11000).
 */
export function isDuplicateKeyError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: unknown }).code === 11000
  );
}

export { mongoose };
