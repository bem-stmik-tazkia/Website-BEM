"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Link } from "@/i18n/routing";
import NativeLink from "next/link";
import Image from "next/image";
import { useTranslations, useLocale } from "next-intl";
import { usePathname, useRouter } from "@/i18n/routing";
import { FiHome, FiCalendar, FiBookOpen, FiUser, FiLogOut, FiChevronDown, FiChevronUp, FiChevronRight, FiGrid, FiEdit3, FiSettings, FiAward, FiImage, FiMessageSquare, FiShield, FiX } from "react-icons/fi";
import { motion, AnimatePresence } from "framer-motion";
import { createClient } from "@/utils/supabase/client";
import AdminNotificationBell from "@/app/(internal)/admin/AdminNotificationBell";
import StudentNotificationBell, { type StudentUnreadCounts } from "@/components/notifications/StudentNotificationBell";
import LanguageSwitcher from "@/components/layout/LanguageSwitcher";
import UserAvatar from "@/components/ui/UserAvatar";
import { useVisibilityRefresh } from "@/hooks/useVisibilityRefresh";
import {
  isFreshUnseenTimestamp,
  markPublicCategorySeen,
  PUB_SEEN_KEYS,
  PUBLIC_DATES_INVALIDATED_EVENT,
  readPublicLatestDatesCache,
  writePublicLatestDatesCache,
  type PublicLatestDates,
} from "@/lib/public-update-cache";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type UserProfile = Record<string, any>;

