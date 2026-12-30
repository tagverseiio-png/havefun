import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import crypto from 'crypto';

export const ADMIN_EMAILS = ['havfuntrampolinepark@gmail.com'];
const FIREBASE_WEB_API_KEY =
  process.env.VITE_FIREBASE_API_KEY || 'AIzaSyAscXPT1xD_j_kuZwFL2ToSXnzvLV31kNs';

export const DJ_NIGHT_DEAL_ID = 'dj-night-2027';
export const DJ_NIGHT_DATE = '2026-12-31';
export const DJ_NIGHT_BASE_PRICE_PAISE = 29900; // ₹299.00
export const DJ_NIGHT_SGST_RATE = 0.09;
export const DJ_NIGHT_CGST_RATE = 0.09;
export const DJ_NIGHT_HOLD_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface DjNightSlotConfig {
  id: '21:00-22:00' | '22:00-23:00' | '23:00-00:00';
  label: string;
  capacity: number;
}

export const DJ_NIGHT_SLOTS: readonly DjNightSlotConfig[] = [
  { id: '21:00-22:00', label: '9:00 PM – 10:00 PM', capacity: 25 },
  { id: '22:00-23:00', label: '10:00 PM – 11:00 PM', capacity: 25 },
  { id: '23:00-00:00', label: '11:00 PM – 12:00 AM', capacity: 25 },
] as const;

export interface DjNightPricing {
  participantsCount: number;
  basePerTicketPaise: number;
  sgstPerTicketPaise: number;
  cgstPerTicketPaise: number;
  finalPerTicketPaise: number;
  totalBasePaise: number;
  totalSgstPaise: number;
  totalCgstPaise: number;
  totalGstPaise: number;
  totalPayablePaise: number;
  totalPayableInr: number;
}

interface SlotHold {
  participantsCount: number;
  expiresAt: number;
  createdAt: number;
  bookingId: string;
}

interface SlotDocData {
  eventId: string;
  date: string;
  slotId: string;
  label: string;
  capacity: number;
  bookedCount: number;
  activeHolds: Record<string, SlotHold>;
}

export interface SlotAvailabilityView {
  id: DjNightSlotConfig['id'];
  label: string;
  capacity: number;
  booked: number;
  held: number;
  remaining: number;
  overload: number;
  soldOut: boolean;
}

export class DjNightError extends Error {
  statusCode: number;
  details?: Record<string, unknown>;

  constructor(message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DjNightError';
    this.statusCode = statusCode;
    this.details = details;
  }
}

let adminApp: App | undefined;

export function getAdminAppInstance(): App {
  if (!adminApp) {
    if (getApps().length) {
      adminApp = getApps()[0];
    } else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) {
        throw new DjNightError(
          'FIREBASE_SERVICE_ACCOUNT is not configured on the server',
          500
        );
      }
      const serviceAccount = JSON.parse(raw);
      adminApp = initializeApp({ credential: cert(serviceAccount) });
    }
  }
  return adminApp;
}

export function getAdminDb(): Firestore {
  return getFirestore(getAdminAppInstance());
}

export async function verifyAdminRequest(authHeader?: string): Promise<{ uid: string; email: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new DjNightError('Admin authentication required.', 401);
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new DjNightError('Invalid authentication token.', 401);
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
    }
  );

  if (!res.ok) {
    throw new DjNightError('Invalid or expired admin session. Please sign in again.', 401);
  }

  const data = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string }>;
  };
  const account = data.users?.[0];
  const email = (account?.email || '').toLowerCase();
  if (!account?.localId || !email || !ADMIN_EMAILS.includes(email)) {
    throw new DjNightError('Not authorized for admin operations.', 403);
  }

  return { uid: account.localId, email };
}

export function getDjNightSlotConfig(slotId: string): DjNightSlotConfig {
  const slot = DJ_NIGHT_SLOTS.find((s) => s.id === slotId);
  if (!slot) {
    throw new DjNightError('Invalid DJ Night time slot selected', 400);
  }
  return slot;
}

