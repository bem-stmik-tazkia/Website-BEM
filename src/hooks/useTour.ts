"use client";

import { useEffect, useRef, useState } from "react";
import { driver, DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import { useTranslations } from "next-intl";

interface UseTourOptions {
  tourId: string;
  steps: DriveStep[];
  autoStart?: boolean;
}

export function useTour({ tourId, steps, autoStart = true }: UseTourOptions) {
  const t = useTranslations("Tour");
  const driverObj = useRef<ReturnType<typeof driver> | null>(null);
  const stepsRef = useRef(steps);
  const tRef = useRef(t);
  useEffect(() => {
    stepsRef.current = steps;
    tRef.current = t;
  }, [steps, t]);
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    if (!isClient) return;

    const translate = tRef.current;
    driverObj.current = driver({
      overlayColor: 'rgba(15, 23, 42, 0.85)',
      showProgress: true,
      animate: true,
      progressText: translate("controls.progress", { current: "{{current}}", total: "{{total}}" }),
      doneBtnText: translate("controls.done"),
      nextBtnText: translate("controls.next"),
      prevBtnText: translate("controls.prev"),
      steps: stepsRef.current,
      onPopoverRender: (popover, { state }) => {
        // Custom styling to match our premium aesthetic
        const wrapper = popover.wrapper;
        const title = popover.title;
        const description = popover.description;
        const nextBtn = popover.nextButton;
        const prevBtn = popover.previousButton;
        const closeBtn = popover.closeButton;
        
        if (wrapper) {
          wrapper.style.backgroundColor = 'var(--color-primary)'; // Navy background
          wrapper.style.borderRadius = '16px';
          wrapper.style.border = '1px solid rgba(255,255,255,0.1)';
          wrapper.style.boxShadow = '0 10px 25px -5px rgba(0, 0, 0, 0.5)';
        }

        if (title) {
          title.style.color = 'var(--color-secondary)'; // Orange title
          title.style.fontSize = '18px';
        }
        
        if (description) {
          description.style.color = 'rgba(255, 255, 255, 0.9)'; // White text for description
          description.style.fontWeight = '400';
        }

        if (closeBtn) {
          closeBtn.style.color = 'rgba(255, 255, 255, 0.6)';
        }

        if (nextBtn) {
          nextBtn.style.backgroundColor = 'var(--color-secondary)'; // Orange CTA
          nextBtn.style.color = 'white';
          nextBtn.style.borderRadius = '8px';
          nextBtn.style.padding = '6px 14px';
          nextBtn.style.textShadow = 'none';
          nextBtn.style.border = 'none';
          nextBtn.style.fontWeight = 'bold';
        }
        
        if (prevBtn) {
          prevBtn.style.borderRadius = '8px';
          prevBtn.style.color = 'rgba(255, 255, 255, 0.8)';
          prevBtn.style.border = '1px solid rgba(255, 255, 255, 0.3)';
          prevBtn.style.backgroundColor = 'transparent';
          prevBtn.style.textShadow = 'none';
        }
      },
    });

    const hasSeenTour = localStorage.getItem(`tour_completed_${tourId}`);
    let observer: MutationObserver | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let initTimer: ReturnType<typeof setTimeout> | null = null;
    
    if (autoStart && !hasSeenTour) {
      // Wait for the changelog/What's New modal to be closed before starting tour
      const startWhenReady = () => {
        const changelogModal = document.getElementById('changelog-modal');
        if (changelogModal) {
          // Changelog is open — observe until it's gone
          observer = new MutationObserver(() => {
            if (!document.getElementById('changelog-modal')) {
              observer?.disconnect();
              fallbackTimer = setTimeout(() => {
                driverObj.current?.drive();
                localStorage.setItem(`tour_completed_${tourId}`, 'true');
              }, 600); // small buffer after modal closes
            }
          });
          observer.observe(document.body, { childList: true, subtree: true });
        } else {
          // No changelog modal — start tour normally
          fallbackTimer = setTimeout(() => {
            driverObj.current?.drive();
            localStorage.setItem(`tour_completed_${tourId}`, 'true');
          }, 1000);
        }
      };

      // Give elements time to render first
      initTimer = setTimeout(startWhenReady, 800);
    }
    
    return () => {
      if (initTimer) clearTimeout(initTimer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (observer) observer.disconnect();
      driverObj.current?.destroy();
    };
  }, [isClient, steps, tourId, autoStart]);

  const startTour = () => {
    driverObj.current?.drive();
    localStorage.setItem(`tour_completed_${tourId}`, 'true');
  };

  return { startTour };
}
