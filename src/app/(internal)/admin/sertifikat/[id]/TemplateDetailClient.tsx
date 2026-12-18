"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FiAlertTriangle,
  FiArrowLeft,
  FiCheckCircle,
  FiCopy,
  FiDownload,
  FiEdit2,
  FiExternalLink,
  FiEye,
  FiFilePlus,
  FiLink,
  FiLock,
  FiMessageSquare,
  FiPlus,
  FiRotateCcw,
  FiSave,
  FiSearch,
  FiSend,
  FiShield,
  FiSliders,
  FiTrash2,
  FiUnlock,
  FiUpload,
  FiUserMinus,
  FiUsers,
  FiX,
  FiXCircle,
} from "react-icons/fi";
import type {
  CertificateCsvRow,
  CertificateRecord,
  CertificateTemplate,
} from "@/types/certificate";
import {
  applyRegisteredTeamNamesToCertificates,
  issueCertificatesBatch,
  publishDraftCertificates,
  setCertificateStatus,
  updateTemplateFeedbackRequirement,
  type AcceptedApplicantCandidate,
  type CertificateTemplateDetailData,
} from "../actions";
import {
  buildTemplateSnapshot,
  formatCertificateTeamName,
  formatIndonesianLongDate,
  formatRecipientInlineSummary,
  getCertificateUserLinkState,
  parseCertificateCsvImport,
  sanitizeCertificateFilename,
  type ExtractedTeamMember,
} from "@/lib/certificate-utils";
import { downloadCsvFile } from "@/lib/excel-export";
import { useToast } from "@/components/ui/Toast";
import CertificateDesignStudio, {
  type CertificateStudioRecipientSample,
} from "@/components/certificates/CertificateDesignStudio";
import CertificatePreviewModal from "@/components/certificates/CertificatePreviewModal";
import {
  CertificateAccountActionModals,
  CertificateAccountEmailPicker,
  CertificateTeamRowBadge,
  CertificateUserLinkBadge,
  needsRegisteredTeamHeader,
} from "@/components/certificates/CertificateAccountModals";
import AdminFeedbackPanel from "@/components/feedback/AdminFeedbackPanel";

type ActiveTab = "issue" | "list" | "feedback" | "design";
type IssueMode = "applicants" | "manual" | "csv";

function getDefaultTemplateTab(
  candidates: AcceptedApplicantCandidate[],
  certs: CertificateRecord[]
): ActiveTab {
  if (candidates.some((c) => !c.already_issued)) return "issue";
  if (certs.length > 0) return "list";
  return "issue";
}

const QUICK_ROLES = [
  "Peserta",
  "Panitia",
  "Narasumber",
  "Moderator",
  "Juara 1",
  "Juara 2",
  "Juara 3",
];

const LOMBA_QUICK_PRESETS = [
  { label: "Peserta", role: "Peserta" },
  { label: "Juara 1", role: "Juara 1" },
  { label: "Juara 2", role: "Juara 2" },
  { label: "Juara 3", role: "Juara 3" },
  { label: "Harapan 1", role: "Juara Harapan 1" },
];

interface CandidateDraftRow {
  rowKey: string;
  application_id: string;
  user_id: string | null;
  primary_email: string | null;
  recipient_email: string | null;
  item_name: string | null;
  team_name: string | null;
  team_members: ExtractedTeamMember[];
  default_recipient_name: string;
  already_issued: boolean;
  existing_certificates: AcceptedApplicantCandidate["existing_certificates"];
  revoked_count: number;
  isExtraRow: boolean;
  selected: boolean;
  recipient_name: string;
  role_title: string;
}

function formatTeamDisplayName(teamName: string): string {
  return formatCertificateTeamName(teamName);
}

function getTeamNamePresets(row: CandidateDraftRow): Array<{ label: string; value: string }> {
  const presets: Array<{ label: string; value: string }> = [];
  if (row.isExtraRow) {
    if (!row.team_name) return presets;
    const personLine =
      row.recipient_name
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .find((line) => !/^(?:tim|team|regu|klub|club)\b/i.test(line)) ||
      row.default_recipient_name;
    presets.push({ label: "Nama Saja", value: personLine });
    presets.push({
      label: "Tim + Nama",
      value: `${formatTeamDisplayName(row.team_name)}\n${personLine}`,
    });
    return presets;
  }

  if (row.team_members.length <= 1 && !row.team_name) return presets;

  presets.push({ label: "Ketua", value: row.default_recipient_name });
  if (row.team_name) {
    presets.push({ label: "Nama Tim", value: formatTeamDisplayName(row.team_name) });
  }
  if (row.team_members.length > 1) {
    presets.push({
      label: "Semua Nama",
      value: row.team_members.map((m) => m.name).join("\n"),
    });
  }
  if (row.team_name) {
    const membersList =
      row.team_members.length > 0
        ? row.team_members.map((m) => m.name)
        : [row.default_recipient_name];
    presets.push({
      label: "Tim + Nama",
      value: `${formatTeamDisplayName(row.team_name)}\n${membersList.join("\n")}`,
    });
  }
  return presets;
}

type BulkTeamNameFormat = "leader" | "team_only" | "members_only" | "team_and_members";

function resolveTeamNameByFormat(
  row: CandidateDraftRow,
  mode: BulkTeamNameFormat
): string {
  const membersList =
    row.team_members.length > 0
      ? row.team_members.map((m) => m.name)
      : [row.default_recipient_name];
  if (mode === "leader") return row.default_recipient_name;
  if (mode === "team_only") {
    return row.team_name ? formatTeamDisplayName(row.team_name) : row.default_recipient_name;
  }
  if (mode === "members_only") {
    return row.team_members.length > 1 ? membersList.join("\n") : row.default_recipient_name;
  }
  return row.team_name
    ? `${formatTeamDisplayName(row.team_name)}\n${membersList.join("\n")}`
    : membersList.join("\n");
}

function formatPresetRoleTitle(baseRole: string, itemName?: string | null): string {
  const cleanItem = itemName?.trim();
  return cleanItem ? `${baseRole} — ${cleanItem}` : baseRole;
}

function buildPrimaryDraftRow(
  c: AcceptedApplicantCandidate,
  defaultSelectUnissued = true
): CandidateDraftRow {
  return {
    rowKey: c.application_id,
    application_id: c.application_id,
    user_id: c.user_id,
    primary_email: c.applicant_email,
    recipient_email: c.applicant_email,
    item_name: c.item_name,
    team_name: c.team_name,
    team_members: Array.isArray(c.team_members) ? c.team_members : [],
    default_recipient_name: c.recipient_name,
    already_issued: c.already_issued,
    existing_certificates: Array.isArray(c.existing_certificates)
      ? c.existing_certificates
      : [],
    revoked_count: c.revoked_count || 0,
    isExtraRow: false,
    selected: !c.already_issued && defaultSelectUnissued,
    recipient_name: c.recipient_name,
    role_title: c.role_title,
  };
}

