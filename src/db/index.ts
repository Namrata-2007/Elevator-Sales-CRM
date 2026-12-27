import mongoose from 'mongoose';
import { Counter } from './schema.ts';

declare global {
  var _mongooseConn: typeof mongoose | undefined;
  var _mongoosePromise: Promise<typeof mongoose> | undefined;
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function connectDatabase(): Promise<typeof mongoose> {
  if (global._mongooseConn && mongoose.connection.readyState === 1) {
    return global._mongooseConn;
  }

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error(
      'MONGODB_URI environment variable is required to connect to MongoDB Atlas.'
    );
  }

  if (!global._mongoosePromise) {
    mongoose.set('strictQuery', true);
    global._mongoosePromise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 15000,
        maxPoolSize: 10,
      })
      .then((conn) => {
        console.log('Connected to MongoDB Atlas');
        return conn;
      })
      .catch((err) => {
        global._mongoosePromise = undefined;
        throw err;
      });
  }

  global._mongooseConn = await global._mongoosePromise;
  return global._mongooseConn;
}

export async function disconnectDatabase(): Promise<void> {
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
