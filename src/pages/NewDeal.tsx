import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Calendar, Sparkles, Ticket } from 'lucide-react';
import Navbar from '@/components/HavFun/Navbar';
import PremiumButton from '@/components/ui/PremiumButton';
import {
  DJ_NIGHT_DATE_DISPLAY,
  DJ_NIGHT_DEAL_ID,
  DJ_NIGHT_EVENT_NAME,
  DJ_NIGHT_POSTER_PATH,
} from '@/lib/djNight';

const NewDeal = () => {
  const [posterError, setPosterError] = useState(false);

  return (
    <div className="min-h-screen bg-background font-sans text-foreground relative overflow-hidden">
      {/* Background Decorations matching Booking & Index pages */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute top-[-10%] right-[-10%] w-[50%] h-[50%] bg-primary/20 blur-[120px] rounded-full" />
        <div className="absolute bottom-[-10%] left-[-10%] w-[50%] h-[50%] bg-secondary/20 blur-[120px] rounded-full" />
      </div>

      <Navbar />

      <main className="relative z-10 container mx-auto px-4 pt-32 sm:pt-36 pb-16 sm:pb-20 min-h-[calc(100vh-84px)] flex flex-col items-center justify-center">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="w-full max-w-xl mx-auto flex flex-col items-center space-y-6 sm:space-y-8"
        >
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-primary/10 border border-primary/25 text-primary text-[11px] font-black uppercase tracking-[0.2em]">
              <Sparkles className="w-3.5 h-3.5" /> New Deal
            </div>
            <h1 className="text-2xl sm:text-4xl font-bold tracking-tight">
              New Year <span className="text-primary italic">DJ Night 2027</span>
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-primary" /> {DJ_NIGHT_DATE_DISPLAY} • Limited Slots
            </p>
          </div>

          {/* Supplied Event Poster */}
          <div className="w-full glass-premium p-2.5 sm:p-4 rounded-3xl border border-primary/30 shadow-2xl overflow-hidden">
            {!posterError ? (
              <img
                src={DJ_NIGHT_POSTER_PATH}
                alt={DJ_NIGHT_EVENT_NAME}
                onError={() => setPosterError(true)}
                className="w-full h-auto rounded-2xl object-contain mx-auto block"
              />
            ) : (
              <div className="w-full aspect-[4/5] rounded-2xl bg-gradient-to-br from-primary/20 via-card to-secondary/20 border border-border/40 flex flex-col items-center justify-center p-8 text-center space-y-4">
                <Sparkles className="w-12 h-12 text-primary" />
                <h2 className="text-2xl sm:text-3xl font-black tracking-tight">
                  {DJ_NIGHT_EVENT_NAME}
                </h2>
                <p className="text-sm text-muted-foreground max-w-xs">
                  {DJ_NIGHT_DATE_DISPLAY} • 9:00 PM – 12:00 AM
                </p>
              </div>
            )}
          </div>

          {/* Book Tickets CTA directly below poster */}
          <div className="w-full flex justify-center">
            <Link
              to={`/booking?deal=${DJ_NIGHT_DEAL_ID}`}
              className="w-full sm:w-auto sm:min-w-[280px]"
            >
              <PremiumButton className="w-full h-14 sm:h-16 text-base sm:text-lg group">
                <Ticket className="w-5 h-5" />
                Book Tickets
                <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
              </PremiumButton>
            </Link>
          </div>
        </motion.div>
      </main>

      <footer className="relative z-10 py-10 opacity-60 text-center">
        <p className="text-[10px] uppercase tracking-[0.4em]">Safety • Joy • Legacy</p>
      </footer>
    </div>
  );
};

export default NewDeal;
