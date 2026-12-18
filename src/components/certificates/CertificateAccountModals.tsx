"use client";

import React, { useMemo, useState } from "react";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiLink,
  FiMail,
  FiRepeat,
  FiSearch,
  FiTrash2,
  FiUpload,
  FiUser,
  FiUserCheck,
  FiUserMinus,
  FiX,
} from "react-icons/fi";
import type {
  CertificateRecord,
  CertificateRegisteredAccountOption,
} from "@/types/certificate";
import {
  CERTIFICATE_TEAM_HEADER_PREFIX_RE,
  findCertificateNumberConflict,
  formatCertificateTeamName,
  formatIndonesianLongDate,
  formatRecipientInlineSummary,
  getCertificateUserLinkState,
  normalizeCertificateRecipientEmail,
  sanitizeCertificateMultilineText,
  sortCertificatesForNumberSwap,
  splitRecipientTeamLines,
} from "@/lib/certificate-utils";
import {
  applyRegisteredTeamNamesToCertificates,
  deleteCertificateRecord,
  linkCertificateToUserEmail,
  setCertificateStatus,
  swapCertificateNumbers,
  unlinkCertificateFromUser,
  updateCertificateRecord,
  type CertificateTeamInfo,
} from "@/app/(internal)/admin/sertifikat/actions";
import { useToast } from "@/components/ui/Toast";

export function getRegisteredTeamNameForCert(
  cert: Pick<CertificateRecord, "application_id">,
  teamInfoByAppId?: Record<string, CertificateTeamInfo>
): string | null {
  if (!cert.application_id || !teamInfoByAppId) return null;
  const info = teamInfoByAppId[cert.application_id];
  if (!info?.teamName) return null;
  return formatCertificateTeamName(info.teamName) || null;
}

export function needsRegisteredTeamHeader(
  cert: Pick<CertificateRecord, "application_id" | "recipient_name">,
  teamInfoByAppId?: Record<string, CertificateTeamInfo>
): boolean {
  const teamLabel = getRegisteredTeamNameForCert(cert, teamInfoByAppId);
  if (!teamLabel) return false;
  const parsed = splitRecipientTeamLines(cert.recipient_name);
  const firstLine = parsed.allLines[0] || "";
  if (
    parsed.teamHeaderLine ||
    CERTIFICATE_TEAM_HEADER_PREFIX_RE.test(firstLine) ||
    firstLine.toLowerCase() === teamLabel.toLowerCase()
  ) {
    return false;
  }
  return true;
}

export function CertificateTeamRowBadge({
  cert,
  teamInfoByAppId,
  onApplied,
}: {
  cert: CertificateRecord;
  teamInfoByAppId?: Record<string, CertificateTeamInfo>;
  onApplied?: (certId: string, newRecipientName: string) => void;
}) {
  const { success, error: showError } = useToast();
  const [applying, setApplying] = useState(false);
  const teamLabel = getRegisteredTeamNameForCert(cert, teamInfoByAppId);
  if (!teamLabel) return null;

  const missingHeader = needsRegisteredTeamHeader(cert, teamInfoByAppId);
  const handleQuickApply = async () => {
    setApplying(true);
    try {
      const res = await applyRegisteredTeamNamesToCertificates([cert.id]);
      if (!res.ok) {
        showError(res.error || "Gagal menambahkan nama tim.");
        return;
      }
      const updated = res.updatedRecords?.[0];
      if (updated) {
        onApplied?.(updated.id, updated.recipient_name);
        success(`"${teamLabel}" ditambahkan pada baris ke-1 sertifikat!`);
      }
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10px] font-bold">
        {teamLabel}
      </span>
      {missingHeader && cert.status !== "revoked" && (
        <button
          type="button"
          disabled={applying}
          onClick={handleQuickApply}
          className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-600 text-white hover:bg-indigo-700 text-[10px] font-bold disabled:opacity-50 cursor-pointer"
          title={`Sisipkan "${teamLabel}" di baris ke-1 sertifikat ini`}
        >
          {applying ? "Memasang..." : `+ Pasang "${teamLabel}"`}
        </button>
      )}
    </div>
  );
}

