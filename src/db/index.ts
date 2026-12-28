import mongoose from 'mongoose';
import { Counter } from './schema.ts';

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
}

const MIN_RECONNECT_DELAY_MS = 15_000;
const MAX_RECONNECT_DELAY_MS = 60_000;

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
    if (hasMongoUri() && !global._mongoosePromise) {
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
      return 'MongoDB Atlas authentication failed. Verify the username and password in MONGODB_URI and restart the server.';
    case 'ip_whitelist_or_unreachable':
      return 'MongoDB Atlas cluster is unreachable. In MongoDB Atlas go to Security -> Network Access -> IP Access List, allow 0.0.0.0/0 (or your host outbound IP), and confirm your cluster is not paused. The server will retry automatically.';
    case 'connecting':
      return 'Connecting to MongoDB Atlas. Please retry in a moment.';
    default:
      return 'Database is temporarily unavailable. Please verify your MongoDB Atlas cluster status and try again.';
  }
}

export function scheduleDatabaseReconnect(): void {
  if (!hasMongoUri() || isDatabaseConnected() || global._mongooseReconnectTimer) {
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

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    global._mongooseLastErrorKind = 'not_configured';
    throw new Error(
      'MONGODB_URI environment variable is required to connect to MongoDB Atlas.'
    );
  }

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
        console.log('Connected to MongoDB Atlas');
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