export function slotDocId(slotId: string): string {
  return `${DJ_NIGHT_DEAL_ID}_${slotId}`;
}

/**
 * Authoritative backend GST-inclusive calculation.
 * Base: ₹299.00, SGST: 9% (₹26.91), CGST: 9% (₹26.91), Total GST: 18% -> ₹352.82 per ticket.
 */
export function calculateDjNightPricing(
  participantsCount: number,
  maxParticipants = 25
): DjNightPricing {
  if (!Number.isInteger(participantsCount) || participantsCount < 1 || participantsCount > maxParticipants) {
    throw new DjNightError(`Participants count must be between 1 and ${maxParticipants}`, 400);
  }

  const basePerTicketPaise = DJ_NIGHT_BASE_PRICE_PAISE;
  const sgstPerTicketPaise = Math.round(basePerTicketPaise * DJ_NIGHT_SGST_RATE); // 2691
  const cgstPerTicketPaise = Math.round(basePerTicketPaise * DJ_NIGHT_CGST_RATE); // 2691
  const finalPerTicketPaise = basePerTicketPaise + sgstPerTicketPaise + cgstPerTicketPaise; // 35282

  const totalBasePaise = basePerTicketPaise * participantsCount;
  const totalSgstPaise = sgstPerTicketPaise * participantsCount;
  const totalCgstPaise = cgstPerTicketPaise * participantsCount;
  const totalGstPaise = totalSgstPaise + totalCgstPaise;
  const totalPayablePaise = finalPerTicketPaise * participantsCount;

  return {
    participantsCount,
    basePerTicketPaise,
    sgstPerTicketPaise,
    cgstPerTicketPaise,
    finalPerTicketPaise,
    totalBasePaise,
    totalSgstPaise,
    totalCgstPaise,
    totalGstPaise,
    totalPayablePaise,
    totalPayableInr: Number((totalPayablePaise / 100).toFixed(2)),
  };
}

function pruneHolds(
  rawHolds: Record<string, SlotHold> | undefined,
  now: number
): { activeHolds: Record<string, SlotHold>; heldCount: number } {
  const activeHolds: Record<string, SlotHold> = {};
  let heldCount = 0;

  if (rawHolds && typeof rawHolds === 'object') {
    for (const [id, hold] of Object.entries(rawHolds)) {
      if (hold && typeof hold.expiresAt === 'number' && hold.expiresAt > now && hold.participantsCount > 0) {
        activeHolds[id] = hold;
        heldCount += hold.participantsCount;
      }
    }
  }

  return { activeHolds, heldCount };
}

export async function getLiveDjNightAvailability(): Promise<SlotAvailabilityView[]> {
  const db = getAdminDb();
  const now = Date.now();
  const refs = DJ_NIGHT_SLOTS.map((slot) => db.collection('eventSlots').doc(slotDocId(slot.id)));
  const snaps = await db.getAll(...refs);

  return DJ_NIGHT_SLOTS.map((slot, index) => {
    const snap = snaps[index];
    const data = snap.exists ? (snap.data() as Partial<SlotDocData>) : {};
    const booked = typeof data.bookedCount === 'number' ? data.bookedCount : 0;
    const { heldCount } = pruneHolds(data.activeHolds, now);
    const remaining = Math.max(0, slot.capacity - booked - heldCount);
    const overload = Math.max(0, booked - slot.capacity);

    return {
      id: slot.id,
      label: slot.label,
      capacity: slot.capacity,
      booked,
      held: heldCount,
      remaining,
      overload,
      soldOut: remaining === 0,
    };
  });
}

