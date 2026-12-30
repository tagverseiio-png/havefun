export interface DjNightSlotDefinition {
  id: '21:00-22:00' | '22:00-23:00' | '23:00-00:00';
  label: string;
  capacity: number;
}

export interface DjNightSlotAvailability extends DjNightSlotDefinition {
  booked: number;
  held: number;
  remaining: number;
  overload?: number;
  soldOut: boolean;
}

export const DJ_NIGHT_DEAL_ID = 'dj-night-2027' as const;
export const DJ_NIGHT_EVENT_NAME = 'HavFun New Year DJ Night 2027';
export const DJ_NIGHT_DATE_ISO = '2026-12-31';
export const DJ_NIGHT_DATE_DISPLAY = '31 December 2026';

// Final payable price per ticket (GST-inclusive; calculated authoritatively on the backend)
export const DJ_NIGHT_FINAL_TICKET_PAISE = 35282; // ₹352.82
export const DJ_NIGHT_FINAL_TICKET_INR = 352.82;

export const DJ_NIGHT_POSTER_PATH = '/new-year-dj-night-poster.jpg';

export const DJ_NIGHT_SLOTS: readonly DjNightSlotDefinition[] = [
  { id: '21:00-22:00', label: '9:00 PM – 10:00 PM', capacity: 25 },
  { id: '22:00-23:00', label: '10:00 PM – 11:00 PM', capacity: 25 },
  { id: '23:00-00:00', label: '11:00 PM – 12:00 AM', capacity: 25 },
] as const;

export function calculateDjNightPayableInr(participantsCount: number): number {
  const safeCount = Math.max(0, Math.floor(participantsCount));
  return (DJ_NIGHT_FINAL_TICKET_PAISE * safeCount) / 100;
}

export function formatInrAmount(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
