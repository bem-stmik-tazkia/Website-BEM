"use client";

import React, { useMemo, useState } from "react";
import {
  FiCheck,
  FiCopy,
  FiDownload,
  FiExternalLink,
  FiFileText,
  FiImage,
  FiShare2,
  FiShield,
  FiX,
  FiAlertTriangle,
  FiZoomIn,
  FiZoomOut,
} from "react-icons/fi";
import { SiWhatsapp } from "react-icons/si";
import type { CertificateRecord, CertificateTemplate } from "@/types/certificate";
import {
  buildCertificateShareMessage,
  buildLinkedInAddCertificationUrl,
  buildWhatsAppShareUrl,
  certificateRecordToRenderData,
  formatRecipientInlineSummary,
  getCertificateVerifyUrl,
  sanitizeCertificateAssetUrl,
  stepCertificateZoom,
} from "@/lib/certificate-utils";
import { downloadCertificatePdf, downloadCertificatePng } from "@/lib/certificate-canvas";
import CertificateCanvasPreview from "./CertificateCanvasPreview";

const MODAL_ZOOM_STEPS = [1, 1.25, 1.75, 2.25] as const;

export default function CertificatePreviewModal({
  certificate,
  liveTemplate,
  isOpen,
  onClose,
  showLinkedInAdd = false,
  locale = "id",
}: {
  certificate: CertificateRecord | null;
  liveTemplate?: CertificateTemplate | null;
  isOpen: boolean;
  onClose: () => void;
  showLinkedInAdd?: boolean;
  locale?: string;
}) {
  const [downloadingType, setDownloadingType] = useState<"pdf" | "png" | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [sharedCopied, setSharedCopied] = useState(false);
  const [zoom, setZoom] = useState<number>(1);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const renderData = useMemo(() => {
    if (!certificate) return null;
    const base = certificateRecordToRenderData(certificate, origin, liveTemplate);
    if (certificate.status === "draft") {
      return {
        ...base,
        digital_seal: null,
      };
    }
    return base;
  }, [certificate, origin, liveTemplate]);

  if (!isOpen || !certificate || !renderData) return null;

  const isRevoked = certificate.status === "revoked";
  const isDraft = certificate.status === "draft";
  const safeCustomFileHref = sanitizeCertificateAssetUrl(certificate.custom_file_url, {
    allowPdf: true,
  });
  const verifyPathWithSeal = getCertificateVerifyUrl(
    certificate.certificate_code,
    "",
    { seal: certificate.digital_seal }
  );
  const shareVerifyHref = getCertificateVerifyUrl(
    certificate.certificate_code,
    origin,
    { seal: certificate.digital_seal, locale }
  );

  const sharePayload = buildCertificateShareMessage({
    locale,
    mode: "owner",
    recipientName: certificate.recipient_name,
    roleTitle: certificate.role_title,
    activityTitle: certificate.activity_title,
    certificateCode: certificate.certificate_code,
    certificateNumber: certificate.certificate_number,
    verifyUrl: shareVerifyHref,
  });

  const whatsappShareHref = buildWhatsAppShareUrl(sharePayload.fullMessage);
  const linkedInAddHref = buildLinkedInAddCertificationUrl({
    activityTitle: certificate.activity_title,
    roleTitle: certificate.role_title,
    certificateCode: certificate.certificate_code,
    issuedAt: certificate.issued_at,
    verifyUrl: shareVerifyHref,
  });

  const handleCopyVerifyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareVerifyHref);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleShareCertificate = async () => {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: sharePayload.title,
          text: sharePayload.text,
          url: shareVerifyHref,
        });
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(sharePayload.fullMessage);
      setSharedCopied(true);
      setTimeout(() => setSharedCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadPdf = async () => {
    if (isRevoked) return;
    setDownloadingType("pdf");
    try {
      await downloadCertificatePdf(renderData);
    } finally {
      setDownloadingType(null);
    }
  };

  const handleDownloadPng = async () => {
    if (isRevoked) return;
    setDownloadingType("png");
    try {
      await downloadCertificatePng(renderData);
    } finally {
      setDownloadingType(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-5 bg-black/70 backdrop-blur-sm">
      <div className="bg-surface w-full max-w-5xl rounded-2xl sm:rounded-3xl shadow-2xl border border-outline-variant/30 overflow-hidden flex flex-col max-h-[90dvh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-4 border-b border-outline-variant/25 flex items-center justify-between gap-2.5 bg-surface-variant/15 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span
                className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-extrabold ${
                  isRevoked
                    ? "bg-rose-100 text-rose-700"
                    : isDraft
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-700"
                }`}
              >
                {isRevoked ? <FiAlertTriangle size={12} /> : <FiShield size={12} />}
                {isRevoked
                  ? "Sertifikat Dicabut"
                  : isDraft
                    ? "Draft (Belum Dikirim)"
                    : "E-Sertifikat Resmi"}
              </span>
              <span className="font-mono text-[10px] sm:text-xs font-bold text-primary bg-primary/10 px-2 sm:px-2.5 py-0.5 rounded-full">
                {certificate.certificate_code}
              </span>
            </div>
            <h3 className="text-sm sm:text-lg font-extrabold text-on-surface line-clamp-2 sm:truncate mt-1">
              {formatRecipientInlineSummary(certificate.recipient_name, { maxNames: 2 })} —{" "}
              {certificate.activity_title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              onClose();
            }}
            className="p-2 rounded-full hover:bg-surface-variant/50 text-on-surface-variant shrink-0 cursor-pointer"
            aria-label="Tutup"
          >
            <FiX size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="dialog-scroll p-3.5 sm:p-6 overflow-y-auto flex-1 space-y-3.5 sm:space-y-5">
          {isDraft && (
            <div className="p-3 sm:p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
              <FiAlertTriangle size={17} className="shrink-0 mt-0.5 text-amber-600" />
              <div className="leading-snug">
                <p className="font-extrabold">Status Draft — Belum Siap Cetak Final</p>
                <p className="text-[11px] mt-0.5">
                  Klik tombol <strong>Kirim</strong> terlebih dahulu sebelum mengunduh/mencetak PNG atau PDF final. Saat Draft dikirim ke status <strong>Sah</strong>, waktu terbit diperbarui sehingga Segel Digital HMAC dan halaman verifikasi QR menjadi aktif dan permanen.
                </p>
              </div>
            </div>
          )}

          {isRevoked && (
            <div className="p-3 sm:p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-medium flex items-start gap-2.5">
              <FiAlertTriangle size={18} className="shrink-0 mt-0.5 text-rose-600" />
              <div>
                <p className="font-bold">Status sertifikat ini sedang dicabut oleh panitia/admin.</p>
                {certificate.revoked_reason && (
                  <p className="text-xs mt-0.5">Alasan: {certificate.revoked_reason}</p>
                )}
              </div>
            </div>
          )}

          {/* High-res live canvas preview with zoom */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 max-w-3xl mx-auto">
              <span className="text-[11px] font-bold text-on-surface-variant">
                Pratinjau Sertifikat {zoom > 1 ? `(Zoom ${Math.round(zoom * 100)}%)` : ""}
              </span>
              <div className="inline-flex items-center rounded-xl border border-outline-variant/40 bg-background p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setZoom((z) => stepCertificateZoom(z, MODAL_ZOOM_STEPS, -1))}
                  disabled={zoom <= MODAL_ZOOM_STEPS[0]}
                  title="Perkecil"
                  className="p-1.5 rounded-lg text-on-surface-variant hover:text-primary disabled:opacity-35 cursor-pointer disabled:cursor-default"
                >
                  <FiZoomOut size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  title="Reset zoom ke 100%"
                  className="px-2 py-0.5 font-mono text-on-surface hover:text-primary cursor-pointer"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => stepCertificateZoom(z, MODAL_ZOOM_STEPS, 1))}
                  disabled={zoom >= MODAL_ZOOM_STEPS[MODAL_ZOOM_STEPS.length - 1]}
                  title="Perbesar"
                  className="p-1.5 rounded-lg text-on-surface-variant hover:text-primary disabled:opacity-35 cursor-pointer disabled:cursor-default"
                >
                  <FiZoomIn size={13} />
                </button>
              </div>
            </div>

            <div className={zoom > 1 ? "max-w-3xl mx-auto overflow-auto max-h-[58dvh] rounded-2xl border border-outline-variant/25" : "max-w-3xl mx-auto"}>
              <div style={zoom > 1 ? { width: `${zoom * 100}%`, minWidth: "100%" } : undefined}>
                <CertificateCanvasPreview
                  data={renderData}
                  scale={Math.min(1, Number((0.75 * zoom).toFixed(2)))}
                />
              </div>
            </div>
          </div>

          {/* Info Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 text-xs">
            <div className="col-span-2 sm:col-span-1 p-2.5 sm:p-3 rounded-xl sm:rounded-2xl bg-surface-variant/20 border border-outline-variant/25 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant block">
                Nama Penerima
              </span>
              <span className="font-bold text-on-surface whitespace-pre-line break-words mt-0.5 block">
                {certificate.recipient_name}
              </span>
            </div>
            <div className="col-span-2 sm:col-span-1 p-2.5 sm:p-3 rounded-xl sm:rounded-2xl bg-surface-variant/20 border border-outline-variant/25 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant block">
                Nomor Sertifikat
              </span>
              <span className="font-bold text-on-surface break-all mt-0.5 block">
                {certificate.certificate_number}
              </span>
            </div>
            <div className="p-2.5 sm:p-3 rounded-xl sm:rounded-2xl bg-surface-variant/20 border border-outline-variant/25 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant block">
                Peran / Predikat
              </span>
              <span className="font-bold text-primary break-words mt-0.5 block">
                {certificate.role_title}
              </span>
            </div>
            <div className="p-2.5 sm:p-3 rounded-xl sm:rounded-2xl bg-surface-variant/20 border border-outline-variant/25 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant block">
                Tanggal Terbit
              </span>
              <span className="font-bold text-on-surface mt-0.5 block">
                {renderData.issued_date_label || "-"}
              </span>
            </div>
          </div>

          {/* Verify, Share & LinkedIn Strip (Inside Scrollable Body) */}
          <div className="rounded-xl sm:rounded-2xl bg-surface-variant/15 border border-outline-variant/25 p-2.5 sm:p-3">
            {isDraft ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
                QR &amp; halaman verifikasi aktif setelah sertifikat dikirim ke pendaftar.
              </span>
            ) : (
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyVerifyLink}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-outline-variant/45 text-[11px] sm:text-xs font-bold text-on-surface hover:border-primary hover:text-primary transition-colors cursor-pointer"
                >
                  {copiedCode ? <FiCheck size={14} className="text-emerald-600 shrink-0" /> : <FiCopy size={14} className="shrink-0" />}
                  <span className="truncate">{copiedCode ? "Link Disalin" : "Salin Link QR"}</span>
                </button>
                <a
                  href={verifyPathWithSeal}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-outline-variant/45 text-[11px] sm:text-xs font-bold text-on-surface hover:border-primary hover:text-primary transition-colors"
                >
                  <FiExternalLink size={14} className="shrink-0" />
                  <span className="truncate">Halaman QR</span>
                </a>
                {!isRevoked && (
                  <>
                    <a
                      href={whatsappShareHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#25D366]/10 border border-[#25D366]/35 text-[11px] sm:text-xs font-bold text-[#128C7E] hover:bg-[#25D366]/20 transition-colors"
                    >
                      <SiWhatsapp size={14} className="shrink-0" />
                      <span className="truncate">WhatsApp</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleShareCertificate}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-surface border border-outline-variant/45 text-[11px] sm:text-xs font-bold text-on-surface hover:border-primary hover:text-primary transition-colors cursor-pointer"
                    >
                      {sharedCopied ? (
                        <FiCheck size={14} className="text-emerald-600 shrink-0" />
                      ) : (
                        <FiShare2 size={14} className="shrink-0" />
                      )}
                      <span className="truncate">{sharedCopied ? "Pesan Disalin" : "Bagikan"}</span>
                    </button>
                    {showLinkedInAdd && (
                      <a
                        href={linkedInAddHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="col-span-2 sm:col-auto sm:ms-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-[11px] sm:text-xs font-bold shadow-xs transition-colors"
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="14"
                          height="14"
                          fill="currentColor"
                          aria-hidden="true"
                          className="shrink-0"
                        >
                          <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
                        </svg>
                        <span className="truncate">Pasang di LinkedIn</span>
                      </a>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Clean Single-Row Footer Actions (Download Primary CTAs) */}
        <div className="px-3.5 py-3 sm:px-6 sm:py-3.5 border-t border-outline-variant/25 bg-surface flex items-center justify-end gap-2 shrink-0">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
            {isRevoked ? (
              <span className="col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                <FiAlertTriangle size={14} className="shrink-0" />
                <span>Unduhan dinonaktifkan (Sertifikat Dicabut)</span>
              </span>
            ) : (
              <>
                {safeCustomFileHref && (
                  <a
                    href={safeCustomFileHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="col-span-2 sm:col-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors shadow-xs"
                  >
                    <FiDownload size={14} />
                    <span>File Upload Khusus</span>
                  </a>
                )}
                <button
                  type="button"
                  disabled={downloadingType !== null}
                  onClick={handleDownloadPng}
                  className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl bg-surface-variant/60 hover:bg-surface-variant text-on-surface border border-outline-variant/40 text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <FiImage size={14} className="shrink-0" />
                  <span>{downloadingType === "png" ? "PNG..." : "Download PNG"}</span>
                </button>
                <button
                  type="button"
                  disabled={downloadingType !== null}
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <FiFileText size={14} className="shrink-0" />
                  <span>{downloadingType === "pdf" ? "PDF..." : "Download PDF"}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
