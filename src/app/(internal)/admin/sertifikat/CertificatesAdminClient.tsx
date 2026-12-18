"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FiAlertTriangle,
  FiArrowLeft,
  FiArrowRight,
  FiAward,
  FiCalendar,
  FiCheckCircle,
  FiEdit2,
  FiExternalLink,
  FiEye,
  FiLink,
  FiPlus,
  FiRotateCcw,
  FiSave,
  FiSearch,
  FiSend,
  FiShield,
  FiTrash2,
  FiUserMinus,
  FiUserPlus,
  FiUsers,
  FiX,
  FiXCircle,
} from "react-icons/fi";
import type { CertificateRecord } from "@/types/certificate";
import {
  CERTIFICATE_DESIGN_PRESETS,
  DEFAULT_CERTIFICATE_SIGNERS,
  formatIndonesianLongDate,
  formatRecipientInlineSummary,
  getCertificateUserLinkState,
} from "@/lib/certificate-utils";
import {
  applyRegisteredTeamNamesToCertificates,
  deleteCertificateTemplate,
  issueCertificatesBatch,
  publishDraftCertificates,
  saveCertificateTemplate,
  setCertificateStatus,
  type CertificateAdminOverview,
} from "./actions";
import { useToast } from "@/components/ui/Toast";
import CertificatePreviewModal from "@/components/certificates/CertificatePreviewModal";
import {
  CertificateAccountActionModals,
  CertificateAccountEmailPicker,
  CertificateTeamRowBadge,
  CertificateUserLinkBadge,
  needsRegisteredTeamHeader,
} from "@/components/certificates/CertificateAccountModals";

