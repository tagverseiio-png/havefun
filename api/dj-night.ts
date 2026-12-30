import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  DJ_NIGHT_DATE,
  DJ_NIGHT_DEAL_ID,
  DjNightError,
  cancelDjNightBooking,
  createOfflineDjNightBooking,
  getLiveDjNightAvailability,
  releaseDjNightHold,
  verifyAdminRequest,
} from './_djNightStore.js';
import { sendTicketConfirmationEmail } from './_mailer.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  try {
    if (req.method === 'GET') {
      const slots = await getLiveDjNightAvailability();
      return res.status(200).json({
        deal: DJ_NIGHT_DEAL_ID,
        date: DJ_NIGHT_DATE,
        slots,
      });
    }

    if (req.method === 'POST') {
      const { action, payload } = (req.body ?? {}) as {
        action?: string;
        payload?: Record<string, unknown>;
      };

      if (action === 'releaseHold') {
        const orderId = String(payload?.orderId || '');
        if (!orderId) {
          return res.status(400).json({ error: 'orderId is required' });
        }
        const result = await releaseDjNightHold({
          orderId,
          reason: payload?.reason ? String(payload.reason) : undefined,
        });
        return res.status(200).json(result);
      }

      if (action === 'createOfflineEntry') {
        const admin = await verifyAdminRequest(req.headers.authorization);
        const booking = await createOfflineDjNightBooking({
          slotId: String(payload?.slotId || ''),
          participantsCount: Number(payload?.participantsCount || 0),
          userName: String(payload?.userName || ''),
          userEmail: payload?.userEmail ? String(payload.userEmail) : '',
          userPhone: String(payload?.userPhone || ''),
          paymentMode: String(payload?.paymentMode || 'Cash'),
          notes: payload?.notes ? String(payload.notes) : '',
          adminEmail: admin.email,
        });

        let emailResult: { sent: boolean; skipped?: string; error?: string } = {
          sent: false,
          skipped: 'no-email-provided',
        };
        if (booking.userEmail) {
          emailResult = await sendTicketConfirmationEmail({
            to: booking.userEmail,
            bookingId: booking.bookingId,
            userName: booking.userName,
            userPhone: booking.userPhone,
            eventName: 'HavFun New Year DJ Night 2027',
            dateDisplay: '31 December 2026',
            slotLabel: booking.slotLabel,
            participantsCount: booking.participantsCount,
            amountInr: booking.amount,
            entrySource: 'OFFLINE',
            paymentMode: booking.paymentMode,
          });
        }

        return res.status(200).json({
          success: true,
          booking,
          email: emailResult,
        });
      }

      if (action === 'cancelBooking') {
        const admin = await verifyAdminRequest(req.headers.authorization);
        const bookingDocId = String(payload?.bookingDocId || '');
        if (!bookingDocId) {
          return res.status(400).json({ error: 'bookingDocId is required' });
        }
        const result = await cancelDjNightBooking({
          bookingDocId,
          adminEmail: admin.email,
        });
        return res.status(200).json(result);
      }

      return res.status(400).json({ error: 'Invalid action' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: unknown) {
    if (error instanceof DjNightError) {
      return res.status(error.statusCode).json({
        error: error.message,
        ...(error.details || {}),
      });
    }
    const message = error instanceof Error ? error.message : 'Internal Server Error';
    console.error('DJ Night API error:', error);
    return res.status(500).json({ error: message });
  }
}
