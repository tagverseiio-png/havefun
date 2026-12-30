import type { VercelRequest, VercelResponse } from '@vercel/node';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import {
  DJ_NIGHT_DATE,
  DJ_NIGHT_DEAL_ID,
  DjNightError,
  calculateDjNightPricing,
  confirmDjNightPayment,
  recordDjNightPendingOrder,
  releaseDjNightHold,
  reserveDjNightSeats,
} from './_djNightStore.js';
import { sendTicketConfirmationEmail } from './_mailer.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { action, payload } = req.body;

  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    return res.status(500).json({ error: 'Razorpay keys not configured on server' });
  }

  const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });

  try {
    if (action === 'createOrder') {
      // Dedicated DJ Night 2027 flow: backend GST-inclusive pricing + atomic seat reservation
      if (payload?.deal === DJ_NIGHT_DEAL_ID) {
        const slotId = String(payload.slotId || '');
        const participantsCount = Number(payload.participantsCount);
        const userName = String(payload.userName || 'Guest').trim();
        const userEmail = String(payload.userEmail || '').trim();
        const userPhone = String(payload.userPhone || '').trim();
        const userId = String(payload.userId || '').trim();

        if (!userEmail || !userPhone) {
          return res.status(400).json({ error: 'Name, email, and phone number are required.' });
        }

        const pricing = calculateDjNightPricing(participantsCount);
        const reservationId = crypto.randomUUID();
        const bookingId = 'HF-NY-' + crypto.randomBytes(4).toString('hex').toUpperCase();

        const { slot, expiresAt } = await reserveDjNightSeats({
          slotId,
          participantsCount: pricing.participantsCount,
          reservationId,
          bookingId,
        });

        try {
          const order = await razorpay.orders.create({
            amount: pricing.totalPayablePaise,
            currency: 'INR',
            receipt: `djnight_${Date.now()}`,
            notes: {
              deal: DJ_NIGHT_DEAL_ID,
              date: DJ_NIGHT_DATE,
              slotId: slot.id,
              slotLabel: slot.label,
              participantsCount: String(pricing.participantsCount),
              bookingId,
            },
          });

          await recordDjNightPendingOrder({
            orderId: order.id,
            reservationId,
            bookingId,
            slot,
            pricing,
            expiresAt,
            userName,
            userEmail,
            userPhone,
            userId,
          });

          return res.status(200).json({
            ...order,
            bookingId,
            amountInr: pricing.totalPayableInr,
            expiresAt,
            slotLabel: slot.label,
          });
        } catch (orderErr) {
          await releaseDjNightHold({
            slotId: slot.id,
            reservationId,
            reason: 'Failed to create Razorpay order',
          }).catch(console.error);
          throw orderErr;
        }
      }

      // Existing regular booking order creation (unchanged)
      const { amount } = payload; // amount in INR
      
      const options = {
        amount: Math.round(amount * 100), // convert to paise
        currency: 'INR',
        receipt: `receipt_${Date.now()}`,
      };

      const order = await razorpay.orders.create(options);
      return res.status(200).json(order);
    } 
    
    if (action === 'verifyPayment') {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature, deal } = payload;

      const body = razorpay_order_id + "|" + razorpay_payment_id;
      
      const expectedSignature = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(body.toString())
        .digest('hex');

      if (expectedSignature === razorpay_signature) {
        if (deal === DJ_NIGHT_DEAL_ID) {
          const confirmation = await confirmDjNightPayment({
            orderId: razorpay_order_id,
            paymentId: razorpay_payment_id,
          });
          let emailResult: { sent: boolean; skipped?: string; error?: string } = {
            sent: false,
            skipped: 'already-confirmed',
          };
          if (!confirmation.alreadyConfirmed && confirmation.userEmail) {
            emailResult = await sendTicketConfirmationEmail({
              to: confirmation.userEmail,
              bookingId: confirmation.bookingId,
              userName: confirmation.userName,
              userPhone: confirmation.userPhone,
              eventName: 'HavFun New Year DJ Night 2027',
              dateDisplay: '31 December 2026',
              slotLabel: confirmation.slotLabel,
              participantsCount: confirmation.participantsCount,
              amountInr: confirmation.amount,
              entrySource: 'ONLINE',
            });
          }
          return res.status(200).json({
            verified: true,
            ...confirmation,
            email: emailResult,
          });
        }
        return res.status(200).json({ verified: true });
      } else {
        if (deal === DJ_NIGHT_DEAL_ID && razorpay_order_id) {
          await releaseDjNightHold({
            orderId: razorpay_order_id,
            reason: 'Payment verification failed',
          }).catch(console.error);
        }
        return res.status(400).json({ verified: false, error: 'Invalid signature' });
      }
    }
    
    if (action === 'refundPayment') {
      const { payment_id, amount } = payload;
      const refundOptions: any = {};
      if (amount) {
          refundOptions.amount = Math.round(amount * 100);
      }
      const refund = await razorpay.payments.refund(payment_id, refundOptions);
      return res.status(200).json(refund);
    }

    return res.status(400).json({ error: 'Invalid action' });
  } catch (error: any) {
    if (error instanceof DjNightError) {
      return res.status(error.statusCode).json({
        error: error.message,
        ...(error.details || {}),
      });
    }
    console.error('Razorpay API error:', error);
    return res.status(500).json({ error: error.message || 'Internal Server Error' });
  }
}
