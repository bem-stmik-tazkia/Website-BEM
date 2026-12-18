"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import jsQR from "jsqr";
import {
  FiAlertCircle,
  FiCamera,
  FiImage,
  FiRefreshCw,
  FiShield,
  FiX,
} from "react-icons/fi";
import {
  parseScannedCertificateQrPayload,
  type ParsedScannedCertificatePayload,
} from "@/lib/certificate-utils";

interface CertificateQrScannerDialogProps {
  isOpen: boolean;
  isRtl?: boolean;
  onClose: () => void;
  onDetected: (payload: ParsedScannedCertificatePayload) => void;
}

export default function CertificateQrScannerDialog({
  isOpen,
  isRtl = false,
  onClose,
  onDetected,
}: CertificateQrScannerDialogProps) {
  const t = useTranslations("CertificateVerify");

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraState, setCameraState] = useState<"starting" | "active" | "error">("starting");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const backdropPointerDownRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastInvalidRawRef = useRef<string>("");

  const stopCameraTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    stopCameraTracks();
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    onClose();
  }, [onClose, stopCameraTracks]);

  // Sync top-layer native <dialog>
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.setAttribute("closedby", "any");
    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  // Manage camera stream lifecycle + periodic QR frame decoding
  useEffect(() => {
    if (!isOpen) {
      stopCameraTracks();
      return;
    }

    let cancelled = false;
    let scanTimerId: number | null = null;

    const startStream = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        if (!cancelled) {
          setCameraState("error");
          setStatusMessage(t("scannerPermissionDenied"));
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        stopCameraTracks();
        streamRef.current = stream;

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }

        if (!cancelled) {
          setCameraState("active");
          setStatusMessage(null);
        }

        scanTimerId = window.setInterval(() => {
          if (cancelled) return;
          const activeVideo = videoRef.current;
          const canvas = canvasRef.current;
          if (
            !activeVideo ||
            !canvas ||
            activeVideo.readyState < 2 ||
            activeVideo.videoWidth === 0 ||
            activeVideo.videoHeight === 0
          ) {
            return;
          }

          const maxDim = 640;
          const scale = Math.min(
            1,
            maxDim / Math.max(activeVideo.videoWidth, activeVideo.videoHeight)
          );
          const targetW = Math.max(1, Math.round(activeVideo.videoWidth * scale));
          const targetH = Math.max(1, Math.round(activeVideo.videoHeight * scale));

          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;

          ctx.drawImage(activeVideo, 0, 0, targetW, targetH);
          const imgData = ctx.getImageData(0, 0, targetW, targetH);
          const decoded = jsQR(imgData.data, targetW, targetH, {
            inversionAttempts: "attemptBoth",
          });

          if (decoded?.data) {
            const parsed = parseScannedCertificateQrPayload(decoded.data);
            if (parsed) {
              cancelled = true;
              if (scanTimerId !== null) window.clearInterval(scanTimerId);
              stopCameraTracks();
              onDetected(parsed);
            } else if (lastInvalidRawRef.current !== decoded.data) {
              lastInvalidRawRef.current = decoded.data;
              setStatusMessage(t("scannerInvalidQr"));
            }
          }
        }, 200);
      } catch {
        if (!cancelled) {
          setCameraState("error");
          setStatusMessage(t("scannerPermissionDenied"));
        }
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      if (scanTimerId !== null) {
        window.clearInterval(scanTimerId);
      }
      stopCameraTracks();
    };
  }, [isOpen, facingMode, retryTick, onDetected, stopCameraTracks, t]);

  const handleFlipCamera = () => {
    lastInvalidRawRef.current = "";
    setStatusMessage(null);
    setCameraState("starting");
    setFacingMode((prev) => (prev === "environment" ? "user" : "environment"));
  };

  const handleRetryCamera = () => {
    lastInvalidRawRef.current = "";
    setStatusMessage(null);
    setCameraState("starting");
    setRetryTick((prev) => prev + 1);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      try {
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = canvasRef.current || document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          setStatusMessage(t("scannerImageNoQr"));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const decoded = jsQR(imgData.data, w, h, {
          inversionAttempts: "attemptBoth",
        });
        if (!decoded?.data) {
          setStatusMessage(t("scannerImageNoQr"));
          return;
        }
        const parsed = parseScannedCertificateQrPayload(decoded.data);
        if (!parsed) {
          setStatusMessage(t("scannerInvalidQr"));
          return;
        }
        stopCameraTracks();
        onDetected(parsed);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setStatusMessage(t("scannerImageNoQr"));
    };
    img.src = objectUrl;
  };

  return (
    <dialog
      ref={dialogRef}
      dir={isRtl ? "rtl" : "ltr"}
      aria-labelledby="qr-scanner-dialog-title"
      onClose={handleClose}
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === dialogRef.current;
      }}
      onPointerUp={(e) => {
        if (backdropPointerDownRef.current && e.target === dialogRef.current) {
          handleClose();
        }
        backdropPointerDownRef.current = false;
      }}
      className="m-auto w-[calc(100vw-1.5rem)] max-w-[460px] max-h-[90dvh] rounded-2xl sm:rounded-3xl border border-outline-variant/40 bg-surface p-0 text-on-surface shadow-2xl backdrop:bg-slate-950/70 backdrop:backdrop-blur-xs open:flex open:flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3.5 sm:px-5 sm:py-4 border-b border-outline-variant/25 bg-surface flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <FiCamera size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="qr-scanner-dialog-title"
              className="font-heading text-sm sm:text-base font-extrabold text-on-surface leading-snug truncate"
            >
              {t("scannerTitle")}
            </h2>
            <p className="text-[11px] text-on-surface-variant leading-snug line-clamp-1">
              {t("scannerSubtitle")}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleClose}
          aria-label={t("closePreviewBtn")}
          className="w-9 h-9 rounded-xl bg-surface-variant/40 hover:bg-surface-variant text-on-surface-variant hover:text-on-surface transition-colors cursor-pointer flex items-center justify-center shrink-0"
        >
          <FiX size={16} />
        </button>
      </div>

      {/* Camera Viewport + Upload Fallback */}
      <div className="dialog-scroll p-4 sm:p-5 overflow-y-auto space-y-3.5 bg-surface-variant/15">
        <div className="relative w-full aspect-square sm:aspect-[4/3] rounded-2xl bg-slate-950 overflow-hidden border border-outline-variant/30 flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${
              cameraState === "active" ? "opacity-100" : "opacity-0"
            }`}
          />
          <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

          {cameraState === "active" && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6">
              <div className="relative w-48 h-48 sm:w-56 sm:h-56 rounded-2xl border-2 border-emerald-400/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.42)]">
                <span className="absolute inset-x-3 top-1/2 h-0.5 bg-emerald-400 shadow-[0_0_10px_#34d399] animate-pulse" />
              </div>
              <span className="mt-4 px-3 py-1 rounded-full bg-slate-950/75 text-white text-[11px] font-semibold backdrop-blur-xs text-center">
                {t("scannerFrameHint")}
              </span>
            </div>
          )}

          {cameraState === "starting" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-white/80 gap-2 p-6 text-center">
              <FiCamera size={28} className="animate-pulse text-emerald-400" />
              <span className="text-xs font-semibold">{t("scannerFrameHint")}</span>
            </div>
          )}

          {cameraState === "error" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-5 bg-slate-900/95 text-white space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-300 flex items-center justify-center">
                <FiShield size={24} />
              </div>
              <p className="text-xs text-slate-200 leading-relaxed max-w-xs">
                {statusMessage || t("scannerPermissionDenied")}
              </p>
              <button
                type="button"
                onClick={handleRetryCamera}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <FiRefreshCw size={13} />
                <span>{t("scannerSwitchCamera")}</span>
              </button>
            </div>
          )}
        </div>

        {statusMessage && cameraState !== "error" && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900">
            <FiAlertCircle size={15} className="shrink-0 mt-0.5 text-amber-600" />
            <p className="leading-snug">{statusMessage}</p>
          </div>
        )}

        {/* Quick Actions: Flip Camera & Upload QR Screenshot */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleFlipCamera}
            disabled={cameraState === "error"}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-surface border border-outline-variant/40 text-xs font-bold text-on-surface hover:border-primary/50 hover:text-primary disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed transition-colors"
          >
            <FiRefreshCw size={13} />
            <span>{t("scannerSwitchCamera")}</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-primary/10 border border-primary/25 text-xs font-bold text-primary hover:bg-primary/15 cursor-pointer transition-colors"
          >
            <FiImage size={13} />
            <span>{t("scannerUploadImage")}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleImageUpload}
            className="hidden"
          />
        </div>
      </div>
    </dialog>
  );
}
