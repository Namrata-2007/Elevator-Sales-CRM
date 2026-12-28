import nodemailer from 'nodemailer';

export interface EmailDeliveryResult {
  sent: boolean;
  reason?: string;
  messageId?: string;
}

export interface ProjectEmailPayload {
  receiptId: string;
  clientName: string;
  companyName?: string;
  clientEmail: string;
  clientPhone: string;
  projectName: string;
  projectLocation: string;
  buildingType: string;
  numberOfFloors: number;
  liftType: string;
  liftQuantity: number;
  ratedCapacity: string;
  ratedSpeed?: string;
  machineRoom?: string;
  doorType?: string;
  interiorFinish?: string;
  estimatedBudget?: number;
  specialRequirements?: string;
  status: string;
  submittedAt: Date | string;
  completedAt?: Date | string | null;
  completedByName?: string | null;
}

export interface CompanyEmailHeader {
  companyName: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isEmailEnabled(): boolean {
  const flag = (process.env.EMAIL_ENABLED ?? '').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'no') return false;
  return true;
}

export function isEmailConfigured(): boolean {
  if (!isEmailEnabled()) return false;
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

function getEmailDisabledReason(): string {
  if (!isEmailEnabled()) {
    return 'Email sending is disabled (EMAIL_ENABLED=false). Details logged to server console.';
  }
  return 'SMTP email settings (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured. Details logged to server console.';
}

function logEmailPreviewToConsole(params: {
  type: 'CONFIRMATION' | 'COMPLETION';
  to: string;
  subject: string;
  project: ProjectEmailPayload;
  reason: string;
}): void {
  console.info(
    `[EMAIL:CONSOLE_LOG] ${params.type} email NOT sent over SMTP (${params.reason})\n` +
      `  To: ${params.to}\n` +
      `  Subject: ${params.subject}\n` +
      `  Receipt ID: ${params.project.receiptId}\n` +
      `  Project: ${params.project.projectName} (${params.project.projectLocation})\n` +
      `  Client: ${params.project.clientName} | Phone: ${params.project.clientPhone}\n` +
      `  Specs: ${params.project.liftQuantity}x ${params.project.liftType} | ${params.project.ratedCapacity} | ${params.project.numberOfFloors} Floors\n` +
      `  Status: ${params.project.status}` +
      (params.project.completedByName ? ` | Completed By: ${params.project.completedByName}` : '')
  );
}

function createTransporter() {
  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER!.trim(),
      pass: process.env.SMTP_PASS!.trim(),
    },
  });
}

function getFromAddress(companyName: string): string {
  const configured = process.env.SMTP_FROM?.trim();
  if (configured) return configured;
  const user = process.env.SMTP_USER?.trim() || 'no-reply@example.com';
  return `"${companyName.replace(/"/g, '')}" <${user}>`;
}