export default function CertificatesAdminClient({
  initialOverview,
  initialAgendaId,
}: {
  initialOverview: CertificateAdminOverview;
  initialAgendaId?: string | null;
}) {
  const router = useRouter();
  const { success, error: showError } = useToast();

  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());
  const templates = useMemo(
    () => initialOverview.templates.filter((t) => !deletedIds.has(t.id)),
    [initialOverview.templates, deletedIds]
  );
  const [certPatchState, setCertPatchState] = useState<{
    baseRef: CertificateRecord[];
    patches: Record<string, Partial<CertificateRecord>>;
  }>({ baseRef: initialOverview.certificates, patches: {} });
  const allCertificates = useMemo(() => {
    const activePatches =
      certPatchState.baseRef === initialOverview.certificates
        ? certPatchState.patches
        : {};
    if (Object.keys(activePatches).length === 0) {
      return initialOverview.certificates;
    }
    return initialOverview.certificates.map((c) =>
      activePatches[c.id] ? { ...c, ...activePatches[c.id] } : c
    );
  }, [initialOverview.certificates, certPatchState]);
  const recentCertificates = useMemo(() => {
    const map = new Map(allCertificates.map((c) => [c.id, c]));
    return initialOverview.recentCertificates.map((c) => map.get(c.id) || c);
  }, [initialOverview.recentCertificates, allCertificates]);
  const handleCertificatePatched = (certId: string, patch: Partial<CertificateRecord>) => {
    setCertPatchState((prev) => ({
      baseRef: initialOverview.certificates,
      patches: {
        ...(prev.baseRef === initialOverview.certificates ? prev.patches : {}),
        [certId]: {
          ...(prev.baseRef === initialOverview.certificates ? prev.patches[certId] : {}),
          ...patch,
        },
      },
    }));
  };
  const registeredAccounts = initialOverview.registeredAccounts || [];
  const teamInfoByAppId = useMemo(
    () => initialOverview.teamInfoByAppId || {},
    [initialOverview.teamInfoByAppId]
  );

  const [activeKpiView, setActiveKpiView] = useState<
    "templates" | "valid" | "linked" | "revoked"
  >("templates");
  const [validSubFilter, setValidSubFilter] = useState<"all" | "issued" | "draft">("all");
  const [linkedSubFilter, setLinkedSubFilter] = useState<
    "all" | "dashboard" | "draft_linked" | "pending_email"
  >("all");
  const [certSearchQuery, setCertSearchQuery] = useState("");
  const [certTemplateFilter, setCertTemplateFilter] = useState<string>("all");
  const contentPanelRef = useRef<HTMLDivElement | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [previewCert, setPreviewCert] = useState<CertificateRecord | null>(null);
  const [editingCert, setEditingCert] = useState<CertificateRecord | null>(null);
  const [linkingCert, setLinkingCert] = useState<CertificateRecord | null>(null);
  const [unlinkingCert, setUnlinkingCert] = useState<CertificateRecord | null>(null);
  const [revokingCert, setRevokingCert] = useState<CertificateRecord | null>(null);
  const [deletingCertId, setDeletingCertId] = useState<string | null>(null);
  const [busyCertAction, setBusyCertAction] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Quick add recipient tanpa daftar modal
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const [quickTemplateId, setQuickTemplateId] = useState<string>(
    initialOverview.templates[0]?.id || ""
  );
  const [quickName, setQuickName] = useState("");
  const [quickEmail, setQuickEmail] = useState("");
  const [quickRole, setQuickRole] = useState("Peserta");
  const [quickDesc, setQuickDesc] = useState("");
  const [quickIssuing, setQuickIssuing] = useState(false);

  const preselectedAgenda = initialAgendaId
    ? initialOverview.agendas.find((a) => a.id === initialAgendaId) || null
    : null;
  const matchingExistingTemplates = useMemo(
    () =>
      initialAgendaId
        ? templates.filter((t) => t.agenda_id === initialAgendaId)
        : [],
    [initialAgendaId, templates]
  );

  const [isCreateOpen, setIsCreateOpen] = useState(
    Boolean(
      initialAgendaId &&
        matchingExistingTemplates.length === 0 &&
        initialOverview.schemaReady
    )
  );
  const [creating, setCreating] = useState(false);

  const [selectedAgendaId, setSelectedAgendaId] = useState<string>(
    preselectedAgenda?.id || ""
  );
  const [title, setTitle] = useState<string>(preselectedAgenda?.title || "");
  const [subtitle, setSubtitle] = useState("SERTIFIKAT PENGHARGAAN");
  const [eventDateLabel, setEventDateLabel] = useState<string>(
    preselectedAgenda?.date ? formatIndonesianLongDate(preselectedAgenda.date) : ""
  );
  const [location, setLocation] = useState<string>(preselectedAgenda?.location || "");
  const [designPreset, setDesignPreset] = useState<
    "classic-navy" | "emerald-gold" | "modern-royal" | "custom-bg"
  >("classic-navy");

  const handleAgendaSelect = (agendaId: string) => {
    setSelectedAgendaId(agendaId);
    const found = initialOverview.agendas.find((a) => a.id === agendaId);
    if (found) {
      setTitle(found.title);
      setEventDateLabel(found.date ? formatIndonesianLongDate(found.date) : "");
      setLocation(found.location || "");
    }
  };

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q) ||
        t.number_prefix.toLowerCase().includes(q)
    );
  }, [templates, searchQuery]);

  const selectKpiView = (view: "templates" | "valid" | "linked" | "revoked") => {
    setActiveKpiView(view);
    if (view === "valid") setValidSubFilter("all");
    if (view === "linked") setLinkedSubFilter("all");
    requestAnimationFrame(() => {
      contentPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  };

  const viewScopedCertificates = useMemo(() => {
    if (activeKpiView === "templates") return [];
    const base = allCertificates.filter((c) => {
      if (activeKpiView === "valid") {
        if (c.status === "revoked") return false;
        if (validSubFilter === "issued") return c.status === "issued";
        if (validSubFilter === "draft") return c.status === "draft";
        return true;
      }
      if (activeKpiView === "linked") {
        const hasAnyUserLink = Boolean(c.user_id || c.recipient_email);
        if (!hasAnyUserLink) return false;
        const linkState = getCertificateUserLinkState(c);
        if (linkedSubFilter === "dashboard") {
          return linkState === "active_user" || linkState === "revoked_user";
        }
        if (linkedSubFilter === "draft_linked") {
          return linkState === "draft_linked" || (c.status === "draft" && linkState === "pending_email");
        }
        if (linkedSubFilter === "pending_email") {
          return linkState === "pending_email";
        }
        return true;
      }
      return c.status === "revoked";
    });

    const q = certSearchQuery.trim().toLowerCase();
    return base.filter((c) => {
      if (certTemplateFilter !== "all" && c.template_id !== certTemplateFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.recipient_name.toLowerCase().includes(q) ||
        c.certificate_code.toLowerCase().includes(q) ||
        c.certificate_number.toLowerCase().includes(q) ||
        c.role_title.toLowerCase().includes(q) ||
        c.activity_title.toLowerCase().includes(q) ||
        (c.recipient_email || "").toLowerCase().includes(q) ||
        (c.linked_user_email || "").toLowerCase().includes(q) ||
        (c.linked_user_name || "").toLowerCase().includes(q)
      );
    });
  }, [
    allCertificates,
    activeKpiView,
    validSubFilter,
    linkedSubFilter,
    certSearchQuery,
    certTemplateFilter,
  ]);

  const draftIdsInCurrentView = useMemo(
    () => viewScopedCertificates.filter((c) => c.status === "draft").map((c) => c.id),
    [viewScopedCertificates]
  );

  const missingTeamCertIdsInView = useMemo(
    () =>
      viewScopedCertificates
        .filter((c) => c.status !== "revoked" && needsRegisteredTeamHeader(c, teamInfoByAppId))
        .map((c) => c.id),
    [viewScopedCertificates, teamInfoByAppId]
  );

  const missingTeamRecentIds = useMemo(
    () =>
      recentCertificates
        .filter((c) => c.status !== "revoked" && needsRegisteredTeamHeader(c, teamInfoByAppId))
        .map((c) => c.id),
    [recentCertificates, teamInfoByAppId]
  );

  const handleApplyRegisteredTeamNames = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusyCertAction(true);
    try {
      const res = await applyRegisteredTeamNamesToCertificates(ids);
      if (!res.ok) {
        showError(res.error || "Gagal memasang nama tim otomatis.");
        return;
      }
      for (const item of res.updatedRecords || []) {
        handleCertificatePatched(item.id, { recipient_name: item.recipient_name });
      }
      if (res.updatedCount > 0) {
        success(
          `${res.updatedCount} sertifikat berhasil ditambahkan nama tim terdaftar di baris pertama.`
        );
      } else {
        success("Semua sertifikat tim sudah memiliki nama tim di baris pertama.");
      }
      router.refresh();
    } finally {
      setBusyCertAction(false);
    }
  };

  const handleQuickPublishDrafts = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBusyCertAction(true);
    try {
      const res = await publishDraftCertificates(ids);
      if (!res.ok) {
        showError(res.error || "Gagal mengirim draft sertifikat.");
        return;
      }
      success(
        `${res.publishedCount} sertifikat berhasil dikirim ke akun tertaut dan diaktifkan pada verifikasi QR!`
      );
      router.refresh();
    } finally {
      setBusyCertAction(false);
    }
  };

  const handleRestoreRevokedCert = async (certId: string) => {
    setBusyCertAction(true);
    try {
      const res = await setCertificateStatus(certId, "issued", null);
      if (!res.ok) {
        showError(res.error || "Gagal mengaktifkan kembali sertifikat.");
        return;
      }
      success("Sertifikat berhasil diaktifkan kembali sebagai Sah.");
      router.refresh();
    } finally {
      setBusyCertAction(false);
    }
  };

  const handleQuickAddWithoutRegistration = async (mode: "draft" | "issued") => {
    const targetTplId = quickTemplateId || templates[0]?.id || "";
    if (!targetTplId) {
      showError("Buat template sertifikat acara terlebih dahulu.");
      return;
    }
    if (!quickName.trim()) {
      showError("Nama lengkap penerima di sertifikat wajib diisi.");
      return;
    }
    setQuickIssuing(true);
    try {
      const res = await issueCertificatesBatch({
        templateId: targetTplId,
        recipients: [
          {
            recipient_name: quickName.trim(),
            recipient_email: quickEmail.trim() || null,
            role_title: quickRole.trim() || "Peserta",
            description_override: quickDesc.trim() || null,
          },
        ],
        initialStatus: mode,
      });
      if (!res.ok) {
        showError(res.error || "Gagal menerbitkan sertifikat.");
        return;
      }
      const inlineName = formatRecipientInlineSummary(quickName, { maxNames: 2 });
      success(
        mode === "draft"
          ? `Draft sertifikat untuk ${inlineName} tersimpan di Admin.`
          : `Sertifikat untuk ${inlineName} berhasil diterbitkan${
              quickEmail.trim() ? ` & diarahkan ke ${quickEmail.trim()}` : ""
            }!`
      );
      setQuickName("");
      setQuickEmail("");
      setQuickDesc("");
      setIsQuickAddOpen(false);
      setActiveKpiView("valid");
      setValidSubFilter(mode === "draft" ? "draft" : "all");
      router.refresh();
    } finally {
      setQuickIssuing(false);
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showError("Judul kegiatan sertifikat wajib diisi.");
      return;
    }

    setCreating(true);
    try {
      const res = await saveCertificateTemplate({
        agenda_id: selectedAgendaId || null,
        title: title.trim(),
        subtitle: subtitle.trim() || "SERTIFIKAT PENGHARGAAN",
        event_date_label: eventDateLabel.trim() || null,
        location: location.trim() || null,
        design_preset: designPreset,
        layout_config:
          designPreset === "custom-bg"
            ? { showLogo: false, showBorder: false }
            : undefined,
        signers: DEFAULT_CERTIFICATE_SIGNERS,
        issued_city: "Bogor",
        issued_date_label: formatIndonesianLongDate(new Date()),
      });

      if (!res.ok || !res.id) {
        showError(res.error || "Gagal membuat template sertifikat.");
        return;
      }

      success("Template sertifikat berhasil dibuat! Mengarahkan ke editor...");
      setIsCreateOpen(false);
      router.push(`/admin/sertifikat/${res.id}`);
      router.refresh();
    } catch (err: any) {
      showError(err?.message || "Terjadi kesalahan saat menyimpan template.");
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTemplate = async (templateId: string) => {
    setDeletingId(templateId);
    try {
      const res = await deleteCertificateTemplate(templateId);
      if (!res.ok) {
        showError(res.error || "Gagal menghapus template.");
        return;
      }
      setDeletedIds((prev) => {
        const next = new Set(prev);
        next.add(templateId);
        return next;
      });
      setConfirmDeleteId(null);
      success("Template sertifikat berhasil dihapus.");
      router.refresh();
    } finally {
      setDeletingId(null);
    }
  };

  if (!initialOverview.schemaReady) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-on-surface">
            Kelola E-Sertifikat
          </h1>
          <p className="text-sm text-on-surface-variant mt-1">
            Terbitkan e-sertifikat resmi dengan nomor seri &amp; QR code verifikasi.
          </p>
        </div>

        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-amber-950 space-y-3">
          <div className="flex items-start gap-3">
            <FiAlertTriangle size={22} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-extrabold text-base">
                Tabel Database E-Sertifikat Belum Dijalankan
              </h2>
              <p className="text-sm mt-1 text-amber-900">
                Untuk mengaktifkan fitur E-Sertifikat secara penuh, jalankan file migrasi SQL berikut di{" "}
                <strong>Supabase Dashboard → SQL Editor</strong>:
              </p>
              <code className="block mt-2 px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs font-mono text-amber-950">
                supabase/migrations/20261127140000_create_certificates_system.sql
              </code>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl md:text-3xl font-bold text-on-surface">
              Kelola E-Sertifikat
            </h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
              <FiShield size={12} /> QR Verifikasi Aktif
            </span>
          </div>
          <p className="text-sm text-on-surface-variant mt-1">
            Buat desain sertifikat otomatis atau template Canva kustom, lalu terbitkan massal dari pendaftar atau CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            href="/sertifikat"
            target="_blank"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-outline-variant/50 bg-surface text-xs font-bold text-on-surface hover:border-primary hover:text-primary transition-colors"
          >
            <FiExternalLink size={15} />
            <span>Halaman Cek Sertifikat</span>
          </Link>
          {templates.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!quickTemplateId && templates[0]?.id) {
                  setQuickTemplateId(templates[0].id);
                }
                setIsQuickAddOpen(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-700 text-xs sm:text-sm font-bold hover:bg-indigo-100 transition-colors cursor-pointer"
            >
              <FiUserPlus size={16} />
              <span>Kirim Tanpa Daftar (Email &amp; Nama)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-bold hover:bg-primary/90 shadow-sm transition-all cursor-pointer"
          >
            <FiPlus size={17} />
            <span>Buat Sertifikat Acara Baru</span>
          </button>
        </div>
      </div>

      {/* Pintasan khusus jika datang dari ?agendaId= dan sudah punya template */}
      {matchingExistingTemplates.length > 0 && (
        <div className="bg-primary/5 border border-primary/25 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-primary">
                Template Terkait Kegiatan Ditemukan ({matchingExistingTemplates.length})
              </p>
              {preselectedAgenda && (
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Kegiatan: <strong className="text-on-surface">{preselectedAgenda.title}</strong>
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-primary/40 bg-surface text-primary text-xs font-bold hover:bg-primary/10 shrink-0 cursor-pointer"
            >
              <FiPlus size={14} />
              <span>Buat Template Tambahan (mis. Juara)</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {matchingExistingTemplates.map((tpl) => (
              <div
                key={tpl.id}
                className="bg-surface border border-outline-variant/30 rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-on-surface truncate">
                    {tpl.title}
                  </p>
                  <p className="text-[11px] text-on-surface-variant truncate">
                    {tpl.subtitle} • {tpl.issued_count || 0} sertifikat terbit
                  </p>
                </div>
                <Link
                  href={`/admin/sertifikat/${tpl.id}`}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-bold hover:bg-primary/90 shrink-0"
                >
                  <span>Buka</span>
                  <FiArrowRight size={13} />
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* KPI Summary (Clickable Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => selectKpiView("templates")}
          className={`text-left bg-surface rounded-2xl p-4 shadow-2xs transition-all cursor-pointer border ${
            activeKpiView === "templates"
              ? "border-primary ring-2 ring-primary/20"
              : "border-outline-variant/30 hover:border-primary/50 hover:shadow-sm"
          }`}
        >
          <div className="flex items-center justify-between text-on-surface-variant text-xs font-bold">
            <span>Template / Acara</span>
            <FiAward className="text-primary" size={16} />
          </div>
          <p className="text-2xl sm:text-3xl font-black text-on-surface mt-2">
            {initialOverview.stats.totalTemplates}
          </p>
          <p className="text-[11px] text-on-surface-variant mt-0.5 flex items-center justify-between gap-1">
            <span>Konfigurasi desain tersedia</span>
            <span className="text-primary font-bold shrink-0">
              {activeKpiView === "templates" ? "Aktif" : "Lihat →"}
            </span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectKpiView("valid")}
          className={`text-left bg-surface rounded-2xl p-4 shadow-2xs transition-all cursor-pointer border ${
            activeKpiView === "valid"
              ? "border-emerald-500 ring-2 ring-emerald-500/20"
              : "border-outline-variant/30 hover:border-emerald-400 hover:shadow-sm"
          }`}
        >
          <div className="flex items-center justify-between text-on-surface-variant text-xs font-bold">
            <span>Sertifikat Sah</span>
            <FiCheckCircle className="text-emerald-600" size={16} />
          </div>
          <p className="text-2xl sm:text-3xl font-black text-emerald-600 mt-2">
            {initialOverview.stats.totalIssued + (initialOverview.stats.totalDraft || 0)}
          </p>
          <p className="text-[11px] text-on-surface-variant mt-0.5 flex items-center justify-between gap-1">
            <span className="truncate">
              {(initialOverview.stats.totalDraft || 0) > 0
                ? `${initialOverview.stats.totalIssued} terkirim • ${initialOverview.stats.totalDraft} draft belum kirim`
                : "Aktif & lolos verifikasi QR"}
            </span>
            <span className="text-emerald-700 font-bold shrink-0">
              {activeKpiView === "valid" ? "Aktif" : "Kelola →"}
            </span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectKpiView("linked")}
          className={`text-left bg-surface rounded-2xl p-4 shadow-2xs transition-all cursor-pointer border ${
            activeKpiView === "linked"
              ? "border-blue-500 ring-2 ring-blue-500/20"
              : "border-outline-variant/30 hover:border-blue-400 hover:shadow-sm"
          }`}
        >
          <div className="flex items-center justify-between text-on-surface-variant text-xs font-bold">
            <span>Tertaut Akun</span>
            <FiUsers className="text-blue-600" size={16} />
          </div>
          <p className="text-2xl sm:text-3xl font-black text-blue-600 mt-2">
            {initialOverview.stats.linkedToAccountCount}
          </p>
          <p className="text-[11px] text-on-surface-variant mt-0.5 flex items-center justify-between gap-1">
            <span className="truncate">
              {initialOverview.stats.linkedDraftCount > 0 || initialOverview.stats.pendingEmailCount > 0
                ? `${initialOverview.stats.linkedDraftCount} draft bertaut • ${initialOverview.stats.pendingEmailCount} tunggu login`
                : "Tampil otomatis di dashboard mahasiswa"}
            </span>
            <span className="text-blue-700 font-bold shrink-0">
              {activeKpiView === "linked" ? "Aktif" : "Kelola →"}
            </span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectKpiView("revoked")}
          className={`text-left bg-surface rounded-2xl p-4 shadow-2xs transition-all cursor-pointer border ${
            activeKpiView === "revoked"
              ? "border-rose-500 ring-2 ring-rose-500/20"
              : "border-outline-variant/30 hover:border-rose-400 hover:shadow-sm"
          }`}
        >
          <div className="flex items-center justify-between text-on-surface-variant text-xs font-bold">
            <span>Dicabut</span>
            <FiAlertTriangle className="text-rose-500" size={16} />
          </div>
          <p className="text-2xl sm:text-3xl font-black text-rose-600 mt-2">
            {initialOverview.stats.totalRevoked}
          </p>
          <p className="text-[11px] text-on-surface-variant mt-0.5 flex items-center justify-between gap-1">
            <span>Ditandai tidak berlaku</span>
            <span className="text-rose-700 font-bold shrink-0">
              {activeKpiView === "revoked" ? "Aktif" : "Kelola →"}
            </span>
          </p>
        </button>
      </div>

      <div ref={contentPanelRef} />

      {/* Filtered Certificate Management View when KPI Card (Sah / Tertaut / Dicabut) clicked */}
      {activeKpiView !== "templates" && (
        <div className="bg-surface border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 sm:p-5 border-b border-outline-variant/25 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveKpiView("templates")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-variant/40 text-on-surface text-xs font-bold hover:bg-primary/10 hover:text-primary cursor-pointer"
                  >
                    <FiArrowLeft size={13} /> Daftar Template
                  </button>
                  <h2 className="text-base sm:text-lg font-extrabold text-on-surface">
                    {activeKpiView === "valid"
                      ? "Sertifikat Sah (Terkirim & Draft)"
                      : activeKpiView === "linked"
                        ? "Sertifikat Tertaut Akun / Email User"
                        : "Sertifikat Dicabut"}
                  </h2>
                </div>
                <p className="text-xs text-on-surface-variant mt-1">
                  {activeKpiView === "valid"
                    ? "Kelola sertifikat aktif maupun draft sebelum kirim. Anda dapat menautkan/mencabut akses user tanpa mencabut keabsahan QR."
                    : activeKpiView === "linked"
                      ? "Cabut sertifikat dari dashboard user tanpa mencabut keabsahan QR, atau ubah email tujuan."
                      : "Sertifikat dicabut pada QR publik namun tetap tampil di akun user kecuali dilepas secara terpisah."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {missingTeamCertIdsInView.length > 0 && (
                  <button
                    type="button"
                    disabled={busyCertAction}
                    onClick={() => handleApplyRegisteredTeamNames(missingTeamCertIdsInView)}
                    title="Ambil otomatis nama tim dari data pendaftar ke baris pertama sertifikat tim"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                  >
                    <FiUsers size={13} />
                    <span>Pasang Nama Tim ({missingTeamCertIdsInView.length})</span>
                  </button>
                )}
                {draftIdsInCurrentView.length > 0 && (
                  <button
                    type="button"
                    disabled={busyCertAction}
                    onClick={() => handleQuickPublishDrafts(draftIdsInCurrentView)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <FiSend size={13} />
                    <span>Kirim Semua Draft ({draftIdsInCurrentView.length})</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              {activeKpiView === "valid" ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["all", "Semua Sah", initialOverview.stats.totalIssued + initialOverview.stats.totalDraft],
                      ["issued", "Sudah Terkirim", initialOverview.stats.totalIssued],
                      ["draft", "Draft Belum Kirim", initialOverview.stats.totalDraft],
                    ] as const
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setValidSubFilter(key)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        validSubFilter === key
                          ? key === "draft"
                            ? "bg-amber-600 text-white"
                            : "bg-emerald-600 text-white"
                          : "bg-surface-variant/30 text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      {label} ({count})
                    </button>
                  ))}
                </div>
              ) : activeKpiView === "linked" ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["all", "Semua Tertaut / Email"],
                      ["dashboard", "Tampil di Dashboard User"],
                      ["draft_linked", "Draft Siap ke User"],
                      ["pending_email", "Menunggu Login Pertama"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLinkedSubFilter(key)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        linkedSubFilter === key
                          ? "bg-blue-600 text-white"
                          : "bg-surface-variant/30 text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-xs font-semibold text-rose-700">
                  Menampilkan {viewScopedCertificates.length} sertifikat berstatus Dicabut
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {templates.length > 1 && (
                  <select
                    value={certTemplateFilter}
                    onChange={(e) => setCertTemplateFilter(e.target.value)}
                    className="bg-background border border-outline-variant/50 rounded-xl px-3 py-1.5 text-xs font-semibold outline-none focus:border-primary max-w-[220px]"
                  >
                    <option value="all">Semua Template / Acara</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.title}
                      </option>
                    ))}
                  </select>
                )}
                <div className="relative flex-1 sm:w-64">
                  <FiSearch
                    size={13}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant"
                  />
                  <input
                    type="text"
                    value={certSearchQuery}
                    onChange={(e) => setCertSearchQuery(e.target.value)}
                    placeholder="Cari nama, email, kode, nomor..."
                    className="w-full bg-background border border-outline-variant/50 rounded-xl pl-8 pr-3 py-1.5 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
            </div>
          </div>

          {viewScopedCertificates.length === 0 ? (
            <div className="p-10 text-center space-y-2 text-xs text-on-surface-variant">
              <p className="font-bold text-sm text-on-surface">
                Tidak ada sertifikat pada filter ini.
              </p>
              <p>
                {activeKpiView === "linked"
                  ? "Gunakan tombol \"Kirim Tanpa Daftar (Email & Nama)\" di atas atau edit sertifikat untuk menautkannya ke email mahasiswa."
                  : "Coba ubah filter atau kata kunci pencarian."}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-outline-variant/20 text-xs">
                {viewScopedCertificates.map((cert) => {
                  const isDraft = cert.status === "draft";
                  const isRevoked = cert.status === "revoked";
                  const hasUserLink = Boolean(cert.user_id || cert.recipient_email);
                  return (
                    <div
                      key={cert.id}
                      className={`p-4 space-y-2.5 ${
                        isRevoked ? "bg-rose-50/40" : isDraft ? "bg-amber-50/30" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-primary break-all">
                            {cert.certificate_code}
                          </span>
                          <p className="text-[10px] font-mono text-on-surface-variant break-all">
                            {cert.certificate_number}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isRevoked
                              ? "bg-rose-100 text-rose-700"
                              : isDraft
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {isRevoked ? "Dicabut" : isDraft ? "Sah • Draft" : "Sah"}
                        </span>
                      </div>

                      <div>
                        <p className="font-bold text-sm text-on-surface whitespace-pre-line">
                          {cert.recipient_name}
                        </p>
                        <p className="text-[11px] text-on-surface-variant">
                          {cert.role_title} • {cert.activity_title}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <CertificateUserLinkBadge cert={cert} compact />
                          <CertificateTeamRowBadge
                            cert={cert}
                            teamInfoByAppId={teamInfoByAppId}
                            onApplied={(id, nextName) => {
                              handleCertificatePatched(id, { recipient_name: nextName });
                              router.refresh();
                            }}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewCert(cert)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary font-bold cursor-pointer"
                        >
                          <FiEye size={12} /> Pratinjau
                        </button>
                        {isDraft && (
                          <button
                            type="button"
                            disabled={busyCertAction}
                            onClick={() => handleQuickPublishDrafts([cert.id])}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                          >
                            <FiSend size={12} /> Kirim
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingCert(cert)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 font-bold cursor-pointer"
                        >
                          <FiEdit2 size={12} /> Edit
                        </button>
                        {hasUserLink ? (
                          <button
                            type="button"
                            onClick={() => setUnlinkingCert(cert)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-bold cursor-pointer"
                          >
                            <FiUserMinus size={12} /> Cabut dari User
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setLinkingCert(cert)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-bold cursor-pointer"
                          >
                            <FiLink size={12} /> Tautkan Email
                          </button>
                        )}
                        {!isDraft && (
                          isRevoked ? (
                            <button
                              type="button"
                              disabled={busyCertAction}
                              onClick={() => handleRestoreRevokedCert(cert.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 font-bold cursor-pointer"
                            >
                              <FiRotateCcw size={12} /> Aktifkan
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setRevokingCert(cert)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-700 font-bold cursor-pointer"
                            >
                              <FiAlertTriangle size={12} /> Cabut Sertif
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-surface-variant/25 text-on-surface-variant uppercase tracking-wider text-[11px]">
                      <th className="p-3.5 border-b border-outline-variant/25">Kode &amp; Nomor</th>
                      <th className="p-3.5 border-b border-outline-variant/25">Penerima &amp; Acara</th>
                      <th className="p-3.5 border-b border-outline-variant/25">Akses Akun User</th>
                      <th className="p-3.5 border-b border-outline-variant/25 text-center">Keabsahan</th>
                      <th className="p-3.5 border-b border-outline-variant/25 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant/20">
                    {viewScopedCertificates.map((cert) => {
                      const isDraft = cert.status === "draft";
                      const isRevoked = cert.status === "revoked";
                      const hasUserLink = Boolean(cert.user_id || cert.recipient_email);
                      return (
                        <tr
                          key={cert.id}
                          className={
                            isRevoked
                              ? "bg-rose-50/40"
                              : isDraft
                                ? "bg-amber-50/30 hover:bg-amber-50/55"
                                : "hover:bg-surface-variant/10"
                          }
                        >
                          <td className="p-3.5 whitespace-nowrap align-top">
                            <p className="font-mono font-bold text-primary">{cert.certificate_code}</p>
                            <p className="text-[11px] font-mono text-on-surface-variant">
                              {cert.certificate_number}
                            </p>
                          </td>
                          <td className="p-3.5 align-top">
                            <p className="font-bold text-on-surface whitespace-pre-line">
                              {cert.recipient_name}
                            </p>
                            <p className="text-[11px] text-primary font-semibold">
                              {cert.role_title}
                            </p>
                            <p className="text-[11px] text-on-surface-variant line-clamp-1">
                              {cert.activity_title}
                            </p>
                            <div className="mt-1">
                              <CertificateTeamRowBadge
                                cert={cert}
                                teamInfoByAppId={teamInfoByAppId}
                                onApplied={(id, nextName) => {
                                  handleCertificatePatched(id, { recipient_name: nextName });
                                  router.refresh();
                                }}
                              />
                            </div>
                          </td>
                          <td className="p-3.5 align-top">
                            <CertificateUserLinkBadge cert={cert} />
                          </td>
                          <td className="p-3.5 text-center align-top">
                            {isRevoked ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 text-rose-700 font-bold">
                                <FiXCircle size={12} /> Dicabut
                              </span>
                            ) : isDraft ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold">
                                <FiSave size={12} /> Sah • Draft
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                                <FiCheckCircle size={12} /> Sah
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 text-right whitespace-nowrap align-top">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setPreviewCert(cert)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white font-bold cursor-pointer"
                              >
                                <FiEye size={13} /> Pratinjau
                              </button>
                              {isDraft && (
                                <button
                                  type="button"
                                  disabled={busyCertAction}
                                  onClick={() => handleQuickPublishDrafts([cert.id])}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-bold cursor-pointer"
                                >
                                  <FiSend size={13} /> Kirim
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setEditingCert(cert)}
                                title="Edit Nama, Email, Peran, Nomor"
                                className="p-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-600 hover:text-white cursor-pointer"
                              >
                                <FiEdit2 size={13} />
                              </button>
                              {hasUserLink ? (
                                <button
                                  type="button"
                                  onClick={() => setUnlinkingCert(cert)}
                                  title="Cabut dari Akun User (sertifikat tetap sah)"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white font-bold cursor-pointer"
                                >
                                  <FiUserMinus size={13} /> Cabut User
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setLinkingCert(cert)}
                                  title="Tautkan / Kirim ke Email Akun User"
                                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white font-bold cursor-pointer"
                                >
                                  <FiLink size={13} /> Tautkan Email
                                </button>
                              )}
                              {!isDraft && (
                                isRevoked ? (
                                  <button
                                    type="button"
                                    disabled={busyCertAction}
                                    onClick={() => handleRestoreRevokedCert(cert.id)}
                                    title="Aktifkan Kembali Keabsahan Sertifikat"
                                    className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white cursor-pointer"
                                  >
                                    <FiRotateCcw size={13} />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setRevokingCert(cert)}
                                    title="Cabut Keabsahan Sertifikat (QR jadi tidak berlaku)"
                                    className="p-1.5 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-600 hover:text-white cursor-pointer"
                                  >
                                    <FiAlertTriangle size={13} />
                                  </button>
                                )
                              )}
                              {cert.template_id && (
                                <Link
                                  href={`/admin/sertifikat/${cert.template_id}`}
                                  title="Buka Editor & Daftar Template"
                                  className="p-1.5 rounded-lg border border-outline-variant/40 text-on-surface-variant hover:text-primary hover:border-primary"
                                >
                                  <FiExternalLink size={13} />
                                </Link>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeletingCertId(cert.id)}
                                title="Hapus Permanen"
                                className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white cursor-pointer"
                              >
                                <FiTrash2 size={13} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* Templates Table / Grid */}
      {activeKpiView === "templates" && (
      <div className="bg-surface border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-4 sm:p-5 border-b border-outline-variant/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-on-surface">
              Daftar Acara &amp; Template Sertifikat
            </h2>
            <p className="text-xs text-on-surface-variant">
              Klik &quot;Kelola &amp; Terbitkan&quot; untuk atur desain, terbitkan dari pendaftar, tambah manual, atau import CSV.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <FiSearch
              size={14}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kegiatan sertifikat..."
              className="w-full bg-background border border-outline-variant/50 rounded-xl pl-9 pr-3 py-2 text-xs focus:border-primary outline-none"
            />
          </div>
        </div>

        {filteredTemplates.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center">
            <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-3">
              <FiAward size={26} />
            </div>
            <p className="font-extrabold text-on-surface text-base">
              {templates.length === 0
                ? "Belum Ada Template E-Sertifikat"
                : "Tidak Ada Template yang Cocok"}
            </p>
            <p className="text-xs text-on-surface-variant mt-1 max-w-md">
              Klik tombol &quot;Buat Sertifikat Acara Baru&quot; di kanan atas untuk mulai membuat desain &amp; menerbitkan e-sertifikat kegiatan.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-outline-variant/25">
              {filteredTemplates.map((tpl) => {
                const presetMeta = CERTIFICATE_DESIGN_PRESETS.find(
                  (p) => p.id === tpl.design_preset
                );
                return (
                  <div key={tpl.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-on-surface break-words">
                          {tpl.title}
                        </p>
                        <p className="font-mono text-[11px] font-semibold text-primary mt-0.5 break-all">
                          {tpl.number_prefix}
                        </p>
                      </div>
                      <div className="shrink-0 flex flex-wrap items-center gap-1">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-extrabold">
                          {(tpl.issued_count || 0) + (tpl.draft_count || 0)} Sah
                        </span>
                        {(tpl.draft_count || 0) > 0 && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                            {tpl.draft_count} Draft
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-on-surface-variant">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-on-surface">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: presetMeta?.primaryColor || "#143470" }}
                        />
                        {presetMeta?.label || tpl.design_preset}
                      </span>
                      {tpl.event_date_label && (
                        <span className="inline-flex items-center gap-1">
                          • <FiCalendar size={11} /> {tpl.event_date_label}
                        </span>
                      )}
                      {tpl.agenda_id && (
                        <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-bold text-[10px]">
                          Terhubung Agenda
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <Link
                        href={`/admin/sertifikat/${tpl.id}`}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors"
                      >
                        <span>Kelola &amp; Terbitkan</span>
                        <FiArrowRight size={13} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(tpl.id)}
                        className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        title="Hapus Template"
                      >
                        <FiTrash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-variant/30 text-on-surface-variant text-xs uppercase tracking-wider">
                    <th className="p-4 font-bold border-b border-outline-variant/30">Acara / Sertifikat</th>
                    <th className="p-4 font-bold border-b border-outline-variant/30">Tema Desain</th>
                    <th className="p-4 font-bold border-b border-outline-variant/30 text-center">Terbit</th>
                    <th className="p-4 font-bold border-b border-outline-variant/30 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/25">
                  {filteredTemplates.map((tpl) => {
                    const presetMeta = CERTIFICATE_DESIGN_PRESETS.find(
                      (p) => p.id === tpl.design_preset
                    );
                    return (
                      <tr key={tpl.id} className="hover:bg-surface-variant/10 transition-colors">
                        <td className="p-4">
                          <p className="font-bold text-sm text-on-surface">{tpl.title}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-on-surface-variant mt-0.5">
                            <span className="font-mono text-primary font-semibold">
                              {tpl.number_prefix}
                            </span>
                            {tpl.event_date_label && (
                              <span className="inline-flex items-center gap-1">
                                <FiCalendar size={11} /> {tpl.event_date_label}
                              </span>
                            )}
                            {tpl.agenda_id && (
                              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-bold text-[10px]">
                                Terhubung Agenda
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-4">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-on-surface">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: presetMeta?.primaryColor || "#143470" }}
                            />
                            {presetMeta?.label || tpl.design_preset}
                          </span>
                        </td>
                        <td className="p-4 text-center">
                          <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-extrabold">
                              {(tpl.issued_count || 0) + (tpl.draft_count || 0)} Sah
                            </span>
                            {(tpl.draft_count || 0) > 0 && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                                {tpl.draft_count} Draft
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link
                              href={`/admin/sertifikat/${tpl.id}`}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 transition-colors"
                            >
                              <span>Kelola &amp; Terbitkan</span>
                              <FiArrowRight size={13} />
                            </Link>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(tpl.id)}
                              className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                              title="Hapus Template"
                            >
                              <FiTrash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      )}

      {/* Recent Certificates Quick List */}
      {activeKpiView === "templates" && recentCertificates.length > 0 && (
        <div className="bg-surface border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 sm:p-5 border-b border-outline-variant/25 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-on-surface">
              Sertifikat Terbaru Diterbitkan
            </h2>
            <div className="flex flex-wrap items-center gap-2.5">
              {missingTeamRecentIds.length > 0 && (
                <button
                  type="button"
                  disabled={busyCertAction}
                  onClick={() => handleApplyRegisteredTeamNames(missingTeamRecentIds)}
                  title="Ambil otomatis nama tim dari data pendaftar ke baris pertama sertifikat tim"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                >
                  <FiUsers size={13} />
                  <span>Pasang Nama Tim ({missingTeamRecentIds.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => selectKpiView("valid")}
                className="text-xs font-bold text-primary hover:underline cursor-pointer"
              >
                Kelola Semua ({allCertificates.length}) →
              </button>
            </div>
          </div>

          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-outline-variant/20 text-xs">
            {recentCertificates.map((cert) => (
              <div key={cert.id} className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-primary break-all">
                    {cert.certificate_code}
                  </span>
                  <span
                    className={`shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      cert.status === "revoked"
                        ? "bg-rose-100 text-rose-700"
                        : cert.status === "draft"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {cert.status === "revoked"
                      ? "Dicabut"
                      : cert.status === "draft"
                        ? "Sah • Draft"
                        : "Sah"}
                  </span>
                </div>
                <div>
                  <p className="font-bold text-sm text-on-surface whitespace-pre-line">{cert.recipient_name}</p>
                  <p className="text-[11px] text-on-surface-variant">
                    {cert.role_title} • {cert.activity_title}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <CertificateUserLinkBadge cert={cert} compact />
                    <CertificateTeamRowBadge
                      cert={cert}
                      teamInfoByAppId={teamInfoByAppId}
                      onApplied={(id, nextName) => {
                        handleCertificatePatched(id, { recipient_name: nextName });
                        router.refresh();
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setPreviewCert(cert)}
                    className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-primary/10 text-primary font-bold hover:bg-primary hover:text-white transition-colors cursor-pointer"
                  >
                    <FiEye size={13} /> Pratinjau
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingCert(cert)}
                    className="px-3 py-2 rounded-xl bg-blue-50 text-blue-700 font-bold cursor-pointer"
                  >
                    Edit
                  </button>
                  {cert.template_id && (
                    <Link
                      href={`/admin/sertifikat/${cert.template_id}`}
                      className="flex-1 text-center px-3 py-2 rounded-xl border border-outline-variant/40 font-bold text-on-surface hover:border-primary hover:text-primary"
                    >
                      Kelola
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-variant/20 text-on-surface-variant uppercase tracking-wider text-[11px]">
                  <th className="p-3.5 font-bold border-b border-outline-variant/25">Kode</th>
                  <th className="p-3.5 font-bold border-b border-outline-variant/25">Penerima</th>
                  <th className="p-3.5 font-bold border-b border-outline-variant/25">Peran &amp; Acara</th>
                  <th className="p-3.5 font-bold border-b border-outline-variant/25">Akses Akun User</th>
                  <th className="p-3.5 font-bold border-b border-outline-variant/25 text-center">Status</th>
                  <th className="p-3.5 font-bold border-b border-outline-variant/25 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/20">
                {recentCertificates.map((cert) => {
                  const hasUserLink = Boolean(cert.user_id || cert.recipient_email);
                  return (
                    <tr key={cert.id} className="hover:bg-surface-variant/10">
                      <td className="p-3.5 font-mono font-bold text-primary whitespace-nowrap">
                        {cert.certificate_code}
                      </td>
                      <td className="p-3.5">
                        <p className="font-bold text-on-surface whitespace-pre-line">{cert.recipient_name}</p>
                        <p className="text-[11px] font-mono text-on-surface-variant">
                          {cert.certificate_number}
                        </p>
                        <div className="mt-1">
                          <CertificateTeamRowBadge
                            cert={cert}
                            teamInfoByAppId={teamInfoByAppId}
                            onApplied={(id, nextName) => {
                              handleCertificatePatched(id, { recipient_name: nextName });
                              router.refresh();
                            }}
                          />
                        </div>
                      </td>
                      <td className="p-3.5">
                        <p className="font-bold text-on-surface">{cert.role_title}</p>
                        <p className="text-[11px] text-on-surface-variant line-clamp-1">
                          {cert.activity_title}
                        </p>
                      </td>
                      <td className="p-3.5">
                        <CertificateUserLinkBadge cert={cert} />
                      </td>
                      <td className="p-3.5 text-center">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            cert.status === "revoked"
                              ? "bg-rose-100 text-rose-700"
                              : cert.status === "draft"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {cert.status === "revoked"
                            ? "Dicabut"
                            : cert.status === "draft"
                              ? "Sah • Draft"
                              : "Sah"}
                        </span>
                      </td>
                      <td className="p-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewCert(cert)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary font-bold hover:bg-primary hover:text-white transition-colors cursor-pointer"
                          >
                            <FiEye size={13} /> Pratinjau
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCert(cert)}
                            title="Edit Nama & Email"
                            className="p-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-600 hover:text-white cursor-pointer"
                          >
                            <FiEdit2 size={13} />
                          </button>
                          {hasUserLink ? (
                            <button
                              type="button"
                              onClick={() => setUnlinkingCert(cert)}
                              title="Cabut dari User"
                              className="p-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white cursor-pointer"
                            >
                              <FiUserMinus size={13} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setLinkingCert(cert)}
                              title="Tautkan Email User"
                              className="p-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white cursor-pointer"
                            >
                              <FiLink size={13} />
                            </button>
                          )}
                          {cert.template_id && (
                            <Link
                              href={`/admin/sertifikat/${cert.template_id}`}
                              className="px-2.5 py-1.5 rounded-lg border border-outline-variant/40 font-bold text-on-surface hover:border-primary hover:text-primary"
                            >
                              Kelola
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Buat Template Sertifikat Baru */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-surface w-full max-w-xl max-h-[92dvh] flex flex-col rounded-2xl sm:rounded-3xl shadow-2xl border border-outline-variant/30 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-outline-variant/25 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-on-surface">
                  Buat Template Sertifikat Acara
                </h2>
                <p className="text-xs text-on-surface-variant">
                  Pilih kegiatan BEM atau buat kegiatan eksternal mandiri.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-2 rounded-full hover:bg-surface-variant/40 cursor-pointer shrink-0"
              >
                <FiX size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateTemplate} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-on-surface">
                  Hubungkan ke Agenda / Kegiatan BEM (Opsional)
                </label>
                <select
                  value={selectedAgendaId}
                  onChange={(e) => handleAgendaSelect(e.target.value)}
                  className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
                >
                  <option value="">-- Acara Mandiri / Eksternal (Tidak terhubung agenda) --</option>
                  {initialOverview.agendas.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.title} ({ag.accepted_count} pendaftar diterima)
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-on-surface-variant">
                  Jika dihubungkan, pendaftar yang berstatus &quot;Diterima&quot; dapat langsung diterbitkan massal.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-on-surface">
                  Nama Kegiatan yang Tercetak di Sertifikat <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Contoh: Seminar Nasional Teknologi Informasi 2026"
                  required
                  className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-on-surface">Judul Sertifikat</label>
                  <input
                    type="text"
                    value={subtitle}
                    onChange={(e) => setSubtitle(e.target.value)}
                    placeholder="SERTIFIKAT PENGHARGAAN"
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-on-surface">Tanggal Pelaksanaan</label>
                  <input
                    type="text"
                    value={eventDateLabel}
                    onChange={(e) => setEventDateLabel(e.target.value)}
                    placeholder="Contoh: 26 November 2026"
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-on-surface">Lokasi Acara</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Contoh: Auditorium STMIK Tazkia"
                  className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-on-surface">Tema Desain Awal</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {CERTIFICATE_DESIGN_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setDesignPreset(preset.id)}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        designPreset === preset.id
                          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                          : "border-outline-variant/40 hover:border-primary/40"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: preset.primaryColor }}
                        />
                        <span className="text-xs font-bold text-on-surface">
                          {preset.label}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
                >
                  {creating ? "Menyimpan..." : "Simpan & Buka Editor"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Template */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-surface w-full max-w-md rounded-3xl p-6 shadow-2xl border border-outline-variant/30 space-y-4">
            <h3 className="text-lg font-extrabold text-on-surface">Hapus Template Sertifikat?</h3>
            <p className="text-xs sm:text-sm text-on-surface-variant leading-relaxed">
              Template akan dihapus dari daftar kelola. Sertifikat yang sudah terbit tetap menyimpan salinan desainnya sehingga link verifikasi mahasiswa tidak ikut rusak.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDeleteId}
                onClick={() => handleDeleteTemplate(confirmDeleteId)}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {deletingId === confirmDeleteId ? "Menghapus..." : "Ya, Hapus"}
              </button>
            </div>
          </div>
        </div>
      )}

      <CertificatePreviewModal
        certificate={previewCert}
        liveTemplate={
          previewCert?.template_id
            ? templates.find((t) => t.id === previewCert.template_id) ?? null
            : null
        }
        isOpen={Boolean(previewCert)}
        onClose={() => setPreviewCert(null)}
      />

      <CertificateAccountActionModals
        registeredAccounts={registeredAccounts}
        allCertificates={allCertificates}
        teamInfoByAppId={teamInfoByAppId}
        editingCert={editingCert}
        onCloseEdit={() => setEditingCert(null)}
        linkingCert={linkingCert}
        onCloseLink={() => setLinkingCert(null)}
        unlinkingCert={unlinkingCert}
        onCloseUnlink={() => setUnlinkingCert(null)}
        revokingCert={revokingCert}
        onCloseRevoke={() => setRevokingCert(null)}
        deletingCertId={deletingCertId}
        onCloseDelete={() => setDeletingCertId(null)}
        onCertificateUpdated={handleCertificatePatched}
        onCompleted={() => router.refresh()}
      />

      {/* Modal Tambah / Kirim Penerima Tanpa Daftar (Email & Nama Lengkap) */}
      {isQuickAddOpen && templates.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-surface w-full max-w-lg max-h-[92dvh] flex flex-col rounded-2xl sm:rounded-3xl shadow-2xl border border-outline-variant/30 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-outline-variant/25 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-on-surface flex items-center gap-2">
                  <FiUserPlus className="text-indigo-600" size={18} />
                  <span>Tambah &amp; Kirim Sertifikat Tanpa Daftar</span>
                </h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Isi email dan nama lengkap supaya sertifikat langsung terkirim ke akun user meskipun tidak mendaftar acara.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsQuickAddOpen(false)}
                className="p-2 rounded-full hover:bg-surface-variant/40 cursor-pointer shrink-0"
              >
                <FiX size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleQuickAddWithoutRegistration("issued");
              }}
              className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1 text-xs"
            >
              <div className="space-y-1">
                <label className="font-bold text-on-surface">
                  Pilih Acara / Template Sertifikat <span className="text-red-500">*</span>
                </label>
                <select
                  value={quickTemplateId || templates[0]?.id || ""}
                  onChange={(e) => setQuickTemplateId(e.target.value)}
                  className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm outline-none focus:border-primary"
                >
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-on-surface">
                  Nama Lengkap / Tim di Sertifikat (Enter = baris baru) <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={Math.max(2, Math.min(6, quickName.split("\n").length))}
                  required
                  value={quickName}
                  onChange={(e) => setQuickName(e.target.value)}
                  placeholder="Contoh: Ahmad Fauzan"
                  className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-sm outline-none focus:border-primary resize-y"
                />
              </div>

              <CertificateAccountEmailPicker
                email={quickEmail}
                onEmailChange={setQuickEmail}
                accounts={registeredAccounts}
                onPickAccountName={(fullName) => {
                  if (!quickName.trim()) setQuickName(fullName);
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-on-surface">Peran / Predikat *</label>
                  <input
                    type="text"
                    required
                    value={quickRole}
                    onChange={(e) => setQuickRole(e.target.value)}
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-on-surface">Catatan (Opsional)</label>
                  <input
                    type="text"
                    value={quickDesc}
                    onChange={(e) => setQuickDesc(e.target.value)}
                    placeholder="Contoh: Pembicara / Panitia Susulan"
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={quickIssuing}
                  onClick={() => handleQuickAddWithoutRegistration("draft")}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                >
                  <FiSave size={14} />
                  <span>{quickIssuing ? "Menyimpan..." : "Simpan Draft"}</span>
                </button>
                <button
                  type="submit"
                  disabled={quickIssuing}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
                >
                  <FiSend size={14} />
                  <span>{quickIssuing ? "Mengirim..." : "Terbitkan & Kirim"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
