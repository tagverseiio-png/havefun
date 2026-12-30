import nodemailer from 'nodemailer';
import { getAdminDb } from './_djNightStore.js';

export interface TicketConfirmationEmailInput {
  to: string;
  bookingId: string;
  userName: string;
  userPhone?: string;
  eventName: string;
  dateDisplay: string;
  slotLabel: string;
  participantsCount: number;
  amountInr: number;
  entrySource?: 'ONLINE' | 'OFFLINE';
  paymentMode?: string;
  isTest?: boolean;
}

interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromEmail: string;
}

async function resolveSmtpSettings(): Promise<SmtpSettings | null> {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    const port = Number(process.env.SMTP_PORT || 587);
    return {
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      fromName: process.env.SMTP_FROM_NAME || 'HavFun Trampoline Park',
      fromEmail: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
    };
  }

  try {
    const snap = await getAdminDb().doc('settings/smtp').get();
    const cfg = (snap.data() ?? {}) as Record<string, unknown>;
    if (cfg.enabled && cfg.host && cfg.user && cfg.pass) {
      const port = Number(cfg.port || 587);
      return {
        host: String(cfg.host),
        port,
        secure: typeof cfg.secure === 'boolean' ? cfg.secure : port === 465,
        user: String(cfg.user),
        pass: String(cfg.pass),
        fromName: String(cfg.fromName || 'HavFun Trampoline Park'),
        fromEmail: String(cfg.fromEmail || cfg.user),
      };
    }
  } catch (err) {
    console.warn('Could not read Firestore settings/smtp:', err);
  }

  return null;
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[<>&"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string)
  );

function formatAmount(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function buildTicketConfirmationHtml(input: TicketConfirmationEmailInput): string {
  const sourceLabel =
    input.entrySource === 'OFFLINE'
      ? `Offline Entry${input.paymentMode ? ` (${input.paymentMode})` : ''}`
      : 'Online Booking (Razorpay)';

  return `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background-color:#0b0f17;font-family:Arial,Helvetica,sans-serif;color:#f3f4f6;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0b0f17;padding:28px 14px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#121826;border:1px solid #263148;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="background:linear-gradient(90deg,#c8ff00,#00e5ff);padding:16px 24px;text-align:center;">
                <div style="font-size:12px;font-weight:900;letter-spacing:2.5px;text-transform:uppercase;color:#0a0e16;">
                  HAVFUN TRAMPOLINE PARK
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 24px 20px 24px;text-align:center;">
                <div style="display:inline-block;padding:6px 14px;border-radius:999px;background-color:rgba(200,255,0,0.14);border:1px solid rgba(200,255,0,0.35);color:#c8ff00;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase;">
                  ${input.isTest ? 'TEST TICKET CONFIRMATION' : 'BOOKING CONFIRMED'}
                </div>
                <h1 style="margin:14px 0 6px 0;font-size:24px;line-height:1.25;color:#ffffff;">
                  ${esc(input.eventName)}
                </h1>
                <p style="margin:0;font-size:14px;color:#9ca3af;">
                  Hi ${esc(input.userName)}, your tickets are confirmed! Present this Booking ID at entry.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 22px 24px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#0d121d;border:1px solid #222c40;border-radius:14px;">
                  <tr>
                    <td style="padding:14px 16px;border-bottom:1px solid #1e2738;font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;">Booking ID</td>
                    <td style="padding:14px 16px;border-bottom:1px solid #1e2738;font-size:15px;font-weight:800;color:#c8ff00;text-align:right;font-family:monospace;">${esc(input.bookingId)}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;">Date</td>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:14px;font-weight:700;color:#ffffff;text-align:right;">${esc(input.dateDisplay)}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;">Time Slot</td>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:14px;font-weight:700;color:#00e5ff;text-align:right;">${esc(input.slotLabel)}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;">Participants</td>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:14px;font-weight:700;color:#ffffff;text-align:right;">${esc(input.participantsCount)} ${input.participantsCount === 1 ? 'Person' : 'People'}</td>
                  </tr>
                  <tr>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;">Booking Type</td>
                    <td style="padding:12px 16px;border-bottom:1px solid #1e2738;font-size:13px;font-weight:600;color:#e5e7eb;text-align:right;">${esc(sourceLabel)}</td>
                  </tr>
                  <tr>
                    <td style="padding:14px 16px;font-size:12px;color:#9ca3af;text-transform:uppercase;letter-spacing:1px;">Total Paid</td>
                    <td style="padding:14px 16px;font-size:18px;font-weight:900;color:#c8ff00;text-align:right;">₹${esc(formatAmount(input.amountInr))}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 26px 24px;text-align:center;">
                <p style="margin:0 0 8px 0;font-size:12px;color:#d1d5db;line-height:1.5;">
                  <strong>Venue:</strong> 2nd Floor, Velachery Service Road, Karnival Food Street, Kora, Velachery, Chennai – 600042
                </p>
                <p style="margin:0 0 14px 0;font-size:12px;color:#9ca3af;">
                  <a href="https://maps.app.goo.gl/Yer8udFFQVCq5obz9" style="color:#00e5ff;text-decoration:none;font-weight:700;">Get Directions on Google Maps →</a>
                  &nbsp;•&nbsp; +91 70101 80483
                </p>
                <p style="margin:0;font-size:11px;color:#6b7280;">
                  Please arrive 15 minutes before your slot. Grip socks are mandatory inside the arena.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

const ADMIN_CONFIRMATION_EMAIL = 'havfuntrampolinepark@gmail.com';

export async function sendTicketConfirmationEmail(
  input: TicketConfirmationEmailInput
): Promise<{ sent: boolean; messageId?: string; skipped?: string; error?: string }> {
  const customerEmail = (input.to || '').trim();
  const hasValidCustomerEmail = customerEmail.includes('@');
  const toRecipient = hasValidCustomerEmail ? customerEmail : ADMIN_CONFIRMATION_EMAIL;
  const ccRecipient =
    hasValidCustomerEmail && customerEmail.toLowerCase() !== ADMIN_CONFIRMATION_EMAIL
      ? ADMIN_CONFIRMATION_EMAIL
      : undefined;

  const smtp = await resolveSmtpSettings();
  if (!smtp) {
    return { sent: false, skipped: 'smtp-not-configured' };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.pass },
    });

    const subjectPrefix = input.isTest ? '[TEST] ' : '';
    const info = await transporter.sendMail({
      from: `"${smtp.fromName}" <${smtp.fromEmail}>`,
      to: toRecipient,
      ...(ccRecipient ? { cc: ccRecipient } : {}),
      subject: `${subjectPrefix}Ticket Confirmed: ${input.eventName} (${input.bookingId})`,
      html: buildTicketConfirmationHtml(input),
    });

    return { sent: true, messageId: info.messageId };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Email send failed';
    console.error('Ticket confirmation email error:', err);
    return { sent: false, error: message };
  }
}
