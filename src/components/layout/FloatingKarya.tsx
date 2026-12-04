"use client";

import { useTranslations } from "next-intl";
import { motion } from "framer-motion";
import { useState, useEffect } from "react";
import { FiArrowRight, FiX } from "react-icons/fi";
import SafeLottie from "@/components/ui/SafeLottie";

const DISMISSED_SESSION_KEY = "karya_prompt_dismissed";

export default function FloatingKaryaPrompt() {
  const t = useTranslations("Footer");
  const [isVisible, setIsVisible] = useState(false);
  const [lottieReady, setLottieReady] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isBypassed =
      sessionStorage.getItem("_bk") === "1" ||
      sessionStorage.getItem(DISMISSED_SESSION_KEY) === "1" ||
      document.cookie.includes("maintenance_bypass_ui=1") ||
      document.cookie.includes("maintenance_bypass=");
    if (isBypassed) {
      setIsVisible(false);
      return;
    }

    setIsVisible(true);
    const timer = setTimeout(() => setLottieReady(true), 850);
    return () => clearTimeout(timer);
  }, []);

  if (!isVisible) return null;

  return (
    <div className="fixed bottom-20 left-4 max-w-[calc(100vw-5.5rem)] sm:max-w-xs md:max-w-sm lg:bottom-8 lg:left-8 z-[60] flex flex-col items-start pointer-events-none">
      <motion.div
        initial={{ y: 80, opacity: 0, scale: 0.8 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        transition={{
          type: "spring",
          stiffness: 260,
          damping: 20,
          delay: 1
        }}
        className="pointer-events-auto relative group"
      >
        <motion.div
          animate={{ y: [0, -8, 0] }}
          transition={{ 
            repeat: Infinity, 
            duration: 2.5, 
            ease: "easeInOut" 
          }}
        >
          <button
            onClick={(e) => {
              e.preventDefault();
              try {
                sessionStorage.setItem(DISMISSED_SESSION_KEY, "1");
              } catch {}
              setIsVisible(false);
            }}
            className="absolute -top-2 -right-2 md:-top-3 md:-right-3 bg-surface text-on-surface-variant hover:text-red-500 rounded-full p-1.5 shadow-md border border-outline-variant/30 z-20 opacity-100 transition-opacity duration-300"
            aria-label="Close"
          >
            <FiX size={16} />
          </button>

          <motion.a
            href="https://karya.stmik.tazkia.ac.id"
            target="_blank"
            rel="noopener noreferrer"
            whileHover={{ scale: 1.05, rotate: -1 }}
            whileTap={{ scale: 0.95, rotate: 1, y: 4 }}
            className="block bg-[#F2791E] border-2 border-b-[6px] border-[#c25c11] text-white rounded-2xl p-3 md:p-4 pr-4 md:pr-5 shadow-2xl relative overflow-hidden"
          >
            {/* Glossy reflection effect */}
            <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-b from-white/20 to-transparent opacity-50 pointer-events-none rounded-t-xl" />

            <div className="flex items-center gap-3 relative z-10">
              <div className="shrink-0 w-[60px] h-[60px] md:w-[86px] md:h-[86px] flex items-center justify-center -ml-2 md:-ml-4 -my-1 relative z-10">
                <div className="w-[125%] h-[125%] hover:scale-110 transition-transform duration-300">
                  {lottieReady ? (
                    <SafeLottie src="/animations/man_scope.lottie" loop autoplay className="w-full h-full" />
                  ) : null}
                </div>
              </div>
              <div>
                <div className="inline-flex items-center gap-1.5 bg-white/20 text-white text-[10px] font-bold px-2 py-0.5 rounded-full mb-1 border border-white/10 shadow-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse shadow-[0_0_8px_rgba(74,222,128,0.8)]"></span>
                  {t("newPlatform")}
                </div>
                <h4 className="font-extrabold text-xs md:text-base leading-tight mb-0.5 text-white">
                  {t("ctaTitle") || "Punya Karya Terbaik?"}
                </h4>
                <p className="text-[11px] md:text-sm text-white/90 font-medium flex items-center gap-1 mt-1">
                  {t("ctaBtn") || "Unggah Karya"} 
                  <motion.span 
                    animate={{ x: [0, 4, 0] }}
                    transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut" }}
                    className="inline-flex items-center"
                  >
                    <FiArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </motion.span>
                </p>
              </div>
            </div>
          </motion.a>
        </motion.div>
      </motion.div>
    </div>
  );
}
