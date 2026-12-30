import React, { useState, useEffect, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Sparkles,
  RefreshCw,
  PlusCircle,
  Users,
  Clock,
  CheckCircle2,
  XCircle,
  Loader2,
  Mail,
} from 'lucide-react';
import { toast } from 'sonner';
import { auth } from '@/lib/firebase';
import { listBookings, type BookingInput, type WithMeta } from '@/lib/submissions';
import {
  DJ_NIGHT_DATE_DISPLAY,
  DJ_NIGHT_DEAL_ID,
  calculateDjNightPayableInr,
  formatInrAmount,
  type DjNightSlotAvailability,
} from '@/lib/djNight';
import PremiumButton from '@/components/ui/PremiumButton';
import { cn } from '@/lib/utils';

type DjBookingRow = BookingInput &
  WithMeta & {
    eventType?: string;
    entrySource?: 'ONLINE' | 'OFFLINE';
    paymentMode?: string;
    slotId?: string;
    notes?: string;
    addedBy?: string;
  };

const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Complimentary'] as const;

const DjNightAdminPanel: React.FC = () => {
  const qc = useQueryClient();

  const [slots, setSlots] = useState<DjNightSlotAvailability[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const [filter, setFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE' | 'CANCELLED'>('ALL');
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);

  // Offline entry form state
  const [form, setForm] = useState({
    userName: '',
    userPhone: '',
    userEmail: '',
    slotId: '21:00-22:00',
    participantsCount: 1,
    paymentMode: 'Cash',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);

  const fetchSlots = useCallback(async () => {
    setLoadingSlots(true);
    setSlotsError(null);
    try {
      const res = await fetch('/api/dj-night', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.slots)) {
        throw new Error(data.error || 'Could not load DJ Night slot availability.');
      }
      setSlots(data.slots);
    } catch (err: unknown) {
      setSlotsError(err instanceof Error ? err.message : 'Failed to load slots');
    } finally {
      setLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    fetchSlots();
  }, [fetchSlots]);

  const { data: allBookings = [], isLoading: loadingBookings } = useQuery({
    queryKey: ['admin-bookings'],
    queryFn: listBookings,
  });

  const djBookings = (allBookings as DjBookingRow[]).filter(
    (b) => b.eventType === DJ_NIGHT_DEAL_ID
  );

  const filteredBookings = djBookings.filter((b) => {
    if (filter === 'ALL') return true;
    if (filter === 'ONLINE') return (b.entrySource || 'ONLINE') === 'ONLINE';
    if (filter === 'OFFLINE') return b.entrySource === 'OFFLINE';
    if (filter === 'CANCELLED') return b.paymentStatus === 'CANCELLED_REFUNDED';
    return true;
  });

  const selectedSlot = slots.find((s) => s.id === form.slotId);
  const maxAllowed = selectedSlot ? Math.max(1, selectedSlot.remaining) : 25;
  const totalPayable = calculateDjNightPayableInr(form.participantsCount);

  useEffect(() => {
    if (selectedSlot && selectedSlot.remaining > 0 && form.participantsCount > selectedSlot.remaining) {
      setForm((prev) => ({ ...prev, participantsCount: selectedSlot.remaining }));
    }
  }, [selectedSlot, form.participantsCount]);

  const handleCreateOffline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.userName.trim() || !form.userPhone.trim()) {
      toast.error('Please enter guest name and phone number.');
      return;
    }
    if (selectedSlot && selectedSlot.soldOut) {
      toast.error(`${selectedSlot.label} is sold out.`);
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      toast.error('Admin session expired. Please sign in again.');
      return;
    }

    setSubmitting(true);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/dj-night', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'createOfflineEntry',
          payload: form,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to add offline entry');
      }

      const emailNote = data.email?.sent
        ? ' Confirmation email sent.'
        : form.userEmail.trim()
          ? ' (Email skipped or failed — check SMTP settings.)'
          : '';

      toast.success(`Offline entry ${data.booking.bookingId} confirmed!${emailNote}`);
      setForm((prev) => ({
        ...prev,
        userName: '',
        userPhone: '',
        userEmail: '',
        participantsCount: 1,
        notes: '',
      }));
      fetchSlots();
      qc.invalidateQueries({ queryKey: ['admin-bookings'] });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not save offline entry');
      fetchSlots();
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelAndRelease = async (booking: DjBookingRow) => {
    if (
      !window.confirm(
        `Cancel DJ Night booking ${booking.bookingId} (${booking.participantsCount} seats) and release seats back to live availability?`
      )
    ) {
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      toast.error('Admin session expired.');
      return;
    }

    setCancellingId(booking.id);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/dj-night', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'cancelBooking',
          payload: { bookingDocId: booking.id },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Cancel failed');
      }
      toast.success(
        `Cancelled ${booking.bookingId}. Released ${data.releasedSeats || 0} seat(s).`
      );
      fetchSlots();
      qc.invalidateQueries({ queryKey: ['admin-bookings'] });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel booking');
    } finally {
      setCancellingId(null);
    }
  };

  const handleSyncRazorpay = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      toast.error('Admin session expired.');
      return;
    }
    setReconciling(true);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/razorpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action: 'reconcileDjNightPayments', payload: {} }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Sync failed');
      }
      const count = Array.isArray(data.confirmed) ? data.confirmed.length : 0;
      if (count > 0) {
        toast.success(`Synced & confirmed ${count} captured Razorpay booking(s) and sent confirmation emails!`);
      } else {
        toast.info('All captured Razorpay payments are already synced.');
      }
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        toast.warning(`${data.errors.length} order(s) could not be reconciled (check capacity/logs).`);
      }
      fetchSlots();
      qc.invalidateQueries({ queryKey: ['admin-bookings'] });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Could not sync Razorpay payments');
    } finally {
      setReconciling(false);
    }
  };

  const confirmedCount = djBookings.filter((b) => b.paymentStatus === 'SUCCESS').length;
  const offlineCount = djBookings.filter(
    (b) => b.entrySource === 'OFFLINE' && b.paymentStatus === 'SUCCESS'
  ).length;
  const totalConfirmedGuests = djBookings
    .filter((b) => b.paymentStatus === 'SUCCESS')
    .reduce((sum, b) => sum + (b.participantsCount || 0), 0);

  return (
    <div className="space-y-6">
      {/* Header & Live Slot Overview */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" />
            New Year DJ Night 2027 — Live Slots &amp; Offline Entries
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            {DJ_NIGHT_DATE_DISPLAY} • {confirmedCount} confirmed bookings ({offlineCount} offline) •{' '}
            {totalConfirmedGuests} / 75 total seats booked
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={reconciling}
            onClick={handleSyncRazorpay}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-primary/50 bg-primary/15 hover:bg-primary/25 text-primary text-xs font-bold transition-colors disabled:opacity-50"
          >
            {reconciling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            {reconciling ? 'Syncing Razorpay…' : 'Sync Captured Razorpay Payments'}
          </button>
          <button
            type="button"
            onClick={() => {
              fetchSlots();
              qc.invalidateQueries({ queryKey: ['admin-bookings'] });
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-border/50 bg-card/40 hover:border-primary/50 text-xs font-bold transition-colors"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', loadingSlots && 'animate-spin')} />
            Refresh Live Counts
          </button>
        </div>
      </div>

      {/* 3 Live Slot Cards */}
      {slotsError ? (
        <div className="p-4 rounded-2xl bg-destructive/10 border border-destructive/30 text-sm text-destructive">
          {slotsError}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {slots.map((slot) => (
            <div
              key={slot.id}
              className={cn(
                'p-5 rounded-2xl border bg-card/40 space-y-3',
                slot.soldOut ? 'border-destructive/40' : 'border-border/40'
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-primary" /> {slot.label}
                </span>
                <span
                  className={cn(
                    'text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-full',
                    slot.soldOut
                      ? 'bg-destructive/20 text-destructive'
                      : 'bg-primary/15 text-primary'
                  )}
                >
                  {slot.soldOut ? 'SOLD OUT' : `${slot.remaining} left`}
                </span>
              </div>
              <div className="flex items-end justify-between text-xs text-muted-foreground">
                <span>
                  Booked: <strong className="text-foreground">{slot.booked}</strong> / {slot.capacity}
                </span>
                {slot.held > 0 && (
                  <span className="text-amber-400 font-semibold">{slot.held} held in checkout</span>
                )}
              </div>
              <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
                <div
                  className={cn('h-full transition-all', slot.soldOut ? 'bg-destructive' : 'bg-primary')}
                  style={{ width: `${Math.min(100, ((slot.booked + slot.held) / slot.capacity) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Offline Entry Form */}
      <form
        onSubmit={handleCreateOffline}
        className="p-6 rounded-3xl border border-primary/30 bg-card/30 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-base font-bold flex items-center gap-2 text-primary">
            <PlusCircle className="w-5 h-5" /> Add Offline / Walk-in Entry (DJ Night 2027)
          </h3>
          <span className="text-xs text-muted-foreground">
            Deducts live seats immediately &amp; emails ticket if email is entered
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block mb-1.5">
              Guest Name *
            </label>
            <input
              type="text"
              required
              placeholder="Full Name"
              value={form.userName}
              onChange={(e) => setForm({ ...form, userName: e.target.value })}
              className="w-full bg-background border border-border/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block mb-1.5">
              Phone Number *
            </label>
            <input
              type="tel"
              required
              placeholder="9876543210"
              value={form.userPhone}
              onChange={(e) => setForm({ ...form, userPhone: e.target.value })}
              className="w-full bg-background border border-border/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block mb-1.5">
              Email (for Ticket Confirmation)
            </label>
            <input
              type="email"
              placeholder="guest@example.com (optional)"
              value={form.userEmail}
              onChange={(e) => setForm({ ...form, userEmail: e.target.value })}
              className="w-full bg-background border border-border/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block mb-1.5">
              DJ Night Slot *
            </label>
            <select
              value={form.slotId}
              onChange={(e) => setForm({ ...form, slotId: e.target.value })}
              className="w-full bg-background border border-border/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
            >
              {slots.map((s) => (
                <option key={s.id} value={s.id} disabled={s.soldOut}>
                  {s.label} — {s.soldOut ? 'SOLD OUT' : `${s.remaining} seats left`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block mb-1.5">
              Participants (Max {maxAllowed})
            </label>
            <div className="flex items-center gap-3 bg-background border border-border/50 rounded-xl px-3.5 py-1.5">
              <Users className="w-4 h-4 text-primary" />
              <button
                type="button"
                disabled={form.participantsCount <= 1}
                onClick={() =>
                  setForm((p) => ({ ...p, participantsCount: Math.max(1, p.participantsCount - 1) }))
                }
                className="w-7 h-7 rounded-full bg-primary/20 text-primary font-bold disabled:opacity-40"
              >
                -
              </button>
              <span className="font-bold text-sm w-6 text-center">{form.participantsCount}</span>
              <button
                type="button"
                disabled={form.participantsCount >= maxAllowed}
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    participantsCount: Math.min(maxAllowed, p.participantsCount + 1),
                  }))
                }
                className="w-7 h-7 rounded-full bg-primary/20 text-primary font-bold disabled:opacity-40"
              >
                +
              </button>
              <span className="ml-auto text-xs font-bold text-primary">
                ₹{formatInrAmount(totalPayable)}
              </span>
            </div>
          </div>

          <div>
            <label className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block mb-1.5">
              Payment Mode
            </label>
            <select
              value={form.paymentMode}
              onChange={(e) => setForm({ ...form, paymentMode: e.target.value })}
              className="w-full bg-background border border-border/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
            >
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="text"
            placeholder="Optional notes (e.g. receipt ref, walk-in counter)"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="flex-1 bg-background border border-border/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
          />
          <PremiumButton
            type="submit"
            disabled={submitting || Boolean(selectedSlot?.soldOut)}
            className="px-6 py-2.5 text-sm"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Saving…
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" /> Confirm Offline Entry (₹{formatInrAmount(totalPayable)})
              </>
            )}
          </PremiumButton>
        </div>
      </form>

      {/* DJ Night Bookings List */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold">DJ Night 2027 Entries ({filteredBookings.length})</h3>
          <div className="flex items-center gap-1.5">
            {(['ALL', 'ONLINE', 'OFFLINE', 'CANCELLED'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={cn(
                  'px-3 py-1.5 rounded-xl text-xs font-bold transition-colors',
                  filter === tab
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-card/40 border border-border/40 text-muted-foreground hover:text-foreground'
                )}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {loadingBookings ? (
          <div className="p-8 text-center text-muted-foreground text-sm">Loading DJ Night entries…</div>
        ) : filteredBookings.length === 0 ? (
          <div className="p-10 rounded-2xl border border-border/40 bg-card/20 text-center text-sm text-muted-foreground">
            No DJ Night 2027 entries found for this filter.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border/40 bg-card/20">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border/40 bg-card/40 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="p-3.5">Booking ID</th>
                  <th className="p-3.5">Guest</th>
                  <th className="p-3.5">Source</th>
                  <th className="p-3.5">Slot</th>
                  <th className="p-3.5">Guests</th>
                  <th className="p-3.5">Amount</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/30">
                {filteredBookings.map((b) => {
                  const isConfirmed = b.paymentStatus === 'SUCCESS' || b.paymentStatus === 'COMPLETED';
                  const isOffline = b.entrySource === 'OFFLINE';
                  return (
                    <tr key={b.id} className="hover:bg-card/30">
                      <td className="p-3.5 font-mono font-bold text-primary whitespace-nowrap">
                        {b.bookingId}
                      </td>
                      <td className="p-3.5">
                        <div className="font-bold text-foreground">{b.userName}</div>
                        <div className="text-[11px] text-muted-foreground font-mono">{b.userPhone}</div>
                        {b.userEmail && (
                          <div className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                            <Mail className="w-3 h-3" /> {b.userEmail}
                          </div>
                        )}
                      </td>
                      <td className="p-3.5 whitespace-nowrap">
                        <span
                          className={cn(
                            'px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase',
                            isOffline
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                          )}
                        >
                          {isOffline ? `Offline (${b.paymentMode || 'Cash'})` : 'Online'}
                        </span>
                      </td>
                      <td className="p-3.5 font-semibold whitespace-nowrap">{b.time}</td>
                      <td className="p-3.5 font-bold">{b.participantsCount}</td>
                      <td className="p-3.5 font-bold whitespace-nowrap">
                        ₹{formatInrAmount(Number(b.amount || 0))}
                      </td>
                      <td className="p-3.5 whitespace-nowrap">
                        <span
                          className={cn(
                            'px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase',
                            isConfirmed
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : b.paymentStatus === 'CANCELLED_REFUNDED'
                                ? 'bg-destructive/20 text-destructive'
                                : 'bg-muted text-muted-foreground'
                          )}
                        >
                          {b.paymentStatus || 'PENDING'}
                        </span>
                      </td>
                      <td className="p-3.5 text-right whitespace-nowrap">
                        {isConfirmed && (
                          <button
                            type="button"
                            disabled={cancellingId === b.id}
                            onClick={() => handleCancelAndRelease(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-destructive/15 text-destructive hover:bg-destructive/25 text-[11px] font-bold transition-colors disabled:opacity-50"
                          >
                            {cancellingId === b.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <XCircle className="w-3 h-3" />
                            )}
                            Cancel &amp; Release
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default DjNightAdminPanel;