export default function Navbar({ isLoggedIn: _isLoggedIn }: { isLoggedIn?: boolean }) {
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeBottomSheet, setActiveBottomSheet] = useState<'activities' | 'publications' | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);



  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [studentUnread, setStudentUnread] = useState<StudentUnreadCounts>({
    total: 0,
    articles: 0,
    registrations: 0,
    certificates: 0,
  });
  const [publicNewFlags, setPublicNewFlags] = useState({
    agenda: false,
    berita: false,
    artikel: false,
  });
  const [latestPublicDates, setLatestPublicDates] = useState<PublicLatestDates>({
    agenda: null,
    berita: null,
    artikel: null,
  });
  const lastPublicFetchRef = useRef<number>(0);
  const hasLoadedPublicDatesRef = useRef<boolean>(false);
  const visitedWhileLoadingRef = useRef<{
    agenda: boolean;
    berita: boolean;
    artikel: boolean;
  }>({ agenda: false, berita: false, artikel: false });
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const isHome = pathname === "/";
  const isDashboard = pathname.startsWith("/dashboard");
  const supabase = useMemo(() => createClient(), []);

  const handleUnreadChange = useCallback((counts: StudentUnreadCounts) => {
    setStudentUnread((prev) =>
      prev.total === counts.total &&
      prev.articles === counts.articles &&
      prev.registrations === counts.registrations &&
      prev.certificates === counts.certificates
        ? prev
        : counts
    );
  }, []);

  const currentPath = pendingPath || pathname;

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const { data: { user }, error } = await supabase.auth.getUser();
        // Ignore stale/invalid refresh token errors — user is simply not logged in
        if (error && (error as { code?: string }).code === 'refresh_token_not_found') {
          await supabase.auth.signOut({ scope: 'local' });
          setUserProfile(null);
          return;
        }
        if (user) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('id, full_name, avatar_url, role, bio')
            .eq('id', user.id)
            .maybeSingle();
          let effectiveRole = profile?.role || 'mahasiswa';
          try {
            const { data: isRpcAdmin } = await supabase.rpc('is_admin');
            if (isRpcAdmin === true) {
              effectiveRole = 'admin';
            } else if (effectiveRole === 'admin') {
              effectiveRole = 'mahasiswa';
            }
          } catch {
            // Biarkan fallback ke profile?.role jika RPC offline
          }
          // Auto-sinkronisasi avatar akun ke public.profiles hanya bila avatar_url belum diset & tidak sengaja dikosongkan
          const userAvatar = user.user_metadata?.avatar_url || user.user_metadata?.picture || null;

          if (
            userAvatar &&
            profile &&
            !profile.avatar_url &&
            user.user_metadata?.avatar_cleared !== true
          ) {
            const { error: avatarUpdateErr } = await supabase
              .from('profiles')
              .update({ avatar_url: userAvatar })
              .eq('id', user.id);
            if (!avatarUpdateErr) {
              profile.avatar_url = userAvatar;
            }
          }

          setUserProfile({ ...user, ...profile, role: effectiveRole });
        } else {
          setUserProfile(null);
        }
      } catch {
        setUserProfile(null);
      }
    };
    fetchUser();

    const handleProfileUpdated = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) {
        setUserProfile((prev: UserProfile | null) => (prev ? { ...prev, ...detail } : prev));
      }
    };
    window.addEventListener("profile_updated", handleProfileUpdated);
    return () => window.removeEventListener("profile_updated", handleProfileUpdated);
  }, [supabase]);

  // Pre-fetch main routes for instant navigation response on mobile
  useEffect(() => {
    router.prefetch("/");
    router.prefetch("/agenda");
    router.prefetch("/berita");
    router.prefetch("/artikel");
    router.prefetch("/kabinet");
    router.prefetch("/dokumentasi");
  }, [router]);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchLatestPublicDates = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && now - lastPublicFetchRef.current < 3000) return;
      lastPublicFetchRef.current = now;

      try {
        const [agRes, brRes, artRes] = await Promise.all([
          supabase
            .from("agendas")
            .select("created_at")
            .eq("is_published", true)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("berita")
            .select("created_at")
            .eq("is_published", true)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("published_articles")
            .select("published_at, created_at")
            .order("published_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);

        if (!isMountedRef.current) return;
        const nextDates: PublicLatestDates = {
          agenda: agRes.data?.created_at || null,
          berita: brRes.data?.created_at || null,
          artikel: artRes.data?.published_at || artRes.data?.created_at || null,
        };
        hasLoadedPublicDatesRef.current = true;

        // Jika pengguna sempat membuka menu sebelum fetch awal selesai, tandai item terbaru tersebut sudah dilihat
        if (visitedWhileLoadingRef.current.agenda) {
          markPublicCategorySeen(PUB_SEEN_KEYS.agenda, nextDates.agenda);
          visitedWhileLoadingRef.current.agenda = false;
        }
        if (visitedWhileLoadingRef.current.berita) {
          markPublicCategorySeen(PUB_SEEN_KEYS.berita, nextDates.berita);
          visitedWhileLoadingRef.current.berita = false;
        }
        if (visitedWhileLoadingRef.current.artikel) {
          markPublicCategorySeen(PUB_SEEN_KEYS.artikel, nextDates.artikel);
          visitedWhileLoadingRef.current.artikel = false;
        }

        setLatestPublicDates(nextDates);
        writePublicLatestDatesCache(nextDates);
      } catch {
        // abaikan gangguan jaringan sementara
      }
    },
    [supabase]
  );

  // Cek apakah ada Agenda, Berita, atau Artikel terbaru yang belum dikunjungi
  // Cache sessionStorage dipakai untuk render awal instan, lalu disegarkan bila > 5 detik atau di-invalidate
  useEffect(() => {
    const cached = readPublicLatestDatesCache();
    if (cached) {
      hasLoadedPublicDatesRef.current = true;
      setLatestPublicDates({
        agenda: cached.agenda,
        berita: cached.berita,
        artikel: cached.artikel,
      });
    }
    if (!cached || Date.now() - cached.ts >= 5000) {
      fetchLatestPublicDates(true);
    }

    const handleInvalidated = () => {
      fetchLatestPublicDates(true);
    };
    window.addEventListener(PUBLIC_DATES_INVALIDATED_EVENT, handleInvalidated);
    return () => {
      window.removeEventListener(PUBLIC_DATES_INVALIDATED_EVENT, handleInvalidated);
    };
  }, [fetchLatestPublicDates]);

  // Saat berpindah antar halaman publik (Navbar tetap terpasang), cek pembaruan bila sudah lewat 15 detik
  useEffect(() => {
    if (Date.now() - lastPublicFetchRef.current >= 15_000) {
      fetchLatestPublicDates(false);
    }
  }, [pathname, fetchLatestPublicDates]);

  // Saat tab kembali aktif/fokus, cek pembaruan ringan (jeda minimal 5 detik)
  useVisibilityRefresh(
    () => {
      fetchLatestPublicDates(false);
    },
    { minGapMs: 5000 }
  );

  // Tandai sudah dibuka saat berpindah ke /agenda, /berita, atau /artikel & hitung flag dot merah
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onAgenda = pathname.startsWith("/agenda");
    const onBerita = pathname.startsWith("/berita");
    const onArtikel = pathname.startsWith("/artikel");

    if (onAgenda) {
      if (latestPublicDates.agenda) {
        markPublicCategorySeen(PUB_SEEN_KEYS.agenda, latestPublicDates.agenda);
      } else if (!hasLoadedPublicDatesRef.current) {
        visitedWhileLoadingRef.current.agenda = true;
      }
    }
    if (onBerita) {
      if (latestPublicDates.berita) {
        markPublicCategorySeen(PUB_SEEN_KEYS.berita, latestPublicDates.berita);
      } else if (!hasLoadedPublicDatesRef.current) {
        visitedWhileLoadingRef.current.berita = true;
      }
    }
    if (onArtikel) {
      if (latestPublicDates.artikel) {
        markPublicCategorySeen(PUB_SEEN_KEYS.artikel, latestPublicDates.artikel);
      } else if (!hasLoadedPublicDatesRef.current) {
        visitedWhileLoadingRef.current.artikel = true;
      }
    }

    setPublicNewFlags({
      agenda: !onAgenda && isFreshUnseenTimestamp(latestPublicDates.agenda, PUB_SEEN_KEYS.agenda),
      berita: !onBerita && isFreshUnseenTimestamp(latestPublicDates.berita, PUB_SEEN_KEYS.berita),
      artikel: !onArtikel && isFreshUnseenTimestamp(latestPublicDates.artikel, PUB_SEEN_KEYS.artikel),
    });
  }, [pathname, latestPublicDates]);



  // Handle click outside & Escape key for profile dropdown, nav dropdowns, and mobile bottom sheet
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setShowProfileMenu(false);
      }
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpenDropdown(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowProfileMenu(false);
        setOpenDropdown(null);
        setActiveBottomSheet(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setUserProfile(null);
    setStudentUnread({ total: 0, articles: 0, registrations: 0, certificates: 0 });
    setShowProfileMenu(false);
    setShowLogoutConfirm(false);
    window.location.href = '/';
  };

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    handleScroll();
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Reset pendingPath when route changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPendingPath(null);
    setActiveBottomSheet(null);
  }, [pathname]);

  const t = useTranslations("Navigation");
  const tDash = useTranslations("StudentDashboard");

  const dashboardNavItems = [
    { name: t("home"), path: "/", icon: FiHome, active: false, badgeCount: 0 },
    { name: tDash("tabOverview"), path: "/dashboard", icon: FiGrid, active: currentPath === "/dashboard" || currentPath === "/dashboard/", badgeCount: 0 },
    { name: tDash("tabActivities"), path: "/dashboard/kegiatan", icon: FiCalendar, active: currentPath.startsWith("/dashboard/kegiatan"), badgeCount: studentUnread.registrations },
    { name: tDash("tabCertificates"), path: "/dashboard/sertifikat", icon: FiAward, active: currentPath.startsWith("/dashboard/sertifikat"), badgeCount: studentUnread.certificates },
    { name: tDash("tabArticles"), path: "/dashboard/artikel", icon: FiEdit3, active: currentPath.startsWith("/dashboard/artikel"), badgeCount: studentUnread.articles },
  ];

  const dropdownGroups = [
    {
      id: "activities" as const,
      name: t("activities"),
      icon: FiCalendar,
      hasNew: publicNewFlags.agenda,
      items: [
        { name: t("agenda"), path: "/agenda", desc: t("menuAgendaDesc"), icon: FiCalendar, hasNew: publicNewFlags.agenda },
        { name: t("documentation"), path: "/dokumentasi", desc: t("menuDocDesc"), icon: FiImage, hasNew: false },
        { name: t("verifyCertificate"), path: "/sertifikat", desc: t("menuCertVerifyDesc"), icon: FiShield, hasNew: false },
      ],
    },
    {
      id: "publications" as const,
      name: t("publications"),
      icon: FiBookOpen,
      hasNew: publicNewFlags.berita || publicNewFlags.artikel,
      items: [
        { name: t("news"), path: "/berita", desc: t("menuNewsDesc"), icon: FiBookOpen, hasNew: publicNewFlags.berita },
        { name: t("studentArticles"), path: "/artikel", desc: t("menuArticlesDesc"), icon: FiEdit3, hasNew: publicNewFlags.artikel },
      ],
    },
  ];

  const activeSheetGroup = activeBottomSheet
    ? dropdownGroups.find((group) => group.id === activeBottomSheet) ?? null
    : null;

  const navItems = [
    { type: "link" as const, name: t("home"), path: "/" },
    { type: "link" as const, name: t("menuCab"), path: "/kabinet" },
    { type: "dropdown" as const, group: dropdownGroups[0] },
    { type: "dropdown" as const, group: dropdownGroups[1] },
    { type: "link" as const, name: t("menuFeedback"), path: "/#saran" },
  ];

  return (
    <>
      <nav
        id="navbar"
        className={`fixed top-0 w-full z-50 transition-all duration-300 ease-in-out border-b ${
          isScrolled
            ? "bg-surface border-outline-variant/50 shadow-md"
            : isDashboard
              ? "bg-surface border-outline-variant/30 shadow-2xs"
              : "bg-transparent border-transparent"
        }`}
      >
        <div className="flex justify-between items-center h-20 md:h-24 px-2.5 sm:px-4 md:px-6 lg:px-8 max-w-7xl mx-auto gap-1.5 sm:gap-4">
          <Link href="/" className="flex items-center gap-1.5 sm:gap-2 md:gap-3 group shrink-0">
            <div className="flex items-center gap-1 sm:gap-1.5 md:gap-2 shrink-0">
              <Image
                alt="STMIK Tazkia Logo"
                src="/images/logo.webp"
                width={64}
                height={64}
                priority
                className="h-7 sm:h-9 md:h-12 lg:h-14 w-auto object-contain group-hover:scale-105 transition-transform duration-300"
              />
              <Image
                alt="BEM STMIK Tazkia Logo"
                src="/images/logo2.webp"
                width={64}
                height={64}
                priority
                className="h-7 sm:h-9 md:h-12 lg:h-14 w-auto object-contain group-hover:scale-105 transition-transform duration-300"
              />
            </div>
            <div className="flex flex-row items-center gap-1 sm:gap-1.5 shrink-0">
              <span
                className={`font-bold leading-none text-xs sm:text-base md:text-xl transition-colors duration-300 whitespace-nowrap ${isScrolled ? "text-primary" : isHome ? "text-white" : "text-primary"
                  }`}
              >
                BEM STMIK
              </span>
              <span
                className={`font-bold leading-none text-xs sm:text-base md:text-xl transition-colors duration-300 whitespace-nowrap ${isScrolled ? "text-secondary" : isHome ? "text-white" : "text-secondary"
                  }`}
              >
                Tazkia
              </span>
            </div>
          </Link>

          {/* Desktop Nav Links dengan Dropdown Menu Rapi */}
          <div ref={dropdownRef} className="hidden lg:flex lg:gap-4 xl:gap-7 items-center font-semibold text-sm">
            {isDashboard ? (
              dashboardNavItems.map((item) => (
                <Link
                  key={item.path}
                  href={item.path}
                  className={`relative py-2 inline-flex items-center gap-1.5 transition-colors duration-300 after:absolute after:bottom-[-4px] after:left-0 after:h-1 after:rounded-full after:transition-all after:duration-300 ${
                    item.active
                      ? "font-bold text-primary after:w-full after:bg-secondary"
                      : "text-on-surface-variant after:w-0 hover:after:w-full after:bg-primary hover:text-primary"
                  }`}
                >
                  <span>{item.name}</span>
                  {item.badgeCount > 0 && (
                    <span
                      className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-extrabold inline-flex items-center justify-center leading-none shadow-xs"
                      aria-label={t("newContentAria")}
                    >
                      {item.badgeCount > 9 ? "9+" : item.badgeCount}
                    </span>
                  )}
                </Link>
              ))
            ) : navItems.map((item) => {
              if (item.type === "dropdown") {
                const { group } = item;
                const isAnyChildActive = group.items.some((sub) => pathname.startsWith(sub.path));
                const isOpen = openDropdown === group.id;
                return (
                  <div
                    key={group.id}
                    className="relative"
                    onMouseEnter={() => setOpenDropdown(group.id)}
                    onMouseLeave={() => setOpenDropdown(null)}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenDropdown(isOpen ? null : group.id)}
                      className={`relative py-2 transition-colors duration-300 flex items-center gap-1.5 cursor-pointer after:absolute after:bottom-[-4px] after:left-0 after:h-1 after:rounded-full after:transition-all after:duration-300 ${
                        isAnyChildActive
                          ? `font-bold after:w-full after:bg-secondary ${isScrolled ? "text-primary" : isHome ? "text-white" : "text-primary"}`
                          : isScrolled
                          ? "text-on-surface-variant after:w-0 hover:after:w-full after:bg-primary hover:text-primary"
                          : isHome
                          ? "text-white/80 after:w-0 hover:after:w-full after:bg-surface hover:text-white"
                          : "text-on-surface-variant after:w-0 hover:after:w-full after:bg-primary hover:text-primary"
                      }`}
                    >
                      <span>{group.name}</span>
                      {group.hasNew && (
                        <span
                          className="w-2 h-2 rounded-full bg-red-500 shrink-0"
                          aria-label={t("newContentAria")}
                        />
                      )}
                      <FiChevronDown className={`transition-transform duration-200 text-xs ${isOpen ? "rotate-180" : ""}`} />
                    </button>

                    <AnimatePresence>
                      {isOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 8, scale: 0.96 }}
                          transition={{ duration: 0.15 }}
                          className="absolute left-0 mt-1 w-56 bg-surface rounded-2xl shadow-xl border border-outline-variant/30 overflow-hidden p-2 z-50"
                        >
                          {group.items.map((sub) => {
                            const isSubActive = pathname.startsWith(sub.path);
                            return (
                              <Link
                                key={sub.path}
                                href={sub.path}
                                onClick={() => setOpenDropdown(null)}
                                className={`block px-3.5 py-2.5 rounded-xl transition-colors ${
                                  isSubActive
                                    ? "bg-primary/10 text-primary font-bold"
                                    : "hover:bg-surface-variant/40 text-on-surface"
                                }`}
                              >
                                <p className="text-xs font-bold leading-tight flex items-center justify-between gap-2">
                                  <span>{sub.name}</span>
                                  {sub.hasNew && (
                                    <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-red-500 text-white uppercase">
                                      {t("newUpdateLabel")}
                                    </span>
                                  )}
                                </p>
                                <p className="text-[10px] text-on-surface-variant mt-0.5 line-clamp-1">{sub.desc}</p>
                              </Link>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              }

              const isActive = pathname === item.path;
              return (
                <Link
                  key={item.name}
                  href={item.path}
                  className={`relative py-2 transition-colors duration-300 after:absolute after:bottom-[-4px] after:left-0 after:h-1 after:rounded-full after:transition-all after:duration-300 ${isActive
                    ? `font-bold after:w-full after:bg-secondary ${isScrolled ? "text-primary" : isHome ? "text-white" : "text-primary"}`
                    : isScrolled
                      ? "text-on-surface-variant after:w-0 hover:after:w-full after:bg-primary hover:text-primary"
                      : isHome
                        ? "text-white/80 after:w-0 hover:after:w-full after:bg-surface hover:text-white"
                        : "text-on-surface-variant after:w-0 hover:after:w-full after:bg-primary hover:text-primary"
                    }`}
                >
                  {item.name}
                </Link>
              );
            })}
          </div>

          {/* Action Button (Mobile, Tablet, Desktop) */}
          <div id="tour-login-btn" className="flex items-center gap-1.5 sm:gap-2.5 md:gap-3 ml-auto lg:ml-0 shrink-0">
            {/* CTA Portal Karya (Mobile) Removed in favor of FloatingKaryaPrompt */}
            
            <LanguageSwitcher />
            {userProfile && userProfile.role === 'admin' && (
              <AdminNotificationBell isScrolled={isScrolled} isHome={isHome} locale={locale} />
            )}
            {userProfile && userProfile.role === 'mahasiswa' && (
              <StudentNotificationBell
                isScrolled={isScrolled}
                isHome={isHome}
                onUnreadChange={handleUnreadChange}
              />
            )}
            {userProfile ? (
              <div className="relative shrink-0" ref={profileMenuRef}>
                <button
                  onClick={() => {
                    setActiveBottomSheet(null);
                    setShowProfileMenu(!showProfileMenu);
                  }}
                  className={`flex items-center gap-1 sm:gap-1.5 md:gap-3 p-0.5 sm:p-1.5 md:p-2 pr-1.5 sm:pr-2.5 md:pr-4 rounded-full border transition-all ${showProfileMenu
                    ? "bg-primary text-white border-primary shadow-lg shadow-primary/30"
                    : isScrolled
                      ? "bg-surface border-outline-variant/30 hover:border-primary/50 hover:bg-primary/5 text-on-surface"
                      : isHome
                        ? "bg-surface/10 border-white/20 hover:bg-surface/20 hover:border-white/40 text-white"
                        : "bg-surface border-outline-variant/30 hover:border-primary/50 hover:bg-primary/5 text-on-surface"
                    }`}
                >
                  <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-primary text-white flex items-center justify-center font-bold text-xs sm:text-sm shrink-0 overflow-hidden shadow-sm ring-1 ring-white/20">
                    {(() => {
                      const navAvatar =
                        "avatar_url" in userProfile
                          ? userProfile.avatar_url
                          : userProfile.user_metadata?.avatar_url ||
                            userProfile.user_metadata?.picture ||
                            userProfile.raw_user_meta_data?.avatar_url ||
                            userProfile.raw_user_meta_data?.picture ||
                            null;
                      const navInitial = userProfile.full_name
                        ? userProfile.full_name.charAt(0).toUpperCase()
                        : "U";
                      return (
                        <UserAvatar
                          src={navAvatar}
                          alt="Profile"
                          size={32}
                          fallback={navInitial}
                        />
                      );
                    })()}
                  </div>
                  <div className="hidden md:flex flex-col items-start max-w-[120px] lg:max-w-[160px] leading-tight">
                    <span className="text-xs font-bold truncate w-full block">{userProfile.full_name || 'User'}</span>
                    <span className={`text-[10px] uppercase font-bold tracking-wider transition-colors ${
                      showProfileMenu
                        ? "text-white/80"
                        : isScrolled
                          ? "text-primary"
                          : isHome
                            ? "text-white/70"
                            : "text-primary"
                    }`}>
                      {userProfile.role === 'mahasiswa' ? t("roleMahasiswa") : userProfile.role === 'admin' ? t("roleAdmin") : (userProfile.role || 'USER')}
                    </span>
                  </div>
                  <FiChevronDown className={`transition-transform ${showProfileMenu ? 'rotate-180' : ''} text-xs sm:text-sm md:text-base shrink-0`} />
                </button>

                {/* Mobile backdrop for profile menu */}
                <AnimatePresence>
                  {showProfileMenu && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="fixed inset-0 bg-black/20 backdrop-blur-[1px] z-40 sm:hidden"
                      onClick={() => setShowProfileMenu(false)}
                    />
                  )}
                </AnimatePresence>

                <AnimatePresence>
                  {showProfileMenu && (
                    <motion.div
                      initial={{ opacity: 0, y: 10, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 10, scale: 0.95 }}
                      transition={{ duration: 0.2 }}
                      className="absolute right-0 mt-2 sm:mt-3 w-56 max-w-[calc(100vw-24px)] bg-surface rounded-2xl shadow-xl border border-outline-variant/30 overflow-hidden py-2 z-50"
                    >
                      <div className="px-4 py-3 border-b border-outline-variant/20 mb-2 md:hidden">
                        <p className="text-sm font-bold text-on-surface truncate">{userProfile.full_name || 'User'}</p>
                        <p className="text-xs text-on-surface-variant truncate">{userProfile.email}</p>
                        <span className="inline-block mt-1 bg-primary/10 text-primary text-[10px] px-2 py-0.5 rounded-full font-bold uppercase">
                          {userProfile.role === 'mahasiswa' ? t("roleMahasiswa") : userProfile.role === 'admin' ? t("roleAdmin") : (userProfile.role || 'USER')}
                        </span>
                      </div>
                      <div className="hidden md:block px-4 py-3 border-b border-outline-variant/20 mb-2">
                        <p className="text-sm font-bold text-on-surface truncate">{userProfile.full_name}</p>
                        <p className="text-xs text-on-surface-variant truncate">{userProfile.email}</p>
                      </div>

                      {userProfile.role === 'admin' ? (
                        <NativeLink
                          href="/admin"
                          onClick={() => setShowProfileMenu(false)}
                          className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-on-surface hover:bg-primary/10 hover:text-primary transition-colors"
                        >
                          <FiGrid size={16} />
                          {t("dashboardAdmin")}
                        </NativeLink>
                      ) : (
                        <Link
                          href="/dashboard"
                          onClick={() => setShowProfileMenu(false)}
                          className="flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-on-surface hover:bg-primary/10 hover:text-primary transition-colors"
                        >
                          <FiGrid size={16} />
                          {t("studentDashboard")}
                        </Link>
                      )}

                      <Link
                        href={userProfile.role === 'admin' ? '/profil' : '/dashboard/profil'}
                        onClick={() => setShowProfileMenu(false)}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-on-surface hover:bg-primary/10 hover:text-primary transition-colors text-left"
                      >
                        <FiSettings size={16} />
                        <span>{t("profileSettings")}</span>
                      </Link>


                      <div className="h-px bg-outline-variant/20 my-1 mx-4"></div>

                      <button
                        onClick={() => setShowLogoutConfirm(true)}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-red-500 hover:bg-red-500/10 transition-colors text-left"
                      >
                        <FiLogOut size={16} />
                        {t("logout")}
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <NativeLink
                href={
                  pathname &&
                  (pathname.startsWith("/agenda") ||
                    pathname.startsWith("/artikel") ||
                    pathname.startsWith("/dashboard") ||
                    pathname.startsWith("/profil"))
                    ? `/masuk?next=${encodeURIComponent(`/${locale}${pathname}`)}`
                    : "/masuk"
                }
                className={`inline-flex items-center justify-center px-3.5 py-1.5 md:px-4 md:py-2 text-xs md:text-sm font-bold rounded-full border transition-all ${
                  isScrolled
                    ? "border-primary/30 text-primary hover:bg-primary/5"
                    : isHome
                      ? "border-white/40 text-white hover:bg-white/10"
                      : "border-primary/30 text-primary hover:bg-primary/5"
                }`}
              >
                {t("login")}
              </NativeLink>
            )}
          </div>
        </div>
      </nav>

      {/* Top Loading Progress Line for Instant Page Route Feedback */}
      {pendingPath !== null && (
        <div className="fixed top-0 left-0 right-0 z-[100] h-1.5 bg-secondary shadow-md" />
      )}

      {/* Mobile & Tablet Bottom Navigation Bar */}
      <>
        <nav className={`lg:hidden fixed bottom-0 left-0 w-full ${activeBottomSheet ? "z-[70]" : "z-50"} bg-surface/95 backdrop-blur-lg border-t border-outline-variant/30 shadow-[0_-5px_20px_rgba(0,0,0,0.05)] pb-5 pt-2 px-2 flex justify-between items-center gap-1 rounded-t-3xl touch-manipulation`}>
          {isDashboard ? (
            <>
              <Link
                href="/dashboard"
                onClick={() => { setPendingPath("/dashboard"); setActiveBottomSheet(null); }}
                className={`flex-1 min-w-0 flex flex-col items-center gap-0.5 transition-transform active:scale-95 ${currentPath === "/dashboard" || currentPath === "/dashboard/" ? "text-secondary" : "text-on-surface-variant hover:text-primary"}`}
              >
                <FiGrid size={20} className={currentPath === "/dashboard" || currentPath === "/dashboard/" ? "fill-secondary/20" : ""} />
                <span className="text-[9px] font-bold truncate max-w-full px-0.5 text-center">{tDash("tabOverview")}</span>
              </Link>

              <Link
                href="/dashboard/kegiatan"
                onClick={() => { setPendingPath("/dashboard/kegiatan"); setActiveBottomSheet(null); }}
                className={`flex-1 min-w-0 flex flex-col items-center gap-0.5 transition-transform active:scale-95 ${currentPath.startsWith("/dashboard/kegiatan") ? "text-secondary" : "text-on-surface-variant hover:text-primary"}`}
              >
                <span className="relative inline-flex">
                  <FiCalendar size={20} className={currentPath.startsWith("/dashboard/kegiatan") ? "fill-secondary/20" : ""} />
                  {studentUnread.registrations > 0 && (
                    <span
                      className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-red-500 text-white text-[9px] font-extrabold inline-flex items-center justify-center leading-none ring-2 ring-surface"
                      aria-label={t("newContentAria")}
                    >
                      {studentUnread.registrations > 9 ? "9+" : studentUnread.registrations}
                    </span>
                  )}
                </span>
                <span className="text-[9px] font-bold truncate max-w-full px-0.5 text-center">{tDash("tabActivitiesShort")}</span>
              </Link>

              <Link
                href="/dashboard/artikel"
                onClick={() => { setPendingPath("/dashboard/artikel"); setActiveBottomSheet(null); }}
                className={`flex-1 min-w-0 flex flex-col items-center gap-0.5 transition-transform active:scale-95 ${currentPath.startsWith("/dashboard/artikel") ? "text-secondary" : "text-on-surface-variant hover:text-primary"}`}
              >
                <span className="relative inline-flex">
                  <FiEdit3 size={20} className={currentPath.startsWith("/dashboard/artikel") ? "fill-secondary/20" : ""} />
                  {studentUnread.articles > 0 && (
                    <span
                      className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-red-500 text-white text-[9px] font-extrabold inline-flex items-center justify-center leading-none ring-2 ring-surface"
                      aria-label={t("newContentAria")}
                    >
                      {studentUnread.articles > 9 ? "9+" : studentUnread.articles}
                    </span>
                  )}
                </span>
                <span className="text-[9px] font-bold truncate max-w-full px-0.5 text-center">{tDash("tabArticlesShort")}</span>
              </Link>

              <Link
                href="/dashboard/sertifikat"
                onClick={() => { setPendingPath("/dashboard/sertifikat"); setActiveBottomSheet(null); }}
                className={`flex-1 min-w-0 flex flex-col items-center gap-0.5 transition-transform active:scale-95 ${currentPath.startsWith("/dashboard/sertifikat") ? "text-secondary" : "text-on-surface-variant hover:text-primary"}`}
              >
                <span className="relative inline-flex">
                  <FiAward size={20} className={currentPath.startsWith("/dashboard/sertifikat") ? "fill-secondary/20" : ""} />
                  {studentUnread.certificates > 0 && (
                    <span
                      className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-red-500 text-white text-[9px] font-extrabold inline-flex items-center justify-center leading-none ring-2 ring-surface"
                      aria-label={t("newContentAria")}
                    >
                      {studentUnread.certificates > 9 ? "9+" : studentUnread.certificates}
                    </span>
                  )}
                </span>
                <span className="text-[9px] font-bold truncate max-w-full px-0.5 text-center">{tDash("tabCertificatesShort")}</span>
              </Link>

              <Link
                href="/"
                onClick={() => { setPendingPath("/"); setActiveBottomSheet(null); }}
                className="flex-1 min-w-0 flex flex-col items-center gap-0.5 transition-transform active:scale-95 text-on-surface-variant hover:text-primary"
              >
                <FiHome size={20} />
                <span className="text-[9px] font-bold truncate max-w-full px-0.5 text-center">{t("home")}</span>
              </Link>
            </>
          ) : (
            <>
              <Link
                href="/"
                onClick={() => {
                  if (pathname !== "/") setPendingPath("/");
                  setActiveBottomSheet(null);
                }}
                className={`flex-1 min-w-0 px-0.5 flex flex-col items-center gap-0.5 transition-transform active:scale-95 ${!activeBottomSheet && currentPath === "/" ? "text-secondary" : "text-on-surface-variant hover:text-primary"}`}
              >
                <FiHome size={20} className={!activeBottomSheet && currentPath === "/" ? "fill-secondary/20" : ""} />
                <span className="text-[9px] font-bold leading-tight truncate max-w-full text-center">{t("home")}</span>
              </Link>

              <Link
                href="/kabinet"
                onClick={() => {
                  if (pathname !== "/kabinet") setPendingPath("/kabinet");
                  setActiveBottomSheet(null);
                }}
                className={`flex-1 min-w-0 px-0.5 flex flex-col items-center gap-0.5 transition-transform active:scale-95 ${!activeBottomSheet && currentPath.startsWith("/kabinet") ? "text-secondary" : "text-on-surface-variant hover:text-primary"}`}
              >
                <FiUser size={20} className={!activeBottomSheet && currentPath.startsWith("/kabinet") ? "fill-secondary/20" : ""} />
                <span className="text-[9px] font-bold leading-tight truncate max-w-full text-center">{t("menuCabShort")}</span>
              </Link>

              {dropdownGroups.map((group) => {
                const GroupIcon = group.icon;
                const isGroupRouteActive = group.items.some((sub) => currentPath.startsWith(sub.path));
                const isSheetOpen = activeBottomSheet === group.id;
                const isHighlighted = isSheetOpen || (!activeBottomSheet && isGroupRouteActive);
                return (
                  <button
                    key={group.id}
                    type="button"
                    aria-expanded={isSheetOpen}
                    aria-haspopup="true"
                    onClick={() => {
                      setShowProfileMenu(false);
                      setActiveBottomSheet(isSheetOpen ? null : group.id);
                    }}
                    className={`flex-1 min-w-0 px-0.5 flex flex-col items-center gap-0.5 transition-transform active:scale-95 cursor-pointer ${
                      isHighlighted ? "text-secondary" : "text-on-surface-variant hover:text-primary"
                    }`}
                  >
                    <span className="relative inline-flex items-center justify-center">
                      <GroupIcon size={20} className={isHighlighted ? "fill-secondary/20" : ""} />
                      <FiChevronUp
                        size={10}
                        className={`absolute -bottom-0.5 -right-3 opacity-75 transition-transform duration-200 ${isSheetOpen ? "rotate-180" : ""}`}
                      />
                      {group.hasNew && (
                        <span
                          className="absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full bg-red-500 ring-2 ring-surface"
                          aria-label={t("newContentAria")}
                        />
                      )}
                    </span>
                    <span className="text-[9px] font-bold leading-tight truncate max-w-full text-center">
                      {group.name}
                    </span>
                  </button>
                );
              })}

              <Link
                href="/#saran"
                onClick={(e) => {
                  setActiveBottomSheet(null);
                  if (pathname === "/") {
                    e.preventDefault();
                    document.getElementById("saran")?.scrollIntoView({ behavior: "smooth" });
                  } else {
                    setPendingPath("/");
                  }
                }}
                className="flex-1 min-w-0 px-0.5 flex flex-col items-center gap-0.5 transition-transform active:scale-95 text-on-surface-variant hover:text-primary"
              >
                <FiMessageSquare size={20} />
                <span className="text-[9px] font-bold leading-tight truncate max-w-full text-center">{t("menuFeedbackShort")}</span>
              </Link>
            </>
          )}
        </nav>

        {/* Backdrop for Mobile Dropdown Bottom Sheet */}
        <AnimatePresence>
          {!isDashboard && activeSheetGroup && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="lg:hidden fixed inset-0 z-[65] bg-black/25 backdrop-blur-[2px]"
              onClick={() => setActiveBottomSheet(null)}
            />
          )}
        </AnimatePresence>

        {/* Mobile Dropdown Bottom Sheet (Activities / Publications) */}
        <AnimatePresence mode="wait">
          {!isDashboard && activeSheetGroup && (
            <motion.div
              key={activeSheetGroup.id}
              initial={{ y: 20, opacity: 0, scale: 0.96 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 16, opacity: 0, scale: 0.96 }}
              transition={{ type: "spring", damping: 26, stiffness: 360 }}
              className="lg:hidden fixed bottom-20 inset-x-3 mx-auto max-w-md z-[70] bg-surface/95 backdrop-blur-xl rounded-3xl shadow-2xl border border-outline-variant/30 overflow-hidden"
            >
              <div className="px-4 pt-3.5 pb-2.5 border-b border-outline-variant/20 flex items-center justify-between">
                <p className="text-xs font-extrabold uppercase tracking-wider text-on-surface-variant">
                  {activeSheetGroup.name}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveBottomSheet(null)}
                  className="p-1.5 -mr-1 rounded-full hover:bg-surface-variant/60 text-on-surface-variant transition-colors"
                  aria-label={t("cancel")}
                >
                  <FiX size={16} />
                </button>
              </div>
              <div className="p-2 flex flex-col gap-1.5">
                {activeSheetGroup.items.map((sub, idx) => {
                  const SubIcon = sub.icon;
                  const isSubActive = currentPath.startsWith(sub.path);
                  const isSecondaryAccent = idx % 2 === 1;
                  return (
                    <Link
                      key={sub.path}
                      href={sub.path}
                      onClick={() => {
                        if (pathname !== sub.path) setPendingPath(sub.path);
                        setActiveBottomSheet(null);
                      }}
                      className={`flex items-center gap-3.5 px-3.5 py-3 rounded-2xl transition-colors ${
                        isSubActive
                          ? "bg-primary/10 text-primary"
                          : "hover:bg-surface-variant/40 active:bg-primary/10 text-on-surface"
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          isSubActive
                            ? "bg-primary text-white"
                            : isSecondaryAccent
                              ? "bg-secondary/10 text-secondary"
                              : "bg-primary/10 text-primary"
                        }`}
                      >
                        <SubIcon size={18} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold leading-tight flex items-center gap-2">
                          <span className="truncate">{sub.name}</span>
                          {sub.hasNew && (
                            <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-red-500 text-white uppercase shrink-0">
                              {t("newUpdateLabel")}
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-on-surface-variant mt-0.5 truncate">{sub.desc}</p>
                      </div>
                      <FiChevronRight
                        size={16}
                        className={`shrink-0 ${isSubActive ? "text-primary" : "text-on-surface-variant/60"}`}
                      />
                    </Link>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </>


      {/* Logout Confirmation Modal */}
      <AnimatePresence>
        {showLogoutConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-surface rounded-3xl p-6 md:p-8 max-w-sm w-full shadow-2xl flex flex-col items-center text-center border border-outline-variant/20"
            >
              <div className="w-16 h-16 rounded-full bg-red-500/10 text-red-500 flex items-center justify-center mb-4">
                <FiLogOut size={28} />
              </div>
              <h3 className="text-xl font-bold text-on-surface mb-2">{t("logoutConfirmTitle")}</h3>
              <p className="text-on-surface-variant text-sm mb-8">{t("logoutConfirmDesc")}</p>
              <div className="flex w-full gap-3">
                <button
                  onClick={() => setShowLogoutConfirm(false)}
                  className="flex-1 py-3 px-4 rounded-xl font-bold text-on-surface bg-surface-variant hover:bg-outline-variant transition-colors"
                >
                  {t("cancel")}
                </button>
                <button
                  onClick={handleLogout}
                  className="flex-1 py-3 px-4 rounded-xl font-bold text-white bg-red-500 hover:bg-red-600 transition-colors shadow-lg shadow-red-500/30"
                >
                  {t("yesLogout")}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