export async function reserveDjNightSeats(params: {
  slotId: string;
  participantsCount: number;
  reservationId: string;
  bookingId: string;
}): Promise<{ slot: DjNightSlotConfig; expiresAt: number; remainingAfterHold: number }> {
  const slot = getDjNightSlotConfig(params.slotId);
  const db = getAdminDb();
  const slotRef = db.collection('eventSlots').doc(slotDocId(slot.id));
  const now = Date.now();
  const expiresAt = now + DJ_NIGHT_HOLD_TTL_MS;

  const remainingAfterHold = await db.runTransaction(async (tx) => {
    const snap = await tx.get(slotRef);
    const existing = snap.exists ? (snap.data() as Partial<SlotDocData>) : {};
    const bookedCount = typeof existing.bookedCount === 'number' ? existing.bookedCount : 0;
    const { activeHolds, heldCount } = pruneHolds(existing.activeHolds, now);

    const remainingBefore = Math.max(0, slot.capacity - bookedCount - heldCount);
    if (params.participantsCount > remainingBefore) {
      throw new DjNightError(
        remainingBefore === 0
          ? `${slot.label} is sold out.`
          : `Only ${remainingBefore} seat${remainingBefore === 1 ? '' : 's'} remaining for ${slot.label}.`,
        409,
        { remaining: remainingBefore, slotId: slot.id }
      );
    }

    activeHolds[params.reservationId] = {
      participantsCount: params.participantsCount,
      expiresAt,
      createdAt: now,
      bookingId: params.bookingId,
    };

    tx.set(
      slotRef,
      {
        eventId: DJ_NIGHT_DEAL_ID,
        date: DJ_NIGHT_DATE,
        slotId: slot.id,
        label: slot.label,
        capacity: slot.capacity,
        bookedCount,
        activeHolds,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return remainingBefore - params.participantsCount;
  });

  return { slot, expiresAt, remainingAfterHold };
}

export async function recordDjNightPendingOrder(params: {
  orderId: string;
  reservationId: string;
  bookingId: string;
  slot: DjNightSlotConfig;
  pricing: DjNightPricing;
  expiresAt: number;
  userName: string;
  userEmail: string;
  userPhone: string;
  userId?: string;
}): Promise<void> {
  const db = getAdminDb();
  const batch = db.batch();

  const reservationRef = db.collection('eventReservations').doc(params.orderId);
  batch.set(reservationRef, {
    eventId: DJ_NIGHT_DEAL_ID,
    date: DJ_NIGHT_DATE,
    slotId: params.slot.id,
    slotLabel: params.slot.label,
    reservationId: params.reservationId,
    orderId: params.orderId,
    bookingId: params.bookingId,
    participantsCount: params.pricing.participantsCount,
    amountInr: params.pricing.totalPayableInr,
    amountPaise: params.pricing.totalPayablePaise,
    pricing: params.pricing,
    userName: params.userName,
    userEmail: params.userEmail,
    userPhone: params.userPhone,
    userId: params.userId || '',
    status: 'PENDING',
    expiresAt: params.expiresAt,
    createdAt: FieldValue.serverTimestamp(),
  });

  const bookingRef = db.collection('bookings').doc(params.orderId);
  batch.set(bookingRef, {
    eventType: DJ_NIGHT_DEAL_ID,
    slotId: params.slot.id,
    duration: 60,
    date: DJ_NIGHT_DATE,
    time: params.slot.label,
    bookingId: params.bookingId,
    userName: params.userName,
    userEmail: params.userEmail,
    userPhone: params.userPhone,
    participantsCount: params.pricing.participantsCount,
    amount: params.pricing.totalPayableInr,
    orderId: params.orderId,
    userId: params.userId || '',
    paymentStatus: 'PENDING',
    status: 'pending',
    createdAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();
}

export async function releaseDjNightHold(params: {
  slotId?: string;
  reservationId?: string;
  orderId?: string;
  reason?: string;
}): Promise<{ released: boolean }> {
  const db = getAdminDb();
  const now = Date.now();
  const reason = params.reason || 'Payment cancelled or failed';

  if (params.orderId) {
    const reservationRef = db.collection('eventReservations').doc(params.orderId);
    const bookingRef = db.collection('bookings').doc(params.orderId);

    return db.runTransaction(async (tx) => {
      // ALL reads must execute before ANY writes in a Firestore transaction
      const [resSnap, bookingSnap] = await Promise.all([
        tx.get(reservationRef),
        tx.get(bookingRef),
      ]);
      if (!resSnap.exists) {
        return { released: false };
      }

      const resData = resSnap.data() as Record<string, unknown>;
      if (resData.status === 'CONFIRMED') {
        return { released: false };
      }

      const resolvedSlotId = String(resData.slotId || params.slotId || '');
      const resolvedReservationId = String(resData.reservationId || params.reservationId || '');
      const slotRef = resolvedSlotId
        ? db.collection('eventSlots').doc(slotDocId(resolvedSlotId))
        : null;
      const slotSnap = slotRef ? await tx.get(slotRef) : null;

      // Now perform all writes
      if (slotRef && slotSnap && slotSnap.exists) {
        const slotData = slotSnap.data() as Partial<SlotDocData>;
        const { activeHolds } = pruneHolds(slotData.activeHolds, now);
        if (resolvedReservationId && activeHolds[resolvedReservationId]) {
          delete activeHolds[resolvedReservationId];
        }
        tx.update(slotRef, {
          activeHolds,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      tx.update(reservationRef, {
        status: 'RELEASED',
        failureReason: reason,
        releasedAt: FieldValue.serverTimestamp(),
      });

      if (bookingSnap.exists) {
        tx.update(bookingRef, {
          paymentStatus: 'FAILED',
          status: 'failed',
          failureReason: reason,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      return { released: true };
    });
  }

  if (params.slotId && params.reservationId) {
    const slotRef = db.collection('eventSlots').doc(slotDocId(params.slotId));
    return db.runTransaction(async (tx) => {
      const slotSnap = await tx.get(slotRef);
      if (!slotSnap.exists) return { released: false };
      const slotData = slotSnap.data() as Partial<SlotDocData>;
      const { activeHolds } = pruneHolds(slotData.activeHolds, now);
      if (activeHolds[params.reservationId!]) {
        delete activeHolds[params.reservationId!];
      }
      tx.update(slotRef, {
        activeHolds,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { released: true };
    });
  }

  return { released: false };
}

export async function confirmDjNightPayment(params: {
  orderId: string;
  paymentId: string;
}): Promise<{
  alreadyConfirmed: boolean;
  bookingId: string;
  slotId: string;
  slotLabel: string;
  date: string;
  participantsCount: number;
  amount: number;
  remainingSeats: number;
  userName: string;
  userEmail: string;
  userPhone: string;
}> {
  const db = getAdminDb();
  const reservationRef = db.collection('eventReservations').doc(params.orderId);
  const bookingRef = db.collection('bookings').doc(params.orderId);
  const now = Date.now();

  return db.runTransaction(async (tx) => {
    // ALL reads must execute before ANY writes in a Firestore transaction
    const [resSnap, bookingSnap] = await Promise.all([
      tx.get(reservationRef),
      tx.get(bookingRef),
    ]);
    if (!resSnap.exists) {
      throw new DjNightError('Booking reservation not found for this order.', 404);
    }

    const resData = resSnap.data() as Record<string, unknown>;
    const slotId = String(resData.slotId);
    const slot = getDjNightSlotConfig(slotId);
    const reservationId = String(resData.reservationId);
    const bookingId = String(resData.bookingId);
    const participantsCount = Number(resData.participantsCount);
    const amount = Number(resData.amountInr);
    const userName = String(resData.userName || 'Guest');
    const userEmail = String(resData.userEmail || '');
    const userPhone = String(resData.userPhone || '');

    const slotRef = db.collection('eventSlots').doc(slotDocId(slot.id));
    const slotSnap = await tx.get(slotRef);
    const slotData = slotSnap.exists ? (slotSnap.data() as Partial<SlotDocData>) : {};
    const bookedCount = typeof slotData.bookedCount === 'number' ? slotData.bookedCount : 0;
    const { activeHolds, heldCount } = pruneHolds(slotData.activeHolds, now);

    // Idempotency: prevent duplicate confirmation or duplicate seat deduction
    if (resData.status === 'CONFIRMED') {
      return {
        alreadyConfirmed: true,
        bookingId,
        slotId: slot.id,
        slotLabel: slot.label,
        date: DJ_NIGHT_DATE,
        participantsCount,
        amount,
        remainingSeats: Math.max(0, slot.capacity - bookedCount - heldCount),
        userName,
        userEmail,
        userPhone,
      };
    }

    const hadActiveHold = Boolean(activeHolds[reservationId]);
    if (hadActiveHold) {
      delete activeHolds[reservationId];
    }

    const remainingHeld = Object.values(activeHolds).reduce(
      (sum, hold) => sum + hold.participantsCount,
      0
    );

    const nextBookedCount = bookedCount + participantsCount;
    if (nextBookedCount + remainingHeld > slot.capacity) {
      throw new DjNightError(
        'Slot capacity was reached before payment could be confirmed. Please contact support for a refund.',
        409,
        { slotId: slot.id, remaining: Math.max(0, slot.capacity - bookedCount - remainingHeld) }
      );
    }

    // Now perform all writes (after all reads have completed)
    tx.set(
      slotRef,
      {
        eventId: DJ_NIGHT_DEAL_ID,
        date: DJ_NIGHT_DATE,
        slotId: slot.id,
        label: slot.label,
        capacity: slot.capacity,
        bookedCount: nextBookedCount,
        activeHolds,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.update(reservationRef, {
      status: 'CONFIRMED',
      paymentId: params.paymentId,
      confirmedAt: FieldValue.serverTimestamp(),
    });

    if (bookingSnap.exists) {
      tx.update(bookingRef, {
        paymentStatus: 'SUCCESS',
        status: 'confirmed',
        entrySource: 'ONLINE',
        paymentId: params.paymentId,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      tx.set(bookingRef, {
        eventType: DJ_NIGHT_DEAL_ID,
        entrySource: 'ONLINE',
        slotId: slot.id,
        duration: 60,
        date: DJ_NIGHT_DATE,
        time: slot.label,
        bookingId,
        userName,
        userEmail,
        userPhone,
        participantsCount,
        amount,
        orderId: params.orderId,
        paymentId: params.paymentId,
        userId: String(resData.userId || ''),
        paymentStatus: 'SUCCESS',
        status: 'confirmed',
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return {
      alreadyConfirmed: false,
      bookingId,
      slotId: slot.id,
      slotLabel: slot.label,
      date: DJ_NIGHT_DATE,
      participantsCount,
      amount,
      remainingSeats: Math.max(0, slot.capacity - nextBookedCount - remainingHeld),
      userName,
      userEmail,
      userPhone,
    };
  });
}

export async function createOfflineDjNightBooking(params: {
  slotId: string;
  participantsCount: number;
  userName: string;
  userEmail?: string;
  userPhone: string;
  paymentMode: string;
  notes?: string;
  adminEmail: string;
}): Promise<{
  docId: string;
  bookingId: string;
  slotId: string;
  slotLabel: string;
  date: string;
  participantsCount: number;
  amount: number;
  remainingSeats: number;
  userName: string;
  userEmail: string;
  userPhone: string;
  paymentMode: string;
  isOverload: boolean;
  overloadSeats: number;
}> {
  const slot = getDjNightSlotConfig(params.slotId);
  const pricing = calculateDjNightPricing(params.participantsCount, 50);
  const userName = params.userName.trim();
  const userPhone = params.userPhone.trim();
  const userEmail = (params.userEmail || '').trim();
  const paymentMode = params.paymentMode.trim() || 'Cash';

  if (!userName || !userPhone) {
    throw new DjNightError('Guest name and phone number are required.', 400);
  }

  const db = getAdminDb();
  const slotRef = db.collection('eventSlots').doc(slotDocId(slot.id));
  const bookingId = 'HF-NY-OFF-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  const bookingRef = db.collection('bookings').doc();
  const now = Date.now();

  const { remainingSeats, isOverload, overloadSeats } = await db.runTransaction(async (tx) => {
    const slotSnap = await tx.get(slotRef);
    const slotData = slotSnap.exists ? (slotSnap.data() as Partial<SlotDocData>) : {};
    const bookedCount = typeof slotData.bookedCount === 'number' ? slotData.bookedCount : 0;
    const { activeHolds, heldCount } = pruneHolds(slotData.activeHolds, now);

    // Admin offline entries are allowed to exceed the 25-seat public cap (flagged as overload)
    const nextBookedCount = bookedCount + pricing.participantsCount;
    const overloadCount = Math.max(0, nextBookedCount - slot.capacity);
    const entryIsOverload = nextBookedCount > slot.capacity;

    tx.set(
      slotRef,
      {
        eventId: DJ_NIGHT_DEAL_ID,
        date: DJ_NIGHT_DATE,
        slotId: slot.id,
        label: slot.label,
        capacity: slot.capacity,
        bookedCount: nextBookedCount,
        activeHolds,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(bookingRef, {
      eventType: DJ_NIGHT_DEAL_ID,
      entrySource: 'OFFLINE',
      isOverload: entryIsOverload,
      overloadSeats: overloadCount,
      paymentMode,
      notes: (params.notes || '').trim(),
      addedBy: params.adminEmail,
      slotId: slot.id,
      duration: 60,
      date: DJ_NIGHT_DATE,
      time: slot.label,
      bookingId,
      userName,
      userEmail,
      userPhone,
      participantsCount: pricing.participantsCount,
      amount: pricing.totalPayableInr,
      paymentStatus: 'SUCCESS',
      status: 'confirmed',
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      remainingSeats: Math.max(0, slot.capacity - nextBookedCount - heldCount),
      isOverload: entryIsOverload,
      overloadSeats: overloadCount,
    };
  });

  return {
    docId: bookingRef.id,
    bookingId,
    slotId: slot.id,
    slotLabel: slot.label,
    date: DJ_NIGHT_DATE,
    participantsCount: pricing.participantsCount,
    amount: pricing.totalPayableInr,
    remainingSeats,
    userName,
    userEmail,
    userPhone,
    paymentMode,
    isOverload,
    overloadSeats,
  };
}

export async function cancelDjNightBooking(params: {
  bookingDocId: string;
  adminEmail: string;
}): Promise<{ cancelled: boolean; releasedSeats: number }> {
  const db = getAdminDb();
  const bookingRef = db.collection('bookings').doc(params.bookingDocId);
  const now = Date.now();

  return db.runTransaction(async (tx) => {
    const bookingSnap = await tx.get(bookingRef);
    if (!bookingSnap.exists) {
      throw new DjNightError('Booking not found.', 404);
    }

    const data = bookingSnap.data() as Record<string, unknown>;
    if (data.eventType !== DJ_NIGHT_DEAL_ID) {
      throw new DjNightError('Not a DJ Night 2027 booking.', 400);
    }

    if (data.paymentStatus === 'CANCELLED_REFUNDED') {
      return { cancelled: true, releasedSeats: 0 };
    }

    const slotId = String(data.slotId || '');
    const participantsCount = Number(data.participantsCount || 0);
    const wasConfirmed = data.paymentStatus === 'SUCCESS' || data.paymentStatus === 'COMPLETED';

    if (wasConfirmed && slotId && participantsCount > 0) {
      const slotRef = db.collection('eventSlots').doc(slotDocId(slotId));
      const slotSnap = await tx.get(slotRef);
      if (slotSnap.exists) {
        const slotData = slotSnap.data() as Partial<SlotDocData>;
        const bookedCount = typeof slotData.bookedCount === 'number' ? slotData.bookedCount : 0;
        const { activeHolds } = pruneHolds(slotData.activeHolds, now);
        tx.update(slotRef, {
          bookedCount: Math.max(0, bookedCount - participantsCount),
          activeHolds,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    tx.update(bookingRef, {
      paymentStatus: 'CANCELLED_REFUNDED',
      status: 'cancelled',
      cancelledBy: params.adminEmail,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { cancelled: true, releasedSeats: wasConfirmed ? participantsCount : 0 };
  });
}
