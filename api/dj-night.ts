import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  DJ_NIGHT_DATE,
  DJ_NIGHT_DEAL_ID,
  DjNightError,
  getLiveDjNightAvailability,
  releaseDjNightHold,
} from './_djNightStore.js';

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
        payload?: { orderId?: string; reason?: string };
      };

      if (action === 'releaseHold') {
        if (!payload?.orderId) {
          return res.status(400).json({ error: 'orderId is required' });
        }
        const result = await releaseDjNightHold({
          orderId: payload.orderId,
          reason: payload.reason,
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
