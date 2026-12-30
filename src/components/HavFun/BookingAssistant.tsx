import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Calendar as CalendarIcon, 
  Clock, 
  Users, 
  ChevronRight, 
  CheckCircle2, 
  AlertCircle,
  ArrowRight,
  Sparkles,
  CreditCard,
  RefreshCw,
  Loader2
} from 'lucide-react';
import { format, addDays, isBefore, startOfDay } from 'date-fns';
import { toast } from 'sonner';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import PremiumButton from '@/components/ui/PremiumButton';
import { submitBooking, recordBookingAttempt, updateBookingStatus } from '@/lib/submissions';
import { usePricing } from '@/hooks/useContent';
import { useAuth } from '@/context/AuthContext';
import {
  DJ_NIGHT_DATE_DISPLAY,
  DJ_NIGHT_DEAL_ID,
  DJ_NIGHT_EVENT_NAME,
  DJ_NIGHT_FINAL_TICKET_INR,
  calculateDjNightPayableInr,
  formatInrAmount,
  type DjNightSlotAvailability,
} from '@/lib/djNight';

interface BookingSlot {
  time: string;
  capacity: number;
  booked: number;
}

const GENERATED_SLOTS = [
  "09:00", "09:30", "10:00", "10:30", "11:00", "11:30", 
  "12:00", "12:30", "13:00", "13:30", "14:00", "14:30", 
  "15:00", "15:30", "16:00", "16:30", "17:00", "17:30", 
  "18:00", "18:30", "19:00", "19:30", "20:00"
];

// Helper to load Razorpay script
const loadRazorpayScript = () => {
  return new Promise((resolve) => {
    if (document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]')) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => {
      resolve(true);
    };
    script.onerror = () => {
      resolve(false);
    };
    document.body.appendChild(script);
  });
};