export default function TemplateDetailClient({
  initialDetail,
  initialTab,
}: {
  initialDetail: CertificateTemplateDetailData;
  initialTab?: ActiveTab;
}) {
  const router = useRouter();
  const { success, error: showError } = useToast();

  const [template, setTemplate] = useState<CertificateTemplate>(
    initialDetail.template!
  );
  const [certificates, setCertificates] = useState<CertificateRecord[]>(
    initialDetail.certificates
  );
  const [acceptedCandidates, setAcceptedCandidates] = useState<
    AcceptedApplicantCandidate[]
  >(initialDetail.acceptedCandidates);

  useEffect(() => {
    if (initialDetail.template) setTemplate(initialDetail.template);
    setCertificates(initialDetail.certificates);
    setAcceptedCandidates(initialDetail.acceptedCandidates);
  }, [initialDetail]);

  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    initialTab ||
    getDefaultTemplateTab(
      initialDetail.acceptedCandidates,
      initialDetail.certificates
    )
  );
  const [issueMode, setIssueMode] = useState<IssueMode>(
    initialDetail.acceptedCandidates.length > 0 ? "applicants" : "manual"
  );

  const linkedAgendaType = useMemo(() => {
    if (!template.agenda_id) return null;
    return (
      initialDetail.agendas.find((a) => a.id === template.agenda_id)?.type ||
      initialDetail.linkedAgendaType ||
      null
    );
  }, [template.agenda_id, initialDetail.agendas, initialDetail.linkedAgendaType]);

  const isLombaAgenda = linkedAgendaType === "lomba";
  const isWinnerTemplateByName = useMemo(
    () => /\b(juara|pemenang|winner|champion)\b/i.test(`${template.title} ${template.subtitle}`),
    [template.title, template.subtitle]
  );
  const shouldDefaultSelectAll = !isLombaAgenda && !isWinnerTemplateByName;

  // Applicant batch issue state (untuk lomba tidak langsung mencentang semua agar pemenang bisa dipilih dulu; draft disimpan di sessionStorage agar aman saat refresh/simpan desain)
  const initialDefaultSelectAll = (() => {
    const initAgendaId = initialDetail.template?.agenda_id;
    const initAgendaType = initAgendaId
      ? initialDetail.agendas.find((a) => a.id === initAgendaId)?.type ||
        initialDetail.linkedAgendaType ||
        null
      : null;
    const initWinnerByName = /\b(juara|pemenang|winner|champion)\b/i.test(
      `${initialDetail.template?.title || ""} ${initialDetail.template?.subtitle || ""}`
    );
    return initAgendaType !== "lomba" && !initWinnerByName;
  })();

  const [applicantRows, setApplicantRows] = useState<CandidateDraftRow[]>(() =>
    initialDetail.acceptedCandidates.map((c) =>
      buildPrimaryDraftRow(c, initialDefaultSelectAll)
    )
  );
  const [applicantSearch, setApplicantSearch] = useState("");
  const [applicantItemFilter, setApplicantItemFilter] = useState<string>("all");
  const [applicantStatusFilter, setApplicantStatusFilter] = useState<
    "all" | "unissued" | "issued"
  >("all");
  const hydratedDraftTemplateIdRef = useRef<string | null>(null);

  useEffect(() => {
    const draftKey = `cert_template_draft_v1_${template.id}`;
    const isInitialHydration = hydratedDraftTemplateIdRef.current !== template.id;

    let storedDraft: {
      primary?: Record<
        string,
        {
          selected?: boolean;
          recipient_name?: string;
          role_title?: string;
          recipient_email?: string | null;
        }
      >;
      extras?: Array<{
        rowKey: string;
        application_id: string;
        selected?: boolean;
        recipient_name: string;
        role_title: string;
        recipient_email?: string | null;
      }>;
    } | null = null;

    if (isInitialHydration && typeof window !== "undefined") {
      try {
        const raw = window.sessionStorage.getItem(draftKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            storedDraft = parsed;
          }
        }
      } catch {
        storedDraft = null;
      }
      hydratedDraftTemplateIdRef.current = template.id;
    }

    setApplicantRows((prev) => {
      const candMap = new Map(acceptedCandidates.map((c) => [c.application_id, c]));
      const prevPrimaryMap = new Map(
        prev.filter((r) => !r.isExtraRow).map((r) => [r.application_id, r])
      );
      const prevExtrasByApp = new Map<string, CandidateDraftRow[]>();

      if (storedDraft?.extras && Array.isArray(storedDraft.extras)) {
        for (const ext of storedDraft.extras) {
          if (!ext || typeof ext.application_id !== "string") continue;
          const cand = candMap.get(ext.application_id);
          if (!cand) continue;
          const cleanName = String(ext.recipient_name || "").trim();
          const cleanRole = String(ext.role_title || "").trim();
          if (!cleanName || !cleanRole) continue;
          const alreadyCreated = cand.existing_certificates.some(
            (ec) =>
              ec.recipient_name.trim().toLowerCase() === cleanName.toLowerCase() &&
              ec.role_title.trim().toLowerCase() === cleanRole.toLowerCase()
          );
          if (alreadyCreated) continue;
          const arr = prevExtrasByApp.get(ext.application_id) || [];
          arr.push({
            ...buildPrimaryDraftRow(cand, false),
            rowKey: ext.rowKey || `${ext.application_id}::extra::restored::${arr.length}`,
            isExtraRow: true,
            already_issued: false,
            selected: typeof ext.selected === "boolean" ? ext.selected : true,
            recipient_name: cleanName,
            role_title: cleanRole,
            recipient_email:
              ext.recipient_email !== undefined ? ext.recipient_email : cand.applicant_email,
          });
          prevExtrasByApp.set(ext.application_id, arr);
        }
      } else {
        for (const r of prev) {
          if (!r.isExtraRow) continue;
          const cand = candMap.get(r.application_id);
          if (!cand) continue;
          const alreadyCreated = cand.existing_certificates.some(
            (ec) =>
              ec.recipient_name.trim().toLowerCase() === r.recipient_name.trim().toLowerCase() &&
              ec.role_title.trim().toLowerCase() === r.role_title.trim().toLowerCase()
          );
          if (alreadyCreated) continue;
          const arr = prevExtrasByApp.get(r.application_id) || [];
          arr.push({
            ...r,
            already_issued: cand.already_issued,
            existing_certificates: cand.existing_certificates,
            revoked_count: cand.revoked_count,
          });
          prevExtrasByApp.set(r.application_id, arr);
        }
      }

      const next: CandidateDraftRow[] = [];
      for (const c of acceptedCandidates) {
        const storedPrimary = storedDraft?.primary?.[c.application_id];
        if (isInitialHydration && storedPrimary && !c.already_issued) {
          next.push({
            ...buildPrimaryDraftRow(c, shouldDefaultSelectAll),
            selected:
              typeof storedPrimary.selected === "boolean"
                ? storedPrimary.selected
                : shouldDefaultSelectAll,
            recipient_name:
              typeof storedPrimary.recipient_name === "string" && storedPrimary.recipient_name
                ? storedPrimary.recipient_name
                : c.recipient_name,
            role_title:
              typeof storedPrimary.role_title === "string" && storedPrimary.role_title
                ? storedPrimary.role_title
                : c.role_title,
            recipient_email:
              storedPrimary.recipient_email !== undefined
                ? storedPrimary.recipient_email
                : c.applicant_email,
          });
        } else {
          const oldPrimary = prevPrimaryMap.get(c.application_id);
          const keepUnissuedEdits =
            !isInitialHydration && oldPrimary && !c.already_issued && !oldPrimary.already_issued;
          const issuedCert = c.already_issued ? c.existing_certificates[0] : undefined;
          next.push({
            ...buildPrimaryDraftRow(c, shouldDefaultSelectAll),
            selected: c.already_issued
              ? false
              : keepUnissuedEdits
                ? oldPrimary.selected
                : shouldDefaultSelectAll,
            recipient_name: keepUnissuedEdits
              ? oldPrimary.recipient_name
              : issuedCert?.recipient_name || c.recipient_name,
            role_title: keepUnissuedEdits
              ? oldPrimary.role_title
              : issuedCert?.role_title || c.role_title,
            recipient_email: keepUnissuedEdits ? oldPrimary.recipient_email : c.applicant_email,
          });
        }

        const extras = prevExtrasByApp.get(c.application_id);
        if (extras && extras.length > 0) {
          next.push(...extras);
        }
      }
      return next;
    });
  }, [template.id, acceptedCandidates, shouldDefaultSelectAll]);

  useEffect(() => {
    if (hydratedDraftTemplateIdRef.current !== template.id) return;
    if (typeof window === "undefined") return;
    const draftKey = `cert_template_draft_v1_${template.id}`;
    try {
      const primary: Record<
        string,
        {
          selected: boolean;
          recipient_name: string;
          role_title: string;
          recipient_email: string | null;
        }
      > = {};
      const extras: Array<{
        rowKey: string;
        application_id: string;
        selected: boolean;
        recipient_name: string;
        role_title: string;
        recipient_email: string | null;
      }> = [];

      for (const r of applicantRows) {
        if (r.isExtraRow) {
          extras.push({
            rowKey: r.rowKey,
            application_id: r.application_id,
            selected: r.selected,
            recipient_name: r.recipient_name,
            role_title: r.role_title,
            recipient_email: r.recipient_email,
          });
        } else if (!r.already_issued) {
          primary[r.application_id] = {
            selected: r.selected,
            recipient_name: r.recipient_name,
            role_title: r.role_title,
            recipient_email: r.recipient_email,
          };
        }
      }

      window.sessionStorage.setItem(draftKey, JSON.stringify({ primary, extras }));
    } catch {
      // Abaikan jika storage penuh / diblokir browser
    }
  }, [applicantRows, template.id]);

  // Manual issue state
  const [manualName, setManualName] = useState("");
  const [manualRole, setManualRole] = useState("Peserta");
  const [manualEmail, setManualEmail] = useState("");
  const [manualNumber, setManualNumber] = useState("");
  const [manualDesc, setManualDesc] = useState("");
  const [manualCustomFileUrl, setManualCustomFileUrl] = useState("");
  const [uploadingManualFile, setUploadingManualFile] = useState(false);

  // CSV bulk import state
  const [csvRawText, setCsvRawText] = useState("");
  const [csvDefaultRole, setCsvDefaultRole] = useState("Peserta");

  // Issuing state
  const [issuing, setIssuing] = useState(false);

  // List filter & modals
  const registeredAccounts = initialDetail.registeredAccounts || [];
  const [listSearch, setListSearch] = useState("");
  const [listStatusFilter, setListStatusFilter] = useState<
    "all" | "draft" | "issued" | "linked" | "unlinked" | "revoked"
  >("all");
  const [confirmPublishAllDrafts, setConfirmPublishAllDrafts] = useState(false);
  const [previewCert, setPreviewCert] = useState<CertificateRecord | null>(null);
  const [editingCert, setEditingCert] = useState<CertificateRecord | null>(null);
  const [linkingCert, setLinkingCert] = useState<CertificateRecord | null>(null);
  const [unlinkingCert, setUnlinkingCert] = useState<CertificateRecord | null>(null);
  const [revokingCert, setRevokingCert] = useState<CertificateRecord | null>(null);
  const [deletingCertId, setDeletingCertId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [togglingFeedbackGate, setTogglingFeedbackGate] = useState(false);
  const [hasUnsavedDesign, setHasUnsavedDesign] = useState(false);

  const uploadCustomCertFile = async (
    file: File,
    onUrl: (url: string) => void,
    setBusy: (val: boolean) => void
  ) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "custom");
      const res = await fetch("/api/admin/certificates/upload", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok || !json.publicUrl) {
        throw new Error(json.error || "Gagal mengunggah berkas.");
      }
      onUrl(json.publicUrl as string);
      success("Berkas sertifikat khusus berhasil diunggah!");
    } catch (err: any) {
      showError(err?.message || "Gagal mengunggah file sertifikat.");
    } finally {
      setBusy(false);
    }
  };

  const itemFilterOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of acceptedCandidates) {
      if (c.item_name?.trim()) set.add(c.item_name.trim());
    }
    return Array.from(set);
  }, [acceptedCandidates]);

  const editableApplicantRows = useMemo(
    () => applicantRows.filter((r) => !(r.already_issued && !r.isExtraRow)),
    [applicantRows]
  );

  const selectedApplicantRows = useMemo(
    () => editableApplicantRows.filter((r) => r.selected),
    [editableApplicantRows]
  );

  const filteredApplicantRows = useMemo(() => {
    const q = applicantSearch.trim().toLowerCase();
    return applicantRows.filter((row) => {
      if (applicantItemFilter !== "all" && (row.item_name || "").trim() !== applicantItemFilter) {
        return false;
      }
      const isRowIssued = row.already_issued && !row.isExtraRow;
      if (applicantStatusFilter === "unissued" && isRowIssued) return false;
      if (applicantStatusFilter === "issued" && !isRowIssued) return false;
      if (!q) return true;
      return (
        row.recipient_name.toLowerCase().includes(q) ||
        row.role_title.toLowerCase().includes(q) ||
        (row.item_name || "").toLowerCase().includes(q) ||
        (row.team_name || "").toLowerCase().includes(q) ||
        (row.recipient_email || "").toLowerCase().includes(q) ||
        row.existing_certificates.some(
          (ec) =>
            ec.certificate_code.toLowerCase().includes(q) ||
            ec.role_title.toLowerCase().includes(q) ||
            ec.recipient_name.toLowerCase().includes(q)
        )
      );
    });
  }, [applicantRows, applicantSearch, applicantItemFilter, applicantStatusFilter]);

  const visibleEditableRows = useMemo(
    () => filteredApplicantRows.filter((r) => !(r.already_issued && !r.isExtraRow)),
    [filteredApplicantRows]
  );

  const expandableTeamCount = useMemo(() => {
    const hasExtras = new Set(
      applicantRows.filter((r) => r.isExtraRow).map((r) => r.application_id)
    );
    return applicantRows.filter(
      (r) =>
        !r.isExtraRow &&
        !r.already_issued &&
        r.team_members.length > 1 &&
        !hasExtras.has(r.application_id)
    ).length;
  }, [applicantRows]);

  const editableVisibleTeamCount = useMemo(() => {
    return visibleEditableRows.filter(
      (r) => !r.isExtraRow && (Boolean(r.team_name) || r.team_members.length > 1)
    ).length;
  }, [visibleEditableRows]);

  const unissuedCount = useMemo(
    () => acceptedCandidates.filter((c) => !c.already_issued).length,
    [acceptedCandidates]
  );

  const updateApplicantRow = (
    rowKey: string,
    patch: Partial<Pick<CandidateDraftRow, "selected" | "recipient_name" | "role_title" | "recipient_email">>
  ) => {
    setApplicantRows((prev) =>
      prev.map((row) => (row.rowKey === rowKey ? { ...row, ...patch } : row))
    );
  };

  const insertExtraRowsAfter = (
    rows: CandidateDraftRow[],
    applicationId: string,
    newRows: CandidateDraftRow[]
  ): CandidateDraftRow[] => {
    let lastIdx = -1;
    rows.forEach((r, idx) => {
      if (r.application_id === applicationId) lastIdx = idx;
    });
    if (lastIdx < 0) return [...rows, ...newRows];
    return [...rows.slice(0, lastIdx + 1), ...newRows, ...rows.slice(lastIdx + 1)];
  };

  const handleAddExtraRow = (baseRow: CandidateDraftRow) => {
    const uid = `${baseRow.application_id}::extra::${Date.now()}::${Math.random().toString(36).slice(2, 6)}`;
    const suggestedRole = isLombaAgenda
      ? formatPresetRoleTitle("Juara 1", baseRow.item_name)
      : baseRow.role_title;
    const extraRow: CandidateDraftRow = {
      ...baseRow,
      rowKey: uid,
      isExtraRow: true,
      already_issued: false,
      selected: true,
      role_title: suggestedRole,
      recipient_email: baseRow.primary_email,
    };
    setApplicantRows((prev) => insertExtraRowsAfter(prev, baseRow.application_id, [extraRow]));
  };

  const buildSplitMemberExtras = (
    baseRow: CandidateDraftRow,
    membersToAdd: ExtractedTeamMember[],
    roleToUse: string
  ): CandidateDraftRow[] => {
    const ts = Date.now();
    return membersToAdd.map((m, idx) => ({
      ...baseRow,
      rowKey: `${baseRow.application_id}::team::${ts}::${idx}`,
      isExtraRow: true,
      already_issued: false,
      selected: true,
      recipient_name: m.name,
      recipient_email: m.email || baseRow.primary_email,
      role_title: roleToUse,
    }));
  };

  const handleSplitTeamRow = (baseRow: CandidateDraftRow) => {
    if (baseRow.team_members.length <= 1) return;
    setApplicantRows((prev) => {
      const target = prev.find((r) => r.rowKey === baseRow.rowKey);
      if (!target) return prev;
      if (!target.already_issued) {
        const [first, ...rest] = target.team_members;
        const updated = prev.map((r) =>
          r.rowKey === target.rowKey
            ? {
                ...r,
                selected: true,
                recipient_name: first.name,
                recipient_email: first.email || target.primary_email,
              }
            : r
        );
        const extras = buildSplitMemberExtras(target, rest, target.role_title);
        return insertExtraRowsAfter(updated, target.application_id, extras);
      }
      const existingNames = new Set(
        target.existing_certificates.map((ec) => ec.recipient_name.trim().toLowerCase())
      );
      const remaining = target.team_members.filter(
        (m) => !existingNames.has(m.name.trim().toLowerCase())
      );
      const toAdd = remaining.length > 0 ? remaining : target.team_members;
      const extras = buildSplitMemberExtras(target, toAdd, target.role_title);
      return insertExtraRowsAfter(prev, target.application_id, extras);
    });
  };

  const handleSplitAllTeams = () => {
    setApplicantRows((prev) => {
      const hasExtras = new Set(
        prev.filter((r) => r.isExtraRow).map((r) => r.application_id)
      );
      let next = [...prev];
      const targets = prev.filter(
        (r) =>
          !r.isExtraRow &&
          !r.already_issued &&
          r.team_members.length > 1 &&
          !hasExtras.has(r.application_id)
      );
      for (const target of targets) {
        const [first, ...rest] = target.team_members;
        next = next.map((r) =>
          r.rowKey === target.rowKey
            ? {
                ...r,
                selected: true,
                recipient_name: first.name,
                recipient_email: first.email || target.primary_email,
              }
            : r
        );
        const extras = buildSplitMemberExtras(target, rest, target.role_title);
        next = insertExtraRowsAfter(next, target.application_id, extras);
      }
      return next;
    });
  };

  const handleApplyBulkTeamFormat = (mode: BulkTeamNameFormat) => {
    const visibleKeys = new Set(visibleEditableRows.map((r) => r.rowKey));
    setApplicantRows((prev) =>
      prev.map((row) => {
        if (row.isExtraRow || row.already_issued) return row;
        if (!visibleKeys.has(row.rowKey)) return row;
        if (!row.team_name && row.team_members.length <= 1) return row;
        return {
          ...row,
          recipient_name: resolveTeamNameByFormat(row, mode),
        };
      })
    );
  };

  const handleRemoveExtraRow = (rowKey: string) => {
    setApplicantRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const handleClearAllSelection = () => {
    setApplicantRows((prev) => prev.map((r) => ({ ...r, selected: false })));
  };

  const handleToggleVisibleSelection = () => {
    const visibleKeys = new Set(visibleEditableRows.map((r) => r.rowKey));
    const allVisibleSelected =
      visibleEditableRows.length > 0 && visibleEditableRows.every((r) => r.selected);
    setApplicantRows((prev) =>
      prev.map((r) =>
        visibleKeys.has(r.rowKey) ? { ...r, selected: !allVisibleSelected } : r
      )
    );
  };

  const isAllVisibleSelected =
    visibleEditableRows.length > 0 && visibleEditableRows.every((r) => r.selected);
  const isSomeVisibleSelected =
    visibleEditableRows.some((r) => r.selected) && !isAllVisibleSelected;
  const hasActiveApplicantFilter =
    applicantItemFilter !== "all" ||
    applicantStatusFilter !== "all" ||
    applicantSearch.trim().length > 0;

  const parsedCsv = useMemo<{ rows: CertificateCsvRow[]; errors: string[] }>(() => {
    if (!csvRawText.trim()) return { rows: [], errors: [] };
    return parseCertificateCsvImport(csvRawText, csvDefaultRole || "Peserta");
  }, [csvRawText, csvDefaultRole]);

  const draftCertificates = useMemo(
    () => certificates.filter((c) => c.status === "draft"),
    [certificates]
  );

  const filteredCertificates = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return certificates.filter((c) => {
      if (listStatusFilter === "linked") {
        if (!c.user_id && !c.recipient_email) return false;
      } else if (listStatusFilter === "unlinked") {
        if (c.user_id || c.recipient_email) return false;
      } else if (listStatusFilter !== "all" && c.status !== listStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.recipient_name.toLowerCase().includes(q) ||
        c.certificate_code.toLowerCase().includes(q) ||
        c.certificate_number.toLowerCase().includes(q) ||
        c.role_title.toLowerCase().includes(q) ||
        (c.recipient_email || "").toLowerCase().includes(q) ||
        (c.linked_user_email || "").toLowerCase().includes(q) ||
        (c.linked_user_name || "").toLowerCase().includes(q)
      );
    });
  }, [certificates, listSearch, listStatusFilter]);

  const handleIssueApplicants = async (mode: "draft" | "issued" = "issued") => {
    if (selectedApplicantRows.length === 0) {
      showError("Pilih minimal 1 baris penerima.");
      return;
    }
    setIssuing(true);
    try {
      const recipients = selectedApplicantRows.map((row) => {
        const hasDistinctMemberEmail =
          Boolean(row.recipient_email) && row.recipient_email !== row.primary_email;
        return {
          application_id: row.application_id,
          user_id: hasDistinctMemberEmail ? null : row.user_id,
          recipient_email: row.recipient_email,
          recipient_name: row.recipient_name,
          role_title: row.role_title,
        };
      });

      const res = await issueCertificatesBatch({
        templateId: template.id,
        recipients,
        initialStatus: mode,
      });

      if (!res.ok) {
        showError(res.error || "Gagal memproses sertifikat.");
        return;
      }

      if (mode === "draft") {
        success(
          res.skippedCount > 0
            ? `${res.insertedCount} draf sertifikat tersimpan di Admin, belum terkirim ke pendaftar (${res.skippedCount} dilewati).`
            : `${res.insertedCount} draf sertifikat tersimpan di Admin (belum terkirim ke pendaftar).`
        );
      } else {
        success(
          res.skippedCount > 0
            ? `${res.insertedCount} e-sertifikat berhasil diterbitkan & dikirim (${res.skippedCount} dilewati karena sudah ada).`
            : `${res.insertedCount} e-sertifikat berhasil diterbitkan & dikirim ke pendaftar!`
        );
      }
      setListStatusFilter(mode === "draft" ? "draft" : "all");
      router.refresh();
      setActiveTab("list");
    } finally {
      setIssuing(false);
    }
  };

  const handleIssueManualWithStatus = async (
    mode: "draft" | "issued",
    e?: React.FormEvent
  ) => {
    if (e) e.preventDefault();
    if (!manualName.trim()) {
      showError("Nama penerima wajib diisi.");
      return;
    }

    setIssuing(true);
    try {
      const res = await issueCertificatesBatch({
        templateId: template.id,
        recipients: [
          {
            recipient_name: manualName.trim(),
            role_title: manualRole.trim() || "Peserta",
            recipient_email: manualEmail.trim() || null,
            certificate_number: manualNumber.trim() || null,
            description_override: manualDesc.trim() || null,
            custom_file_url: manualCustomFileUrl.trim() || null,
          },
        ],
        initialStatus: mode,
      });

      if (!res.ok) {
        showError(res.error || "Gagal memproses sertifikat manual.");
        return;
      }

      const inlineName = formatRecipientInlineSummary(manualName, { maxNames: 2 });
      success(
        mode === "draft"
          ? `Draf sertifikat untuk ${inlineName} tersimpan di Admin (belum terkirim).`
          : `E-sertifikat untuk ${inlineName} berhasil diterbitkan & dikirim!`
      );
      setManualName("");
      setManualEmail("");
      setManualNumber("");
      setManualDesc("");
      setManualCustomFileUrl("");
      if (mode === "draft") {
        setListStatusFilter("draft");
        setActiveTab("list");
      }
      router.refresh();
    } finally {
      setIssuing(false);
    }
  };

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    setCsvRawText(text);
  };

  const handleIssueCsv = async (mode: "draft" | "issued" = "issued") => {
    if (parsedCsv.rows.length === 0) {
      showError("Tidak ada baris valid untuk diproses.");
      return;
    }
    setIssuing(true);
    try {
      const res = await issueCertificatesBatch({
        templateId: template.id,
        recipients: parsedCsv.rows,
        initialStatus: mode,
      });
      if (!res.ok) {
        showError(res.error || "Gagal import sertifikat CSV.");
        return;
      }
      if (mode === "draft") {
        success(
          res.skippedCount > 0
            ? `${res.insertedCount} draf sertifikat dari CSV tersimpan di Admin (${res.skippedCount} baris dilewati).`
            : `${res.insertedCount} draf sertifikat dari CSV tersimpan di Admin (belum terkirim)!`
        );
      } else {
        success(
          res.skippedCount > 0
            ? `${res.insertedCount} e-sertifikat berhasil diterbitkan dari CSV (${res.skippedCount} baris dilewati).`
            : `${res.insertedCount} e-sertifikat berhasil diterbitkan dari CSV!`
        );
      }
      setCsvRawText("");
      setListStatusFilter(mode === "draft" ? "draft" : "all");
      router.refresh();
      setActiveTab("list");
    } finally {
      setIssuing(false);
    }
  };

  const handlePublishDrafts = async (certIds: string[]) => {
    setBusyAction(true);
    try {
      const res = await publishDraftCertificates(certIds);
      if (!res.ok) {
        showError(res.error || "Gagal mengirim sertifikat ke pendaftar.");
        return;
      }
      setConfirmPublishAllDrafts(false);
      success(
        `${res.publishedCount} sertifikat berhasil dikirim ke pendaftar dan diaktifkan di QR verifikasi!`
      );
      if (
        listStatusFilter === "draft" &&
        res.publishedCount >= draftCertificates.length
      ) {
        setListStatusFilter("all");
      }
      router.refresh();
    } finally {
      setBusyAction(false);
    }
  };

  const handleApplyRegisteredTeamNames = async (certIds: string[]) => {
    if (certIds.length === 0) return;
    setBusyAction(true);
    try {
      const res = await applyRegisteredTeamNamesToCertificates(certIds);
      if (!res.ok) {
        showError(res.error || "Gagal memasang nama tim otomatis.");
        return;
      }
      const updatesById = new Map(
        (res.updatedRecords || []).map((item) => [item.id, item.recipient_name])
      );
      if (updatesById.size > 0) {
        setCertificates((prev) =>
          prev.map((c) =>
            updatesById.has(c.id)
              ? { ...c, recipient_name: updatesById.get(c.id)! }
              : c
          )
        );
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
      setBusyAction(false);
    }
  };

  const handleRestoreStatus = async (certId: string) => {
    setBusyAction(true);
    try {
      const res = await setCertificateStatus(certId, "issued", null);
      if (!res.ok) {
        showError(res.error || "Gagal mengaktifkan kembali sertifikat.");
        return;
      }
      success("Sertifikat berhasil diaktifkan kembali sebagai Sah.");
      router.refresh();
    } finally {
      setBusyAction(false);
    }
  };

  const handleExportCertificatesCsv = () => {
    const headers = [
      "No",
      "Kode Verifikasi",
      "Nomor Sertifikat",
      "Nama Penerima",
      "Peran / Predikat",
      "Email Akun Tujuan",
      "Tautan Dashboard User",
      "Status",
      "Tanggal Terbit",
      "Link Verifikasi",
    ];
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const rows = filteredCertificates.map((c, idx) => {
      const linkState = getCertificateUserLinkState(c);
      const linkLabel =
        linkState === "active_user"
          ? "Tampil di User"
          : linkState === "revoked_user"
            ? "Masih di User (Dicabut)"
            : linkState === "draft_linked"
              ? "Draft Siap ke User"
              : linkState === "pending_email"
                ? "Menunggu Login Pertama"
                : "Tidak di User";
      return [
        idx + 1,
        c.certificate_code,
        c.certificate_number,
        c.recipient_name,
        c.role_title,
        c.linked_user_email || c.recipient_email || "-",
        linkLabel,
        c.status === "revoked"
          ? "Dicabut"
          : c.status === "draft"
            ? "Draft (Belum Kirim)"
            : "Sah",
        c.issued_date_label || formatIndonesianLongDate(c.issued_at),
        `${origin}/sertifikat/${c.certificate_code}`,
      ];
    });
    downloadCsvFile(
      `Daftar_Sertifikat_${sanitizeCertificateFilename(template.title)}`,
      headers,
      rows,
      ";"
    );
  };

  const copyVerifyLink = async (code: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    try {
      await navigator.clipboard.writeText(`${origin}/sertifikat/${code}`);
      setCopiedId(code);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleToggleFeedbackGate = async () => {
    const current = template.require_feedback !== false;
    const nextVal = !current;
    setTogglingFeedbackGate(true);
    try {
      const res = await updateTemplateFeedbackRequirement(template.id, nextVal);
      if (!res.ok) {
        showError(res.error || "Gagal mengubah aturan feedback.");
        return;
      }
      setTemplate((prev) => ({
        ...prev,
        require_feedback: nextVal,
      }));
      success(
        nextVal
          ? "Diaktifkan (ON): Penerima wajib mengisi feedback acara terlebih dahulu sebelum mengunduh sertifikat."
          : "Dimatikan (OFF): Feedback bersifat opsional — penerima bisa langsung mengunduh sertifikat."
      );
      router.refresh();
    } finally {
      setTogglingFeedbackGate(false);
    }
  };

  const designPreviewSamples = useMemo<CertificateStudioRecipientSample[]>(() => {
    const seen = new Set<string>();
    const out: CertificateStudioRecipientSample[] = [];
    const pushSample = (
      id: string,
      label: string,
      recipientName: string,
      roleTitle: string,
      isSelected?: boolean
    ) => {
      const cleanName = recipientName.trim();
      if (!cleanName) return;
      const key = `${cleanName}__${roleTitle.trim()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        id,
        label,
        recipient_name: cleanName,
        role_title: roleTitle.trim() || "Peserta",
        is_selected: isSelected,
      });
    };

    if (applicantRows.length > 0) {
      const ranked = [...applicantRows].sort((a, b) => {
        const score = (row: CandidateDraftRow) =>
          (row.selected ? 100 : 0) +
          (row.recipient_name.includes("\n") ? 20 : 0) +
          (row.team_members.length > 1 ? 10 : 0) +
          (row.team_name ? 5 : 0);
        return score(b) - score(a);
      });

      const pushRowSample = (row: CandidateDraftRow) => {
        const lineCount = row.recipient_name.split("\n").filter((l) => l.trim()).length;
        const baseTitle = row.team_name
          ? formatTeamDisplayName(row.team_name)
          : row.recipient_name.split("\n")[0]?.trim() || "Pendaftar";
        const prefix = row.selected ? "✓ " : "";
        const countSuffix =
          lineCount > 1
            ? ` (${lineCount} nama)`
            : row.team_members.length > 1
              ? ` (ketua / ${row.team_members.length} anggota)`
              : "";
        pushSample(
          row.rowKey,
          `${prefix}${baseTitle}${countSuffix}`,
          row.recipient_name,
          row.role_title,
          row.selected
        );
      };

      const pushFirstTeamVariants = () => {
        const firstTeamWithMultiple = ranked.find((r) => r.team_members.length > 1);
        if (!firstTeamWithMultiple) return;
        const allMemberNames = firstTeamWithMultiple.team_members
          .map((m) => m.name.trim())
          .filter(Boolean)
          .join("\n");
        if (!allMemberNames.includes("\n")) return;
        const teamTitle = firstTeamWithMultiple.team_name
          ? formatTeamDisplayName(firstTeamWithMultiple.team_name)
          : "Tim Pendaftar";
        if (firstTeamWithMultiple.team_name) {
          pushSample(
            `${firstTeamWithMultiple.rowKey}::team-and-members`,
            `${teamTitle} — Tim (kecil) + Nama (besar)`,
            `${teamTitle}\n${allMemberNames}`,
            firstTeamWithMultiple.role_title
          );
        }
        pushSample(
          `${firstTeamWithMultiple.rowKey}::all-members`,
          `${teamTitle} — Semua Nama (${firstTeamWithMultiple.team_members.length} anggota)`,
          allMemberNames,
          firstTeamWithMultiple.role_title
        );
      };

      // 1-2. Prioritaskan baris yg dicentang / multi-baris terlebih dahulu
      for (const row of ranked) {
        if (row.recipient_name.includes("\n")) {
          pushRowSample(row);
        }
      }

      // 3. Tawarkan variasi Semua Nama & Tim + Nama dari tim beranggota >1
      pushFirstTeamVariants();

      // 4. Baris pendaftar lainnya
      for (const row of ranked.slice(0, 20)) {
        pushRowSample(row);
      }
    }

    for (const cert of certificates) {
      if (cert.status === "revoked") continue;
      pushSample(
        `cert-${cert.id}`,
        `Terbit: ${cert.recipient_name.split("\n")[0]?.trim() || cert.certificate_code}`,
        cert.recipient_name,
        cert.role_title
      );
      if (out.length >= 25) break;
    }

    return out;
  }, [applicantRows, certificates]);

  const teamInfoByAppId = useMemo(() => {
    const out: Record<string, { teamName: string | null; memberNames: string[] }> = {};
    for (const c of acceptedCandidates) {
      if (c.team_name || c.team_members.length > 0) {
        out[c.application_id] = {
          teamName: c.team_name,
          memberNames: c.team_members.map((m) => m.name),
        };
      }
    }
    return out;
  }, [acceptedCandidates]);

  const missingTeamCertIds = useMemo(
    () =>
      certificates
        .filter((c) => c.status !== "revoked" && needsRegisteredTeamHeader(c, teamInfoByAppId))
        .map((c) => c.id),
    [certificates, teamInfoByAppId]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <Link
            href="/admin/sertifikat"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline mb-2"
          >
            <FiArrowLeft size={14} /> Kembali ke Daftar E-Sertifikat
          </Link>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold text-on-surface break-words">
            {template.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-on-surface-variant">
            <span className="font-mono font-bold text-primary">{template.number_prefix}</span>
            {template.event_date_label && <span>• {template.event_date_label}</span>}
            {template.agenda_id && (
              <Link
                href={`/admin/kegiatan/${template.agenda_id}/pendaftar`}
                className="text-primary font-bold hover:underline inline-flex items-center gap-1"
              >
                <FiUsers size={12} /> Lihat Pendaftar Agenda
              </Link>
            )}
            <button
              type="button"
              disabled={togglingFeedbackGate}
              onClick={handleToggleFeedbackGate}
              title={
                template.require_feedback !== false
                  ? "Klik untuk ubah menjadi Opsional (OFF)"
                  : "Klik untuk ubah menjadi Wajib isi feedback dulu (ON)"
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border transition-colors cursor-pointer disabled:opacity-60 ${
                template.require_feedback !== false
                  ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                  : "bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200"
              }`}
            >
              {template.require_feedback !== false ? (
                <>
                  <FiLock size={11} />
                  <span>Wajib Feedback: ON</span>
                </>
              ) : (
                <>
                  <FiUnlock size={11} />
                  <span>Feedback Opsional: OFF</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Main Workspace Tabs */}
        <div className="w-full lg:w-auto grid grid-cols-1 sm:grid-cols-3 lg:inline-flex items-center gap-1.5 bg-surface border border-outline-variant/30 p-1 rounded-2xl shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab("issue")}
            className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "issue"
                ? "bg-primary text-white shadow-xs"
                : "text-on-surface-variant hover:text-on-surface"
            }`}
          >
            <FiPlus size={14} />
            <span>Terbitkan Penerima</span>
            {unissuedCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-400 text-amber-950 font-black">
                {unissuedCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("list")}
            className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "list"
                ? "bg-primary text-white shadow-xs"
                : "text-on-surface-variant hover:text-on-surface"
            }`}
          >
            <FiShield size={14} />
            <span>Daftar Terbit ({certificates.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("feedback")}
            className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "feedback"
                ? "bg-primary text-white shadow-xs"
                : "text-on-surface-variant hover:text-on-surface"
            }`}
          >
            <FiMessageSquare size={14} />
            <span>Feedback ({initialDetail.feedbacks.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("design")}
            className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "design"
                ? "bg-primary text-white shadow-xs"
                : "text-on-surface-variant hover:text-on-surface"
            }`}
          >
            <FiSliders size={14} />
            <span>Desain &amp; TTD</span>
            {hasUnsavedDesign && (
              <span
                title="Ada perubahan desain yang belum disimpan"
                className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
              />
            )}
          </button>
        </div>
      </div>

      {/* TAB 1: DESIGN STUDIO (tetap ter-mount saat pindah tab agar ubahan sebelum simpan tidak hilang) */}
      <div className={activeTab === "design" ? "block" : "hidden"}>
        <CertificateDesignStudio
          template={template}
          agendas={initialDetail.agendas}
          recipientSamples={designPreviewSamples}
          onDirtyChange={setHasUnsavedDesign}
          onSaved={(updated) => {
            const agendaChanged = updated.agenda_id !== template.agenda_id;
            const prevDefaultIssued = template.issued_date_label;
            const nextSnapshot = buildTemplateSnapshot(updated);
            setTemplate(updated);
            setCertificates((prev) =>
              prev.map((c) =>
                c.template_id === updated.id
                  ? {
                      ...c,
                      agenda_id: updated.agenda_id,
                      activity_title: updated.title,
                      activity_date_label: updated.event_date_label,
                      issued_date_label:
                        !c.issued_date_label ||
                        (prevDefaultIssued && c.issued_date_label === prevDefaultIssued)
                          ? updated.issued_date_label
                          : c.issued_date_label,
                      render_snapshot: nextSnapshot,
                    }
                  : c
              )
            );
            if (agendaChanged) {
              setIssueMode(updated.agenda_id ? "applicants" : "manual");
              setActiveTab("issue");
            }
            router.refresh();
          }}
        />
      </div>

      {/* TAB 2: ISSUE RECIPIENTS */}
      {activeTab === "issue" && (
        <div className="space-y-5">
          {/* Sub-mode switcher */}
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
            {template.agenda_id && (
              <button
                type="button"
                onClick={() => setIssueMode("applicants")}
                className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  issueMode === "applicants"
                    ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                    : "bg-surface border-outline-variant/40 text-on-surface hover:border-primary"
                }`}
              >
                <FiUsers size={14} />
                <span>Dari Pendaftar Diterima ({acceptedCandidates.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIssueMode("manual")}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                issueMode === "manual"
                  ? "bg-primary text-white border-primary shadow-xs"
                  : "bg-surface border-outline-variant/40 text-on-surface hover:border-primary"
              }`}
            >
              <FiPlus size={14} />
              <span>Tambah Manual (Email &amp; Nama / Tanpa Daftar)</span>
            </button>
            <button
              type="button"
              onClick={() => setIssueMode("csv")}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                issueMode === "csv"
                  ? "bg-primary text-white border-primary shadow-xs"
                  : "bg-surface border-outline-variant/40 text-on-surface hover:border-primary"
              }`}
            >
              <FiFilePlus size={14} />
              <span>Import Massal CSV / Excel</span>
            </button>
          </div>

          {/* MODE A: APPLICANTS */}
          {issueMode === "applicants" && template.agenda_id && (
            <div className="bg-surface border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm">
              <div className="p-4 sm:p-5 border-b border-outline-variant/25 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-extrabold text-on-surface">
                      Terbitkan Massal dari Pendaftar Diterima
                    </h2>
                    <p className="text-xs text-on-surface-variant">
                      {isLombaAgenda
                        ? "Untuk lomba, daftar mulai tanpa centang agar hanya yang dipilih yang terbit. Klik Juara 1/2/3 pada pemenang (otomatis tercentang), atau klik Centang Semua untuk semua peserta."
                        : "Nama dan peran/divisi sudah ditarik otomatis. Anda dapat menyunting ejaan sebelum menekan Terbitkan."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {expandableTeamCount > 0 && (
                      <button
                        type="button"
                        onClick={handleSplitAllTeams}
                        className="px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 cursor-pointer"
                      >
                        Buka Semua Anggota Tim ({expandableTeamCount})
                      </button>
                    )}
                    {selectedApplicantRows.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllSelection}
                        className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50/70 text-rose-700 text-xs font-bold hover:bg-rose-100 cursor-pointer"
                      >
                        Hapus Semua Centang ({selectedApplicantRows.length})
                      </button>
                    )}
                    {visibleEditableRows.length > 0 && !isAllVisibleSelected && (
                      <button
                        type="button"
                        onClick={handleToggleVisibleSelection}
                        className="px-3 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface hover:border-primary cursor-pointer"
                      >
                        {hasActiveApplicantFilter
                          ? `Centang Terlihat (${visibleEditableRows.length})`
                          : `Centang Semua (${visibleEditableRows.length})`}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={issuing || selectedApplicantRows.length === 0}
                      onClick={() => handleIssueApplicants("draft")}
                      title="Simpan dulu di daftar Admin (belum muncul di akun pendaftar maupun QR publik)"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                    >
                      <FiSave size={14} />
                      <span>
                        {issuing
                          ? "Menyimpan..."
                          : `Simpan Draft (${selectedApplicantRows.length})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={issuing || selectedApplicantRows.length === 0}
                      onClick={() => handleIssueApplicants("issued")}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <FiSend size={14} />
                      <span>
                        {issuing
                          ? "Mengirim..."
                          : `Terbitkan & Kirim (${selectedApplicantRows.length})`}
                      </span>
                    </button>
                  </div>
                </div>

                {acceptedCandidates.length > 0 && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["all", "Semua", applicantRows.length],
                          [
                            "unissued",
                            "Belum / Siap Terbit",
                            applicantRows.filter((r) => !(r.already_issued && !r.isExtraRow)).length,
                          ],
                          [
                            "issued",
                            "Sudah Terbit",
                            applicantRows.filter((r) => r.already_issued && !r.isExtraRow).length,
                          ],
                        ] as const
                      ).map(([key, label, count]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setApplicantStatusFilter(key)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            applicantStatusFilter === key
                              ? "bg-primary text-white"
                              : "bg-surface-variant/30 text-on-surface-variant hover:text-on-surface"
                          }`}
                        >
                          {label} ({count})
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {itemFilterOptions.length > 0 && (
                        <select
                          value={applicantItemFilter}
                          onChange={(e) => setApplicantItemFilter(e.target.value)}
                          className="bg-background border border-outline-variant/50 rounded-xl px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-primary"
                        >
                          <option value="all">
                            Semua {isLombaAgenda ? "Cabang" : "Posisi"} ({itemFilterOptions.length})
                          </option>
                          {itemFilterOptions.map((itemName) => (
                            <option key={itemName} value={itemName}>
                              {itemName}
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="relative flex-1 sm:w-56">
                        <FiSearch
                          size={13}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
                        />
                        <input
                          type="text"
                          value={applicantSearch}
                          onChange={(e) => setApplicantSearch(e.target.value)}
                          placeholder="Cari nama, cabang, peran..."
                          className="w-full bg-background border border-outline-variant/50 rounded-xl pl-8 pr-7 py-1.5 text-xs outline-none focus:border-primary"
                        />
                        {applicantSearch && (
                          <button
                            type="button"
                            onClick={() => setApplicantSearch("")}
                            title="Hapus pencarian"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-on-surface cursor-pointer"
                          >
                            <FiX size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {editableVisibleTeamCount > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline-variant/20 text-[11px]">
                    <span className="font-bold text-indigo-900/90">
                      Format Tim ({editableVisibleTeamCount} tim terlihat) — 1 sertifikat akun ketua, otomatis rapi 2–3 kolom hingga 16 nama:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["leader", "Ketua"],
                          ["team_only", "Nama Tim"],
                          ["members_only", "Semua Nama"],
                          ["team_and_members", "Tim + Nama Lengkap"],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => handleApplyBulkTeamFormat(mode)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 font-bold hover:bg-indigo-600 hover:text-white hover:border-indigo-600 transition-colors cursor-pointer"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {acceptedCandidates.length === 0 ? (
                <div className="p-10 text-center text-xs text-on-surface-variant">
                  Belum ada pendaftar berstatus <strong>Diterima</strong> pada kegiatan yang terhubung ini.
                </div>
              ) : filteredApplicantRows.length === 0 ? (
                <div className="p-10 text-center text-xs text-on-surface-variant">
                  Tidak ada pendaftar yang cocok dengan filter atau pencarian saat ini.
                </div>
              ) : (
                <>
                  {/* Mobile Cards */}
                  <div className="md:hidden divide-y divide-outline-variant/25">
                    {filteredApplicantRows.map((row) => {
                      const isLockedPrimary = row.already_issued && !row.isExtraRow;
                      const showSplitTeam =
                        !row.isExtraRow &&
                        row.team_members.length > 1 &&
                        !applicantRows.some(
                          (other) =>
                            other.isExtraRow && other.application_id === row.application_id
                        );
                      return (
                        <div
                          key={row.rowKey}
                          className={`p-4 space-y-2.5 ${
                            isLockedPrimary
                              ? "bg-emerald-50/30"
                              : row.isExtraRow
                                ? "bg-indigo-50/25 border-l-4 border-l-indigo-400"
                                : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <label className="inline-flex items-center gap-2 text-xs font-bold text-on-surface cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={isLockedPrimary}
                                checked={Boolean(row.selected)}
                                onChange={(e) =>
                                  updateApplicantRow(row.rowKey, {
                                    selected: e.target.checked,
                                  })
                                }
                              />
                              <span>
                                {isLockedPrimary
                                  ? row.existing_certificates.every((ec) => ec.status === "draft")
                                    ? "Tersimpan Draft"
                                    : "Sudah Terbit"
                                  : row.isExtraRow
                                    ? "Sertifikat Tambahan"
                                    : "Pilih Penerima"}
                              </span>
                            </label>
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              {row.item_name && (
                                <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-bold text-[10px]">
                                  {row.item_name}
                                </span>
                              )}
                              {isLockedPrimary ? (
                                row.existing_certificates.every((ec) => ec.status === "draft") ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">
                                    <FiSave size={11} />{" "}
                                    {row.existing_certificates.length > 1
                                      ? `${row.existing_certificates.length} Draft`
                                      : `Draft • ${row.existing_certificates[0]?.certificate_code || ""}`}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px]">
                                    <FiCheckCircle size={11} />{" "}
                                    {row.existing_certificates.length > 1
                                      ? `${row.existing_certificates.length} Terbit`
                                      : row.existing_certificates[0]?.certificate_code || "Terbit"}
                                  </span>
                                )
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-surface-variant/50 text-on-surface-variant font-bold text-[10px]">
                                  Siap Terbit
                                </span>
                              )}
                            </div>
                          </div>

                          {(row.team_name || row.team_members.length > 1 || row.recipient_email || row.revoked_count > 0 || row.existing_certificates.length > 0) && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              {row.team_name && (
                                <span className="px-1.5 py-0.5 rounded bg-surface-variant/50 text-on-surface font-semibold">
                                  Tim: {row.team_name}
                                </span>
                              )}
                              {!row.isExtraRow && row.team_members.length > 1 && (
                                <span className="text-indigo-700 font-medium">
                                  Anggota ({row.team_members.length}):{" "}
                                  {row.team_members.map((m) => m.name).join(", ")}
                                </span>
                              )}
                              {row.recipient_email && isLockedPrimary && (
                                <span className="text-on-surface-variant font-mono break-all">
                                  {row.recipient_email}
                                </span>
                              )}
                              {row.revoked_count > 0 && !isLockedPrimary && (
                                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                                  Pernah dicabut ({row.revoked_count}) — siap terbit ulang
                                </span>
                              )}
                              {isLockedPrimary &&
                                row.existing_certificates.map((ec) => (
                                  <span
                                    key={ec.id}
                                    className="px-2 py-0.5 rounded bg-emerald-100/80 text-emerald-800 font-semibold"
                                  >
                                    {formatRecipientInlineSummary(ec.recipient_name, { maxNames: 2 })}:{" "}
                                    {ec.role_title} ({ec.certificate_code})
                                  </span>
                                ))}
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <div className="space-y-1">
                              <textarea
                                rows={Math.max(1, Math.min(8, row.recipient_name.split("\n").length))}
                                disabled={isLockedPrimary}
                                value={row.recipient_name}
                                onChange={(e) =>
                                  updateApplicantRow(row.rowKey, {
                                    recipient_name: e.target.value,
                                  })
                                }
                                placeholder="Nama di Sertifikat (Enter = baris baru)"
                                className="w-full bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary disabled:opacity-60 resize-y leading-snug"
                              />
                              {!isLockedPrimary &&
                                getTeamNamePresets(row).length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {getTeamNamePresets(row).map((np) => {
                                      const active = row.recipient_name.trim() === np.value.trim();
                                      return (
                                        <button
                                          key={np.label}
                                          type="button"
                                          onClick={() =>
                                            updateApplicantRow(row.rowKey, {
                                              recipient_name: np.value,
                                            })
                                          }
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                                            active
                                              ? "bg-indigo-600 text-white"
                                              : "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                                          }`}
                                        >
                                          {np.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                            </div>
                            <input
                              type="text"
                              disabled={isLockedPrimary}
                              value={row.role_title}
                              onChange={(e) =>
                                updateApplicantRow(row.rowKey, {
                                  role_title: e.target.value,
                                })
                              }
                              placeholder="Peran / Predikat"
                              className="w-full self-start bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary disabled:opacity-60"
                            />
                            {!isLockedPrimary && (
                              <input
                                type="email"
                                value={row.recipient_email || ""}
                                onChange={(e) =>
                                  updateApplicantRow(row.rowKey, {
                                    recipient_email: e.target.value || null,
                                  })
                                }
                                placeholder="Email akun user (opsional)"
                                className="sm:col-span-2 w-full bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-[11px] font-mono outline-none focus:border-primary"
                              />
                            )}
                          </div>

                          {!isLockedPrimary && isLombaAgenda && (
                            <div className="flex flex-wrap gap-1">
                              {LOMBA_QUICK_PRESETS.map((preset) => {
                                const isActivePreset = row.role_title
                                  .trim()
                                  .toLowerCase()
                                  .startsWith(preset.role.toLowerCase());
                                return (
                                  <button
                                    key={preset.role}
                                    type="button"
                                    onClick={() =>
                                      updateApplicantRow(row.rowKey, {
                                        selected: true,
                                        role_title: formatPresetRoleTitle(
                                          preset.role,
                                          row.item_name
                                        ),
                                      })
                                    }
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                                      isActivePreset
                                        ? "bg-primary text-white"
                                        : "bg-surface-variant/40 hover:bg-primary/15 text-on-surface"
                                    }`}
                                  >
                                    {preset.label}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {isLockedPrimary && (
                              <button
                                type="button"
                                onClick={() => handleAddExtraRow(row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary/10 text-primary text-[11px] font-bold hover:bg-primary/20 cursor-pointer"
                              >
                                <FiPlus size={12} /> Terbit Lagi
                              </button>
                            )}
                            {showSplitTeam && (
                              <button
                                type="button"
                                onClick={() => handleSplitTeamRow(row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-bold hover:bg-indigo-100 cursor-pointer"
                              >
                                <FiUsers size={12} /> Buka {row.team_members.length} Anggota
                              </button>
                            )}
                            {row.isExtraRow && (
                              <button
                                type="button"
                                onClick={() => handleRemoveExtraRow(row.rowKey)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 text-[11px] font-bold hover:bg-rose-100 cursor-pointer"
                              >
                                <FiX size={12} /> Hapus Baris
                              </button>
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
                          <th className="p-3.5 border-b border-outline-variant/25 w-14 text-center">
                            <label className="inline-flex items-center justify-center gap-1 cursor-pointer" title="Centang / hapus centang semua baris terlihat">
                              <input
                                type="checkbox"
                                disabled={visibleEditableRows.length === 0}
                                checked={isAllVisibleSelected}
                                ref={(el) => {
                                  if (el) el.indeterminate = isSomeVisibleSelected;
                                }}
                                onChange={handleToggleVisibleSelection}
                              />
                              <span>Pilih</span>
                            </label>
                          </th>
                          <th className="p-3.5 border-b border-outline-variant/25">Nama di Sertifikat</th>
                          {itemFilterOptions.length > 0 && (
                            <th className="p-3.5 border-b border-outline-variant/25">
                              {isLombaAgenda ? "Cabang" : "Posisi"}
                            </th>
                          )}
                          <th className="p-3.5 border-b border-outline-variant/25">Peran / Predikat</th>
                          <th className="p-3.5 border-b border-outline-variant/25 text-center">Status &amp; Opsi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant/20">
                        {filteredApplicantRows.map((row) => {
                          const isLockedPrimary = row.already_issued && !row.isExtraRow;
                          const showSplitTeam =
                            !row.isExtraRow &&
                            row.team_members.length > 1 &&
                            !applicantRows.some(
                              (other) =>
                                other.isExtraRow && other.application_id === row.application_id
                            );
                          return (
                            <tr
                              key={row.rowKey}
                              className={
                                isLockedPrimary
                                  ? "bg-emerald-50/30"
                                  : row.isExtraRow
                                    ? "bg-indigo-50/25"
                                    : row.selected
                                      ? "bg-primary/5"
                                      : "opacity-75 hover:opacity-100"
                              }
                            >
                              <td className="p-3 text-center">
                                <input
                                  type="checkbox"
                                  disabled={isLockedPrimary}
                                  checked={Boolean(row.selected)}
                                  onChange={(e) =>
                                    updateApplicantRow(row.rowKey, {
                                      selected: e.target.checked,
                                    })
                                  }
                                />
                              </td>
                              <td className="p-2.5 align-top">
                                <textarea
                                  rows={Math.max(1, Math.min(8, row.recipient_name.split("\n").length))}
                                  disabled={isLockedPrimary}
                                  value={row.recipient_name}
                                  onChange={(e) =>
                                    updateApplicantRow(row.rowKey, {
                                      recipient_name: e.target.value,
                                    })
                                  }
                                  placeholder="Nama di Sertifikat (Enter = baris baru)"
                                  className="w-full min-w-[200px] bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary disabled:opacity-60 resize-y leading-snug"
                                />
                                {!isLockedPrimary &&
                                  getTeamNamePresets(row).length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1.5">
                                      {getTeamNamePresets(row).map((np) => {
                                        const active = row.recipient_name.trim() === np.value.trim();
                                        return (
                                          <button
                                            key={np.label}
                                            type="button"
                                            onClick={() =>
                                              updateApplicantRow(row.rowKey, {
                                                recipient_name: np.value,
                                              })
                                            }
                                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                                              active
                                                ? "bg-indigo-600 text-white"
                                                : "bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                                            }`}
                                          >
                                            {np.label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  )}
                                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                  {row.isExtraRow && (
                                    <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-bold">
                                      Tambahan
                                    </span>
                                  )}
                                  {row.team_name && (
                                    <span className="px-1.5 py-0.5 rounded bg-surface-variant/50 text-on-surface text-[10px] font-semibold">
                                      Tim: {row.team_name}
                                    </span>
                                  )}
                                  {isLockedPrimary ? (
                                    row.recipient_email && (
                                      <span className="text-[10px] text-on-surface-variant font-mono">
                                        {row.recipient_email}
                                      </span>
                                    )
                                  ) : (
                                    <input
                                      type="email"
                                      value={row.recipient_email || ""}
                                      onChange={(e) =>
                                        updateApplicantRow(row.rowKey, {
                                          recipient_email: e.target.value || null,
                                        })
                                      }
                                      placeholder="Email akun tujuan (opsional)"
                                      className="w-full min-w-[200px] mt-1 bg-background border border-outline-variant/40 rounded-lg px-2 py-1 text-[11px] font-mono outline-none focus:border-primary"
                                    />
                                  )}
                                </div>
                                {!row.isExtraRow && row.team_members.length > 1 && (
                                  <p className="text-[10px] text-indigo-700/90 mt-1 leading-snug">
                                    Anggota ({row.team_members.length}):{" "}
                                    {row.team_members.map((m) => m.name).join(", ")}
                                  </p>
                                )}
                              </td>
                              {itemFilterOptions.length > 0 && (
                                <td className="p-2.5 align-top whitespace-nowrap">
                                  {row.item_name ? (
                                    <span className="inline-block px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-bold text-[11px]">
                                      {row.item_name}
                                    </span>
                                  ) : (
                                    <span className="text-on-surface-variant">-</span>
                                  )}
                                </td>
                              )}
                              <td className="p-2.5 align-top">
                                <input
                                  type="text"
                                  disabled={isLockedPrimary}
                                  value={row.role_title}
                                  onChange={(e) =>
                                    updateApplicantRow(row.rowKey, {
                                      role_title: e.target.value,
                                    })
                                  }
                                  className="w-full min-w-[180px] bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary disabled:opacity-60"
                                />
                                {!isLockedPrimary && isLombaAgenda && (
                                  <div className="flex flex-wrap gap-1 mt-1.5">
                                    {LOMBA_QUICK_PRESETS.map((preset) => {
                                      const isActivePreset = row.role_title
                                        .trim()
                                        .toLowerCase()
                                        .startsWith(preset.role.toLowerCase());
                                      return (
                                        <button
                                          key={preset.role}
                                          type="button"
                                          onClick={() =>
                                            updateApplicantRow(row.rowKey, {
                                              selected: true,
                                              role_title: formatPresetRoleTitle(
                                                preset.role,
                                                row.item_name
                                              ),
                                            })
                                          }
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-colors cursor-pointer ${
                                            isActivePreset
                                              ? "bg-primary text-white"
                                              : "bg-surface-variant/40 hover:bg-primary/15 text-on-surface"
                                          }`}
                                        >
                                          {preset.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                                {isLockedPrimary && row.existing_certificates.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1.5">
                                    {row.existing_certificates.map((ec) => (
                                      <span
                                        key={ec.id}
                                        className="px-2 py-0.5 rounded bg-emerald-100/80 text-emerald-800 text-[10px] font-semibold"
                                      >
                                        {formatRecipientInlineSummary(ec.recipient_name, {
                                          maxNames: 2,
                                        })}{" "}
                                        — {ec.role_title} ({ec.certificate_code})
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="p-3 text-center align-top whitespace-nowrap">
                                <div className="flex flex-col items-center gap-1.5">
                                  {isLockedPrimary ? (
                                    row.existing_certificates.every((ec) => ec.status === "draft") ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold text-[11px]">
                                        <FiSave size={12} />
                                        {row.existing_certificates.length > 1
                                          ? `${row.existing_certificates.length} Draft`
                                          : `Draft • ${row.existing_certificates[0]?.certificate_code || ""}`}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[11px]">
                                        <FiCheckCircle size={12} />
                                        {row.existing_certificates.length > 1
                                          ? `${row.existing_certificates.length} Terbit`
                                          : row.existing_certificates[0]?.certificate_code || "Terbit"}
                                      </span>
                                    )
                                  ) : (
                                    <span className="px-2.5 py-1 rounded-full bg-surface-variant/50 text-on-surface-variant font-bold text-[11px]">
                                      Siap Terbit
                                    </span>
                                  )}
                                  {row.revoked_count > 0 && !isLockedPrimary && (
                                    <span className="text-[10px] font-semibold text-amber-700">
                                      Pernah dicabut ({row.revoked_count})
                                    </span>
                                  )}
                                  <div className="flex flex-wrap items-center justify-center gap-1">
                                    {isLockedPrimary && (
                                      <button
                                        type="button"
                                        onClick={() => handleAddExtraRow(row)}
                                        title="Terbitkan sertifikat lain untuk pendaftar ini (mis. Juara)"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-primary/10 text-primary text-[10px] font-bold hover:bg-primary/20 cursor-pointer"
                                      >
                                        <FiPlus size={11} /> Terbit Lagi
                                      </button>
                                    )}
                                    {showSplitTeam && (
                                      <button
                                        type="button"
                                        onClick={() => handleSplitTeamRow(row)}
                                        title="Buat baris sertifikat terpisah untuk setiap anggota tim ini"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[10px] font-bold hover:bg-indigo-100 cursor-pointer"
                                      >
                                        <FiUsers size={11} /> Buka {row.team_members.length} Anggota
                                      </button>
                                    )}
                                    {row.isExtraRow && (
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveExtraRow(row.rowKey)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 text-rose-600 text-[10px] font-bold hover:bg-rose-100 cursor-pointer"
                                      >
                                        <FiX size={11} /> Hapus
                                      </button>
                                    )}
                                  </div>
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

          {/* MODE B: MANUAL ADD (TANPA DAFTAR) */}
          {issueMode === "manual" && (
            <form
              onSubmit={(e) => handleIssueManualWithStatus("issued", e)}
              className="bg-surface border border-outline-variant/30 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4 max-w-3xl"
            >
              <div>
                <h2 className="text-base font-extrabold text-on-surface">
                  Tambah Penerima Manual (Tanpa Daftar)
                </h2>
                <p className="text-xs text-on-surface-variant mt-0.5">
                  Cocok untuk Narasumber, Panitia, Dosen, Juara Lomba, atau mahasiswa yang tidak sempat mendaftar agenda. Isi Email &amp; Nama Lengkap supaya otomatis terkirim ke dashboard user tersebut.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3.5 p-3.5 rounded-2xl bg-indigo-50/50 border border-indigo-200/70">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-on-surface">
                    Nama Lengkap / Tim Penerima (Enter = baris baru) <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    rows={Math.max(1, Math.min(8, manualName.split("\n").length))}
                    required
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder={"Contoh: Ahmad Fauzan, S.Kom.\n(atau isi beberapa baris untuk nama tim)"}
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-sm outline-none focus:border-primary resize-y leading-snug"
                  />
                </div>

                <CertificateAccountEmailPicker
                  email={manualEmail}
                  onEmailChange={setManualEmail}
                  accounts={registeredAccounts}
                  onPickAccountName={(fullName) => {
                    if (!manualName.trim()) setManualName(fullName);
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-on-surface">
                    Peran / Predikat <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={manualRole}
                    onChange={(e) => setManualRole(e.target.value)}
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-sm outline-none focus:border-primary"
                  />
                  <div className="flex flex-wrap gap-1 pt-1">
                    {QUICK_ROLES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setManualRole(r)}
                        className="px-2 py-0.5 rounded-md bg-surface-variant/40 hover:bg-primary/15 text-[10px] font-bold text-on-surface cursor-pointer"
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-on-surface">
                    Catatan / Keterangan Khusus Penerima (Opsional)
                  </label>
                  <input
                    type="text"
                    value={manualDesc}
                    onChange={(e) => setManualDesc(e.target.value)}
                    placeholder="Contoh: Pembicara Sesi AI & Cyber Security"
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-on-surface">
                    Nomor Sertifikat Kustom (Opsional)
                  </label>
                  <input
                    type="text"
                    value={manualNumber}
                    onChange={(e) => setManualNumber(e.target.value)}
                    placeholder="Kosongkan untuk nomor otomatis"
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs font-mono outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-on-surface">
                    Upload File Jadi PDF/PNG Khusus (Opsional)
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-outline-variant/50 bg-surface-variant/20 text-xs font-bold cursor-pointer hover:border-primary">
                      <FiUpload size={13} />
                      <span>
                        {uploadingManualFile
                          ? "Mengunggah..."
                          : manualCustomFileUrl
                            ? "Ganti File"
                            : "Upload PDF/PNG"}
                      </span>
                      <input
                        type="file"
                        accept="application/pdf,image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) {
                            uploadCustomCertFile(
                              f,
                              setManualCustomFileUrl,
                              setUploadingManualFile
                            );
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                    {manualCustomFileUrl && (
                      <button
                        type="button"
                        onClick={() => setManualCustomFileUrl("")}
                        className="text-xs text-rose-600 font-bold hover:underline cursor-pointer"
                      >
                        Hapus File
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={issuing}
                  onClick={() => handleIssueManualWithStatus("draft")}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                >
                  <FiSave size={15} />
                  <span>{issuing ? "Menyimpan..." : "Simpan Draft (Belum Kirim)"}</span>
                </button>
                <button
                  type="submit"
                  disabled={issuing}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
                >
                  <FiSend size={15} />
                  <span>{issuing ? "Mengirim..." : "Terbitkan & Kirim"}</span>
                </button>
              </div>
            </form>
          )}

          {/* MODE C: CSV IMPORT */}
          {issueMode === "csv" && (
            <div className="bg-surface border border-outline-variant/30 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-on-surface">
                    Import Massal dari CSV / Copy-Paste Excel
                  </h2>
                  <p className="text-xs text-on-surface-variant mt-0.5">
                    Format kolom yang dikenali otomatis: <code>nama; peran; nomor; keterangan; email</code> (dipisah koma <code>,</code>, titik koma <code>;</code>, atau Tab dari Excel). Kolom <code>nomor</code>, <code>keterangan</code>, &amp; <code>email</code> bersifat opsional.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-outline-variant/50 bg-surface-variant/20 text-xs font-bold cursor-pointer hover:border-primary shrink-0">
                  <FiUpload size={14} />
                  <span>Pilih File .CSV</span>
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleCsvFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <textarea
                    rows={5}
                    value={csvRawText}
                    onChange={(e) => setCsvRawText(e.target.value)}
                    placeholder={`nama;peran;nomor;keterangan;email\nLailatul Qodria;Juara 1 — UI/UX;;;\nNazwa Azahra;Juara 1 — Web Design;;;nazwa@student.tazkia.ac.id`}
                    className="w-full bg-background border border-outline-variant/50 rounded-xl p-3 text-xs font-mono outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-3 bg-surface-variant/15 rounded-xl p-3.5 border border-outline-variant/25">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-on-surface">
                      Peran Default (Jika Kolom Kosong)
                    </label>
                    <input
                      type="text"
                      value={csvDefaultRole}
                      onChange={(e) => setCsvDefaultRole(e.target.value)}
                      className="w-full bg-background border border-outline-variant/50 rounded-lg px-3 py-1.5 text-xs outline-none focus:border-primary"
                    />
                  </div>
                  <div className="text-xs text-on-surface-variant space-y-1">
                    <p>
                      Baris terbaca: <strong className="text-on-surface">{parsedCsv.rows.length}</strong>
                    </p>
                    {parsedCsv.errors.length > 0 && (
                      <p className="text-amber-700 font-semibold">
                        {parsedCsv.errors.length} catatan peringatan
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={issuing || parsedCsv.rows.length === 0}
                      onClick={() => handleIssueCsv("draft")}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                    >
                      <FiSave size={14} />
                      <span>
                        {issuing
                          ? "Menyimpan..."
                          : `Simpan Draft (${parsedCsv.rows.length})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={issuing || parsedCsv.rows.length === 0}
                      onClick={() => handleIssueCsv("issued")}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                    >
                      <FiSend size={14} />
                      <span>
                        {issuing
                          ? "Memproses..."
                          : `Terbitkan & Kirim (${parsedCsv.rows.length})`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {parsedCsv.errors.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-0.5">
                  {parsedCsv.errors.map((err, i) => (
                    <p key={i}>• {err}</p>
                  ))}
                </div>
              )}

              {parsedCsv.rows.length > 0 && (
                <div className="overflow-x-auto border border-outline-variant/25 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-surface-variant/25 text-on-surface-variant text-[11px] uppercase">
                        <th className="p-2.5">No</th>
                        <th className="p-2.5">Nama</th>
                        <th className="p-2.5">Peran</th>
                        <th className="p-2.5">Nomor Kustom</th>
                        <th className="p-2.5">Keterangan</th>
                        <th className="p-2.5">Email Akun</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant/20">
                      {parsedCsv.rows.slice(0, 25).map((r, i) => (
                        <tr key={i}>
                          <td className="p-2.5 font-bold">{i + 1}</td>
                          <td className="p-2.5 font-semibold whitespace-pre-line">{r.recipient_name}</td>
                          <td className="p-2.5 font-bold text-primary">{r.role_title}</td>
                          <td className="p-2.5 text-on-surface-variant font-mono">
                            {r.certificate_number || "Otomatis"}
                          </td>
                          <td className="p-2.5 text-on-surface-variant">
                            {r.description_override || "-"}
                          </td>
                          <td className="p-2.5 text-on-surface-variant font-mono">
                            {r.recipient_email || "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ISSUED LIST */}
      {activeTab === "list" && (
        <div className="bg-surface border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm">
          <div className="p-4 sm:p-5 border-b border-outline-variant/25 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "Semua", certificates.length],
                  ["draft", "Draft", draftCertificates.length],
                  ["issued", "Sah", certificates.filter((c) => c.status === "issued").length],
                  [
                    "linked",
                    "Tertaut Akun",
                    certificates.filter((c) => Boolean(c.user_id || c.recipient_email)).length,
                  ],
                  [
                    "unlinked",
                    "Tidak di User",
                    certificates.filter((c) => !c.user_id && !c.recipient_email).length,
                  ],
                  ["revoked", "Dicabut", certificates.filter((c) => c.status === "revoked").length],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setListStatusFilter(key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                    listStatusFilter === key
                      ? key === "draft"
                        ? "bg-amber-600 text-white"
                        : "bg-primary text-white"
                      : key === "draft" && count > 0
                        ? "bg-amber-100/80 text-amber-800 hover:bg-amber-200/80"
                        : "bg-surface-variant/30 text-on-surface-variant hover:text-on-surface"
                  }`}
                >
                  {label} ({count})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {missingTeamCertIds.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => handleApplyRegisteredTeamNames(missingTeamCertIds)}
                  title="Ambil otomatis nama tim dari data pendaftar ke baris pertama sertifikat tim"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                >
                  <FiUsers size={13} />
                  <span>Pasang Nama Tim ({missingTeamCertIds.length})</span>
                </button>
              )}
              {draftCertificates.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setConfirmPublishAllDrafts(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <FiSend size={13} />
                  <span>Kirim Semua Draft ({draftCertificates.length})</span>
                </button>
              )}
              <div className="relative flex-1 sm:w-64">
                <FiSearch
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant"
                />
                <input
                  type="text"
                  value={listSearch}
                  onChange={(e) => setListSearch(e.target.value)}
                  placeholder="Cari nama, kode, nomor..."
                  className="w-full bg-background border border-outline-variant/50 rounded-xl pl-8 pr-3 py-1.5 text-xs outline-none focus:border-primary"
                />
              </div>
              <button
                type="button"
                disabled={filteredCertificates.length === 0}
                onClick={handleExportCertificatesCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-outline-variant/50 text-xs font-bold text-on-surface hover:border-primary hover:text-primary disabled:opacity-50 cursor-pointer"
              >
                <FiDownload size={13} /> Export CSV
              </button>
            </div>
          </div>

          {draftCertificates.length > 0 && (
            <div className="px-4 sm:px-5 py-2.5 bg-amber-50/80 border-b border-amber-200/70 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Terdapat <strong>{draftCertificates.length} draft</strong> tersimpan di Admin yang <strong>belum terkirim ke akun pendaftar</strong> dan belum aktif pada QR verifikasi publik. Cek pratinjau dulu lalu tekan <strong>Kirim ke Pendaftar</strong>.
              </span>
            </div>
          )}

          {filteredCertificates.length === 0 ? (
            <div className="p-12 text-center text-xs text-on-surface-variant">
              Belum ada e-sertifikat yang cocok dengan filter ini.
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-outline-variant/25 text-xs">
                {filteredCertificates.map((cert) => {
                  const isRevoked = cert.status === "revoked";
                  const isDraft = cert.status === "draft";
                  return (
                    <div
                      key={cert.id}
                      className={`p-4 space-y-2.5 ${
                        isRevoked ? "bg-rose-50/40" : isDraft ? "bg-amber-50/35" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-primary break-all">
                              {cert.certificate_code}
                            </span>
                            {!isDraft && (
                              <button
                                type="button"
                                onClick={() => copyVerifyLink(cert.certificate_code)}
                                className="p-1 rounded hover:bg-primary/10 text-on-surface-variant hover:text-primary cursor-pointer shrink-0"
                              >
                                {copiedId === cert.certificate_code ? (
                                  <FiCheckCircle size={12} className="text-emerald-600" />
                                ) : (
                                  <FiCopy size={12} />
                                )}
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-on-surface-variant break-all">
                            {cert.certificate_number}
                          </p>
                        </div>
                        {isRevoked ? (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold">
                            <FiXCircle size={12} /> Dicabut
                          </span>
                        ) : isDraft ? (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                            <FiSave size={12} /> Sah • Draft
                          </span>
                        ) : (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                            <FiCheckCircle size={12} /> Sah
                          </span>
                        )}
                      </div>

                      <div>
                        <p className="font-bold text-sm text-on-surface whitespace-pre-line">{cert.recipient_name}</p>
                        <div className="text-[11px] text-on-surface-variant flex flex-wrap gap-x-2">
                          <span className="font-bold text-primary">{cert.role_title}</span>
                          {cert.certificate_number && <span>• {cert.certificate_number}</span>}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <CertificateUserLinkBadge cert={cert} compact />
                          <CertificateTeamRowBadge
                            cert={cert}
                            teamInfoByAppId={teamInfoByAppId}
                            onApplied={(id, nextName) => {
                              setCertificates((prev) =>
                                prev.map((c) =>
                                  c.id === id ? { ...c, recipient_name: nextName } : c
                                )
                              );
                              router.refresh();
                            }}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewCert(cert)}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white font-bold cursor-pointer"
                        >
                          <FiEye size={13} /> Unduh / Lihat
                        </button>
                        {isDraft && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handlePublishDrafts([cert.id])}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-bold disabled:opacity-60 cursor-pointer"
                          >
                            <FiSend size={13} /> Kirim
                          </button>
                        )}
                        {!isDraft && (
                          <a
                            href={`/sertifikat/${encodeURIComponent(cert.certificate_code)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2 rounded-lg border border-outline-variant/40 text-on-surface-variant hover:text-primary"
                          >
                            <FiExternalLink size={13} />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingCert(cert)}
                          className="p-2 rounded-lg bg-blue-50 text-blue-600 cursor-pointer"
                          title="Edit Data & Email"
                        >
                          <FiEdit2 size={13} />
                        </button>
                        {cert.user_id || cert.recipient_email ? (
                          <button
                            type="button"
                            onClick={() => setUnlinkingCert(cert)}
                            className="p-2 rounded-lg bg-indigo-50 text-indigo-700 cursor-pointer"
                            title="Cabut dari User (Tanpa Cabut Sertifikat)"
                          >
                            <FiUserMinus size={13} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setLinkingCert(cert)}
                            className="p-2 rounded-lg bg-indigo-50 text-indigo-700 cursor-pointer"
                            title="Tautkan ke Email User"
                          >
                            <FiLink size={13} />
                          </button>
                        )}
                        {!isDraft && (
                          isRevoked ? (
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleRestoreStatus(cert.id)}
                              className="p-2 rounded-lg bg-emerald-50 text-emerald-600 cursor-pointer"
                            >
                              <FiRotateCcw size={13} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setRevokingCert(cert)}
                              className="p-2 rounded-lg bg-amber-50 text-amber-600 cursor-pointer"
                            >
                              <FiAlertTriangle size={13} />
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => setDeletingCertId(cert.id)}
                          className="p-2 rounded-lg bg-rose-50 text-rose-600 cursor-pointer"
                        >
                          <FiTrash2 size={13} />
                        </button>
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
                    <th className="p-3.5 border-b border-outline-variant/25">Penerima</th>
                    <th className="p-3.5 border-b border-outline-variant/25">Peran</th>
                    <th className="p-3.5 border-b border-outline-variant/25">Akses Akun User</th>
                    <th className="p-3.5 border-b border-outline-variant/25 text-center">Status</th>
                    <th className="p-3.5 border-b border-outline-variant/25 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant/20">
                  {filteredCertificates.map((cert) => {
                    const isRevoked = cert.status === "revoked";
                    const isDraft = cert.status === "draft";
                    return (
                      <tr
                        key={cert.id}
                        className={
                          isRevoked
                            ? "bg-rose-50/40"
                            : isDraft
                              ? "bg-amber-50/35 hover:bg-amber-50/60"
                              : "hover:bg-surface-variant/10"
                        }
                      >
                        <td className="p-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-primary">
                              {cert.certificate_code}
                            </span>
                            {!isDraft && (
                              <button
                                type="button"
                                onClick={() => copyVerifyLink(cert.certificate_code)}
                                className="p-1 rounded hover:bg-primary/10 text-on-surface-variant hover:text-primary cursor-pointer"
                                title="Salin Link Verifikasi"
                              >
                                {copiedId === cert.certificate_code ? (
                                  <FiCheckCircle size={12} className="text-emerald-600" />
                                ) : (
                                  <FiCopy size={12} />
                                )}
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-on-surface-variant mt-0.5">
                            {cert.certificate_number}
                          </p>
                        </td>
                        <td className="p-3.5">
                          <p className="font-bold text-on-surface text-sm whitespace-pre-line">{cert.recipient_name}</p>
                          <div className="mt-1">
                            <CertificateTeamRowBadge
                              cert={cert}
                              teamInfoByAppId={teamInfoByAppId}
                              onApplied={(id, nextName) => {
                                setCertificates((prev) =>
                                  prev.map((c) =>
                                    c.id === id ? { ...c, recipient_name: nextName } : c
                                  )
                                );
                                router.refresh();
                              }}
                            />
                          </div>
                        </td>
                        <td className="p-3.5">
                          <span className="px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-bold">
                            {cert.role_title}
                          </span>
                          {cert.custom_file_url && (
                            <span className="block text-[10px] text-amber-700 font-bold mt-1">
                              + File Upload Khusus
                            </span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <CertificateUserLinkBadge cert={cert} />
                        </td>
                        <td className="p-3.5 text-center">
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
                        <td className="p-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewCert(cert)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary hover:text-white font-bold cursor-pointer"
                            >
                              <FiEye size={13} /> Unduh / Lihat
                            </button>
                            {isDraft && (
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => handlePublishDrafts([cert.id])}
                                title="Kirim ke akun pendaftar & aktifkan QR verifikasi"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-bold disabled:opacity-60 cursor-pointer"
                              >
                                <FiSend size={13} /> Kirim ke Pendaftar
                              </button>
                            )}
                            {!isDraft && (
                              <a
                                href={`/sertifikat/${encodeURIComponent(cert.certificate_code)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded-lg border border-outline-variant/40 text-on-surface-variant hover:text-primary hover:border-primary"
                                title="Buka Halaman Verifikasi Publik"
                              >
                                <FiExternalLink size={13} />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingCert(cert)}
                              className="p-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-600 hover:text-white cursor-pointer"
                              title="Edit Data & Email Penerima"
                            >
                              <FiEdit2 size={13} />
                            </button>
                            {cert.user_id || cert.recipient_email ? (
                              <button
                                type="button"
                                onClick={() => setUnlinkingCert(cert)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white font-bold cursor-pointer"
                                title="Cabut dari User (Tanpa Cabut Sertifikat)"
                              >
                                <FiUserMinus size={13} /> Cabut User
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setLinkingCert(cert)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-600 hover:text-white font-bold cursor-pointer"
                                title="Tautkan / Kirim ke Email User"
                              >
                                <FiLink size={13} /> Tautkan Email
                              </button>
                            )}
                            {!isDraft && (
                              isRevoked ? (
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => handleRestoreStatus(cert.id)}
                                  className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 hover:bg-emerald-600 hover:text-white cursor-pointer"
                                  title="Aktifkan Kembali"
                                >
                                  <FiRotateCcw size={13} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setRevokingCert(cert)}
                                  className="p-1.5 rounded-lg bg-amber-50 text-amber-600 hover:bg-amber-600 hover:text-white cursor-pointer"
                                  title="Cabut Keabsahan Sertifikat"
                                >
                                  <FiAlertTriangle size={13} />
                                </button>
                              )
                            )}
                            <button
                              type="button"
                              onClick={() => setDeletingCertId(cert.id)}
                              className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white cursor-pointer"
                              title="Hapus"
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

      {/* TAB 4: FEEDBACK & SARAN */}
      {activeTab === "feedback" && (
        <AdminFeedbackPanel
          title={template.title}
          agendaId={template.agenda_id}
          templateId={template.id}
          schemaReady={initialDetail.feedbackSchemaReady}
          stats={initialDetail.feedbackStats}
          feedbacks={initialDetail.feedbacks}
          requireFeedbackFlag={template.require_feedback !== false}
        />
      )}

      {/* Modal Preview & Download */}
      <CertificatePreviewModal
        certificate={previewCert}
        liveTemplate={template}
        isOpen={Boolean(previewCert)}
        onClose={() => setPreviewCert(null)}
      />

      <CertificateAccountActionModals
        registeredAccounts={registeredAccounts}
        allCertificates={certificates}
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
        onCertificateUpdated={(certId, patch) =>
          setCertificates((prev) =>
            prev.map((c) => (c.id === certId ? { ...c, ...patch } : c))
          )
        }
        onCompleted={() => router.refresh()}
      />

      {/* Modal Konfirmasi Kirim Semua Draft */}
      {confirmPublishAllDrafts && draftCertificates.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-surface w-full max-w-md rounded-3xl p-6 shadow-2xl border border-outline-variant/30 space-y-4">
            <h3 className="text-base font-extrabold text-on-surface">
              Kirim {draftCertificates.length} Draft ke Pendaftar?
            </h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Semua sertifikat berstatus <strong>Draft</strong> pada template ini akan diaktifkan menjadi <strong>Sah</strong>, otomatis tampil di dashboard mahasiswa tertaut, dan dapat diverifikasi melalui QR publik.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmPublishAllDrafts(false)}
                className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() =>
                  handlePublishDrafts(draftCertificates.map((d) => d.id))
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
              >
                <FiSend size={13} />
                <span>{busyAction ? "Mengirim..." : "Ya, Kirim Sekarang"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
