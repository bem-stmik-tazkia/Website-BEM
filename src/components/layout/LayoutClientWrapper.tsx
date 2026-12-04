"use client";

import React, { useEffect } from "react";
import { usePathname } from "next/navigation";
import Navbar from "./Navbar";
import Footer from "./Footer";
import MaintenanceAndUpdatesWrapper, {
  type PublicMaintenanceSettingsData,
} from "@/components/maintenance/MaintenanceAndUpdatesWrapper";
import FloatingKaryaPrompt from "./FloatingKarya";
import FloatingActionMenu from "./FloatingActionMenu";
import { isAdminLoginPath, matchesRoutePrefix } from "@/lib/admin-path";

export default function LayoutClientWrapper({
  children,
  initialMaintenanceSettings,
  initialAdminWhatsapp,
}: {
  children: React.ReactNode;
  initialMaintenanceSettings?: PublicMaintenanceSettingsData;
  initialAdminWhatsapp?: string;
}) {
  const pathname = usePathname();
  const isLoginPage = isAdminLoginPath(pathname);
  const isAdminPage = matchesRoutePrefix(pathname, "admin");
  const isMasukPage = matchesRoutePrefix(pathname, "masuk");
  const isDashboardPage = matchesRoutePrefix(pathname, "dashboard");
  const hideLayout = isLoginPage || isAdminPage || isMasukPage;

  useEffect(() => {
    const showElement = (el: Element) => el.classList.add("is-visible");

    const observerOptions = {
      root: null,
      rootMargin: "0px",
      threshold: 0.1,
    };

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          showElement(entry.target);
          observer.unobserve(entry.target);
        }
      });
    }, observerOptions);

    const observeAll = () => {
      const animatedElements = document.querySelectorAll(".animate-on-scroll");
      animatedElements.forEach((el) => {
        const rect = el.getBoundingClientRect();
        // If already visible in viewport, show immediately
        if (rect.top < window.innerHeight && rect.bottom >= 0) {
          showElement(el);
        } else {
          observer.observe(el);
        }
      });
    };

    observeAll();
    const timer = setTimeout(observeAll, 300);

    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [pathname]);

  return (
    <MaintenanceAndUpdatesWrapper initialSettings={initialMaintenanceSettings}>
      {!hideLayout && <Navbar />}
      <main className={hideLayout ? "w-full max-w-full" : "flex-1 flex flex-col w-full max-w-full"}>
        {children}
      </main>
      {!hideLayout && (
        <>
          {!isDashboardPage && <FloatingKaryaPrompt />}
          {!isDashboardPage && !isAdminPage && (
            <FloatingActionMenu initialWhatsapp={initialAdminWhatsapp} />
          )}
          {!isDashboardPage && <Footer />}
        </>
      )}
    </MaintenanceAndUpdatesWrapper>
  );
}