const BookingAssistant = () => {
  const [searchParams] = useSearchParams();
  const isDjNight = searchParams.get('deal') === DJ_NIGHT_DEAL_ID;

  const { user, signInWithGoogle } = useAuth();
  const { data: pricingData } = usePricing();
  const durations = [
    { label: '30 Minutes', value: 30, price: pricingData?.basic[30] || 350 },
    { label: '1 Hour', value: 60, price: pricingData?.basic[60] || 550 },
  ];

  // State for booking steps (regular flow)
  const [duration, setDuration] = useState<number | null>(null);
  const [date, setDate] = useState<Date | undefined>(() =>
    isDjNight ? new Date(2026, 11, 31) : undefined
  );
  const [selectedTime, setSelectedTime] = useState<string | null>(null);

  // State for DJ Night live backend availability
  const [djSlots, setDjSlots] = useState<DjNightSlotAvailability[]>([]);
  const [djSelectedSlotId, setDjSelectedSlotId] = useState<string | null>(null);
  const [djLoadingSlots, setDjLoadingSlots] = useState(false);
  const [djSlotsError, setDjSlotsError] = useState<string | null>(null);
  const [confirmedSlotLabel, setConfirmedSlotLabel] = useState<string>('');
  
  // State for user details
  const [userDetails, setUserDetails] = useState({
    name: user?.displayName || '',
    email: user?.email || '',
    phone: '',
    participantsCount: 1,
  });

  useEffect(() => {
    if (user) {
      setUserDetails(prev => ({
        ...prev,
        name: prev.name || user.displayName || '',
        email: prev.email || user.email || '',
      }));
    }
  }, [user]);

  const [bookingConfirmed, setBookingConfirmed] = useState(false);
  const [bookingId, setBookingId] = useState('');
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const fetchDjNightAvailability = useCallback(async (silent = false) => {
    if (!silent) setDjLoadingSlots(true);
    setDjSlotsError(null);
    try {
      const res = await fetch('/api/dj-night', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.slots)) {
        throw new Error(data.error || 'Could not load live seat availability.');
      }
      setDjSlots(data.slots);
      setDjSelectedSlotId((prevId) => {
        if (!prevId) return null;
        const match = (data.slots as DjNightSlotAvailability[]).find((s) => s.id === prevId);
        return match && !match.soldOut ? prevId : null;
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch live availability.';
      setDjSlotsError(msg);
    } finally {
      if (!silent) setDjLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    if (isDjNight) {
      setBookingConfirmed(false);
      setDate(new Date(2026, 11, 31));
      fetchDjNightAvailability();
      const interval = window.setInterval(() => {
        fetchDjNightAvailability(true);
      }, 30000);
      return () => window.clearInterval(interval);
    } else {
      setBookingConfirmed(false);
      setDate(undefined);
      setDuration(null);
      setSelectedTime(null);
    }
  }, [isDjNight, fetchDjNightAvailability]);

  const selectedDjSlot = djSlots.find((s) => s.id === djSelectedSlotId) || null;
  const maxDjParticipants = selectedDjSlot ? Math.max(1, selectedDjSlot.remaining) : 25;

  // Clamp participants count whenever the selected DJ slot's remaining capacity drops below it
  useEffect(() => {
    if (isDjNight && selectedDjSlot && selectedDjSlot.remaining > 0) {
      setUserDetails((prev) =>
        prev.participantsCount > selectedDjSlot.remaining
          ? { ...prev, participantsCount: selectedDjSlot.remaining }
          : prev
      );
    }
  }, [isDjNight, selectedDjSlot]);

  // Mock slot data generation based on date (regular booking flow only)
  useEffect(() => {
    if (!isDjNight && date) {
      const newSlots = GENERATED_SLOTS.map(time => ({
        time,
        capacity: 30,
        booked: Math.floor(Math.random() * 35) > 25 ? 30 : Math.floor(Math.random() * 25)
      }));
      setSlots(newSlots);
      setSelectedTime(null);
    }
  }, [date, isDjNight]);

  useEffect(() => {
    loadRazorpayScript();
  }, []);

  const calculateAmount = () => {
    if (isDjNight) {
      return calculateDjNightPayableInr(userDetails.participantsCount);
    }
    const selectedDuration = durations.find(d => d.value === duration);
    if (!selectedDuration) return 0;
    return selectedDuration.price * userDetails.participantsCount;
  };

  const releaseDjHold = async (orderId: string, reason: string) => {
    try {
      await fetch('/api/dj-night', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'releaseHold', payload: { orderId, reason } }),
      });
    } catch (err) {
      console.warn('Could not release temporary seat hold:', err);
    } finally {
      fetchDjNightAvailability(true);
    }
  };

  const handleDjNightBooking = async () => {
    if (!selectedDjSlot || selectedDjSlot.soldOut) {
      toast.error('Please select an available DJ Night time slot.');
      return;
    }
    if (userDetails.participantsCount < 1 || userDetails.participantsCount > selectedDjSlot.remaining) {
      toast.error(`Only ${selectedDjSlot.remaining} seat(s) remaining for ${selectedDjSlot.label}.`);
      return;
    }
    if (!userDetails.phone) {
      toast.error('Please enter your phone number.');
      return;
    }

    let activeUser = user;
    if (!activeUser) {
      toast.info('Please sign in with Google to confirm your booking');
      activeUser = await signInWithGoogle();
      if (!activeUser) {
        toast.error('Google sign-in required to complete booking');
        return;
      }
    }

    const currentName = userDetails.name || activeUser.displayName || 'Guest';
    const currentEmail = userDetails.email || activeUser.email || '';
    if (!currentEmail) {
      toast.error('Email is required to receive ticket confirmation');
      return;
    }

    setIsSaving(true);
    let createdOrderId = '';
    let verificationStarted = false;

    try {
      const orderRes = await fetch('/api/razorpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'createOrder',
          payload: {
            deal: DJ_NIGHT_DEAL_ID,
            slotId: selectedDjSlot.id,
            participantsCount: userDetails.participantsCount,
            userName: currentName,
            userEmail: currentEmail,
            userPhone: userDetails.phone,
            userId: activeUser.uid,
          },
        }),
      });

      let order;
      try {
        order = await orderRes.json();
      } catch {
        throw new Error(`Server returned status ${orderRes.status}. Please check Vercel logs.`);
      }

      if (!orderRes.ok || order.error) {
        if (orderRes.status === 409) {
          fetchDjNightAvailability(true);
        }
        throw new Error(order.error || `Failed to create order (${orderRes.status})`);
      }

      if (!order.id) {
        throw new Error('Invalid order response from server');
      }

      createdOrderId = order.id;

      const options = {
        key: import.meta.env.VITE_RAZORPAY_KEY_ID || 'rzp_live_TpNGPYfWSxfON0',
        amount: order.amount,
        currency: order.currency,
        name: 'HavFun Trampoline Park',
        description: `${DJ_NIGHT_EVENT_NAME} - ${selectedDjSlot.label} (${userDetails.participantsCount} ${userDetails.participantsCount === 1 ? 'Ticket' : 'Tickets'})`,
        order_id: order.id,
        handler: async function (response: any) {
          verificationStarted = true;
          try {
            toast.loading('Verifying payment...', { id: 'payment-verify' });
            const verifyRes = await fetch('/api/razorpay', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'verifyPayment',
                payload: {
                  ...response,
                  deal: DJ_NIGHT_DEAL_ID,
                },
              }),
            });
            const verifyData = await verifyRes.json();

            if (verifyRes.ok && verifyData.verified) {
              setBookingId(verifyData.bookingId || order.bookingId);
              setConfirmedSlotLabel(verifyData.slotLabel || selectedDjSlot.label);
              setBookingConfirmed(true);
              toast.success('Payment verified and booking confirmed!', { id: 'payment-verify' });
              fetchDjNightAvailability(true);
            } else {
              toast.error(verifyData.error || 'Payment verification failed.', { id: 'payment-verify' });
              fetchDjNightAvailability(true);
            }
          } catch {
            toast.error('Error confirming booking.', { id: 'payment-verify' });
          } finally {
            setIsSaving(false);
          }
        },
        prefill: {
          name: currentName,
          email: currentEmail,
          contact: userDetails.phone,
        },
        theme: {
          color: '#E11D48',
        },
        modal: {
          ondismiss: function () {
            setIsSaving(false);
            if (!verificationStarted && createdOrderId) {
              releaseDjHold(createdOrderId, 'Payment cancelled by user');
            }
          },
        },
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on('payment.failed', function (response: any) {
        console.warn('Payment failed or cancelled:', response.error);
        const reason = response.error?.description || response.error?.reason || 'Payment cancelled or failed';
        const isUserCancel =
          reason.toLowerCase().includes('cancel') ||
          reason.toLowerCase().includes('closed') ||
          response.error?.reason === 'payment_cancelled';

        if (!verificationStarted && createdOrderId) {
          releaseDjHold(createdOrderId, isUserCancel ? 'Payment cancelled by user' : reason);
        }

        setIsSaving(false);

        if (!isUserCancel) {
          toast.error(reason || 'Payment was not completed. Please try again.');
        }
      });
      rzp.open();
    } catch (error: any) {
      console.error('DJ Night booking error:', error);
      toast.error(error.message || 'Could not initiate payment. Please try again.');
      setIsSaving(false);
    }
  };

  const handleBooking = async () => {
    if (!(duration && date && selectedTime && userDetails.phone)) {
      toast.error('Please select duration, date, slot, and enter phone number.');
      return;
    }

    let activeUser = user;
    if (!activeUser) {
      toast.info('Please sign in with Google to confirm your booking');
      activeUser = await signInWithGoogle();
      if (!activeUser) {
        toast.error('Google sign-in required to complete booking');
        return;
      }
    }

    const currentName = userDetails.name || activeUser.displayName || 'Guest';
    const currentEmail = userDetails.email || activeUser.email || '';
    if (!currentEmail) {
      toast.error('Email is required to receive ticket confirmation');
      return;
    }
    
    setIsSaving(true);
    const amount = calculateAmount();
    const generatedBookingId = 'HF-' + Math.random().toString(36).substr(2, 9).toUpperCase();

    try {
      // 1. Create order on backend
      const orderRes = await fetch('/api/razorpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'createOrder', payload: { amount } })
      });
      
      let order;
      try {
        order = await orderRes.json();
      } catch (e) {
        throw new Error(`Server returned status ${orderRes.status}. Please check Vercel logs.`);
      }

      if (!orderRes.ok || order.error) {
        throw new Error(order.error || `Failed to create order (${orderRes.status})`);
      }

      if (!order.id) {
        throw new Error('Invalid order response from server');
      }

      // Record PENDING booking attempt in Firestore so Admin sees all attempts/drop-offs
      let firestoreDocId = '';
      try {
        firestoreDocId = await recordBookingAttempt({
          duration: duration as 30 | 60,
          date: format(date, 'yyyy-MM-dd'),
          time: selectedTime,
          bookingId: generatedBookingId,
          userName: currentName,
          userEmail: currentEmail,
          userPhone: userDetails.phone,
          participantsCount: userDetails.participantsCount,
          amount: amount,
          orderId: order.id,
          userId: activeUser.uid,
          paymentStatus: 'PENDING'
        });
      } catch (err) {
        console.warn('Could not record pending attempt:', err);
      }

      // 2. Open Razorpay Checkout
      const options = {
        key: import.meta.env.VITE_RAZORPAY_KEY_ID || 'rzp_live_TpNGPYfWSxfON0', // Key ID
        amount: order.amount,
        currency: order.currency,
        name: 'HavFun Trampoline Park',
        description: `Ticket Booking - ${userDetails.participantsCount} Participants`,
        order_id: order.id,
        handler: async function (response: any) {
          try {
            toast.loading('Verifying payment...', { id: 'payment-verify' });
            // 3. Verify payment
            const verifyRes = await fetch('/api/razorpay', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'verifyPayment', payload: response })
            });
            const verifyData = await verifyRes.json();

            if (verifyData.verified) {
              // 4. Update status in Firestore to SUCCESS
              if (firestoreDocId) {
                await updateBookingStatus(firestoreDocId, 'SUCCESS', {
                  paymentId: response.razorpay_payment_id,
                });
              } else {
                await submitBooking({
                  duration: duration as 30 | 60,
                  date: format(date, 'yyyy-MM-dd'),
                  time: selectedTime,
                  bookingId: generatedBookingId,
                  userName: currentName,
                  userEmail: currentEmail,
                  userPhone: userDetails.phone,
                  participantsCount: userDetails.participantsCount,
                  amount: amount,
                  paymentId: response.razorpay_payment_id,
                  orderId: response.razorpay_order_id,
                  userId: activeUser.uid,
                  paymentStatus: 'SUCCESS'
                });
              }
              
              setBookingId(generatedBookingId);
              setBookingConfirmed(true);
              toast.success('Payment verified and booking confirmed!', { id: 'payment-verify' });
            } else {
              if (firestoreDocId) {
                await updateBookingStatus(firestoreDocId, 'FAILED', {
                  failureReason: 'Payment verification failed'
                });
              }
              toast.error('Payment verification failed.', { id: 'payment-verify' });
            }
          } catch (error) {
             toast.error('Error confirming booking.', { id: 'payment-verify' });
          } finally {
             setIsSaving(false);
          }
        },
        prefill: {
          name: currentName,
          email: currentEmail,
          contact: userDetails.phone
        },
        theme: {
          color: '#E11D48'
        },
        modal: {
          ondismiss: function () {
            setIsSaving(false);
            if (firestoreDocId) {
              updateBookingStatus(firestoreDocId, 'FAILED', {
                failureReason: 'Payment cancelled by user'
              }).catch(console.error);
            }
          }
        }
      };

      const rzp = new (window as any).Razorpay(options);
      rzp.on('payment.failed', function (response: any) {
         console.warn('Payment failed or cancelled:', response.error);
         const reason = response.error?.description || response.error?.reason || 'Payment cancelled or failed';
         const isUserCancel = 
           reason.toLowerCase().includes('cancel') || 
           reason.toLowerCase().includes('closed') ||
           response.error?.reason === 'payment_cancelled';

         if (firestoreDocId) {
           updateBookingStatus(firestoreDocId, 'FAILED', {
             failureReason: isUserCancel ? 'Payment cancelled by user' : reason
           }).catch(console.error);
         }

         setIsSaving(false);

         // Only show alert for actual bank/gateway failures, NOT when user cancels
         if (!isUserCancel) {
           toast.error(reason || 'Payment was not completed. Please try again.');
         }
      });
      rzp.open();
    } catch (error: any) {
      console.error('Booking error:', error);
      toast.error(error.message || 'Could not initiate payment. Please try again.');
      setIsSaving(false);
    }
  };

  const getNextAvailableSlot = () => {
    return slots.find(s => s.booked < s.capacity);
  };

  const renderUserDetails = () => (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-black uppercase tracking-[0.3em] text-primary flex items-center gap-2">
          <Users className="w-4 h-4" /> Guest Details
        </h3>
        {user ? (
          <span className="text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Google Verified
          </span>
        ) : null}
      </div>

      {!user ? (
        <div className="p-4 rounded-2xl bg-card/60 border border-border/60 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-left">
            <p className="text-sm font-semibold text-foreground">Sign in with Google</p>
            <p className="text-xs text-muted-foreground">Auto-fill details and view booking history in your Profile</p>
          </div>
          <button
            type="button"
            onClick={() => signInWithGoogle()}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-background border border-border/80 hover:border-primary text-xs font-bold flex items-center justify-center gap-2 transition-all hover:scale-[1.02] shadow-sm"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            Sign in with Google
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <input 
          type="text" 
          placeholder="Full Name" 
          required
          className="w-full bg-card/40 border border-border/40 rounded-xl px-4 py-3 outline-none focus:border-primary transition-colors"
          value={userDetails.name}
          onChange={(e) => setUserDetails({ ...userDetails, name: e.target.value })}
        />
        <input 
          type="email" 
          placeholder="Email Address" 
          required
          className="w-full bg-card/40 border border-border/40 rounded-xl px-4 py-3 outline-none focus:border-primary transition-colors"
          value={userDetails.email}
          onChange={(e) => setUserDetails({ ...userDetails, email: e.target.value })}
        />
        <input 
          type="tel" 
          placeholder="Phone Number (e.g. 9876543210)" 
          required
          className="w-full bg-card/40 border border-border/40 rounded-xl px-4 py-3 outline-none focus:border-primary transition-colors"
          value={userDetails.phone}
          onChange={(e) => setUserDetails({ ...userDetails, phone: e.target.value })}
        />
        <div className="flex items-center gap-4 bg-card/40 border border-border/40 rounded-xl px-4 py-2">
          <span className="text-sm font-bold text-muted-foreground flex-1">Participants:</span>
          <button 
            type="button"
            disabled={userDetails.participantsCount <= 1}
            className="w-8 h-8 flex items-center justify-center bg-primary/20 text-primary rounded-full hover:bg-primary/30 disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={() => setUserDetails(prev => ({ ...prev, participantsCount: Math.max(1, prev.participantsCount - 1) }))}
          >
            -
          </button>
          <span className="font-bold w-6 text-center">{userDetails.participantsCount}</span>
          <button 
            type="button"
            disabled={isDjNight && userDetails.participantsCount >= maxDjParticipants}
            className="w-8 h-8 flex items-center justify-center bg-primary/20 text-primary rounded-full hover:bg-primary/30 disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={() =>
              setUserDetails(prev => ({
                ...prev,
                participantsCount: isDjNight
                  ? Math.min(maxDjParticipants, prev.participantsCount + 1)
                  : prev.participantsCount + 1,
              }))
            }
          >
            +
          </button>
        </div>
      </div>
    </div>
  );

  const renderDurationSelection = () => (
    <div className="space-y-4 sm:space-y-6">
      <h3 className="text-xs sm:text-sm font-black uppercase tracking-[0.3em] text-primary flex items-center gap-2">
        <Clock className="w-4 h-4" /> Select Duration
      </h3>
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {durations.map((d) => (
          <motion.button
            key={d.value}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => setDuration(d.value)}
            className={cn(
              "p-4 sm:p-6 rounded-2xl sm:rounded-3xl border-2 transition-all text-center group",
              duration === d.value 
                ? "border-primary bg-primary/10 text-primary shadow-neon" 
                : "border-border/40 hover:border-primary/30 bg-card/40"
            )}
          >
            <span className={cn(
              "text-base sm:text-xl font-bold block mb-1",
              duration === d.value ? "text-primary" : "text-foreground"
            )}>{d.label}</span>
            <span className="text-[9px] sm:text-[10px] uppercase tracking-widest text-muted-foreground group-hover:text-primary/70 transition-colors">
              ₹{d.price} / person
            </span>
          </motion.button>
        ))}
      </div>
    </div>
  );

  const renderDateSelection = () => (
    <div className="space-y-4 sm:space-y-6">
      <h3 className="text-xs sm:text-sm font-black uppercase tracking-[0.3em] text-primary flex items-center gap-2">
        <CalendarIcon className="w-4 h-4" /> Select Date
      </h3>
      <Popover>
        <PopoverTrigger asChild>
          <motion.button 
            whileHover={{ scale: 1.01 }}
            className={cn(
              "w-full p-4 sm:p-6 rounded-2xl sm:rounded-3xl border-2 transition-all text-left flex items-center justify-between group",
              date ? "border-primary bg-primary/10" : "border-border/40 bg-card/40"
            )}
          >
            <div className="flex items-center gap-3 sm:gap-4">
              <div className={cn(
                "p-2.5 sm:p-3 rounded-xl sm:rounded-2xl transition-colors",
                date ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              )}>
                <CalendarIcon className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div>
                <span className="text-base sm:text-lg font-bold block">
                  {date ? format(date, "PPP") : "Choose a Date"}
                </span>
                <span className="text-[9px] sm:text-[10px] uppercase tracking-widest text-muted-foreground">
                  Available Tomorrow & Beyond
                </span>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 sm:w-5 sm:h-5 text-muted-foreground group-hover:text-primary transition-all shrink-0" />
          </motion.button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0 rounded-2xl sm:rounded-[2rem] border-primary/20 bg-card/95 backdrop-blur-2xl max-w-[calc(100vw-32px)]" align="center">
          <Calendar
            mode="single"
            selected={date}
            onSelect={setDate}
            disabled={(d) => isBefore(d, startOfDay(new Date()))}
            initialFocus
            className="p-3 sm:p-4"
          />
        </PopoverContent>
      </Popover>
    </div>
  );

  const renderTimeSelection = () => {
    if (!date) return null;

    const nextAvailable = getNextAvailableSlot();
    const allFull = slots.length > 0 && slots.every(s => s.booked >= s.capacity);
    
    if (allFull) {
      return (
        <div className="p-6 rounded-3xl bg-secondary/10 border border-secondary/20 space-y-4">
          <div className="flex items-center gap-3 text-secondary">
            <AlertCircle className="w-6 h-6" />
            <h4 className="font-bold">Date Fully Booked</h4>
          </div>
          <p className="text-sm text-foreground/70">
            Apologies, but this date is currently at peak capacity. Would you like to try <strong>{format(addDays(date, 1), "PPP")}</strong> instead?
          </p>
          <PremiumButton 
            variant="secondary" 
            className="w-full"
            onClick={() => setDate(addDays(date, 1))}
          >
            Check Next Day <ChevronRight className="w-4 h-4 ml-2" />
          </PremiumButton>
        </div>
      );
    }

    return (
      <div className="space-y-4 sm:space-y-6">
        <h3 className="text-xs sm:text-sm font-black uppercase tracking-[0.3em] text-primary flex items-center gap-2">
          <Clock className="w-4 h-4" /> Select Time
        </h3>
        
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 sm:gap-3">
          {slots.map((slot) => {
            const isFull = slot.booked >= slot.capacity;
            const isSelected = selectedTime === slot.time;
            
            return (
              <motion.button
                key={slot.time}
                disabled={isFull}
                whileHover={!isFull ? { scale: 1.04 } : {}}
                whileTap={!isFull ? { scale: 0.96 } : {}}
                onClick={() => setSelectedTime(slot.time)}
                className={cn(
                  "p-2 sm:p-3 rounded-xl sm:rounded-2xl border transition-all text-center relative overflow-hidden",
                  isSelected 
                    ? "border-primary bg-primary text-primary-foreground shadow-neon" 
                    : isFull 
                      ? "border-muted-foreground/10 bg-muted/20 opacity-50 cursor-not-allowed" 
                      : "border-border/40 hover:border-primary/40 bg-card/40"
                )}
              >
                <span className="text-xs sm:text-sm font-bold block">{slot.time}</span>
                <span className={cn(
                  "text-[8px] uppercase tracking-tighter opacity-80 block truncate",
                  isSelected ? "text-primary-foreground font-semibold" : isFull ? "text-destructive" : "text-muted-foreground"
                )}>
                  {isFull ? "Full" : `${slot.capacity - slot.booked} spots`}
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>
    );
  };

  const renderDjNightDateAndSlots = () => {
    const allSoldOut = djSlots.length > 0 && djSlots.every((s) => s.soldOut);

    return (
      <div className="space-y-6 sm:space-y-8">
        {/* Locked Event Date */}
        <div className="space-y-3">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-[0.3em] text-primary flex items-center gap-2">
            <CalendarIcon className="w-4 h-4" /> Event Date
          </h3>
          <div className="w-full p-4 sm:p-5 rounded-2xl sm:rounded-3xl border-2 border-primary bg-primary/10 flex items-center justify-between">
            <div className="flex items-center gap-3 sm:gap-4">
              <div className="p-2.5 sm:p-3 rounded-xl sm:rounded-2xl bg-primary text-primary-foreground">
                <CalendarIcon className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div>
                <span className="text-base sm:text-lg font-bold block">{DJ_NIGHT_DATE_DISPLAY}</span>
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {DJ_NIGHT_EVENT_NAME} • ₹299 + GST / person
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="h-px bg-gradient-to-r from-transparent via-border/40 to-transparent" />

        {/* Live DJ Night Slots */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-[0.3em] text-primary flex items-center gap-2">
              <Clock className="w-4 h-4" /> Select DJ Night Slot
            </h3>
            <button
              type="button"
              onClick={() => fetchDjNightAvailability()}
              disabled={djLoadingSlots}
              className="text-[11px] font-semibold text-muted-foreground hover:text-primary inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", djLoadingSlots && "animate-spin")} />
              Refresh
            </button>
          </div>

          {djLoadingSlots && djSlots.length === 0 ? (
            <div className="p-8 rounded-2xl bg-card/40 border border-border/40 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="w-6 h-6 text-primary animate-spin" />
              <span className="text-xs uppercase tracking-widest">Loading live seat availability…</span>
            </div>
          ) : djSlotsError ? (
            <div className="p-5 rounded-2xl bg-destructive/10 border border-destructive/30 space-y-3 text-center">
              <div className="flex items-center justify-center gap-2 text-destructive font-bold text-sm">
                <AlertCircle className="w-4 h-4" /> Unable to load live seats
              </div>
              <p className="text-xs text-muted-foreground">{djSlotsError}</p>
              <button
                type="button"
                onClick={() => fetchDjNightAvailability()}
                className="px-4 py-2 rounded-xl bg-primary/20 text-primary text-xs font-bold hover:bg-primary/30 transition-colors"
              >
                Try Again
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {djSlots.map((slot) => {
                const isSelected = djSelectedSlotId === slot.id;
                return (
                  <motion.button
                    key={slot.id}
                    type="button"
                    disabled={slot.soldOut}
                    whileHover={!slot.soldOut ? { scale: 1.01 } : {}}
                    whileTap={!slot.soldOut ? { scale: 0.99 } : {}}
                    onClick={() => setDjSelectedSlotId(slot.id)}
                    className={cn(
                      "w-full p-4 sm:p-5 rounded-2xl border-2 transition-all flex items-center justify-between text-left",
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground shadow-neon"
                        : slot.soldOut
                          ? "border-muted-foreground/15 bg-muted/20 opacity-55 cursor-not-allowed"
                          : "border-border/40 hover:border-primary/40 bg-card/40"
                    )}
                  >
                    <div>
                      <span className="text-sm sm:text-base font-bold block">{slot.label}</span>
                      <span
                        className={cn(
                          "text-xs block mt-0.5",
                          isSelected
                            ? "text-primary-foreground/90 font-semibold"
                            : slot.soldOut
                              ? "text-destructive font-bold"
                              : "text-muted-foreground"
                        )}
                      >
                        {slot.soldOut
                          ? "SOLD OUT"
                          : `${slot.remaining} of ${slot.capacity} seats left`}
                      </span>
                    </div>
                    <span
                      className={cn(
                        "text-[11px] font-black uppercase tracking-widest px-3 py-1 rounded-full shrink-0",
                        slot.soldOut
                          ? "bg-destructive/20 text-destructive"
                          : isSelected
                            ? "bg-primary-foreground/20 text-primary-foreground"
                            : "bg-primary/15 text-primary"
                      )}
                    >
                      {slot.soldOut ? "SOLD OUT" : isSelected ? "Selected" : "Available"}
                    </span>
                  </motion.button>
                );
              })}

              {allSoldOut && (
                <div className="p-4 sm:p-5 rounded-2xl bg-destructive/10 border border-destructive/30 text-center space-y-2 mt-2">
                  <p className="text-xs sm:text-sm text-foreground font-semibold leading-relaxed">
                    All slots are currently full. For pass enquiries, please contact us at{' '}
                    <a
                      href="tel:+917010180483"
                      className="text-primary font-bold hover:underline whitespace-nowrap"
                    >
                      +91 70101 80483
                    </a>{' '}
                    or reach us via{' '}
                    <a
                      href="mailto:havfuntrampolinepark@gmail.com"
                      className="text-primary font-bold hover:underline"
                    >
                      email
                    </a>
                    .
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const isFormComplete = isDjNight
    ? Boolean(
        selectedDjSlot &&
        !selectedDjSlot.soldOut &&
        !djSlotsError &&
        userDetails.participantsCount >= 1 &&
        userDetails.participantsCount <= selectedDjSlot.remaining &&
        userDetails.name &&
        userDetails.email &&
        userDetails.phone
      )
    : Boolean(duration && date && selectedTime && userDetails.name && userDetails.email && userDetails.phone);
  const totalAmount = calculateAmount();

  if (bookingConfirmed) {
    return (
      <motion.div 
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="glass-premium p-10 rounded-[2.5rem] border border-primary/30 text-center space-y-8"
      >
        <div className="w-24 h-24 bg-primary/20 rounded-full flex items-center justify-center mx-auto shadow-neon">
          <CheckCircle2 className="w-12 h-12 text-primary" />
        </div>
        
        <div>
          <h2 className="text-3xl font-bold mb-2">Booking Confirmed!</h2>
          <p className="text-muted-foreground">Your adventure at HavFun starts soon.</p>
        </div>

        <div className="grid grid-cols-2 gap-4 text-left">
          <div className="bg-card/40 p-4 rounded-2xl border border-border/40">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground block mb-1">Name</span>
            <span className="font-bold">{userDetails.name}</span>
          </div>
          <div className="bg-card/40 p-4 rounded-2xl border border-border/40">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground block mb-1">Participants</span>
            <span className="font-bold">{userDetails.participantsCount} Explorer(s)</span>
          </div>
          <div className="bg-card/40 p-4 rounded-2xl border border-border/40">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground block mb-1">Date & Time</span>
            <span className="font-bold">
              {isDjNight
                ? `${DJ_NIGHT_DATE_DISPLAY} • ${confirmedSlotLabel || selectedDjSlot?.label || ''}`
                : `${date ? format(date, "MMM dd") : ''} at ${selectedTime}`}
            </span>
          </div>
          <div className="bg-card/40 p-4 rounded-2xl border border-border/40">
            <span className="text-[10px] uppercase tracking-widest text-muted-foreground block mb-1">Booking ID</span>
            <span className="font-bold text-primary">{bookingId}</span>
          </div>
          {isDjNight && (
            <div className="col-span-2 bg-primary/10 p-4 rounded-2xl border border-primary/30 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground font-bold">Total Amount Paid</span>
              <span className="text-lg font-extrabold text-primary">₹{formatInrAmount(totalAmount)}</span>
            </div>
          )}
        </div>

        <PremiumButton 
          className="w-full"
          onClick={() => {
            setBookingConfirmed(false);
            if (isDjNight) {
              setDjSelectedSlotId(null);
              setUserDetails(prev => ({ ...prev, participantsCount: 1 }));
              fetchDjNightAvailability();
            } else {
              setDuration(null);
              setDate(undefined);
              setSelectedTime(null);
            }
          }}
        >
          Book Another Session
        </PremiumButton>
      </motion.div>
    );
  }

  return (
    <div className="w-full max-w-xl mx-auto space-y-8 sm:space-y-10">
      <div className="text-center space-y-3 sm:space-y-4">
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-[10px] font-black uppercase tracking-[0.2em]"
        >
          <Sparkles className="w-3 h-3" /> {isDjNight ? 'New Deal • Limited Slots' : 'Smart Assistant'}
        </motion.div>
        <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight">
          {isDjNight ? (
            <>New Year <span className="text-primary italic">DJ Night 2027</span></>
          ) : (
            <>Reserve Your <span className="text-primary italic">Flight</span></>
          )}
        </h2>
        <p className="text-muted-foreground text-xs sm:text-sm">
          {isDjNight
            ? `${DJ_NIGHT_DATE_DISPLAY} • Select your DJ Night slot and participants.`
            : 'Quick, clear, and secure booking experience.'}
        </p>
      </div>

      <div className="glass-premium p-5 sm:p-8 md:p-10 rounded-3xl md:rounded-[2.5rem] border border-border/40 space-y-6 sm:space-y-10">
        
        {renderUserDetails()}
        
        <div className="h-px bg-gradient-to-r from-transparent via-border/40 to-transparent" />
        {isDjNight ? (
          renderDjNightDateAndSlots()
        ) : (
          <>
            {renderDurationSelection()}
            
            <AnimatePresence>
              {duration && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="space-y-6 sm:space-y-10"
                >
                  <div className="h-px bg-gradient-to-r from-transparent via-border/40 to-transparent" />
                  {renderDateSelection()}
                </motion.div>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {date && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="space-y-6 sm:space-y-10"
                >
                  <div className="h-px bg-gradient-to-r from-transparent via-border/40 to-transparent" />
                  {renderTimeSelection()}
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

        <div className="pt-2 sm:pt-4">
            <PremiumButton
                className="w-full h-14 sm:h-16 text-base sm:text-lg group"
                disabled={!isFormComplete || isSaving}
                onClick={isDjNight ? handleDjNightBooking : handleBooking}
            >
                {isSaving ? 'Processing…' : (
                  <>
                    <CreditCard className="w-4 h-4 sm:w-5 sm:h-5 mr-2" /> 
                    {isDjNight
                      ? `Pay ₹${(299 * userDetails.participantsCount).toLocaleString('en-IN')} + GST & Book`
                      : `Pay ₹${totalAmount} & Book`}
                    <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5 ml-1.5 sm:ml-2 group-hover:translate-x-1 transition-transform" />
                  </>
                )}
            </PremiumButton>
            <p className="text-center text-[10px] text-muted-foreground mt-3 sm:mt-4 uppercase tracking-[0.2em]">
                Secure Payment via Razorpay
            </p>
        </div>
      </div>
    </div>
  );
};

export default BookingAssistant;