export function CertificateUserLinkBadge({
  cert,
  compact = false,
}: {
  cert: Pick<
    CertificateRecord,
    "status" | "user_id" | "recipient_email" | "linked_user_name" | "linked_user_email"
  >;
  compact?: boolean;
}) {
  const linkState = getCertificateUserLinkState(cert);
  const displayEmail = cert.linked_user_email || cert.recipient_email;
  const displayName = cert.linked_user_name;

  if (linkState === "active_user") {
    return (
      <div className={`space-y-0.5 ${compact ? "text-[10px]" : "text-[11px]"}`}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold">
          <FiUserCheck size={11} className="shrink-0" />
          <span className="truncate max-w-[180px]">
            {displayName || displayEmail || "Tertaut Akun"}
          </span>
        </span>
        {displayEmail && displayName && (
          <p className="text-[10px] font-mono text-on-surface-variant truncate max-w-[210px]">
            {displayEmail}
          </p>
        )}
      </div>
    );
  }

  if (linkState === "revoked_user") {
    return (
      <div className={`space-y-0.5 ${compact ? "text-[10px]" : "text-[11px]"}`}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold">
          <FiUserCheck size={11} className="shrink-0" />
          <span>Masih di User (Dicabut)</span>
        </span>
        {(displayName || displayEmail) && (
          <p className="text-[10px] text-on-surface-variant truncate max-w-[210px]">
            {displayName ? `${displayName} • ` : ""}
            <span className="font-mono">{displayEmail}</span>
          </p>
        )}
      </div>
    );
  }

  if (linkState === "draft_linked") {
    return (
      <div className={`space-y-0.5 ${compact ? "text-[10px]" : "text-[11px]"}`}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-bold">
          <FiUserCheck size={11} className="shrink-0" />
          <span className="truncate max-w-[180px]">
            Siap ke {displayName || displayEmail || "Akun"}
          </span>
        </span>
        {displayEmail && (
          <p className="text-[10px] font-mono text-on-surface-variant truncate max-w-[210px]">
            {displayEmail} (tampil saat dikirim)
          </p>
        )}
      </div>
    );
  }

  if (linkState === "pending_email") {
    return (
      <div className={`space-y-0.5 ${compact ? "text-[10px]" : "text-[11px]"}`}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold">
          <FiClock size={11} className="shrink-0" />
          <span>Menunggu Login</span>
        </span>
        <p className="text-[10px] font-mono text-on-surface-variant truncate max-w-[210px]">
          {cert.recipient_email}
        </p>
      </div>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-variant/40 text-on-surface-variant text-[10px] font-semibold">
      <FiUserMinus size={11} className="shrink-0" />
      <span>Tidak di User</span>
    </span>
  );
}

export function CertificateAccountEmailPicker({
  email,
  onEmailChange,
  accounts,
  onPickAccountName,
  label = "Email Akun Tujuan (Tanpa Daftar)",
  placeholder = "nama@student.stmik.tazkia.ac.id",
  allowClear = false,
}: {
  email: string;
  onEmailChange: (value: string) => void;
  accounts: CertificateRegisteredAccountOption[];
  onPickAccountName?: (fullName: string) => void;
  label?: string;
  placeholder?: string;
  allowClear?: boolean;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");

  const normalized = useMemo(
    () => normalizeCertificateRecipientEmail(email),
    [email]
  );

  const matchedAccount = useMemo(() => {
    if (!normalized.ok || !normalized.email) return null;
    return accounts.find((acc) => acc.email.toLowerCase() === normalized.email) || null;
  }, [accounts, normalized]);

  const filteredAccounts = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    const list = q
      ? accounts.filter(
          (acc) =>
            acc.email.toLowerCase().includes(q) ||
            (acc.full_name || "").toLowerCase().includes(q)
        )
      : accounts;
    return list.slice(0, 30);
  }, [accounts, pickerSearch]);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-bold text-on-surface flex items-center gap-1.5">
          <FiMail size={12} className="text-primary" />
          <span>{label}</span>
        </label>
        <div className="flex items-center gap-2">
          {allowClear && email.trim() !== "" && (
            <button
              type="button"
              onClick={() => onEmailChange("")}
              className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
            >
              Kosongkan / Lepas User
            </button>
          )}
          {accounts.length > 0 && (
            <button
              type="button"
              onClick={() => setPickerOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-primary/10 text-primary text-[11px] font-bold hover:bg-primary/20 cursor-pointer"
            >
              <FiUser size={11} />
              <span>{pickerOpen ? "Tutup Daftar Akun" : `Pilih Akun Terdaftar (${accounts.length})`}</span>
            </button>
          )}
        </div>
      </div>

      <input
        type="email"
        value={email}
        onChange={(e) => onEmailChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs font-mono outline-none focus:border-primary"
      />

      {pickerOpen && accounts.length > 0 && (
        <div className="rounded-xl border border-primary/25 bg-surface-variant/15 p-2.5 space-y-2">
          <div className="relative">
            <FiSearch
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              type="text"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder="Cari nama atau email akun web..."
              className="w-full bg-background border border-outline-variant/40 rounded-lg pl-7 pr-2.5 py-1.5 text-[11px] outline-none focus:border-primary"
            />
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-outline-variant/15">
            {filteredAccounts.length === 0 ? (
              <p className="py-2 text-center text-[11px] text-on-surface-variant">
                Tidak ada akun web yang cocok. Anda tetap bisa langsung mengetik email di atas.
              </p>
            ) : (
              filteredAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => {
                    onEmailChange(acc.email);
                    if (onPickAccountName && acc.full_name) {
                      onPickAccountName(acc.full_name);
                    }
                    setPickerOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 hover:bg-primary/10 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-on-surface truncate">
                      {acc.full_name || acc.email.split("@")[0]}
                    </p>
                    <p className="text-[10px] font-mono text-on-surface-variant truncate">
                      {acc.email}
                    </p>
                  </div>
                  <span className="shrink-0 text-[10px] font-bold text-primary">
                    Pilih
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {email.trim() === "" ? (
        <p className="text-[11px] text-on-surface-variant">
          Opsional. Isi email akun agar sertifikat langsung masuk ke dashboard user meski tanpa mendaftar acara.
        </p>
      ) : !normalized.ok ? (
        <p className="text-[11px] text-rose-600 font-semibold">{normalized.error}</p>
      ) : matchedAccount ? (
        <p className="text-[11px] text-emerald-700 font-semibold inline-flex items-center gap-1">
          <FiCheckCircle size={12} className="shrink-0" />
          <span>
            Akun ditemukan: <strong>{matchedAccount.full_name || matchedAccount.email}</strong> — langsung tertaut ke dashboardnya.
          </span>
        </p>
      ) : (
        <p className="text-[11px] text-indigo-700 font-medium inline-flex items-start gap-1">
          <FiClock size={12} className="shrink-0 mt-0.5" />
          <span>
            Email belum pernah login di web — sertifikat akan disimpan untuk <strong>{normalized.email}</strong> dan otomatis tertaut saat login pertama kali.
          </span>
        </p>
      )}
    </div>
  );
}

export function CertificateAccountActionModals({
  registeredAccounts,
  allCertificates = [],
  teamInfoByAppId,
  editingCert,
  onCloseEdit,
  linkingCert,
  onCloseLink,
  unlinkingCert,
  onCloseUnlink,
  revokingCert,
  onCloseRevoke,
  deletingCertId,
  onCloseDelete,
  onCertificateUpdated,
  onCompleted,
}: {
  registeredAccounts: CertificateRegisteredAccountOption[];
  allCertificates?: CertificateRecord[];
  teamInfoByAppId?: Record<string, { teamName: string | null; memberNames: string[] }>;
  editingCert: CertificateRecord | null;
  onCloseEdit: () => void;
  linkingCert: CertificateRecord | null;
  onCloseLink: () => void;
  unlinkingCert: CertificateRecord | null;
  onCloseUnlink: () => void;
  revokingCert: CertificateRecord | null;
  onCloseRevoke: () => void;
  deletingCertId: string | null;
  onCloseDelete: () => void;
  onCertificateUpdated?: (certId: string, patch: Partial<CertificateRecord>) => void;
  onCompleted: () => void;
}) {
  const { success, error: showError } = useToast();
  const [busyAction, setBusyAction] = useState(false);

  // Edit state synchronized cleanly via key or wrapper props
  return (
    <>
      {editingCert && (
        <EditCertificateModalInner
          key={editingCert.id}
          cert={editingCert}
          allCertificates={allCertificates}
          registeredAccounts={registeredAccounts}
          teamSuggestion={
            editingCert.application_id
              ? teamInfoByAppId?.[editingCert.application_id]
              : undefined
          }
          busyAction={busyAction}
          setBusyAction={setBusyAction}
          onClose={onCloseEdit}
          onCertificateUpdated={onCertificateUpdated}
          onCompleted={() => {
            onCloseEdit();
            onCompleted();
          }}
        />
      )}

      {linkingCert && (
        <LinkCertificateUserModalInner
          key={linkingCert.id}
          cert={linkingCert}
          registeredAccounts={registeredAccounts}
          busyAction={busyAction}
          setBusyAction={setBusyAction}
          onClose={onCloseLink}
          onCompleted={() => {
            onCloseLink();
            onCompleted();
          }}
        />
      )}

      {unlinkingCert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-surface w-full max-w-md rounded-3xl p-6 shadow-2xl border border-outline-variant/30 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <FiUserMinus size={18} />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-on-surface">
                  Cabut Sertifikat dari Akun User?
                </h3>
                <p className="text-xs text-on-surface-variant mt-1 leading-relaxed">
                  Sertifikat milik{" "}
                  <strong>
                    {formatRecipientInlineSummary(unlinkingCert.recipient_name, {
                      maxNames: 2,
                    })}
                  </strong>{" "}
                  ({unlinkingCert.certificate_code}) akan <strong>dihapus dari dashboard mahasiswa tersebut</strong>.
                </p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 leading-relaxed">
              Status keabsahan sertifikat (<strong>{unlinkingCert.status === "revoked" ? "Dicabut" : "Sah"}</strong>) dan tautan verifikasi QR publik <strong>tidak ikut dicabut</strong>. Anda tetap bisa menautkannya kembali ke email user lain kapan saja.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCloseUnlink}
                className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  try {
                    const res = await unlinkCertificateFromUser(unlinkingCert.id);
                    if (!res.ok) {
                      showError(res.error || "Gagal mencabut sertifikat dari akun user.");
                      return;
                    }
                    success(
                      "Sertifikat dicabut dari akun user (status keabsahan sertifikat tidak berubah)."
                    );
                    onCloseUnlink();
                    onCompleted();
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                <FiUserMinus size={13} />
                <span>{busyAction ? "Memproses..." : "Ya, Cabut dari User"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {revokingCert && (
        <RevokeCertificateModalInner
          key={revokingCert.id}
          cert={revokingCert}
          busyAction={busyAction}
          setBusyAction={setBusyAction}
          onClose={onCloseRevoke}
          onCompleted={() => {
            onCloseRevoke();
            onCompleted();
          }}
        />
      )}

      {deletingCertId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-surface w-full max-w-md rounded-3xl p-6 shadow-2xl border border-outline-variant/30 space-y-4">
            <h3 className="text-base font-extrabold text-on-surface">Hapus Sertifikat?</h3>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Data sertifikat ini akan dihapus permanen. Gunakan fitur <strong>Cabut Sertifikat</strong> jika ingin menonaktifkan validitas QR tanpa menghapus arsipnya, atau <strong>Cabut dari User</strong> jika hanya ingin melepasnya dari dashboard akun.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCloseDelete}
                className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={async () => {
                  setBusyAction(true);
                  try {
                    const res = await deleteCertificateRecord(deletingCertId);
                    if (!res.ok) {
                      showError(res.error || "Gagal menghapus sertifikat.");
                      return;
                    }
                    success("Sertifikat berhasil dihapus permanen.");
                    onCloseDelete();
                    onCompleted();
                  } finally {
                    setBusyAction(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                <FiTrash2 size={13} />
                <span>{busyAction ? "Menghapus..." : "Hapus Permanen"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function EditCertificateModalInner({
  cert,
  allCertificates,
  registeredAccounts,
  teamSuggestion,
  busyAction,
  setBusyAction,
  onClose,
  onCertificateUpdated,
  onCompleted,
}: {
  cert: CertificateRecord;
  allCertificates: CertificateRecord[];
  registeredAccounts: CertificateRegisteredAccountOption[];
  teamSuggestion?: { teamName: string | null; memberNames: string[] };
  busyAction: boolean;
  setBusyAction: (v: boolean) => void;
  onClose: () => void;
  onCertificateUpdated?: (certId: string, patch: Partial<CertificateRecord>) => void;
  onCompleted: () => void;
}) {
  const { success, error: showError } = useToast();
  const [editName, setEditName] = useState(cert.recipient_name);
  const [teamInsertDraft, setTeamInsertDraft] = useState("");
  const initialEmail = cert.linked_user_email || cert.recipient_email || "";
  const [editEmail, setEditEmail] = useState(initialEmail);
  const [editRole, setEditRole] = useState(cert.role_title);
  const [editNumber, setEditNumber] = useState(cert.certificate_number);
  const initialIssuedDate =
    cert.issued_date_label || formatIndonesianLongDate(cert.issued_at);
  const [editIssuedDate, setEditIssuedDate] = useState(initialIssuedDate);
  const [editDescOverride, setEditDescOverride] = useState(
    cert.description_override || ""
  );
  const [editCustomFileUrl, setEditCustomFileUrl] = useState(
    cert.custom_file_url || ""
  );
  const [uploadingEditFile, setUploadingEditFile] = useState(false);
  const [selectedSwapId, setSelectedSwapId] = useState("");

  const swappableCertificates = useMemo(
    () =>
      sortCertificatesForNumberSwap(allCertificates, cert).filter(
        (c) => c.certificate_number.trim() !== cert.certificate_number.trim()
      ),
    [allCertificates, cert]
  );

  const conflictCert = useMemo(() => {
    if (editNumber.trim() === cert.certificate_number.trim()) return null;
    return findCertificateNumberConflict(
      allCertificates,
      cert.id,
      editNumber,
      cert.template_id
    );
  }, [allCertificates, cert.id, cert.certificate_number, cert.template_id, editNumber]);

  const handleSwapWithTarget = async (targetCert: CertificateRecord) => {
    setBusyAction(true);
    try {
      const hasOtherChanges =
        editName !== cert.recipient_name ||
        editEmail !== initialEmail ||
        editRole !== cert.role_title ||
        editIssuedDate !== initialIssuedDate ||
        editDescOverride !== (cert.description_override || "") ||
        editCustomFileUrl !== (cert.custom_file_url || "");

      if (hasOtherChanges) {
        const updateRes = await updateCertificateRecord(cert.id, {
          recipient_name: editName,
          role_title: editRole,
          certificate_number: cert.certificate_number,
          recipient_email: editEmail.trim() || null,
          issued_date_label: editIssuedDate || null,
          description_override: editDescOverride || null,
          custom_file_url: editCustomFileUrl || null,
        });
        if (!updateRes.ok) {
          showError(updateRes.error || "Gagal menyimpan perubahan data sertifikat.");
          return;
        }
      }

      const swapRes = await swapCertificateNumbers(cert.id, targetCert.id);
      if (!swapRes.ok || !swapRes.swapped) {
        showError(swapRes.error || "Gagal menukar nomor sertifikat.");
        return;
      }

      const { aOldNumber, aNewNumber, aName, bName } = swapRes.swapped;
      onCertificateUpdated?.(cert.id, {
        recipient_name: sanitizeCertificateMultilineText(editName, 800, 16) || cert.recipient_name,
        role_title: editRole.trim() || cert.role_title,
        certificate_number: aNewNumber,
        issued_date_label: editIssuedDate.trim() || null,
        description_override: editDescOverride.trim() || null,
        custom_file_url: editCustomFileUrl.trim() || null,
      });
      onCertificateUpdated?.(targetCert.id, {
        certificate_number: aOldNumber,
      });
      success(
        `Nomor ditukar: ${aName} (${aOldNumber} → ${aNewNumber}) ↔ ${bName} (${aNewNumber} → ${aOldNumber}).`
      );
      onCompleted();
    } finally {
      setBusyAction(false);
    }
  };

  const handleUploadCustomFile = async (file: File) => {
    setUploadingEditFile(true);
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
      setEditCustomFileUrl(json.publicUrl as string);
      success("Berkas sertifikat khusus berhasil diunggah!");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Gagal mengunggah file sertifikat.";
      showError(message);
    } finally {
      setUploadingEditFile(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      const res = await updateCertificateRecord(cert.id, {
        recipient_name: editName,
        role_title: editRole,
        certificate_number: editNumber,
        recipient_email: editEmail.trim() || null,
        issued_date_label: editIssuedDate || null,
        description_override: editDescOverride || null,
        custom_file_url: editCustomFileUrl || null,
      });
      if (!res.ok) {
        showError(res.error || "Gagal memperbarui data sertifikat.");
        return;
      }
      const cleanName = sanitizeCertificateMultilineText(editName, 800, 16) || cert.recipient_name;
      const cleanEmail = editEmail.trim() || null;
      const matchedAcc = cleanEmail
        ? registeredAccounts.find((a) => a.email.toLowerCase() === cleanEmail.toLowerCase()) || null
        : null;
      onCertificateUpdated?.(cert.id, {
        recipient_name: cleanName,
        role_title: editRole.trim() || "Peserta",
        certificate_number: editNumber.trim() || cert.certificate_number,
        recipient_email: cleanEmail,
        user_id: matchedAcc ? matchedAcc.id : cleanEmail ? cert.user_id : null,
        linked_user_name: matchedAcc ? matchedAcc.full_name : cleanEmail ? cert.linked_user_name : null,
        linked_user_email: matchedAcc ? matchedAcc.email : cleanEmail ? cert.linked_user_email : null,
        issued_date_label: editIssuedDate.trim() || null,
        description_override: editDescOverride.trim() || null,
        custom_file_url: editCustomFileUrl.trim() || null,
      });
      success("Data sertifikat & tautan penerima berhasil diperbarui!");
      onCompleted();
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-surface w-full max-w-lg max-h-[92dvh] flex flex-col rounded-2xl sm:rounded-3xl shadow-2xl border border-outline-variant/30 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-outline-variant/25 flex items-center justify-between shrink-0">
          <h3 className="text-sm sm:text-base font-extrabold text-on-surface truncate pr-2">
            Edit Data &amp; Email Sertifikat ({cert.certificate_code})
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-surface-variant/40 cursor-pointer shrink-0"
          >
            <FiX size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-3.5 text-xs overflow-y-auto flex-1">
          <div className="space-y-1">
            <label className="font-bold text-on-surface">
              Nama Lengkap / Tim (Enter = baris baru) *
            </label>
            <textarea
              rows={Math.max(2, Math.min(8, editName.split("\n").length))}
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 text-sm outline-none focus:border-primary resize-y leading-snug"
            />
            {(() => {
              const splitInfo = splitRecipientTeamLines(editName);
              const suggestedTeamLabel = teamSuggestion?.teamName
                ? formatCertificateTeamName(teamSuggestion.teamName)
                : "";
              const firstLine = splitInfo.allLines[0] || "";
              const alreadyHasTeamPrefix =
                Boolean(splitInfo.teamHeaderLine) ||
                CERTIFICATE_TEAM_HEADER_PREFIX_RE.test(firstLine) ||
                (Boolean(suggestedTeamLabel) &&
                  firstLine.toLowerCase() === suggestedTeamLabel.toLowerCase());
              const prependTeamKeepMembers =
                suggestedTeamLabel && !alreadyHasTeamPrefix
                  ? [suggestedTeamLabel, ...splitInfo.allLines].join("\n")
                  : "";
              const suggestedTeamWithAllMembers =
                suggestedTeamLabel && teamSuggestion?.memberNames.length
                  ? [suggestedTeamLabel, ...teamSuggestion.memberNames].join("\n")
                  : "";

              return (
                <div className="space-y-1.5">
                  {prependTeamKeepMembers && (
                    <button
                      type="button"
                      onClick={() => setEditName(prependTeamKeepMembers)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                    >
                      + Tambah Nama Tim di Baris 1: &ldquo;{suggestedTeamLabel}&rdquo; (tetap simpan daftar nama ini)
                    </button>
                  )}

                  {suggestedTeamWithAllMembers &&
                    editName.trim() !== suggestedTeamWithAllMembers.trim() &&
                    editName.trim() !== prependTeamKeepMembers.trim() && (
                      <button
                        type="button"
                        onClick={() => setEditName(suggestedTeamWithAllMembers)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-[11px] font-bold text-indigo-800 cursor-pointer"
                      >
                        + Pakai Format Tim + Semua Anggota Terdaftar (&ldquo;{suggestedTeamLabel}&rdquo;, {teamSuggestion?.memberNames.length} orang)
                      </button>
                    )}

                  {splitInfo.teamHeaderLine ? (
                    <p className="text-[11px] text-indigo-700 bg-indigo-50/70 border border-indigo-200/70 rounded-lg px-2.5 py-1.5 leading-snug">
                      <strong>Nama Tim (kecil):</strong> {splitInfo.teamHeaderLine} •{" "}
                      <strong>{splitInfo.memberLines.length} Nama Anggota (besar)</strong>. Atur detail ukuran di menu Desain Template.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5 bg-surface-variant/20 border border-outline-variant/30 rounded-lg p-1.5">
                        <input
                          type="text"
                          value={teamInsertDraft}
                          onChange={(e) => setTeamInsertDraft(e.target.value)}
                          placeholder="Sisipkan Nama Tim di baris ke-1 (mis. sorak HIHU)"
                          className="flex-1 min-w-[160px] bg-background border border-outline-variant/40 rounded-md px-2 py-1 text-[11px] outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          disabled={!teamInsertDraft.trim()}
                          onClick={() => {
                            const formattedTeam = formatCertificateTeamName(teamInsertDraft);
                            if (!formattedTeam) return;
                            const bodyLines = splitInfo.allLines;
                            setEditName([formattedTeam, ...bodyLines].join("\n"));
                            setTeamInsertDraft("");
                          }}
                          className="px-2.5 py-1 rounded-md bg-primary text-white text-[10px] font-bold hover:bg-primary/90 disabled:opacity-45 cursor-pointer shrink-0"
                        >
                          + Baris Tim (Kecil)
                        </button>
                      </div>
                      {splitInfo.allLines.length >= 2 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-on-surface-variant px-1">
                          <span>
                            {splitInfo.allLines.length} nama sejajar otomatis. Jika baris ke-1 sudah nama tim:
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const first = splitInfo.allLines[0];
                              const rest = splitInfo.allLines.slice(1);
                              setEditName([formatCertificateTeamName(first), ...rest].join("\n"));
                            }}
                            className="font-bold text-primary hover:underline cursor-pointer shrink-0"
                          >
                            Jadikan Baris 1 = Nama Tim
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}
          </div>

          <CertificateAccountEmailPicker
            email={editEmail}
            onEmailChange={setEditEmail}
            accounts={registeredAccounts}
            allowClear
            label="Email Penerima (Kirim ke Dashboard User)"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-bold text-on-surface">Peran / Predikat *</label>
              <input
                type="text"
                required
                value={editRole}
                onChange={(e) => setEditRole(e.target.value)}
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 outline-none focus:border-primary"
              />
            </div>
            <div className="space-y-1">
              <label className="font-bold text-on-surface">Nomor Sertifikat *</label>
              <input
                type="text"
                required
                value={editNumber}
                onChange={(e) => setEditNumber(e.target.value)}
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 font-mono outline-none focus:border-primary"
              />
            </div>
          </div>

          {conflictCert && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-950 space-y-2">
              <p className="leading-snug">
                Nomor <code className="font-mono font-bold">{conflictCert.certificate_number}</code> sedang dipakai oleh{" "}
                <strong>
                  {formatRecipientInlineSummary(conflictCert.recipient_name, { maxNames: 2 })}
                </strong>{" "}
                ({conflictCert.certificate_code}).
              </p>
              <button
                type="button"
                disabled={busyAction || uploadingEditFile}
                onClick={() => handleSwapWithTarget(conflictCert)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                <FiRepeat size={12} />
                <span>
                  Tukar Nomor ({cert.certificate_number} ↔ {conflictCert.certificate_number})
                </span>
              </button>
            </div>
          )}

          {swappableCertificates.length > 0 && (
            <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-1.5">
              <label className="font-bold text-indigo-950 flex items-center gap-1.5">
                <FiRepeat size={12} className="text-indigo-600" />
                <span>Atau Tukar Nomor Langsung dengan Sertifikat Lain</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={selectedSwapId}
                  onChange={(e) => setSelectedSwapId(e.target.value)}
                  className="flex-1 min-w-0 bg-background border border-outline-variant/50 rounded-xl px-3 py-2 text-[11px] outline-none focus:border-primary"
                >
                  <option value="">-- Pilih penerima untuk ditukar nomornya --</option>
                  {swappableCertificates.map((other) => (
                    <option key={other.id} value={other.id}>
                      {other.certificate_number} —{" "}
                      {formatRecipientInlineSummary(other.recipient_name, { maxNames: 2 })}
                      {other.template_id !== cert.template_id ? ` (${other.activity_title})` : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busyAction || uploadingEditFile || !selectedSwapId}
                  onClick={() => {
                    const target = swappableCertificates.find((c) => c.id === selectedSwapId);
                    if (target) handleSwapWithTarget(target);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <FiRepeat size={12} />
                  <span>{busyAction ? "Menukar..." : "Tukar Nomor"}</span>
                </button>
              </div>
              <p className="text-[10px] text-indigo-900/75 leading-snug">
                Saat ini nomor sertifikat ini: <code className="font-mono font-bold">{cert.certificate_number}</code>. Kedua nomor akan saling bertukar otomatis (segel QR ikut diperbarui).
              </p>
            </div>
          )}

          <div className="space-y-1">
            <label className="font-bold text-on-surface">Tanggal Terbit</label>
            <input
              type="text"
              value={editIssuedDate}
              onChange={(e) => setEditIssuedDate(e.target.value)}
              className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 outline-none focus:border-primary"
            />
          </div>

          <div className="space-y-1">
            <label className="font-bold text-on-surface">Catatan Khusus (Override)</label>
            <input
              type="text"
              value={editDescOverride}
              onChange={(e) => setEditDescOverride(e.target.value)}
              className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 outline-none focus:border-primary"
            />
          </div>

          <div className="space-y-1">
            <label className="font-bold text-on-surface block">
              File Khusus PDF/PNG (Opsional)
            </label>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-outline-variant/50 font-bold cursor-pointer hover:border-primary">
                <FiUpload size={13} />
                <span>
                  {uploadingEditFile
                    ? "Mengunggah..."
                    : editCustomFileUrl
                      ? "Ganti File"
                      : "Upload File PDF/PNG"}
                </span>
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) handleUploadCustomFile(f);
                  }}
                  className="hidden"
                />
              </label>
              {editCustomFileUrl && (
                <button
                  type="button"
                  onClick={() => setEditCustomFileUrl("")}
                  className="text-rose-600 font-bold hover:underline cursor-pointer"
                >
                  Hapus File
                </button>
              )}
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-outline-variant/50 font-bold cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busyAction || uploadingEditFile}
              className="px-5 py-2 rounded-xl bg-primary text-white font-bold hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
            >
              {busyAction ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function LinkCertificateUserModalInner({
  cert,
  registeredAccounts,
  busyAction,
  setBusyAction,
  onClose,
  onCompleted,
}: {
  cert: CertificateRecord;
  registeredAccounts: CertificateRegisteredAccountOption[];
  busyAction: boolean;
  setBusyAction: (v: boolean) => void;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const { success, error: showError } = useToast();
  const [targetEmail, setTargetEmail] = useState(
    cert.linked_user_email || cert.recipient_email || ""
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetEmail.trim()) {
      showError("Masukkan alamat email user tujuan.");
      return;
    }
    setBusyAction(true);
    try {
      const res = await linkCertificateToUserEmail(cert.id, targetEmail);
      if (!res.ok) {
        showError(res.error || "Gagal menautkan sertifikat ke email user.");
        return;
      }
      success(
        res.linkedImmediately
          ? `Sertifikat ditautkan ke akun ${res.linkedUserName || res.linkedUserEmail}.`
          : `Email ${res.recipientEmail} disimpan! Akan otomatis tertaut saat user login pertama kali.`
      );
      onCompleted();
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="bg-surface w-full max-w-md rounded-3xl p-6 shadow-2xl border border-outline-variant/30 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-on-surface flex items-center gap-2">
              <FiLink size={16} className="text-primary" />
              <span>Tautkan / Kirim ke Email User</span>
            </h3>
            <p className="text-xs text-on-surface-variant mt-1">
              Sertifikat:{" "}
              <strong>
                {formatRecipientInlineSummary(cert.recipient_name, { maxNames: 2 })}
              </strong>{" "}
              ({cert.certificate_code})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-surface-variant/40 cursor-pointer"
          >
            <FiX size={16} />
          </button>
        </div>

        <CertificateAccountEmailPicker
          email={targetEmail}
          onEmailChange={setTargetEmail}
          accounts={registeredAccounts}
          label="Email Akun Mahasiswa / Dosen"
        />

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busyAction || !targetEmail.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
          >
            <FiLink size={13} />
            <span>{busyAction ? "Menautkan..." : "Simpan Tautan User"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

function RevokeCertificateModalInner({
  cert,
  busyAction,
  setBusyAction,
  onClose,
  onCompleted,
}: {
  cert: CertificateRecord;
  busyAction: boolean;
  setBusyAction: (v: boolean) => void;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const { success, error: showError } = useToast();
  const [revokeReason, setRevokeReason] = useState("");
  const [alsoUnlinkUser, setAlsoUnlinkUser] = useState(false);

  const hasUserLink = Boolean(cert.user_id || cert.recipient_email);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      const res = await setCertificateStatus(cert.id, "revoked", revokeReason, {
        unlinkFromUser: alsoUnlinkUser,
      });
      if (!res.ok) {
        showError(res.error || "Gagal mencabut sertifikat.");
        return;
      }
      success(
        alsoUnlinkUser
          ? "Sertifikat dicabut & dilepas dari akun user."
          : "Status sertifikat diubah menjadi Dicabut (tetap tampil dengan status Dicabut di akun user)."
      );
      onCompleted();
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="bg-surface w-full max-w-md rounded-3xl p-6 shadow-2xl border border-outline-variant/30 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <FiAlertTriangle size={18} />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-on-surface">
              Cabut Keabsahan Sertifikat?
            </h3>
            <p className="text-xs text-on-surface-variant mt-1 leading-relaxed">
              Sertifikat atas nama{" "}
              <strong>
                {formatRecipientInlineSummary(cert.recipient_name, { maxNames: 2 })}
              </strong>{" "}
              ({cert.certificate_code}) akan berstatus <strong>Dicabut</strong> saat dicek melalui QR verifikasi publik dan unduhannya dinonaktifkan.
            </p>
          </div>
        </div>

        <textarea
          rows={2}
          value={revokeReason}
          onChange={(e) => setRevokeReason(e.target.value)}
          placeholder="Alasan pencabutan (opsional)..."
          className="w-full bg-background border border-outline-variant/50 rounded-xl p-3 text-xs outline-none focus:border-primary"
        />

        {hasUserLink && (
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-variant/20 border border-outline-variant/30 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={alsoUnlinkUser}
              onChange={(e) => setAlsoUnlinkUser(e.target.checked)}
              className="mt-0.5"
            />
            <span className="text-on-surface-variant leading-snug">
              <strong className="text-on-surface block">
                Sekaligus cabut dari dashboard akun user?
              </strong>
              Biarkan <strong>tidak dicentang</strong> jika sertifikat ingin tetap muncul di dashboard mahasiswa dengan label <em>Dicabut</em>.
            </span>
          </label>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-outline-variant/50 text-xs font-bold cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busyAction}
            className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
          >
            {busyAction ? "Memproses..." : "Ya, Cabut Sertifikat"}
          </button>
        </div>
      </form>
    </div>
  );
}
