import crypto from 'crypto';
import fallbackConfig from '../../firebase-applet-config.json';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour fallback
const MIN_CACHE_TTL_MS = 60 * 1000; // 1 minute minimum
const MAX_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours maximum
const REFRESH_COOLDOWN_MS = 30 * 1000; // Prevent hammering cert endpoint on unknown kids
const MAX_CLOCK_SKEW_SECONDS = 60;

export interface DecodedFirebaseToken {
  uid: string;
  sub: string;
  aud: string;
  iss: string;
  iat: number;
  exp: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  firebase?: {
    identities?: Record<string, unknown>;
    sign_in_provider?: string;
  };
}

interface CertCacheState {
  certs: Record<string, string>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

let certCache: CertCacheState | null = null;
let inFlightCertFetch: Promise<Record<string, string>> | null = null;

export function getFirebaseProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    fallbackConfig.projectId
  );
}

function parseMaxAgeMs(cacheControlHeader: string | null): number {
  if (!cacheControlHeader) return DEFAULT_CACHE_TTL_MS;
  const match = cacheControlHeader.match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_CACHE_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CACHE_TTL_MS;
  return Math.min(Math.max(seconds * 1000, MIN_CACHE_TTL_MS), MAX_CACHE_TTL_MS);
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  if (inFlightCertFetch) return inFlightCertFetch;

  inFlightCertFetch = (async () => {
    const res = await fetch(GOOGLE_CERTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch Google public certificates (HTTP ${res.status})`);
    }

    const certs = (await res.json()) as Record<string, unknown>;
    if (!certs || typeof certs !== 'object' || Object.keys(certs).length === 0) {
      throw new Error('Google public certificates response was empty or invalid');
    }

    const cleanCerts: Record<string, string> = {};
    for (const [kid, pem] of Object.entries(certs)) {
      if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
        cleanCerts[kid] = pem;
      }
    }

    if (Object.keys(cleanCerts).length === 0) {
      throw new Error('No valid x509 PEM certificates returned by Google');
    }

    const nowMs = Date.now();
    const ttlMs = parseMaxAgeMs(res.headers.get('cache-control'));
    certCache = {
      certs: cleanCerts,
      fetchedAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
    };

    return cleanCerts;
  })();

  try {
    return await inFlightCertFetch;
  } finally {
    inFlightCertFetch = null;
  }
}

async function getCertificateForKid(kid: string): Promise<string> {
  const nowMs = Date.now();

  if (certCache && nowMs < certCache.expiresAtMs && certCache.certs[kid]) {
    return certCache.certs[kid];
  }

  // Refresh if cache is missing/expired, or if kid is unknown and cooldown elapsed (key rotation)
  const canForceRefresh = !certCache || nowMs - certCache.fetchedAtMs > REFRESH_COOLDOWN_MS;
  if (!certCache || nowMs >= certCache.expiresAtMs || (!certCache.certs[kid] && canForceRefresh)) {
    const refreshed = await fetchGooglePublicCerts();
    if (refreshed[kid]) {
      return refreshed[kid];
    }
  } else if (certCache.certs[kid]) {
    return certCache.certs[kid];
  }

  throw new Error('Firebase token signing key ID (kid) not found in Google public certificates');
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const raw = Buffer.from(padded, 'base64').toString('utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid JWT JSON segment');
  }
  return parsed as Record<string, unknown>;
}

function decodeBase64UrlBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Verifies a Firebase Auth ID token using Google's official public x509 certificates.
 * Does NOT require a Firebase Service Account JSON private key.
 */
export async function verifyFirebaseIdToken(token: string): Promise<DecodedFirebaseToken> {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing Firebase ID token');
  }

  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT: expected 3 segments');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) {
    throw new Error('Malformed JWT: empty segment');
  }

  const header = decodeBase64UrlJson(headerB64);
  if (header.alg !== 'RS256') {
    throw new Error(`Invalid Firebase token algorithm: ${String(header.alg)}`);
  }

  const kid = header.kid;
  if (typeof kid !== 'string' || !kid.trim()) {
    throw new Error('Missing key ID (kid) in Firebase token header');
  }

  const certificatePem = await getCertificateForKid(kid);

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signature = decodeBase64UrlBuffer(signatureB64);
  const isValidSignature = verifier.verify(certificatePem, signature);
  if (!isValidSignature) {
    throw new Error('Invalid Firebase ID token signature');
  }

  const payload = decodeBase64UrlJson(payloadB64);
  const projectId = getFirebaseProjectId();
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const nowSec = Math.floor(Date.now() / 1000);

  const exp = payload.exp;
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSec) {
    throw new Error('Firebase ID token has expired');
  }

  const iat = payload.iat;
  if (typeof iat !== 'number' || !Number.isFinite(iat) || iat > nowSec + MAX_CLOCK_SKEW_SECONDS) {
    throw new Error('Firebase ID token issued-at (iat) claim is invalid');
  }

  if (payload.auth_time !== undefined) {
    const authTime = payload.auth_time;
    if (
      typeof authTime !== 'number' ||
      !Number.isFinite(authTime) ||
      authTime > nowSec + MAX_CLOCK_SKEW_SECONDS
    ) {
      throw new Error('Firebase ID token auth_time claim is invalid');
    }
  }

  if (payload.aud !== projectId) {
    throw new Error(`Firebase ID token audience mismatch (expected ${projectId})`);
  }

  if (payload.iss !== expectedIssuer) {
    throw new Error(`Firebase ID token issuer mismatch (expected ${expectedIssuer})`);
  }

  const sub = payload.sub;
  if (typeof sub !== 'string' || !sub.trim() || sub.length > 128) {
    throw new Error('Firebase ID token subject (sub) claim is invalid');
  }

  return {
    ...(payload as Omit<DecodedFirebaseToken, 'uid'>),
    uid: sub,
    sub,
    aud: projectId,
    iss: expectedIssuer,
    iat,
    exp,
  };
}

// Compatibility wrapper so any existing adminAuth.verifyIdToken call continues working without service account keys
export const adminAuth = {
  verifyIdToken: verifyFirebaseIdToken,
};