function formatDate(d?: Date | string | null): string {
  if (!d) return new Date().toLocaleDateString('en-IN', { dateStyle: 'medium' });
  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return String(d);
  return parsed.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function buildSpecsRowsHtml(project: ProjectEmailPayload): string {
  const rows: Array<[string, string]> = [
    ['Receipt ID', project.receiptId],
    ['Project Name', project.projectName],
    ['Location', project.projectLocation],
    ['Building Type', project.buildingType],
    ['Floors / Stops', `${project.numberOfFloors}`],
    ['Elevator Type', project.liftType],
    ['Quantity', `${project.liftQuantity} Unit(s)`],
    ['Rated Capacity', project.ratedCapacity],
    ['Rated Speed', project.ratedSpeed || 'Standard'],
    ['Machine Room', project.machineRoom || 'MRL'],
    ['Door Type', project.doorType || 'Auto Center Opening'],
    ['Interior Finish', project.interiorFinish || 'Standard SS'],
  ];

  if (project.estimatedBudget && project.estimatedBudget > 0) {
    rows.push(['Estimated Budget', `INR ${project.estimatedBudget.toLocaleString('en-IN')}`]);
  }
  if (project.specialRequirements?.trim()) {
    rows.push(['Special Requirements', project.specialRequirements.trim()]);
  }

  return rows
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:13px;width:42%;font-weight:600;">${escapeHtml(label)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');
}

function buildFooterHtml(company: CompanyEmailHeader): string {
  const parts: string[] = [];
  if (company.address) parts.push(escapeHtml(company.address));
  if (company.phone) parts.push(`Phone: ${escapeHtml(company.phone)}`);
  if (company.email) parts.push(`Email: ${escapeHtml(company.email)}`);
  return `
    <div style="margin-top:24px;padding-top:16px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.6;">
      <strong style="color:#0f172a;">${escapeHtml(company.companyName)}</strong><br/>
      ${parts.join(' | ')}
    </div>
  `;
}

export async function sendProjectConfirmationEmail(
  project: ProjectEmailPayload,
  company: CompanyEmailHeader
): Promise<EmailDeliveryResult> {
  const companyName = company.companyName || 'Apex Vertical Systems Pvt. Ltd.';
  const subject = `Project Requirement Received — Receipt ${project.receiptId} | ${companyName}`;

  if (!isValidEmail(project.clientEmail)) {
    return { sent: false, reason: 'Invalid client email address.' };
  }

  if (!isEmailConfigured()) {
    const reason = getEmailDisabledReason();
    logEmailPreviewToConsole({
      type: 'CONFIRMATION',
      to: project.clientEmail.trim(),
      subject,
      project,
      reason,
    });
    return { sent: false, reason };
  }

  const portalUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
  const safePortalUrl = portalUrl && /^https?:\/\//i.test(portalUrl) ? portalUrl : '';

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#0f172a;color:#ffffff;padding:20px 24px;">
          <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#93c5fd;font-weight:700;">Project Receipt Confirmation</div>
          <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">${escapeHtml(companyName)}</h1>
        </div>
        <div style="padding:24px;">
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Dear ${escapeHtml(project.clientName)},</p>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">
            Thank you for submitting your elevator project requirements. We have registered your request with Receipt ID
            <strong>${escapeHtml(project.receiptId)}</strong> on ${escapeHtml(formatDate(project.submittedAt))}.
          </p>
          <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:#dbeafe;color:#1e40af;font-size:12px;font-weight:700;margin-bottom:16px;">
            Status: ${escapeHtml(project.status)}
          </div>
          <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
            <tbody>
              ${buildSpecsRowsHtml(project)}
            </tbody>
          </table>
          ${
            safePortalUrl
              ? `<p style="margin:20px 0 0;font-size:13px;">You can view your project status and print your official receipt anytime in your Client Portal: <a href="${escapeHtml(safePortalUrl)}" style="color:#2563eb;">${escapeHtml(safePortalUrl)}</a></p>`
              : ''
          }
          ${buildFooterHtml({ ...company, companyName })}
        </div>
      </div>
    </div>
  `;

  const text = [
    `Dear ${project.clientName},`,
    '',
    `Thank you for submitting your elevator project requirements to ${companyName}.`,
    `Receipt ID: ${project.receiptId}`,
    `Submitted On: ${formatDate(project.submittedAt)}`,
    `Project: ${project.projectName} (${project.projectLocation})`,
    `Elevator Type: ${project.liftType} | Quantity: ${project.liftQuantity} | Capacity: ${project.ratedCapacity} | Floors: ${project.numberOfFloors}`,
    `Status: ${project.status}`,
    '',
    safePortalUrl ? `Client Portal: ${safePortalUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const transporter = createTransporter();
    const info = await transporter.sendMail({
      from: getFromAddress(companyName),
      to: project.clientEmail.trim(),
      subject,
      text,
      html,
    });
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'SMTP delivery failed';
    console.error(`[EMAIL] Failed to send confirmation email for ${project.receiptId}:`, reason);
    return { sent: false, reason };
  }
}

export async function sendProjectCompletionEmail(
  project: ProjectEmailPayload,
  company: CompanyEmailHeader
): Promise<EmailDeliveryResult> {
  const companyName = company.companyName || 'Apex Vertical Systems Pvt. Ltd.';
  const subject = `Project Completed — Receipt ${project.receiptId} | ${companyName}`;

  if (!isValidEmail(project.clientEmail)) {
    return { sent: false, reason: 'Invalid client email address.' };
  }

  if (!isEmailConfigured()) {
    const reason = getEmailDisabledReason();
    logEmailPreviewToConsole({
      type: 'COMPLETION',
      to: project.clientEmail.trim(),
      subject,
      project,
      reason,
    });
    return { sent: false, reason };
  }

  const portalUrl = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').trim();
  const safePortalUrl = portalUrl && /^https?:\/\//i.test(portalUrl) ? portalUrl : '';

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#065f46;color:#ffffff;padding:20px 24px;">
          <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#a7f3d0;font-weight:700;">Project Completed</div>
          <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">${escapeHtml(companyName)}</h1>
        </div>
        <div style="padding:24px;">
          <p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Dear ${escapeHtml(project.clientName)},</p>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;">
            We are pleased to confirm that your elevator project <strong>${escapeHtml(project.projectName)}</strong>
            (Receipt ID: <strong>${escapeHtml(project.receiptId)}</strong>) has been marked as <strong>Completed</strong>
            on ${escapeHtml(formatDate(project.completedAt || new Date()))}.
          </p>
          <div style="display:inline-block;padding:4px 10px;border-radius:6px;background:#d1fae5;color:#065f46;font-size:12px;font-weight:700;margin-bottom:16px;">
            Status: Completed
          </div>
          <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
            <tbody>
              ${buildSpecsRowsHtml(project)}
              ${
                project.completedByName
                  ? `<tr>
                      <td style="padding:8px 12px;color:#475569;font-size:13px;font-weight:600;">Completed By</td>
                      <td style="padding:8px 12px;color:#0f172a;font-size:13px;">${escapeHtml(project.completedByName)}</td>
                    </tr>`
                  : ''
              }
            </tbody>
          </table>
          ${
            safePortalUrl
              ? `<p style="margin:20px 0 0;font-size:13px;">Sign in to your Client Portal to download or print your final receipt: <a href="${escapeHtml(safePortalUrl)}" style="color:#059669;">${escapeHtml(safePortalUrl)}</a></p>`
              : ''
          }
          ${buildFooterHtml({ ...company, companyName })}
        </div>
      </div>
    </div>
  `;

  const text = [
    `Dear ${project.clientName},`,
    '',
    `Your elevator project "${project.projectName}" (Receipt ID: ${project.receiptId}) has been marked as COMPLETED.`,
    `Completed On: ${formatDate(project.completedAt || new Date())}`,
    `Location: ${project.projectLocation}`,
    `Elevator Type: ${project.liftType} | Quantity: ${project.liftQuantity} | Capacity: ${project.ratedCapacity}`,
    project.completedByName ? `Completed By: ${project.completedByName}` : '',
    '',
    safePortalUrl ? `Client Portal: ${safePortalUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const transporter = createTransporter();
    const info = await transporter.sendMail({
      from: getFromAddress(companyName),
      to: project.clientEmail.trim(),
      subject,
      text,
      html,
    });
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'SMTP delivery failed';
    console.error(`[EMAIL] Failed to send completion email for ${project.receiptId}:`, reason);
    return { sent: false, reason };
  }
}
