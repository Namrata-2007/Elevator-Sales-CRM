import nodemailer, { type Transporter } from 'nodemailer';
import { formatIstDateTime } from './dateTime.ts';

export interface MailResult {
  sent: boolean;
  reason?: string;
  messageId?: string;
}

export interface SmtpConfigValues {
  enabled?: boolean;
  host?: string | null;
  port?: number | null;
  secure?: boolean | null;
  user?: string | null;
  pass?: string | null;
  from?: string | null;
}

export interface SmtpStatus {
  enabled: boolean;
  configured: boolean;
  mode: 'smtp_active' | 'disabled' | 'not_configured';
  source: 'env' | 'database' | 'none';
  provider: 'gmail' | 'custom' | 'none';
  host: string | null;
  port: number | null;
  secure: boolean;
  user: string | null;
  hasCredentials: boolean;
  hasPassword: boolean;
  from: string | null;
}

export interface SendMailOptions {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  companyName?: string;
}

type DbSmtpFallbackLoader = () => Promise<SmtpConfigValues | null>;

let dbFallbackLoader: DbSmtpFallbackLoader | null = null;
let cachedDbFallback: { value: SmtpConfigValues | null; expiresAt: number } | null = null;
const DB_CACHE_TTL_MS = 15_000;

export function registerSmtpDbFallbackLoader(loader: DbSmtpFallbackLoader): void {
  dbFallbackLoader = loader;
  cachedDbFallback = null;
}

