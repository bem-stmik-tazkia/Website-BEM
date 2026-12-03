"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { createClient } from "@/utils/supabase/client";
import { motion, AnimatePresence } from "framer-motion";
import { useTranslations, useLocale } from "next-intl";
import { Turnstile } from "@marsidev/react-turnstile";
import {
  FiAlertCircle,
  FiCheckCircle,
  FiChevronDown,
  FiMessageSquare,
  FiRefreshCw,
  FiSend,
  FiUser,
} from "react-icons/fi";



const CHAT_COLORS = [
  "bg-blue-100 text-blue-800 border-blue-200",
  "bg-green-100 text-green-800 border-green-200",
  "bg-purple-100 text-purple-800 border-purple-200",
  "bg-orange-100 text-orange-800 border-orange-200",
  "bg-pink-100 text-pink-800 border-pink-200",
  "bg-teal-100 text-teal-800 border-teal-200",
];



export default function SaranAduan() {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [fieldErrors, setFieldErrors] = useState({ kategori: false, deskripsi: false });
  const [successMsg, setSuccessMsg] = useState("");
  const supabase = createClient();
  const t = useTranslations("Feedback");
  const locale = useLocale();

  const DUMMY_CHATS = [
    t("dummyChats.0"),
    t("dummyChats.1"),
    t("dummyChats.2"),
    t("dummyChats.3"),
    t("dummyChats.4"),
    t("dummyChats.5"),
    t("dummyChats.6"),
    t("dummyChats.7"),
    t("dummyChats.8")
  ];

  // Form states
  const [nama, setNama] = useState("");
  const [kategori, setKategori] = useState("");
  const [deskripsi, setDeskripsi] = useState("");
  const [isFormFocused, setIsFormFocused] = useState(false);
  const isFormFocusedRef = React.useRef(false);
  const [hasInteracted, setHasInteracted] = useState(false);

  React.useEffect(() => {
    isFormFocusedRef.current = isFormFocused;
    if (isFormFocused) setHasInteracted(true);
  }, [isFormFocused]);

  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileFailed, setTurnstileFailed] = useState(false);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const turnstileRef = React.useRef<any>(null);
  const turnstileOptions = useMemo(
    () => ({
      theme: "light" as const,
      retry: "auto" as const,
      retryInterval: 3000,
      refreshExpired: "auto" as const,
      refreshTimeout: "auto" as const,
    }),
    []
  );
  const handleTurnstileSuccess = useCallback(
    (token: string) => {
      setTurnstileToken(token);
      setTurnstileFailed(false);
      setErrorMsg((prev) => (prev === t("errorCaptcha") ? "" : prev));
    },
    [t]
  );
  const handleTurnstileError = useCallback(() => {
    setTurnstileToken("");
    setTurnstileFailed(true);
    setErrorMsg(t("errorCaptcha"));
  }, [t]);
  const handleTurnstileExpire = useCallback(() => {
    setTurnstileToken("");
  }, []);
  const handleTurnstileReset = useCallback(() => {
    setTurnstileToken("");
    setTurnstileFailed(false);
    setErrorMsg((prev) => (prev === t("errorCaptcha") ? "" : prev));
    try {
      turnstileRef.current?.reset();
    } catch {
      // Fallback via remount below
    }
    setTurnstileKey((prev) => prev + 1);
  }, [t]);
  
  interface Bubble {
    id: number;
    textIdx: number;
  }
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const bubbleIdRef = React.useRef(0);

  useEffect(() => {
    
    // Initial bubbles
    setBubbles([
      { id: bubbleIdRef.current++, textIdx: 0 },
      { id: bubbleIdRef.current++, textIdx: 1 },
    ]);

    // Live chat bubble cycle
    const interval = setInterval(() => {
      if (!isFormFocusedRef.current) {
        setBubbles(prev => {
          let newTextIdx = Math.floor(Math.random() * DUMMY_CHATS.length);
          // Prevent exact duplicate of the most recent message
          if (prev.length > 0 && prev[prev.length - 1].textIdx === newTextIdx) {
            newTextIdx = (newTextIdx + 1) % DUMMY_CHATS.length;
          }

          const newBubble = {
            id: bubbleIdRef.current++,
            textIdx: newTextIdx,
          };
          
          // Keep max 2 bubbles on screen
          const nextBubbles = [...prev, newBubble];
          if (nextBubbles.length > 2) {
            return nextBubbles.slice(nextBubbles.length - 2);
          }
          return nextBubbles;
        });
      }
    }, 4000);
    return () => clearInterval(interval);
  }, []);



  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    setFieldErrors({ kategori: false, deskripsi: false });

    // Manual Validation
    let hasError = false;
    let newFieldErrors = { kategori: false, deskripsi: false };

    if (!kategori) {
      newFieldErrors.kategori = true;
      hasError = true;
    }
    if (!deskripsi || !deskripsi.trim()) {
      newFieldErrors.deskripsi = true;
      hasError = true;
    }

    if (!turnstileToken) {
      setErrorMsg(t("errorCaptcha")); // Please complete the security check
      return;
    }

    if (hasError) {
      setFieldErrors(newFieldErrors);
      setErrorMsg(t("errorIncomplete"));
      return;
    }

    // Rate limit check (10 minutes cooldown)
    const lastSubmitTime = localStorage.getItem("last_saran_submit_time");
    if (lastSubmitTime) {
      const timeDiff = Date.now() - parseInt(lastSubmitTime, 10);
      const cooldownMinutes = 10;
      if (timeDiff < cooldownMinutes * 60 * 1000) {
        const remainingMinutes = Math.ceil((cooldownMinutes * 60 * 1000 - timeDiff) / 60000);
        setErrorMsg(t("errorCooldown", { minutes: remainingMinutes }));
        return;
      }
    }

    // Handle empty name
    const finalNama = nama && nama.trim() !== "" ? nama : t("namePlaceholder");

    setIsLoading(true);

    try {
      const res = await fetch("/api/saran-aduan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nama: finalNama,
          kategori,
          deskripsi,
          turnstileToken,
          locale,
        })
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || t("errorSystem"));
      }

      setSuccessMsg(t("successSent"));
      setNama("");
      setKategori("");
      setDeskripsi("");
      turnstileRef.current?.reset();
      setTurnstileToken("");
      
      // Set cooldown di localStorage
      localStorage.setItem("last_saran_submit_time", Date.now().toString());

      // Hilangkan pesan sukses setelah 5 detik
      setTimeout(() => {
        setSuccessMsg("");
      }, 5000);
    } catch (error: any) {
      console.error("Error submitting:", error);
      setErrorMsg(error?.message || t("errorSystem"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section id="saran" className="py-10 md:py-20 relative bg-surface-variant overflow-hidden scroll-mt-24">
      {/* Decorative background elements */}
      <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-primary/5 rounded-full blur-[100px] -translate-y-1/2 translate-x-1/3 z-0"></div>
      <div className="absolute bottom-0 left-0 w-[400px] h-[400px] bg-secondary/5 rounded-full blur-[80px] translate-y-1/3 -translate-x-1/4 z-0"></div>

      <div className="max-w-7xl mx-auto px-container-padding-mobile md:px-container-padding-desktop relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-16 items-start">
          
          {/* Text Content */}
          <div className="lg:sticky lg:top-28">
            
            {/* Live Chat Bubbles Area */}
            <div 
              className="relative h-56 md:h-64 mb-4 w-full hidden sm:block overflow-hidden"
              style={{ WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 25%, black 100%)', maskImage: 'linear-gradient(to bottom, transparent 0%, black 25%, black 100%)' }}
            >
              <div className="absolute bottom-0 left-0 flex flex-col gap-3.5 w-full pb-2 px-1">
                <AnimatePresence initial={false}>
                  {bubbles.map((bubble, i) => {
                    const colorClass = CHAT_COLORS[bubble.textIdx % CHAT_COLORS.length];
                    return (
                      <motion.div
                        layout
                        key={bubble.id}
                        initial={{ opacity: 0, scale: 0.8, y: 20, x: -10 }}
                        animate={{ opacity: 1, scale: 1, y: 0, x: 0 }}
                        exit={{ opacity: 0, scale: 0.8, filter: "blur(4px)" }}
                        transition={{ duration: 0.5, type: "spring", bounce: 0.3 }}
                        className={`px-4 py-3.5 rounded-2xl rounded-bl-sm shadow-sm border max-w-[280px] bg-surface/90 backdrop-blur-md flex gap-3 items-start relative z-0 ${colorClass}`}
                      >
                        <div className="w-8 h-8 rounded-full bg-white/60 flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                          <FiUser className="w-4 h-4 opacity-80" aria-hidden="true" />
                        </div>
                        <div>
                          <p className="text-xs md:text-sm font-bold leading-relaxed">{DUMMY_CHATS[bubble.textIdx]}</p>
                          <span className="text-[10px] opacity-60 mt-1 block font-medium">{t("studentOf")}</span>
                        </div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>
            </div>
            
            <div id="tour-saran-aduan">
              <h2 className="font-display-md text-3xl md:text-4xl lg:text-5xl text-on-background mb-4 md:mb-6 leading-tight">
                {t.rich("title", {
                  span: (chunks) => <span className="text-primary">{chunks}</span>
                })}
              </h2>
              
              <p className="font-body-lg text-on-surface-variant leading-relaxed mb-6 md:mb-8 max-w-xl text-sm md:text-base">
                {t("subtitle")}
              </p>
            </div>

            <div className="flex flex-col gap-4 md:gap-6">
              <div className="flex items-start gap-3.5 md:gap-4 p-3 md:p-4 rounded-2xl bg-surface/40 border border-outline-variant/20">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-xl md:rounded-2xl bg-primary/10 text-primary shadow-sm flex items-center justify-center shrink-0">
                  <FiMessageSquare className="w-5 h-5 md:w-6 md:h-6" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="font-headline-sm text-sm md:text-base font-bold text-on-background mb-1">{t("constructiveTitle")}</h3>
                  <p className="text-xs md:text-sm text-on-surface-variant leading-relaxed">{t("constructiveDesc")}</p>
                </div>
              </div>
              
              <div className="flex items-start gap-3.5 md:gap-4 p-3 md:p-4 rounded-2xl bg-surface/40 border border-outline-variant/20">
                <div className="w-10 h-10 md:w-12 md:h-12 rounded-xl md:rounded-2xl bg-secondary/10 text-secondary shadow-sm flex items-center justify-center shrink-0">
                  <FiAlertCircle className="w-5 h-5 md:w-6 md:h-6" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="font-headline-sm text-sm md:text-base font-bold text-on-background mb-1">{t("facilityTitle")}</h3>
                  <p className="text-xs md:text-sm text-on-surface-variant leading-relaxed">{t("facilityDesc")}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Form Box */}
          <div className="bg-surface rounded-2xl md:rounded-3xl p-6 md:p-8 shadow-[0_20px_60px_-15px_rgba(27,64,134,0.08)] border border-outline-variant/30">
            <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
              
              <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between items-center">
                    <label htmlFor="nama" className="text-xs md:text-sm font-bold text-on-background">{t("nameLabel")}</label>
                    <span className={`text-[10px] ${nama.length >= 50 ? 'text-red-500 font-bold' : 'text-on-surface-variant'}`}>{nama.length}/50</span>
                  </div>
                  <input id="nama" type="text" name="nama" value={nama} onChange={(e) => setNama(e.target.value)} onFocus={() => setIsFormFocused(true)} onBlur={() => setIsFormFocused(false)} maxLength={50} placeholder={t("namePlaceholder")} className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-surface-variant/20 focus:bg-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all text-on-background ${nama.length >= 50 ? 'border-red-500' : 'border-outline-variant/30'}`} />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="kategori" className="text-xs md:text-sm font-bold text-on-surface">
                  {t("categoryLabel")} <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <select id="kategori" name="kategori" value={kategori} onChange={(e) => setKategori(e.target.value)} onFocus={() => setIsFormFocused(true)} onBlur={() => setIsFormFocused(false)} className={`w-full bg-surface-variant/20 border rounded-xl px-4 py-3 outline-none transition-all duration-300 text-sm text-on-surface appearance-none cursor-pointer ${fieldErrors.kategori ? "border-red-500 focus:border-red-500 focus:ring-2 focus:ring-red-500/20" : "border-outline-variant/30 focus:bg-surface focus:border-primary focus:ring-2 focus:ring-primary/20"}`}>
                    <option value="" disabled>{t("selectCategory")}</option>
                    <option value="saran">{t("catFeedback")}</option>
                    <option value="aduan">{t("catComplaint")}</option>
                    <option value="lainnya">{t("catOther")}</option>
                  </select>
                  <FiChevronDown className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 text-outline pointer-events-none" aria-hidden="true" />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between items-center">
                  <label htmlFor="deskripsi" className="text-xs md:text-sm font-bold text-on-surface">
                    {t("descLabel")} <span className="text-red-500">*</span>
                  </label>
                  <span className={`text-[10px] font-medium ${deskripsi.length >= 1000 ? 'text-red-500 font-bold' : 'text-on-surface-variant'}`}>{deskripsi.length}/1000</span>
                </div>
                <textarea id="deskripsi" name="deskripsi" value={deskripsi} onChange={(e) => setDeskripsi(e.target.value)} onFocus={() => setIsFormFocused(true)} onBlur={() => setIsFormFocused(false)} maxLength={1000} rows={4} placeholder={t("descPlaceholder")} className={`w-full bg-surface-variant/20 border rounded-xl px-4 py-3 outline-none transition-all duration-300 text-sm text-on-surface resize-none ${fieldErrors.deskripsi || deskripsi.length >= 1000 ? "border-red-500 focus:border-red-500 focus:ring-2 focus:ring-red-500/20" : "border-outline-variant/30 focus:bg-surface focus:border-primary focus:ring-2 focus:ring-primary/20"}`}></textarea>
              </div>

              {/* Custom Error Message */}
              {errorMsg && (
                <div className="flex items-center gap-2 bg-red-50 text-red-600 px-4 py-3 rounded-xl text-sm font-bold border border-red-200 animate-fade-in">
                  <FiAlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {errorMsg}
                </div>
              )}

              {/* Custom Success Message */}
              {successMsg && (
                <div className="flex items-center gap-2 bg-green-50 text-green-700 px-4 py-3 rounded-xl text-sm font-bold border border-green-200 animate-fade-in">
                  <FiCheckCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {successMsg}
                </div>
              )}

            {/* Cloudflare Turnstile (Lazy Loaded) */}
            <div className="flex flex-col items-center justify-center w-full my-2 gap-2">
              <div className="flex justify-center w-full min-h-[65px]">
                {hasInteracted || nama || kategori || deskripsi ? (
                  <Turnstile
                    key={turnstileKey}
                    ref={turnstileRef}
                    siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ""}
                    onSuccess={handleTurnstileSuccess}
                    onError={handleTurnstileError}
                    onExpire={handleTurnstileExpire}
                    onTimeout={handleTurnstileError}
                    options={turnstileOptions}
                  />
                ) : null}
              </div>
              {turnstileFailed && (
                <button
                  type="button"
                  onClick={handleTurnstileReset}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-primary text-white hover:bg-primary/90 transition-colors cursor-pointer"
                >
                  <FiRefreshCw className="w-3.5 h-3.5" />
                  {locale === "en" ? "Retry Verification" : "Muat Ulang Verifikasi"}
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="mt-2 flex w-full justify-center rounded-xl bg-primary px-4 py-3.5 text-sm font-bold text-white shadow-soft transition-all hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/50 disabled:opacity-50 disabled:cursor-not-allowed items-center gap-2 group cursor-pointer relative overflow-hidden"
            >
              {isLoading ? t("btnSending") : t("btnSend")}
              {!isLoading && <FiSend className="w-4 h-4 group-hover:translate-x-1 transition-transform" aria-hidden="true" />}
            </button>
              
              <p className="text-[10px] md:text-xs text-center text-on-surface-variant">
                {t("disclaimer")}
              </p>
            </form>
          </div>

        </div>
      </div>
    </section>
  );
}