export function invalidateSmtpConfigCache(): void {
  cachedDbFallback = null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isValidEmailAddress(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function stripQuotes(value: string): string {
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

function getEnvTrimmed(key: string): string {
  const raw = process.env[key];
  return raw ? stripQuotes(raw) : '';
}

/**
 * Strips all whitespace from SMTP passwords so Google App Passwords copied
 * as "xxxx xxxx xxxx xxxx" authenticate properly.
 */
export function normalizeSmtpPassword(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return stripQuotes(raw).replace(/\s+/g, '');
}

export function isEmailEnabled(): boolean {
  const flag = getEnvTrimmed('EMAIL_ENABLED').toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'no') return false;
  return true;
}

interface ResolvedSmtpConfig {
  enabled: boolean;
  source: 'env' | 'database' | 'none';
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  isGmail: boolean;
}

function getEnvSmtpConfig(): {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  hasUserAndPass: boolean;
} {
  const enabled = isEmailEnabled();
  const rawHost = getEnvTrimmed('SMTP_HOST');
  const rawPort = getEnvTrimmed('SMTP_PORT');
  const parsedPort = rawPort ? Number(rawPort) : 587;
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? Math.floor(parsedPort) : 587;
  const secureEnv = getEnvTrimmed('SMTP_SECURE').toLowerCase();
  const secure = secureEnv === 'true' || secureEnv === '1' || port === 465;
  const user = getEnvTrimmed('SMTP_USER');
  const pass = normalizeSmtpPassword(process.env.SMTP_PASS);
  const from = getEnvTrimmed('SMTP_FROM');
  const hasUserAndPass = Boolean(user && pass);
  const host = rawHost || (hasUserAndPass ? 'smtp.gmail.com' : '');

  return { enabled, host, port, secure, user, pass, from, hasUserAndPass };
}

async function loadDbFallback(): Promise<SmtpConfigValues | null> {
  if (!dbFallbackLoader) return null;
  if (cachedDbFallback && Date.now() < cachedDbFallback.expiresAt) {
    return cachedDbFallback.value;
  }
  try {
    const val = await dbFallbackLoader();
    cachedDbFallback = { value: val, expiresAt: Date.now() + DB_CACHE_TTL_MS };
    return val;
  } catch {
    return null;
  }
}

async function resolveSmtpConfig(): Promise<ResolvedSmtpConfig> {
  const envCfg = getEnvSmtpConfig();

  // Environment variables always take precedence when credentials are provided
  if (envCfg.hasUserAndPass) {
    const host = envCfg.host || 'smtp.gmail.com';
    return {
      enabled: envCfg.enabled,
      source: 'env',
      host,
      port: envCfg.port,
      secure: envCfg.secure,
      user: envCfg.user,
      pass: envCfg.pass,
      from: envCfg.from,
      isGmail: host.toLowerCase().includes('gmail.com'),
    };
  }

  // Fallback to CompanySettings stored in MongoDB when env credentials are not set
  const dbCfg = await loadDbFallback();
  if (dbCfg) {
    const user = typeof dbCfg.user === 'string' ? stripQuotes(dbCfg.user) : '';
    const pass = normalizeSmtpPassword(dbCfg.pass);
    const rawHost = typeof dbCfg.host === 'string' ? stripQuotes(dbCfg.host) : '';
    const host = rawHost || (user && pass ? 'smtp.gmail.com' : '');
    const parsedPort = dbCfg.port ? Number(dbCfg.port) : 587;
    const port = Number.isFinite(parsedPort) && parsedPort > 0 ? Math.floor(parsedPort) : 587;
    const secure = dbCfg.secure === true || port === 465;
    const from = typeof dbCfg.from === 'string' ? stripQuotes(dbCfg.from) : '';
    const enabled = dbCfg.enabled !== false;

    if (user && pass) {
      return {
        enabled,
        source: 'database',
        host,
        port,
        secure,
        user,
        pass,
        from,
        isGmail: host.toLowerCase().includes('gmail.com'),
      };
    }

    if (rawHost || user || from) {
      return {
        enabled,
        source: 'database',
        host: rawHost || 'smtp.gmail.com',
        port,
        secure,
        user,
        pass,
        from,
        isGmail: (rawHost || 'smtp.gmail.com').toLowerCase().includes('gmail.com'),
      };
    }
  }

  return {
    enabled: envCfg.enabled,
    source: 'none',
    host: envCfg.host || 'smtp.gmail.com',
    port: envCfg.port,
    secure: envCfg.secure,
    user: envCfg.user,
    pass: envCfg.pass,
    from: envCfg.from,
    isGmail: (envCfg.host || 'smtp.gmail.com').toLowerCase().includes('gmail.com'),
  };
}

function buildStatusFromConfig(cfg: ResolvedSmtpConfig): SmtpStatus {
  const hasCredentials = Boolean(cfg.host && cfg.user && cfg.pass);
  const configured = cfg.enabled && hasCredentials;
  const mode: SmtpStatus['mode'] = !cfg.enabled
    ? 'disabled'
    : hasCredentials
      ? 'smtp_active'
      : 'not_configured';
  const provider: SmtpStatus['provider'] = cfg.host
    ? cfg.isGmail
      ? 'gmail'
      : 'custom'
    : 'none';

  return {
    enabled: cfg.enabled,
    configured,
    mode,
    source: hasCredentials ? cfg.source : 'none',
    provider,
    host: cfg.host || 'smtp.gmail.com',
    port: cfg.port || 587,
    secure: cfg.secure,
    user: cfg.user || null,
    hasCredentials,
    hasPassword: Boolean(cfg.pass),
    from: cfg.from || cfg.user || null,
  };
}

export function isSmtpConfigured(): boolean {
  const envCfg = getEnvSmtpConfig();
  if (envCfg.enabled && envCfg.hasUserAndPass) return true;
  if (cachedDbFallback?.value) {
    const db = cachedDbFallback.value;
    const enabled = db.enabled !== false;
    const user = typeof db.user === 'string' ? stripQuotes(db.user) : '';
    const pass = normalizeSmtpPassword(db.pass);
    return Boolean(enabled && user && pass);
  }
  return false;
}

export function getSmtpStatus(): SmtpStatus {
  const envCfg = getEnvSmtpConfig();
  if (envCfg.hasUserAndPass) {
    return buildStatusFromConfig({
      enabled: envCfg.enabled,
      source: 'env',
      host: envCfg.host || 'smtp.gmail.com',
      port: envCfg.port,
      secure: envCfg.secure,
      user: envCfg.user,
      pass: envCfg.pass,
      from: envCfg.from,
      isGmail: (envCfg.host || 'smtp.gmail.com').toLowerCase().includes('gmail.com'),
    });
  }
  if (cachedDbFallback?.value) {
    const db = cachedDbFallback.value;
    const user = typeof db.user === 'string' ? stripQuotes(db.user) : '';
    const pass = normalizeSmtpPassword(db.pass);
    const host = (typeof db.host === 'string' && stripQuotes(db.host)) || 'smtp.gmail.com';
    const port = Number(db.port) > 0 ? Math.floor(Number(db.port)) : 587;
    return buildStatusFromConfig({
      enabled: db.enabled !== false,
      source: user && pass ? 'database' : 'none',
      host,
      port,
      secure: db.secure === true || port === 465,
      user,
      pass,
      from: typeof db.from === 'string' ? stripQuotes(db.from) : '',
      isGmail: host.toLowerCase().includes('gmail.com'),
    });
  }
  return buildStatusFromConfig({
    enabled: envCfg.enabled,
    source: 'none',
    host: envCfg.host || 'smtp.gmail.com',
    port: envCfg.port,
    secure: envCfg.secure,
    user: envCfg.user,
    pass: envCfg.pass,
    from: envCfg.from,
    isGmail: (envCfg.host || 'smtp.gmail.com').toLowerCase().includes('gmail.com'),
  });
}

export async function getSmtpStatusAsync(): Promise<SmtpStatus> {
  const cfg = await resolveSmtpConfig();
  return buildStatusFromConfig(cfg);
}

export function getFromAddress(
  companyName = 'Skyward Elevators Pvt. Ltd.',
  cfg?: { from?: string; user?: string }
): string {
  const from = cfg?.from || getEnvTrimmed('SMTP_FROM');
  if (from) return from;
  const safeName = companyName.replace(/[\r\n"]/g, '').trim() || 'Skyward Elevators CRM';
  const sender = cfg?.user || getEnvTrimmed('SMTP_USER') || 'no-reply@example.com';
  return `"${safeName}" <${sender}>`;
}

export function getUnconfiguredReason(cfg?: ResolvedSmtpConfig): string {
  const enabled = cfg ? cfg.enabled : isEmailEnabled();
  if (!enabled) {
    return 'Email sending is disabled. Enable SMTP in Company Settings or set EMAIL_ENABLED=true.';
  }
  const missing: string[] = [];
  const user = cfg ? cfg.user : getEnvTrimmed('SMTP_USER');
  const pass = cfg ? cfg.pass : normalizeSmtpPassword(process.env.SMTP_PASS);
  if (!user) missing.push('SMTP_USER');
  if (!pass) missing.push('SMTP_PASS');
  return `SMTP is not configured (missing: ${missing.join(', ')}). Save your SMTP credentials in Settings > Company Profile > SMTP Configuration or add them to Settings > Secrets.`;
}

function createTransporterFromConfig(cfg: ResolvedSmtpConfig): Transporter {
  const host = cfg.host || 'smtp.gmail.com';
  const port = Number(cfg.port) || 587;
  const secure = cfg.secure || port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    ...(port === 587 && !secure ? { requireTLS: true } : {}),
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 18_000,
  });
}

export function createSmtpTransporter(): Transporter {
  const envCfg = getEnvSmtpConfig();
  if (!envCfg.hasUserAndPass) {
    throw new Error(getUnconfiguredReason());
  }
  return createTransporterFromConfig({
    enabled: envCfg.enabled,
    source: 'env',
    host: envCfg.host || 'smtp.gmail.com',
    port: envCfg.port,
    secure: envCfg.secure,
    user: envCfg.user,
    pass: envCfg.pass,
    from: envCfg.from,
    isGmail: (envCfg.host || 'smtp.gmail.com').toLowerCase().includes('gmail.com'),
  });
}

function formatSmtpError(err: unknown, cfg: ResolvedSmtpConfig): string {
  const rawMsg = err instanceof Error ? err.message : String(err || 'SMTP delivery failed');
  const errObj = err && typeof err === 'object' ? (err as Record<string, any>) : null;
  const code = String(errObj?.code || '');
  const responseCode = Number(errObj?.responseCode || 0);
  const lower = rawMsg.toLowerCase();

  if (
    cfg.isGmail &&
    (code === 'EAUTH' ||
      responseCode === 535 ||
      lower.includes('invalid login') ||
      lower.includes('username and password not accepted') ||
      lower.includes('badcredentials'))
  ) {
    return `${rawMsg} (Tip: Gmail requires a 16-character Google App Password generated with 2-Step Verification turned ON, not your regular Gmail password.)`;
  }

  return rawMsg;
}

function getSafeAppUrl(): string {
  const raw = (getEnvTrimmed('APP_URL') || getEnvTrimmed('RENDER_EXTERNAL_URL')).trim();
  return raw && /^https?:\/\//i.test(raw) ? raw : '';
}

function wrapEmailLayout(params: {
  eyebrow: string;
  title: string;
  headerBg?: string;
  eyebrowColor?: string;
  bodyHtml: string;
  companyName: string;
}): string {
  const headerBg = params.headerBg || '#0f172a';
  const eyebrowColor = params.eyebrowColor || '#93c5fd';
  const safeUrl = getSafeAppUrl();

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:${escapeHtml(headerBg)};color:#ffffff;padding:20px 24px;">
          <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:${escapeHtml(eyebrowColor)};font-weight:700;">
            ${escapeHtml(params.eyebrow)}
          </div>
          <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">${escapeHtml(params.title)}</h1>
        </div>
        <div style="padding:24px;font-size:14px;line-height:1.6;color:#1e293b;">
          ${params.bodyHtml}
          ${
            safeUrl
              ? `<p style="margin:20px 0 0;font-size:13px;color:#475569;">Open Skyward Elevators CRM: <a href="${escapeHtml(safeUrl)}" style="color:#2563eb;text-decoration:none;font-weight:600;">${escapeHtml(safeUrl)}</a></p>`
              : ''
          }
          <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
            <strong style="color:#0f172a;">${escapeHtml(params.companyName)}</strong> — Pune, Maharashtra · support@skywardelevators.in
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildInfoTable(rows: Array<[string, string | number | null | undefined]>): string {
  const validRows = rows.filter(
    ([, value]) => value !== null && value !== undefined && String(value).trim() !== ''
  );
  if (validRows.length === 0) return '';
  return `
    <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;margin:16px 0;">
      <tbody>
        ${validRows
          .map(
            ([label, value]) => `
              <tr>
                <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;background:#f8fafc;color:#475569;font-size:13px;width:40%;font-weight:600;">${escapeHtml(label)}</td>
                <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${escapeHtml(value)}</td>
              </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

/**
 * Core SMTP sender. Resolves env vars first, then MongoDB fallback.
 * Never throws — logs a clear warning and returns { sent: false, reason }.
 */
export async function sendMail(options: SendMailOptions): Promise<MailResult> {
  const recipients = (Array.isArray(options.to) ? options.to : [options.to])
    .map((e) => e.trim())
    .filter((e) => isValidEmailAddress(e));

  if (recipients.length === 0) {
    return { sent: false, reason: 'No valid recipient email address provided.' };
  }

  const cfg = await resolveSmtpConfig();
  if (!cfg.enabled || !cfg.user || !cfg.pass) {
    const reason = getUnconfiguredReason(cfg);
    console.warn(`[MAILER] Email skipped (subject="${options.subject}"): ${reason}`);
    return { sent: false, reason };
  }

  try {
    const transporter = createTransporterFromConfig(cfg);
    const info = await transporter.sendMail({
      from: getFromAddress(options.companyName, cfg),
      to: recipients.join(', '),
      subject: options.subject,
      text: options.text,
      ...(options.html ? { html: options.html } : {}),
      ...(options.replyTo && isValidEmailAddress(options.replyTo)
        ? { replyTo: options.replyTo.trim() }
        : {}),
    });

    return { sent: true, messageId: info.messageId };
  } catch (err: unknown) {
    const formatted = formatSmtpError(err, cfg);
    console.warn(`[MAILER] Failed to send email (subject="${options.subject}"): ${formatted}`);
    return { sent: false, reason: formatted };
  }
}

export async function verifySmtpConnection(): Promise<{ ok: boolean; reason?: string }> {
  const cfg = await resolveSmtpConfig();
  if (!cfg.enabled || !cfg.user || !cfg.pass) {
    return { ok: false, reason: getUnconfiguredReason(cfg) };
  }
  try {
    const transporter = createTransporterFromConfig(cfg);
    await transporter.verify();
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, reason: formatSmtpError(err, cfg) };
  }
}

export async function sendWelcomeEmail(params: {
  to: string;
  name: string;
  role: string;
  designation?: string | null;
  companyName?: string;
}): Promise<MailResult> {
  const companyName = params.companyName || 'Skyward Elevators Pvt. Ltd.';
  const subject = `Welcome to ${companyName} — Skyward Elevators CRM`;
  const roleLabel = params.designation || params.role;

  const html = wrapEmailLayout({
    eyebrow: 'Account Created',
    title: `Welcome, ${params.name}`,
    companyName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Your Skyward Elevators CRM account is ready to use.</p>
      ${buildInfoTable([
        ['Account Email', params.to],
        ['Assigned Role', roleLabel],
        ['Access Status', 'Active'],
      ])}
      <p style="margin:12px 0 0;font-size:13px;color:#475569;">
        Sign in anytime using your registered email address and password. If you did not create this account, please contact your administrator immediately.
      </p>
    `,
  });

  const text = [
    `Welcome, ${params.name}!`,
    '',
    `Your account on ${companyName} (Skyward Elevators CRM) has been created.`,
    `Email: ${params.to}`,
    `Role: ${roleLabel}`,
  ].join('\n');

  return sendMail({ to: params.to, subject, text, html, companyName });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  name?: string | null;
  code: string;
  expiresMinutes?: number;
  companyName?: string;
}): Promise<MailResult> {
  const companyName = params.companyName || 'Skyward Elevators Pvt. Ltd.';
  const expires = params.expiresMinutes ?? 10;
  const greetingName = params.name?.trim() || 'there';
  const subject = `Password Reset Verification Code — ${companyName}`;

  const html = wrapEmailLayout({
    eyebrow: 'Security Verification',
    title: 'Password Reset Request',
    companyName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi ${escapeHtml(greetingName)},</p>
      <p style="margin:0 0 16px;">Use the verification code below to reset your Skyward Elevators CRM password. This code expires in <strong>${escapeHtml(expires)} minutes</strong>.</p>
      <div style="margin:18px 0;padding:16px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;text-align:center;">
        <span style="font-family:monospace;font-size:28px;font-weight:700;letter-spacing:0.25em;color:#1d4ed8;">${escapeHtml(params.code)}</span>
      </div>
      <p style="margin:0;font-size:13px;color:#64748b;">
        If you did not request a password reset, you can safely ignore this email — your account password has not been changed.
      </p>
    `,
  });

  const text = [
    `Hi ${greetingName},`,
    '',
    `Your password reset verification code for ${companyName} is: ${params.code}`,
    `This code expires in ${expires} minutes.`,
    '',
    'If you did not request a password reset, please ignore this email.',
  ].join('\n');

  return sendMail({ to: params.to, subject, text, html, companyName });
}

export async function sendLeadAssignedEmail(params: {
  to: string;
  assigneeName: string;
  leadNumber: string;
  customerName: string;
  projectName: string;
  projectLocation: string;
  mobileNumber: string;
  buildingType?: string;
  requiredLiftQty?: number;
  assignedByName?: string;
  companyName?: string;
}): Promise<MailResult> {
  const companyName = params.companyName || 'Skyward Elevators Pvt. Ltd.';
  const subject = `New Lead Assigned: ${params.leadNumber} — ${params.projectName}`;

  const html = wrapEmailLayout({
    eyebrow: 'Lead Assignment',
    title: `${params.leadNumber} Assigned to You`,
    companyName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi ${escapeHtml(params.assigneeName)},</p>
      <p style="margin:0 0 12px;">An elevator sales lead has been assigned to you${params.assignedByName ? ` by <strong>${escapeHtml(params.assignedByName)}</strong>` : ''}.</p>
      ${buildInfoTable([
        ['Lead Code', params.leadNumber],
        ['Customer', params.customerName],
        ['Project', params.projectName],
        ['Location', params.projectLocation],
        ['Mobile', params.mobileNumber],
        ['Building Type', params.buildingType || 'Residential'],
        ['Required Lifts', params.requiredLiftQty ?? 1],
      ])}
      <p style="margin:12px 0 0;font-size:13px;color:#475569;">Please log in to the CRM to review details and follow up promptly.</p>
    `,
  });

  const text = [
    `Hi ${params.assigneeName},`,
    '',
    `Lead ${params.leadNumber} has been assigned to you.`,
    `Customer: ${params.customerName}`,
    `Project: ${params.projectName} (${params.projectLocation})`,
    `Mobile: ${params.mobileNumber}`,
    `Building Type: ${params.buildingType || 'Residential'} | Lifts: ${params.requiredLiftQty ?? 1}`,
  ].join('\n');

  return sendMail({ to: params.to, subject, text, html, companyName });
}

export async function sendQuotationNotificationEmail(params: {
  to: string;
  recipientName: string;
  quotationNumber: string;
  customerName: string;
  projectName: string;
  amount: number;
  currency?: string;
  status: string;
  actionLabel?: string;
  companyName?: string;
}): Promise<MailResult> {
  const companyName = params.companyName || 'Skyward Elevators Pvt. Ltd.';
  const currency = params.currency || 'INR';
  const formattedAmount = `${currency} ${Number(params.amount || 0).toLocaleString('en-IN')}`;
  const label = params.actionLabel || 'Quotation Update';
  const subject = `${label}: ${params.quotationNumber} (${params.status}) — ${params.projectName}`;

  const html = wrapEmailLayout({
    eyebrow: label,
    title: `${params.quotationNumber} — ${params.status}`,
    companyName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Hi ${escapeHtml(params.recipientName)},</p>
      <p style="margin:0 0 12px;">There is an update for quotation <strong>${escapeHtml(params.quotationNumber)}</strong>.</p>
      ${buildInfoTable([
        ['Quotation No.', params.quotationNumber],
        ['Customer', params.customerName],
        ['Project', params.projectName],
        ['Amount', formattedAmount],
        ['Status', params.status],
      ])}
    `,
  });

  const text = [
    `Hi ${params.recipientName},`,
    '',
    `${label}: ${params.quotationNumber}`,
    `Customer: ${params.customerName}`,
    `Project: ${params.projectName}`,
    `Amount: ${formattedAmount}`,
    `Status: ${params.status}`,
  ].join('\n');

  return sendMail({ to: params.to, subject, text, html, companyName });
}

export async function sendAmcRenewalReminderEmail(params: {
  to: string;
  clientName: string;
  buildingName: string;
  amcCode: string;
  contractType: string;
  startDate: string;
  endDate: string;
  totalAmount: number;
  status: string;
  isRenewed?: boolean;
  previousAmcCode?: string | null;
  companyName?: string;
}): Promise<MailResult> {
  const companyName = params.companyName || 'Skyward Elevators Pvt. Ltd.';
  const isRenewed = Boolean(params.isRenewed);
  const subject = isRenewed
    ? `AMC Renewed: ${params.amcCode} — ${params.buildingName}`
    : `AMC Renewal Reminder: ${params.amcCode} — ${params.buildingName}`;

  const formattedTotal = `INR ${Number(params.totalAmount || 0).toLocaleString('en-IN')}`;

  const html = wrapEmailLayout({
    eyebrow: isRenewed ? 'AMC Renewal Confirmation' : 'AMC Renewal Reminder',
    title: isRenewed ? `${params.amcCode} Activated` : `${params.amcCode} Expiring Soon`,
    headerBg: isRenewed ? '#065f46' : '#1e3a8a',
    eyebrowColor: isRenewed ? '#a7f3d0' : '#bfdbfe',
    companyName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Dear ${escapeHtml(params.clientName)},</p>
      <p style="margin:0 0 12px;">
        ${
          isRenewed
            ? `Your Annual Maintenance Contract for <strong>${escapeHtml(params.buildingName)}</strong> has been renewed${params.previousAmcCode ? ` (replacing ${escapeHtml(params.previousAmcCode)})` : ''}.`
            : `This is a friendly reminder regarding your Annual Maintenance Contract for <strong>${escapeHtml(params.buildingName)}</strong>, which is scheduled to end on <strong>${escapeHtml(params.endDate)}</strong>.`
        }
      </p>
      ${buildInfoTable([
        ['AMC Code', params.amcCode],
        ['Building', params.buildingName],
        ['Contract Type', params.contractType],
        ['Period', `${params.startDate} to ${params.endDate}`],
        ['Total Amount (incl. GST)', formattedTotal],
        ['Status', params.status],
      ])}
      <p style="margin:12px 0 0;font-size:13px;color:#475569;">
        ${
          isRenewed
            ? 'Our service team will follow the preventive maintenance schedule generated for your contract period.'
            : 'Please reach out to our service desk to renew your contract without any gap in preventive elevator maintenance.'
        }
      </p>
    `,
  });

  const text = [
    `Dear ${params.clientName},`,
    '',
    isRenewed
      ? `Your AMC contract ${params.amcCode} for ${params.buildingName} has been renewed.`
      : `Reminder: Your AMC contract ${params.amcCode} for ${params.buildingName} ends on ${params.endDate}.`,
    `Contract Type: ${params.contractType}`,
    `Period: ${params.startDate} to ${params.endDate}`,
    `Total Amount (incl. GST): ${formattedTotal}`,
    `Status: ${params.status}`,
  ].join('\n');

  return sendMail({ to: params.to, subject, text, html, companyName });
}

export async function sendTestSmtpEmail(params: {
  to: string;
  requestedByName?: string;
  companyName?: string;
}): Promise<MailResult> {
  const companyName = params.companyName || 'Skyward Elevators Pvt. Ltd.';
  const status = await getSmtpStatusAsync();
  const timestamp = formatIstDateTime(new Date());
  const subject = `SMTP Test Email — ${companyName} CRM`;

  const html = wrapEmailLayout({
    eyebrow: 'SMTP Configuration Verified',
    title: 'Test Email Delivered Successfully',
    headerBg: '#065f46',
    eyebrowColor: '#a7f3d0',
    companyName,
    bodyHtml: `
      <p style="margin:0 0 12px;">Your Skyward Elevators CRM SMTP email service is working properly.</p>
      ${buildInfoTable([
        ['Triggered By', params.requestedByName || 'Administrator'],
        ['Recipient', params.to],
        ['SMTP Host', status.host || 'smtp.gmail.com'],
        ['SMTP Port', status.port ?? 587],
        ['Security', status.secure ? 'SSL/TLS (465)' : 'STARTTLS (587)'],
        ['Config Source', status.source === 'env' ? 'Environment Secrets' : 'Company Settings DB'],
        ['Sent At', timestamp],
      ])}
    `,
  });

  const text = [
    `SMTP test email delivered successfully from ${companyName} CRM.`,
    `Host: ${status.host} | Port: ${status.port} | Source: ${status.source}`,
    `Sent At: ${timestamp}`,
  ].join('\n');

  return sendMail({ to: params.to, subject, text, html, companyName });
}
