"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  FiEyeOff,
  FiMaximize2,
  FiMove,
  FiPlus,
  FiRotateCcw,
  FiSave,
  FiTrash2,
  FiUpload,
  FiX,
  FiZoomIn,
  FiZoomOut,
} from "react-icons/fi";
import {
  CERTIFICATE_RECIPIENT_SLOT_IDS,
  type CertificateDesignPreset,
  type CertificateDraggableBlockId,
  type CertificateFontFamily,
  type CertificateLanguage,
  type CertificateLayoutConfig,
  type CertificateQrPosition,
  type CertificateRenderData,
  type CertificateSigner,
  type CertificateSignerMode,
  type CertificateTemplate,
} from "@/types/certificate";
import {
  CERTIFICATE_DESIGN_PRESETS,
  CERTIFICATE_FONT_OPTIONS,
  DEFAULT_CERTIFICATE_SIGNERS,
  formatCertificateNumber,
  formatIndonesianLongDate,
  getRecipientSlotBlockId,
  isRecipientSlotBlockId,
  splitRecipientTeamLines,
  stepCertificateZoom,
} from "@/lib/certificate-utils";
import { saveCertificateTemplate, type CertificateAgendaOption } from "@/app/(internal)/admin/sertifikat/actions";
import { useToast } from "@/components/ui/Toast";
import CertificateCanvasPreview from "./CertificateCanvasPreview";
import type { CertificateCanvasBlockBox } from "@/lib/certificate-canvas";

const MONTH_PAIRS: Array<[string, string]> = [
  ["Januari", "January"],
  ["Februari", "February"],
  ["Maret", "March"],
  ["April", "April"],
  ["Mei", "May"],
  ["Juni", "June"],
  ["Juli", "July"],
  ["Agustus", "August"],
  ["September", "September"],
  ["Oktober", "October"],
  ["November", "November"],
  ["Desember", "December"],
];

function translateDateMonthNames(raw: string, targetLang: CertificateLanguage): string {
  if (!raw.trim()) return raw;
  let out = raw;
  for (const [idMonth, enMonth] of MONTH_PAIRS) {
    if (targetLang === "en") {
      out = out.replace(new RegExp(`\\b${idMonth}\\b`, "gi"), enMonth);
    } else {
      out = out.replace(new RegExp(`\\b${enMonth}\\b`, "gi"), idMonth);
    }
  }
  return out;
}

const DEFAULT_ID_PARAGRAPH =
  "Atas partisipasi aktif dan kontribusinya dalam kegiatan {ACARA} yang diselenggarakan pada {TANGGAL} bertempat di {LOKASI}.";
const DEFAULT_EN_PARAGRAPH =
  "In recognition of their valuable participation and contribution to {ACARA} held on {TANGGAL} at {LOKASI}.";
const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5] as const;

export interface CertificateStudioRecipientSample {
  id: string;
  label: string;
  recipient_name: string;
  role_title: string;
  is_selected?: boolean;
}

export default function CertificateDesignStudio({
  template,
  agendas,
  recipientSamples,
  onDirtyChange,
  onSaved,
}: {
  template: CertificateTemplate;
  agendas: CertificateAgendaOption[];
  recipientSamples?: CertificateStudioRecipientSample[];
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (updated: CertificateTemplate) => void;
}) {
  const { success, error: showError } = useToast();

  const [agendaId, setAgendaId] = useState(template.agenda_id || "");
  const [title, setTitle] = useState(template.title || "");
  const [subtitle, setSubtitle] = useState(template.subtitle || "SERTIFIKAT PENGHARGAAN");
  const [description, setDescription] = useState(template.description || "");
  const [eventDateLabel, setEventDateLabel] = useState(template.event_date_label || "");
  const [location, setLocation] = useState(template.location || "");
  const [numberPrefix, setNumberPrefix] = useState(template.number_prefix || "SERT/BEM-TAZKIA");
  const [designPreset, setDesignPreset] = useState<CertificateDesignPreset>(
    template.design_preset || "classic-navy"
  );
  const [backgroundImageUrl, setBackgroundImageUrl] = useState(
    template.background_image_url || ""
  );
  const [layoutConfig, setLayoutConfig] = useState<CertificateLayoutConfig>(
    template.layout_config || {}
  );
  const [signers, setSigners] = useState<CertificateSigner[]>(
    template.signers && template.signers.length > 0
      ? template.signers.map((s) => ({
          ...s,
          signature_mode: s.signature_mode || (s.signature_url ? "image" : "qr-tte"),
        }))
      : DEFAULT_CERTIFICATE_SIGNERS
  );
  const [issuedCity, setIssuedCity] = useState(template.issued_city || "Bogor");
  const [issuedDateLabel, setIssuedDateLabel] = useState(
    template.issued_date_label || formatIndonesianLongDate(new Date())
  );
  const [requireFeedback, setRequireFeedback] = useState<boolean>(
    template.require_feedback !== false
  );
  const [prevPropRequireFeedback, setPrevPropRequireFeedback] = useState(
    template.require_feedback
  );
  if (template.require_feedback !== prevPropRequireFeedback) {
    setPrevPropRequireFeedback(template.require_feedback);
    setRequireFeedback(template.require_feedback !== false);
  }

  const defaultSample = recipientSamples?.[0];
  const [sampleName, setSampleName] = useState(
    () => defaultSample?.recipient_name || "Nama Mahasiswa Contoh"
  );
  const [sampleRole, setSampleRole] = useState(
    () => defaultSample?.role_title || "Panitia — Divisi Acara"
  );
  const [selectedSampleId, setSelectedSampleId] = useState<string>(
    () => defaultSample?.id || ""
  );
  const [hasEditedSample, setHasEditedSample] = useState(false);
  const currentDefaultSampleKey = defaultSample
    ? `${defaultSample.id}::${defaultSample.recipient_name}::${defaultSample.role_title}`
    : "";
  const [prevDefaultSampleKey, setPrevDefaultSampleKey] = useState(currentDefaultSampleKey);
  const [prevDefaultSampleId, setPrevDefaultSampleId] = useState(defaultSample?.id || "");
  if (currentDefaultSampleKey !== prevDefaultSampleKey) {
    setPrevDefaultSampleKey(currentDefaultSampleKey);
    const shouldFollowDefault =
      !hasEditedSample &&
      defaultSample &&
      (!selectedSampleId || selectedSampleId === prevDefaultSampleId);
    setPrevDefaultSampleId(defaultSample?.id || "");
    if (shouldFollowDefault) {
      setSampleName(defaultSample.recipient_name);
      setSampleRole(defaultSample.role_title);
      setSelectedSampleId(defaultSample.id);
    }
  }
  const [uploadingBg, setUploadingBg] = useState(false);
  const [uploadingSignerIdx, setUploadingSignerIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedBlockId, setSelectedBlockId] =
    useState<CertificateDraggableBlockId | null>(null);
  const [layoutBoxes, setLayoutBoxes] = useState<CertificateCanvasBlockBox[]>([]);
  const [showCustomLabels, setShowCustomLabels] = useState(false);
  const [previewZoom, setPreviewZoom] = useState<number>(1);
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [modalZoom, setModalZoom] = useState<number>(1);

  useEffect(() => {
    if (!isFullscreenPreview) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreenPreview(false);
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isFullscreenPreview]);

  const STATIC_BLOCK_LABELS: Record<string, string> = {
    header: "Header & Judul",
    number: "Nomor Sertifikat",
    intro: "Pengantar Penerima",
    recipient: "Nama Penerima",
    role: "Peran / Predikat",
    activity: "Info Acara & Keterangan",
    qr: "QR Verifikasi",
    signers: "Tanggal & TTD",
  };

  const getBlockLabel = (id: CertificateDraggableBlockId): string => {
    const matched = layoutBoxes.find((b) => b.id === id);
    if (matched?.label) return matched.label;
    if (STATIC_BLOCK_LABELS[id]) return STATIC_BLOCK_LABELS[id];
    if (id.startsWith("recipient_")) {
      const idx = Number.parseInt(id.replace("recipient_", ""), 10);
      return Number.isFinite(idx) ? `Nama ${idx + 1}` : "Nama Penerima";
    }
    return id;
  };

  const activeTeamSplit = useMemo(
    () =>
      splitRecipientTeamLines(sampleName, {
        treatFirstLineAsTeam: Boolean(layoutConfig.treatFirstLineAsTeam),
        maxLines: CERTIFICATE_RECIPIENT_SLOT_IDS.length,
      }),
    [sampleName, layoutConfig.treatFirstLineAsTeam]
  );

  const activeNameLines = activeTeamSplit.allLines;
  const activeHasTeamHeader = Boolean(activeTeamSplit.teamHeaderLine);

  const activeRecipientSlotIds = useMemo(
    () =>
      Array.from({ length: Math.max(1, activeNameLines.length) }, (_, idx) =>
        getRecipientSlotBlockId(idx)
      ),
    [activeNameLines.length]
  );

  const activeMemberScaleValue = useMemo(() => {
    const raw = activeHasTeamHeader
      ? layoutConfig.positions?.recipient_1?.scale ??
        layoutConfig.positions?.recipient?.scale ??
        1
      : layoutConfig.positions?.recipient?.scale ?? 1;
    return Number(raw) || 1;
  }, [activeHasTeamHeader, layoutConfig.positions]);

  const activeTeamScaleValue = Number(layoutConfig.teamHeaderScale ?? 1) || 1;

  const selectedBox = useMemo(
    () => layoutBoxes.find((b) => b.id === selectedBlockId) || null,
    [layoutBoxes, selectedBlockId]
  );

  const handleBlockMove = (
    id: CertificateDraggableBlockId,
    x: number,
    y: number
  ) => {
    setLayoutConfig((prev) => {
      const nextPos = { ...(prev.positions || {}) };
      if (isRecipientSlotBlockId(id) && activeRecipientSlotIds.length > 1) {
        for (const slotId of activeRecipientSlotIds) {
          if (slotId === id) continue;
          const existing = nextPos[slotId];
          if (existing?.x === undefined || existing?.y === undefined) {
            const box = layoutBoxes.find((b) => b.id === slotId);
            if (box) {
              nextPos[slotId] = {
                ...(existing || {}),
                x: Math.round(box.anchorX),
                y: Math.round(box.anchorY),
              };
            }
          }
        }
      }
      nextPos[id] = {
        ...(nextPos[id] || {}),
        x,
        y,
      };
      return {
        ...prev,
        positions: nextPos,
      };
    });
  };

  const handleBlockResizeWidth = (
    id: CertificateDraggableBlockId,
    widthVal: number
  ) => {
    setLayoutConfig((prev) => ({
      ...prev,
      positions: {
        ...(prev.positions || {}),
        [id]: {
          ...(prev.positions?.[id] || {}),
          width: widthVal,
        },
      },
    }));
  };

  const handleBlockScale = (id: CertificateDraggableBlockId, scaleVal: number) => {
    setLayoutConfig((prev) => ({
      ...prev,
      positions: {
        ...(prev.positions || {}),
        [id]: {
          ...(prev.positions?.[id] || {}),
          scale: scaleVal,
        },
      },
    }));
  };

  const handleTeamHeaderScale = (scaleVal: number) => {
    const clamped = Math.max(0.5, Math.min(1.8, Number(scaleVal.toFixed(2))));
    setLayoutConfig((prev) => ({
      ...prev,
      teamHeaderScale: clamped,
    }));
  };

  const handleSelectedBlockScale = (scaleVal: number) => {
    if (!selectedBlockId) return;
    if (selectedBlockId === "recipient" && activeHasTeamHeader) {
      handleTeamHeaderScale(scaleVal);
      return;
    }
    handleBlockScale(selectedBlockId, scaleVal);
  };

  const handleResetBlockPosition = (id: CertificateDraggableBlockId) => {
    setLayoutConfig((prev) => {
      if (!prev.positions) return prev;
      const nextPos = { ...prev.positions };
      delete nextPos[id];
      return {
        ...prev,
        positions: Object.keys(nextPos).length > 0 ? nextPos : undefined,
      };
    });
  };

  const handleResetAllPositions = () => {
    setLayoutConfig((prev) => ({
      ...prev,
      contentOffsetX: 0,
      contentOffsetY: 0,
      positions: undefined,
    }));
    setSelectedBlockId(null);
  };

  const handleAllRecipientNamesScale = (scaleVal: number) => {
    setLayoutConfig((prev) => {
      const nextPos = { ...(prev.positions || {}) };
      for (const slotId of CERTIFICATE_RECIPIENT_SLOT_IDS) {
        nextPos[slotId] = {
          ...(nextPos[slotId] || {}),
          scale: scaleVal,
        };
      }
      return {
        ...prev,
        positions: nextPos,
      };
    });
  };

  const handleArrangeSplitNamesSideBySide = () => {
    if (activeNameLines.length < 2) return;
    const { teamHeaderLine, memberLines } = splitRecipientTeamLines(
      activeNameLines.join("\n"),
      {
        treatFirstLineAsTeam: Boolean(layoutConfig.treatFirstLineAsTeam),
        maxLines: CERTIFICATE_RECIPIENT_SLOT_IDS.length,
      }
    );
    const hasTeamHeader = Boolean(teamHeaderLine);
    const introBox = layoutBoxes.find((b) => b.id === "intro");
    const firstRecBox = layoutBoxes.find((b) => b.id === "recipient");
    const baseAnchorX = Math.max(
      620,
      Math.min(1860, firstRecBox?.anchorX ?? 1240 + (layoutConfig.contentOffsetX || 0))
    );
    const baseAnchorY =
      firstRecBox?.anchorY ?? (introBox ? introBox.anchorY + 74 : 610);
    const memberCount = memberLines.length;
    const cols = memberCount <= 1 ? 1 : memberCount <= 8 ? 2 : 3;
    const maxSafeHalfW = Math.min(baseAnchorX - 110, 2370 - baseAnchorX);
    const maxSpanW = Math.min(1560, Math.max(580, maxSafeHalfW * 2 - 180));
    const colGap =
      cols === 1
        ? 0
        : cols === 2
          ? Math.min(680, Math.round(maxSpanW * 0.6))
          : Math.min(500, Math.round(maxSpanW / 2));
    const slotW =
      cols === 1
        ? Math.min(1200, Math.round(maxSpanW))
        : cols === 2
          ? Math.min(640, Math.max(380, colGap - 36))
          : Math.min(470, Math.max(300, colGap - 28));
    const rowGap = Math.round(98 * Math.max(0.85, Math.min(1.6, activeMemberScaleValue)));

    setLayoutConfig((prev) => {
      const nextPos = { ...(prev.positions || {}) };
      for (let i = activeNameLines.length; i < CERTIFICATE_RECIPIENT_SLOT_IDS.length; i++) {
        const staleId = getRecipientSlotBlockId(i);
        if (nextPos[staleId]?.x !== undefined || nextPos[staleId]?.y !== undefined) {
          const restScale = nextPos[staleId]?.scale;
          if (restScale !== undefined) {
            nextPos[staleId] = { scale: restScale };
          } else {
            delete nextPos[staleId];
          }
        }
      }
      if (hasTeamHeader) {
        nextPos.recipient = {
          ...(nextPos.recipient || {}),
          x: Math.round(baseAnchorX),
          y: Math.max(180, Math.round(baseAnchorY - 26)),
          width: Math.min(1200, Math.round(maxSpanW)),
        };
      }
      const memberStartY = hasTeamHeader
        ? baseAnchorY + Math.round(56 * Math.max(0.85, activeTeamScaleValue)) + 16
        : baseAnchorY;
      for (let i = 0; i < activeNameLines.length; i++) {
        if (hasTeamHeader && i === 0) continue;
        const slotId = getRecipientSlotBlockId(i);
        const memberIdx = hasTeamHeader ? i - 1 : i;
        const row = Math.floor(memberIdx / cols);
        const rowLen = Math.min(cols, memberCount - row * cols);
        const col = memberIdx % cols;
        const rowSpan = (rowLen - 1) * colGap;
        const targetX = Math.max(
          200,
          Math.min(2280, Math.round(baseAnchorX - rowSpan / 2 + col * colGap))
        );
        const targetY = Math.round(memberStartY + row * rowGap);
        nextPos[slotId] = {
          ...(nextPos[slotId] || {}),
          x: targetX,
          y: targetY,
          width: slotW,
        };
      }
      return { ...prev, positions: nextPos };
    });
  };

  const hasPinnedRecipientCoords = useMemo(
    () =>
      CERTIFICATE_RECIPIENT_SLOT_IDS.some(
        (slotId) =>
          layoutConfig.positions?.[slotId]?.x !== undefined ||
          layoutConfig.positions?.[slotId]?.y !== undefined ||
          layoutConfig.positions?.[slotId]?.width !== undefined
      ),
    [layoutConfig.positions]
  );

  const handleResetRecipientCoordsKeepScale = () => {
    setLayoutConfig((prev) => {
      if (!prev.positions) return prev;
      const nextPos = { ...prev.positions };
      for (const slotId of CERTIFICATE_RECIPIENT_SLOT_IDS) {
        const cur = nextPos[slotId];
        if (!cur) continue;
        if (cur.scale !== undefined) {
          nextPos[slotId] = { scale: cur.scale };
        } else {
          delete nextPos[slotId];
        }
      }
      return {
        ...prev,
        positions: Object.keys(nextPos).length > 0 ? nextPos : undefined,
      };
    });
    if (isRecipientSlotBlockId(selectedBlockId)) {
      setSelectedBlockId(null);
    }
  };

  const handleResetAllRecipientPositions = () => {
    setLayoutConfig((prev) => {
      const nextPos = prev.positions ? { ...prev.positions } : undefined;
      if (nextPos) {
        for (const slotId of CERTIFICATE_RECIPIENT_SLOT_IDS) {
          delete nextPos[slotId];
        }
      }
      return {
        ...prev,
        teamHeaderScale: undefined,
        positions: nextPos && Object.keys(nextPos).length > 0 ? nextPos : undefined,
      };
    });
    if (isRecipientSlotBlockId(selectedBlockId)) {
      setSelectedBlockId(null);
    }
  };

  const handleHideBlock = (id: CertificateDraggableBlockId) => {
    if (isRecipientSlotBlockId(id)) return;
    setLayoutConfig((prev) => {
      const next = { ...prev };
      if (id === "header") {
        next.showHeader = false;
        next.showLogo = false;
      } else if (id === "number") {
        next.showNumber = false;
      } else if (id === "intro") {
        next.showIntro = false;
      } else if (id === "role") {
        next.showRole = false;
      } else if (id === "activity") {
        next.showActivityInfo = false;
      } else if (id === "qr") {
        next.showQr = false;
      } else if (id === "signers") {
        next.showSigners = false;
      }
      return next;
    });
    setSelectedBlockId(null);
  };

  const applyFullCertificateLanguage = (lang: CertificateLanguage) => {
    if (lang === "en") {
      if (!subtitle.trim() || subtitle.trim().toUpperCase() === "SERTIFIKAT PENGHARGAAN") {
        setSubtitle("CERTIFICATE OF APPRECIATION");
      }
      setEventDateLabel((prev) => translateDateMonthNames(prev, "en"));
      setIssuedDateLabel((prev) => translateDateMonthNames(prev, "en"));
      setDescription((prev) => {
        const trimmed = prev.trim();
        if (!trimmed || trimmed === DEFAULT_ID_PARAGRAPH) {
          return DEFAULT_EN_PARAGRAPH;
        }
        return prev;
      });
      setSigners((prev) =>
        prev.map((s) => {
          let nextName = s.name;
          let nextRole = s.role;
          if (nextName === "Ketua BEM STMIK Tazkia") nextName = "President of BEM STMIK Tazkia";
          if (nextName === "Ketua Pelaksana") nextName = "Event Chairperson";
          if (nextRole === "Ketua Badan Eksekutif Mahasiswa") {
            nextRole = "Student Executive Board";
          }
          if (nextRole === "Ketua Panitia Kegiatan") nextRole = "Head of Organizing Committee";
          return { ...s, name: nextName, role: nextRole };
        })
      );
      if (sampleName === "Nama Mahasiswa Contoh") setSampleName("Sample Student Name");
      if (sampleRole === "Panitia — Divisi Acara") setSampleRole("Committee — Event Division");

      setLayoutConfig((prev) => ({
        ...prev,
        certificateLanguage: "en",
        institutionLabel:
          prev.institutionLabel === undefined ||
          prev.institutionLabel === "BADAN EKSEKUTIF MAHASISWA • STMIK TAZKIA"
            ? "STUDENT EXECUTIVE BOARD • STMIK TAZKIA"
            : prev.institutionLabel,
        numberLabelPrefix:
          prev.numberLabelPrefix === undefined || prev.numberLabelPrefix === "Nomor:"
            ? "No:"
            : prev.numberLabelPrefix,
        recipientIntroText:
          prev.recipientIntroText === undefined ||
          prev.recipientIntroText === "Dengan bangga diberikan kepada:"
            ? "THIS CERTIFICATE IS PROUDLY PRESENTED TO:"
            : prev.recipientIntroText,
        roleIntroText:
          prev.roleIntroText === undefined ||
          prev.roleIntroText === "Atas partisipasi dan kontribusinya sebagai:"
            ? "In recognition of active participation and contribution as:"
            : prev.roleIntroText,
      }));
    } else {
      if (
        !subtitle.trim() ||
        subtitle.trim().toUpperCase() === "CERTIFICATE OF APPRECIATION"
      ) {
        setSubtitle("SERTIFIKAT PENGHARGAAN");
      }
      setEventDateLabel((prev) => translateDateMonthNames(prev, "id"));
      setIssuedDateLabel((prev) => translateDateMonthNames(prev, "id"));
      setDescription((prev) => {
        const trimmed = prev.trim();
        if (!trimmed || trimmed === DEFAULT_EN_PARAGRAPH) {
          return DEFAULT_ID_PARAGRAPH;
        }
        return prev;
      });
      setSigners((prev) =>
        prev.map((s) => {
          let nextName = s.name;
          let nextRole = s.role;
          if (nextName === "President of BEM STMIK Tazkia") nextName = "Ketua BEM STMIK Tazkia";
          if (nextName === "Event Chairperson") nextName = "Ketua Pelaksana";
          if (nextRole === "Student Executive Board") {
            nextRole = "Ketua Badan Eksekutif Mahasiswa";
          }
          if (nextRole === "Head of Organizing Committee") nextRole = "Ketua Panitia Kegiatan";
          return { ...s, name: nextName, role: nextRole };
        })
      );
      if (sampleName === "Sample Student Name") setSampleName("Nama Mahasiswa Contoh");
      if (sampleRole === "Committee — Event Division") setSampleRole("Panitia — Divisi Acara");

      setLayoutConfig((prev) => ({
        ...prev,
        certificateLanguage: "id",
        institutionLabel:
          prev.institutionLabel === undefined ||
          prev.institutionLabel === "STUDENT EXECUTIVE BOARD • STMIK TAZKIA"
            ? "BADAN EKSEKUTIF MAHASISWA • STMIK TAZKIA"
            : prev.institutionLabel,
        numberLabelPrefix:
          prev.numberLabelPrefix === undefined || prev.numberLabelPrefix === "No:"
            ? "Nomor:"
            : prev.numberLabelPrefix,
        recipientIntroText:
          prev.recipientIntroText === undefined ||
          prev.recipientIntroText === "THIS CERTIFICATE IS PROUDLY PRESENTED TO:"
            ? "Dengan bangga diberikan kepada:"
            : prev.recipientIntroText,
        roleIntroText:
          prev.roleIntroText === undefined ||
          prev.roleIntroText === "In recognition of active participation and contribution as:"
            ? "Atas partisipasi dan kontribusinya sebagai:"
            : prev.roleIntroText,
      }));
    }
  };

  const isParagraphOnlyActive =
    layoutConfig.showActivityInfo !== false &&
    layoutConfig.showActivityTitle === false &&
    layoutConfig.showActivityMeta === false;

  const toggleParagraphOnlyMode = () => {
    setLayoutConfig((prev) => {
      const currentlyParagraphOnly =
        prev.showActivityInfo !== false &&
        prev.showActivityTitle === false &&
        prev.showActivityMeta === false;
      if (currentlyParagraphOnly) {
        return {
          ...prev,
          showActivityInfo: true,
          showActivityTitle: true,
          showActivityMeta: true,
        };
      }
      return {
        ...prev,
        showActivityInfo: true,
        showActivityTitle: false,
        showActivityMeta: false,
      };
    });
  };

  const handleSelectPreset = (presetId: CertificateDesignPreset) => {
    setDesignPreset(presetId);
    if (presetId === "custom-bg") {
      setLayoutConfig((prev) => ({
        ...prev,
        showLogo: false,
        showBorder: false,
      }));
    } else {
      setLayoutConfig((prev) => ({
        ...prev,
        showLogo: true,
        showBorder: true,
        contentOffsetX: 0,
        positions: undefined,
      }));
    }
  };

  const applyCustomBgQuickLayout = (
    mode: "standard" | "sidebar-left" | "dynamic-only"
  ) => {
    if (mode === "standard") {
      setLayoutConfig((prev) => ({
        ...prev,
        showLogo: false,
        showBorder: false,
        showQr: true,
        showHeader: true,
        showNumber: true,
        showIntro: true,
        showRole: true,
        showActivityInfo: true,
        showActivityTitle: true,
        showSigners: true,
        qrPosition: "bottom-left",
        contentOffsetX: 0,
        contentOffsetY: 0,
        positions: undefined,
      }));
    } else if (mode === "sidebar-left") {
      setLayoutConfig((prev) => ({
        ...prev,
        showLogo: false,
        showBorder: false,
        showQr: true,
        showHeader: true,
        showNumber: true,
        showIntro: true,
        showRole: true,
        showActivityInfo: true,
        showActivityTitle: true,
        showSigners: true,
        qrPosition: "bottom-right",
        contentOffsetX: 340,
        contentOffsetY: 0,
        positions: undefined,
      }));
    } else {
      setLayoutConfig((prev) => ({
        ...prev,
        showLogo: false,
        showBorder: false,
        showQr: true,
        showHeader: false,
        showNumber: true,
        showIntro: false,
        showRole: true,
        showActivityInfo: false,
        showSigners: false,
        qrPosition: "bottom-right",
        contentOffsetY: 0,
        positions: undefined,
      }));
    }
  };

  const previewData = useMemo<CertificateRenderData>(
    () => ({
      certificate_code: "TZK-2026-SAMPLE88",
      certificate_number: formatCertificateNumber({ prefix: numberPrefix, sequence: 1 }),
      recipient_name: sampleName || "Nama Penerima",
      role_title: sampleRole || "Peserta",
      activity_title: title || "Kegiatan BEM STMIK Tazkia",
      activity_date_label: eventDateLabel || null,
      issued_date_label: issuedDateLabel || formatIndonesianLongDate(new Date()),
      subtitle: subtitle || "SERTIFIKAT PENGHARGAAN",
      description: description || null,
      location: location || null,
      design_preset: designPreset,
      background_image_url: backgroundImageUrl || null,
      layout_config: layoutConfig,
      signers,
      issued_city: issuedCity || "Bogor",
      digital_seal: "A1B2-C3D4-E5F6-7890",
      verifyUrl:
        typeof window !== "undefined"
          ? `${window.location.origin}/sertifikat/TZK-2026-SAMPLE88?sig=A1B2-C3D4-E5F6-7890`
          : "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-SAMPLE88?sig=A1B2-C3D4-E5F6-7890",
    }),
    [
      numberPrefix,
      sampleName,
      sampleRole,
      title,
      eventDateLabel,
      issuedDateLabel,
      subtitle,
      description,
      location,
      designPreset,
      backgroundImageUrl,
      layoutConfig,
      signers,
      issuedCity,
    ]
  );

  const uploadCertificateAsset = async (
    file: File,
    kind: "background" | "signature"
  ): Promise<string | null> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", kind);
    const res = await fetch("/api/admin/certificates/upload", {
      method: "POST",
      body: fd,
    });
    const json = await res.json();
    if (!res.ok || !json.publicUrl) {
      throw new Error(json.error || "Gagal mengunggah gambar.");
    }
    return json.publicUrl as string;
  };

  const handleUploadBg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingBg(true);
    try {
      const url = await uploadCertificateAsset(file, "background");
      if (url) {
        setBackgroundImageUrl(url);
        handleSelectPreset("custom-bg");
        success("Background template berhasil diunggah!");
      }
    } catch (err: any) {
      showError(err?.message || "Gagal mengunggah background.");
    } finally {
      setUploadingBg(false);
    }
  };

  const handleUploadSignerImage = async (
    idx: number,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingSignerIdx(idx);
    try {
      const url = await uploadCertificateAsset(file, "signature");
      if (url) {
        setSigners((prev) =>
          prev.map((s, i) =>
            i === idx ? { ...s, signature_url: url, signature_mode: "image" } : s
          )
        );
        success("Gambar tanda tangan berhasil diunggah!");
      }
    } catch (err: any) {
      showError(err?.message || "Gagal mengunggah tanda tangan.");
    } finally {
      setUploadingSignerIdx(null);
    }
  };

  const serializedCurrentDraft = useMemo(
    () =>
      JSON.stringify({
        agendaId: agendaId || null,
        title: title.trim(),
        subtitle: subtitle.trim(),
        description: description || null,
        eventDateLabel: eventDateLabel || null,
        location: location || null,
        numberPrefix,
        designPreset,
        backgroundImageUrl: backgroundImageUrl || null,
        layoutConfig,
        signers,
        issuedCity,
        issuedDateLabel: issuedDateLabel || null,
        requireFeedback,
      }),
    [
      agendaId,
      title,
      subtitle,
      description,
      eventDateLabel,
      location,
      numberPrefix,
      designPreset,
      backgroundImageUrl,
      layoutConfig,
      signers,
      issuedCity,
      issuedDateLabel,
      requireFeedback,
    ]
  );

  const [savedSnapshotJson, setSavedSnapshotJson] = useState(serializedCurrentDraft);
  const hasUnsavedChanges = serializedCurrentDraft !== savedSnapshotJson;

  useEffect(() => {
    onDirtyChange?.(hasUnsavedChanges);
  }, [hasUnsavedChanges, onDirtyChange]);

  useEffect(() => {
    if (!hasUnsavedChanges || typeof window === "undefined") return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  const saveDesignTemplate = async (): Promise<boolean> => {
    if (!title.trim()) {
      showError("Nama Acara di Sertifikat wajib diisi sebelum menyimpan desain.");
      return false;
    }
    setSaving(true);
    try {
      const res = await saveCertificateTemplate({
        id: template.id,
        agenda_id: agendaId || null,
        title,
        subtitle,
        description,
        event_date_label: eventDateLabel,
        location,
        number_prefix: numberPrefix,
        design_preset: designPreset,
        background_image_url: backgroundImageUrl || null,
        layout_config: layoutConfig,
        signers,
        issued_city: issuedCity,
        issued_date_label: issuedDateLabel,
        require_feedback: requireFeedback,
      });

      if (!res.ok) {
        showError(res.error || "Gagal menyimpan template sertifikat.");
        return false;
      }

      const persisted: CertificateTemplate = res.template || {
        ...template,
        agenda_id: agendaId || null,
        title,
        subtitle,
        description: description || null,
        event_date_label: eventDateLabel || null,
        location: location || null,
        number_prefix: numberPrefix,
        design_preset: designPreset,
        background_image_url: backgroundImageUrl || null,
        layout_config: layoutConfig,
        signers,
        issued_city: issuedCity,
        issued_date_label: issuedDateLabel || null,
        require_feedback: requireFeedback,
      };
      if (res.template?.layout_config) {
        setLayoutConfig(res.template.layout_config);
      }
      const nextSavedJson = JSON.stringify({
        agendaId: persisted.agenda_id || null,
        title: (persisted.title || "").trim(),
        subtitle: (persisted.subtitle || "").trim(),
        description: persisted.description || null,
        eventDateLabel: persisted.event_date_label || null,
        location: persisted.location || null,
        numberPrefix: persisted.number_prefix || "SERT/BEM-TAZKIA",
        designPreset: persisted.design_preset,
        backgroundImageUrl: persisted.background_image_url || null,
        layoutConfig: persisted.layout_config || {},
        signers: persisted.signers || signers,
        issuedCity: persisted.issued_city || "Bogor",
        issuedDateLabel: persisted.issued_date_label || null,
        requireFeedback: persisted.require_feedback !== false,
      });
      setSavedSnapshotJson(nextSavedJson);
      onSaved(persisted);
      success("Desain & pengaturan sertifikat berhasil disimpan dan disinkronkan!");
      return true;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveDesignTemplate();
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 items-start">
      {/* Left (Desktop) / Second (Mobile): Configuration Form */}
      <form
        onSubmit={handleSave}
        className="order-2 xl:order-1 xl:col-span-6 bg-surface border border-outline-variant/30 rounded-2xl p-4 sm:p-5 space-y-5 shadow-sm min-w-0"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/25 pb-2">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
              1. Informasi Acara &amp; Penomoran
            </h3>
            <div className="inline-flex items-center rounded-xl border border-outline-variant/40 bg-background p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => applyFullCertificateLanguage("id")}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  (layoutConfig.certificateLanguage || "id") === "id"
                    ? "bg-primary text-white shadow-2xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                🇮🇩 Semua Indonesia
              </button>
              <button
                type="button"
                onClick={() => applyFullCertificateLanguage("en")}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  layoutConfig.certificateLanguage === "en"
                    ? "bg-primary text-white shadow-2xs"
                    : "text-on-surface-variant hover:text-on-surface"
                }`}
              >
                🇬🇧 All English
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-on-surface">
              Hubungkan ke Agenda BEM
            </label>
            <select
              value={agendaId}
              onChange={(e) => setAgendaId(e.target.value)}
              className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-2 text-xs outline-none focus:border-primary"
            >
              <option value="">-- Acara Mandiri / Eksternal --</option>
              {agendas.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.title}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-xs font-bold text-on-surface">
                Nama Acara di Sertifikat <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-sm outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-on-surface">Judul Sertifikat</label>
              <input
                type="text"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-on-surface">Format Prefix Nomor</label>
              <input
                type="text"
                value={numberPrefix}
                onChange={(e) => setNumberPrefix(e.target.value)}
                placeholder="SERT/BEM-TAZKIA"
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs font-mono outline-none focus:border-primary"
              />
              <p className="text-[10px] text-on-surface-variant">
                Mendukung placeholder <code>{"{SEQ}"}</code>, <code>{"{ROMAN_MONTH}"}</code>, <code>{"{YEAR}"}</code>.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-on-surface">Tanggal Pelaksanaan</label>
              <input
                type="text"
                value={eventDateLabel}
                onChange={(e) => setEventDateLabel(e.target.value)}
                placeholder="Contoh: 26 November 2026"
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-on-surface">Lokasi</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Auditorium STMIK Tazkia"
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-on-surface">Kota Penetapan</label>
              <input
                type="text"
                value={issuedCity}
                onChange={(e) => setIssuedCity(e.target.value)}
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-on-surface">Tanggal Penetapan Default</label>
              <input
                type="text"
                value={issuedDateLabel}
                onChange={(e) => setIssuedDateLabel(e.target.value)}
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-on-surface">
                Paragraf / Keterangan Sertifikat (hingga 8 baris)
              </label>
              <button
                type="button"
                onClick={toggleParagraphOnlyMode}
                className={`px-2.5 py-1 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                  isParagraphOnlyActive
                    ? "bg-primary text-white border-primary"
                    : "bg-surface border-outline-variant/40 text-on-surface hover:border-primary"
                }`}
              >
                {isParagraphOnlyActive
                  ? "✓ Hanya Paragraf (Tanpa Judul & Tanggal)"
                  : "Buat Paragraf Saja"}
              </button>
            </div>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Contoh: Atas partisipasi aktif dalam {ACARA} yang diselenggarakan pada {TANGGAL} di {LOKASI}."
              className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2 text-xs outline-none focus:border-primary"
            />
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-on-surface-variant">
              <span>Sisipkan variabel otomatis:</span>
              {["{ACARA}", "{TANGGAL}", "{LOKASI}", "{PERAN}"].map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() =>
                    setDescription((prev) => (prev ? `${prev.trimEnd()} ${token}` : token))
                  }
                  className="px-1.5 py-0.5 rounded bg-surface-variant/40 hover:bg-primary/15 font-mono font-bold text-primary cursor-pointer"
                >
                  {token}
                </button>
              ))}
            </div>
          </div>

          {/* Kustomisasi Teks Pengantar & Label Sertifikat */}
          <div className="rounded-xl border border-outline-variant/30 bg-surface-variant/10 p-3 space-y-2.5">
            <button
              type="button"
              onClick={() => setShowCustomLabels((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-bold text-on-surface cursor-pointer"
            >
              <span>Ubah Teks Lembaga, Pengantar &amp; Bahasa Label</span>
              <span className="text-[11px] text-primary">
                {showCustomLabels ? "Tutup" : "Atur Teks"}
              </span>
            </button>
            {showCustomLabels && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-on-surface-variant">
                    Header Lembaga (Kosongkan jika tidak perlu)
                  </label>
                  <input
                    type="text"
                    value={
                      layoutConfig.institutionLabel !== undefined
                        ? layoutConfig.institutionLabel
                        : "BADAN EKSEKUTIF MAHASISWA • STMIK TAZKIA"
                    }
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        institutionLabel: e.target.value,
                      }))
                    }
                    className="w-full bg-background border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-on-surface-variant">
                    Awalan Nomor (mis. Nomor: / No.)
                  </label>
                  <input
                    type="text"
                    value={
                      layoutConfig.numberLabelPrefix !== undefined
                        ? layoutConfig.numberLabelPrefix
                        : "Nomor:"
                    }
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        numberLabelPrefix: e.target.value,
                      }))
                    }
                    className="w-full bg-background border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-on-surface-variant">
                    Teks Pengantar Penerima
                  </label>
                  <input
                    type="text"
                    value={
                      layoutConfig.recipientIntroText !== undefined
                        ? layoutConfig.recipientIntroText
                        : "Dengan bangga diberikan kepada:"
                    }
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        recipientIntroText: e.target.value,
                      }))
                    }
                    className="w-full bg-background border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-on-surface-variant">
                    Teks Pengantar Peran
                  </label>
                  <input
                    type="text"
                    value={
                      layoutConfig.roleIntroText !== undefined
                        ? layoutConfig.roleIntroText
                        : "Atas partisipasi dan kontribusinya sebagai:"
                    }
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        roleIntroText: e.target.value,
                      }))
                    }
                    className="w-full bg-background border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
            )}
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/60 border border-amber-200/80 text-xs text-amber-950 cursor-pointer">
            <input
              type="checkbox"
              checked={requireFeedback}
              onChange={(e) => setRequireFeedback(e.target.checked)}
              className="mt-0.5 rounded"
            />
            <div>
              <span className="font-bold block">
                {requireFeedback
                  ? "ON (Wajib): Isi Rating & Saran dahulu sebelum mengunduh sertifikat"
                  : "OFF (Opsional): Bisa langsung unduh sertifikat tanpa wajib isi feedback"}
              </span>
              <span className="text-[11px] text-amber-900/80">
                Saat ON, sertifikat langsung terbuka otomatis bila mahasiswa sudah mengisi feedback acara. Saat OFF, mahasiswa tetap bisa mengunduh langsung dan tombol feedback menjadi opsional.
              </span>
            </div>
          </label>
        </div>

        {/* 2. Tema & Background Canva */}
        <div className="space-y-4">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary border-b border-outline-variant/25 pb-2">
            2. Desain Visual &amp; Latar Kustom (Canva/Figma)
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {CERTIFICATE_DESIGN_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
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
                  <span className="text-xs font-bold text-on-surface">{preset.label}</span>
                </div>
                <p className="text-[11px] text-on-surface-variant mt-1 leading-snug">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>

          {designPreset === "custom-bg" && (
            <div className="p-4 rounded-2xl bg-surface-variant/20 border border-outline-variant/30 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-on-surface">
                    Upload Background Desain A4 Landscape (PNG/JPG)
                  </p>
                  <p className="text-[11px] text-on-surface-variant">
                    Gunakan gambar latar kosong (tanpa placeholder &quot;Name&quot; / teks contoh) agar tidak bertumpuk.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold cursor-pointer hover:bg-primary/90">
                  <FiUpload size={14} />
                  <span>{uploadingBg ? "Mengunggah..." : "Upload Background"}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleUploadBg}
                    className="hidden"
                    disabled={uploadingBg}
                  />
                </label>
              </div>

              <input
                type="text"
                value={backgroundImageUrl}
                onChange={(e) => setBackgroundImageUrl(e.target.value)}
                placeholder="Atau tempel URL gambar background..."
                className="w-full bg-background border border-outline-variant/50 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-primary"
              />

              {/* Quick Layout Mode Presets for Canva */}
              <div className="space-y-1.5 pt-1">
                <p className="text-[11px] font-bold text-on-surface-variant">
                  Preset Tata Letak Canva (1-Klik)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyCustomBgQuickLayout("standard")}
                    className="px-2.5 py-1.5 rounded-lg bg-surface border border-outline-variant/40 hover:border-primary text-[11px] font-bold text-on-surface cursor-pointer"
                  >
                    Tengah Lengkap
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCustomBgQuickLayout("sidebar-left")}
                    className="px-2.5 py-1.5 rounded-lg bg-surface border border-outline-variant/40 hover:border-primary text-[11px] font-bold text-on-surface cursor-pointer"
                  >
                    Canva Sidebar Kiri (Geser Kanan)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCustomBgQuickLayout("dynamic-only")}
                    className="px-2.5 py-1.5 rounded-lg bg-primary/10 border border-primary/30 hover:bg-primary/20 text-[11px] font-bold text-primary cursor-pointer"
                  >
                    Hanya Nama, Peran, Nomor &amp; QR
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div>
                  <label className="text-[11px] font-bold text-on-surface-variant block mb-1">
                    Warna Teks
                  </label>
                  <input
                    type="color"
                    value={layoutConfig.textColor || "#102147"}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({ ...prev, textColor: e.target.value }))
                    }
                    className="w-full h-9 rounded-lg cursor-pointer border border-outline-variant/40"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-on-surface-variant block mb-1">
                    Warna Aksen
                  </label>
                  <input
                    type="color"
                    value={layoutConfig.accentColor || "#143470"}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({ ...prev, accentColor: e.target.value }))
                    }
                    className="w-full h-9 rounded-lg cursor-pointer border border-outline-variant/40"
                  />
                </div>
                <div className="col-span-2">
                  <label className="text-[11px] font-bold text-on-surface-variant block mb-1">
                    Posisi QR Verifikasi
                  </label>
                  <select
                    value={layoutConfig.qrPosition || "bottom-left"}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        qrPosition: e.target.value as CertificateQrPosition,
                      }))
                    }
                    className="w-full h-9 bg-background border border-outline-variant/50 rounded-lg px-2.5 text-xs font-semibold outline-none focus:border-primary"
                  >
                    <option value="bottom-left">Kiri Bawah</option>
                    <option value="bottom-right">Kanan Bawah</option>
                    <option value="top-right">Kanan Atas</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-on-surface-variant block mb-1">
                    Geser Horizontal Teks ({layoutConfig.contentOffsetX || 0}px)
                  </label>
                  <input
                    type="range"
                    min={-550}
                    max={550}
                    step={10}
                    value={layoutConfig.contentOffsetX || 0}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        contentOffsetX: Number(e.target.value),
                      }))
                    }
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-on-surface-variant block mb-1">
                    Geser Vertikal Teks ({layoutConfig.contentOffsetY || 0}px)
                  </label>
                  <input
                    type="range"
                    min={-220}
                    max={220}
                    step={5}
                    value={layoutConfig.contentOffsetY || 0}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({
                        ...prev,
                        contentOffsetY: Number(e.target.value),
                      }))
                    }
                    className="w-full"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-on-surface-variant block mb-1">
                  Panel Latar Putih Transparan ({Math.round((layoutConfig.overlayOpacity || 0) * 100)}%)
                </label>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={layoutConfig.overlayOpacity || 0}
                  onChange={(e) =>
                    setLayoutConfig((prev) => ({
                      ...prev,
                      overlayOpacity: Number(e.target.value),
                    }))
                  }
                  className="w-full"
                />
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-on-surface-variant">
                  Elemen yang Dicetak di Atas Background
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 text-xs font-bold">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showLogo !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showLogo: e.target.checked }))
                      }
                    />
                    Logo BEM
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showBorder !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showBorder: e.target.checked }))
                      }
                    />
                    Bingkai Garis
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showQr !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showQr: e.target.checked }))
                      }
                    />
                    QR Verifikasi
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showHeader !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showHeader: e.target.checked }))
                      }
                    />
                    Header &amp; Judul
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showNumber !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showNumber: e.target.checked }))
                      }
                    />
                    Nomor Sertifikat
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showIntro !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showIntro: e.target.checked }))
                      }
                    />
                    Teks Pengantar
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showRole !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showRole: e.target.checked }))
                      }
                    />
                    Badge Peran
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showActivityInfo !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({
                          ...prev,
                          showActivityInfo: e.target.checked,
                        }))
                      }
                    />
                    Info Acara
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showActivityTitle !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({
                          ...prev,
                          showActivityTitle: e.target.checked,
                        }))
                      }
                    />
                    Judul Acara Tebal
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showActivityMeta !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({
                          ...prev,
                          showActivityMeta: e.target.checked,
                        }))
                      }
                    />
                    Tanggal &amp; Lokasi
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layoutConfig.showSigners !== false}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({ ...prev, showSigners: e.target.checked }))
                      }
                    />
                    Tanggal &amp; TTD
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* Tipografi & Pemilihan Font (Berlaku untuk semua tema) */}
          <div className="rounded-xl border border-outline-variant/30 bg-surface-variant/15 p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-on-surface block">
                  Gaya Font Sertifikat
                </label>
                <select
                  value={
                    layoutConfig.fontFamily ||
                    (designPreset === "modern-royal" ? "modern-sans" : "classic-serif")
                  }
                  onChange={(e) =>
                    setLayoutConfig((prev) => ({
                      ...prev,
                      fontFamily: e.target.value as CertificateFontFamily,
                    }))
                  }
                  className="w-full h-9 bg-background border border-outline-variant/50 rounded-lg px-2.5 text-xs font-semibold outline-none focus:border-primary"
                >
                  {CERTIFICATE_FONT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 h-9 px-3 rounded-lg bg-surface border border-outline-variant/40 text-xs font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(layoutConfig.recipientItalic)}
                  onChange={(e) =>
                    setLayoutConfig((prev) => ({
                      ...prev,
                      recipientItalic: e.target.checked,
                    }))
                  }
                />
                <span>Nama Penerima Miring (Italic)</span>
              </label>
            </div>
            {designPreset !== "custom-bg" && (
              <div className="flex flex-wrap items-center gap-4 text-xs font-bold pt-1 border-t border-outline-variant/20">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={layoutConfig.showLogo !== false}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({ ...prev, showLogo: e.target.checked }))
                    }
                  />
                  Logo BEM
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={layoutConfig.showBorder !== false}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({ ...prev, showBorder: e.target.checked }))
                    }
                  />
                  Bingkai Garis
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={layoutConfig.showQr !== false}
                    onChange={(e) =>
                      setLayoutConfig((prev) => ({ ...prev, showQr: e.target.checked }))
                    }
                  />
                  QR Verifikasi
                </label>
              </div>
            )}
          </div>
        </div>

        {/* 3. Penandatangan */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-outline-variant/25 pb-2">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-primary">
              3. Penandatangan (Maks 3)
            </h3>
            {signers.length < 3 && (
              <button
                type="button"
                onClick={() =>
                  setSigners((prev) => [
                    ...prev,
                    { name: "", role: "", signature_url: null, signature_mode: "qr-tte" },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline cursor-pointer"
              >
                <FiPlus size={14} /> Tambah Penandatangan
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {signers.map((signer, idx) => {
              const mode: CertificateSignerMode =
                signer.signature_mode || (signer.signature_url ? "image" : "qr-tte");
              return (
              <div
                key={idx}
                className="p-3 rounded-xl bg-surface-variant/15 border border-outline-variant/25 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Nama Pejabat / Penandatangan"
                    value={signer.name}
                    onChange={(e) =>
                      setSigners((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s))
                      )
                    }
                    className="bg-background border border-outline-variant/50 rounded-lg px-3 py-1.5 text-xs outline-none focus:border-primary"
                  />
                  <input
                    type="text"
                    placeholder="Jabatan (mis. Ketua BEM STMIK Tazkia)"
                    value={signer.role}
                    onChange={(e) =>
                      setSigners((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, role: e.target.value } : s))
                      )
                    }
                    className="bg-background border border-outline-variant/50 rounded-lg px-3 py-1.5 text-xs outline-none focus:border-primary"
                  />
                </div>

                {/* Mode Tanda Tangan */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {(
                    [
                      ["qr-tte", "QR TTE (Aman)"],
                      ["image", "Gambar TTD + Cap"],
                      ["none", "Kosong / Canva"],
                    ] as const
                  ).map(([mKey, mLabel]) => (
                    <button
                      key={mKey}
                      type="button"
                      onClick={() =>
                        setSigners((prev) =>
                          prev.map((s, i) =>
                            i === idx
                              ? {
                                  ...s,
                                  signature_mode: mKey,
                                  signature_url: mKey === "image" ? s.signature_url : null,
                                }
                              : s
                          )
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                        mode === mKey
                          ? mKey === "qr-tte"
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-primary text-white border-primary"
                          : "bg-surface border-outline-variant/40 text-on-surface-variant hover:border-primary"
                      }`}
                    >
                      {mLabel}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    {mode === "qr-tte" && (
                      <span className="text-emerald-700 font-semibold">
                        Memakai QR Pengesahan Elektronik terikat segel HMAC (tanpa file TTD mentah).
                      </span>
                    )}
                    {mode === "none" && (
                      <span className="text-on-surface-variant">
                        Hanya mencetak garis, nama &amp; jabatan pejabat.
                      </span>
                    )}
                    {mode === "image" && (
                      <>
                        <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-outline-variant/50 font-bold cursor-pointer hover:border-primary hover:text-primary">
                          <FiUpload size={12} />
                          <span>
                            {uploadingSignerIdx === idx
                              ? "Mengunggah..."
                              : signer.signature_url
                                ? "Ganti TTD PNG"
                                : "Upload TTD Transparan"}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => handleUploadSignerImage(idx, e)}
                            className="hidden"
                          />
                        </label>
                        {signer.signature_url && (
                          <button
                            type="button"
                            onClick={() =>
                              setSigners((prev) =>
                                prev.map((s, i) => (i === idx ? { ...s, signature_url: null } : s))
                              )
                            }
                            className="text-rose-600 font-bold hover:underline cursor-pointer"
                          >
                            Hapus TTD
                          </button>
                        )}
                        <span className="text-amber-700 font-medium">
                          Latar putih otomatis transparan &amp; dicap kode sertifikat. Untuk keamanan penuh tanpa gambar TTD, pilih QR TTE.
                        </span>
                      </>
                    )}
                  </div>
                  {signers.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSigners((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="inline-flex items-center gap-1 text-rose-600 font-bold hover:underline cursor-pointer"
                    >
                      <FiTrash2 size={12} /> Hapus Baris
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary text-white text-sm font-bold hover:bg-primary/90 shadow-sm disabled:opacity-60 cursor-pointer"
          >
            <FiSave size={16} />
            <span>{saving ? "Menyimpan..." : "Simpan Desain Template"}</span>
          </button>
        </div>
      </form>

      {/* Right (Desktop) / First (Mobile): Sticky Live Preview */}
      <div className="order-1 xl:order-2 xl:col-span-6 xl:sticky xl:top-24 space-y-4 min-w-0">
        <div className="bg-surface border border-outline-variant/30 rounded-2xl p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-extrabold text-on-surface">
                  Pratinjau Langsung (A4 Landscape)
                </h3>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-extrabold">
                  <FiMove size={11} /> Drag &amp; Drop Aktif
                </span>
              </div>
              <p className="text-[11px] text-on-surface-variant">
                Klik &amp; seret elemen langsung di atas sertifikat untuk mengatur posisi.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center rounded-lg border border-outline-variant/40 bg-background p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => stepCertificateZoom(z, ZOOM_STEPS, -1))}
                  disabled={previewZoom <= ZOOM_STEPS[0]}
                  title="Perkecil pratinjau"
                  className="p-1.5 rounded-md text-on-surface-variant hover:text-primary disabled:opacity-35 cursor-pointer disabled:cursor-default"
                >
                  <FiZoomOut size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(1)}
                  title="Reset zoom ke 100%"
                  className="px-2 py-0.5 font-mono text-[11px] text-on-surface hover:text-primary cursor-pointer"
                >
                  {Math.round(previewZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom((z) => stepCertificateZoom(z, ZOOM_STEPS, 1))}
                  disabled={previewZoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                  title="Perbesar pratinjau"
                  className="p-1.5 rounded-md text-on-surface-variant hover:text-primary disabled:opacity-35 cursor-pointer disabled:cursor-default"
                >
                  <FiZoomIn size={12} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalZoom(previewZoom > 1 ? previewZoom : 1);
                  setIsFullscreenPreview(true);
                }}
                title="Buka editor pratinjau layar penuh"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-outline-variant/40 text-[11px] font-bold text-on-surface-variant hover:text-primary hover:border-primary cursor-pointer"
              >
                <FiMaximize2 size={11} /> Perbesar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveDesignTemplate}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer disabled:opacity-60 ${
                  hasUnsavedChanges
                    ? "bg-amber-600 text-white hover:bg-amber-700 shadow-xs"
                    : "bg-primary text-white hover:bg-primary/90"
                }`}
              >
                <FiSave size={11} />
                <span>
                  {saving
                    ? "Menyimpan..."
                    : hasUnsavedChanges
                      ? "Simpan Perubahan*"
                      : "Simpan Desain"}
                </span>
              </button>
              {(Boolean(layoutConfig.positions && Object.keys(layoutConfig.positions).length > 0) ||
                Boolean(layoutConfig.contentOffsetX) ||
                Boolean(layoutConfig.contentOffsetY)) && (
                <button
                  type="button"
                  onClick={handleResetAllPositions}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-outline-variant/40 text-[11px] font-bold text-on-surface-variant hover:text-primary hover:border-primary cursor-pointer"
                >
                  <FiRotateCcw size={11} /> Reset Posisi
                </button>
              )}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-surface-variant/35 border border-outline-variant/25 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {recipientSamples && recipientSamples.length > 0 ? (
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant shrink-0">
                    Data Pratinjau
                  </span>
                  <select
                    value={selectedSampleId}
                    onChange={(e) => {
                      const picked = recipientSamples.find((s) => s.id === e.target.value);
                      setSelectedSampleId(e.target.value);
                      if (picked) {
                        setHasEditedSample(false);
                        setSampleName(picked.recipient_name);
                        setSampleRole(picked.role_title);
                      }
                    }}
                    className="flex-1 min-w-[160px] max-w-xs bg-background border border-outline-variant/40 rounded-lg px-2 py-1 text-[11px] font-bold text-on-surface outline-none focus:border-primary truncate"
                    aria-label="Pilih contoh data pendaftar atau tim"
                  >
                    {!selectedSampleId && <option value="">Kustom / Simulasi Manual</option>}
                    {recipientSamples.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <span className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                  Simulasi Teks Nama
                </span>
              )}

              <div className="flex flex-wrap items-center gap-1">
                {[
                  {
                    label: "1 Nama",
                    value:
                      (layoutConfig.certificateLanguage || "id") === "en"
                        ? "Sample Student Name"
                        : "Nama Mahasiswa Contoh",
                  },
                  {
                    label: "Tim + 4",
                    value:
                      "Tim Tazkia FC\nAbrar Danendra Kurnia\nMaulana Septian\nMufidah Aliyah\nZahrotul Mufidah",
                  },
                  {
                    label: "Tim + 10",
                    value:
                      "Tim Futsal Tazkia\nAhmad Fauzi\nAbrar Danendra\nMaulana Septian\nRafi Akram\nBagus Aliyy\nDimas Pratama\nFajar Nugraha\nIlham Ramadhan\nRizky Hidayat\nNaufal Hakim",
                  },
                ].map((samplePreset) => (
                  <button
                    key={samplePreset.label}
                    type="button"
                    onClick={() => {
                      setHasEditedSample(true);
                      setSelectedSampleId("");
                      setSampleName(samplePreset.value);
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                      sampleName.trim() === samplePreset.value
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-indigo-50/70 text-indigo-700 border-indigo-200 hover:bg-indigo-100"
                    }`}
                  >
                    {samplePreset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold text-on-surface-variant shrink-0">
                  {activeHasTeamHeader
                    ? "Ukuran Nama Anggota:"
                    : activeNameLines.length > 1
                      ? "Ukuran Nama (Semua):"
                      : "Ukuran Nama:"}
                </span>
                <input
                  type="range"
                  min={0.4}
                  max={2.5}
                  step={0.05}
                  value={activeMemberScaleValue}
                  onChange={(e) => handleAllRecipientNamesScale(Number(e.target.value))}
                  className="flex-1 min-w-[90px]"
                  aria-label="Ukuran skala teks nama penerima"
                />
                <span className="text-[10px] font-mono font-bold text-primary w-10 text-right shrink-0">
                  {Math.round(activeMemberScaleValue * 100)}%
                </span>
                {Math.abs(activeMemberScaleValue - 1) > 0.01 && (
                  <button
                    type="button"
                    onClick={() => handleAllRecipientNamesScale(1)}
                    title="Kembalikan ukuran nama ke 100%"
                    className="px-1.5 py-0.5 rounded bg-background border border-outline-variant/40 text-[10px] font-bold text-on-surface-variant hover:text-primary hover:border-primary cursor-pointer shrink-0"
                  >
                    100%
                  </button>
                )}
                {activeNameLines.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={handleArrangeSplitNamesSideBySide}
                      title="Susun nama bersebelahan kiri-kanan lalu seret sesuai selera"
                      className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-700 hover:bg-indigo-100 cursor-pointer shrink-0"
                    >
                      Susun Sejajar
                    </button>
                    <button
                      type="button"
                      onClick={handleResetAllRecipientPositions}
                      title="Kembalikan susunan & ukuran semua nama ke default"
                      className="px-2 py-0.5 rounded bg-background border border-outline-variant/40 text-[10px] font-bold text-on-surface-variant hover:text-primary hover:border-primary cursor-pointer shrink-0"
                    >
                      Reset Nama
                    </button>
                  </>
                )}
              </div>

              {(activeNameLines.length > 1 || layoutConfig.treatFirstLineAsTeam) && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-outline-variant/20">
                  <label className="inline-flex items-center gap-1.5 text-[10px] font-bold text-on-surface cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={Boolean(layoutConfig.treatFirstLineAsTeam)}
                      onChange={(e) =>
                        setLayoutConfig((prev) => ({
                          ...prev,
                          treatFirstLineAsTeam: e.target.checked,
                        }))
                      }
                    />
                    <span>Baris 1 = Nama Tim (Tampil Kecil)</span>
                  </label>

                  {activeHasTeamHeader && (
                    <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                      <span className="text-[10px] font-bold text-on-surface-variant shrink-0">
                        Ukuran Nama Tim:
                      </span>
                      <input
                        type="range"
                        min={0.5}
                        max={1.8}
                        step={0.05}
                        value={activeTeamScaleValue}
                        onChange={(e) => handleTeamHeaderScale(Number(e.target.value))}
                        className="flex-1 min-w-[70px]"
                        aria-label="Ukuran nama tim (baris ke-1)"
                      />
                      <span className="text-[10px] font-mono font-bold text-indigo-700 w-9 text-right shrink-0">
                        {Math.round(activeTeamScaleValue * 100)}%
                      </span>
                    </div>
                  )}
                </div>
              )}

              {hasPinnedRecipientCoords && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-300/60 bg-amber-50/70 rounded-lg px-2 py-1 text-[10px] text-amber-950">
                  <span className="leading-snug">
                    Posisi nama pernah digeser manual — klik <strong>Rapikan Posisi Nama</strong> agar semua jumlah anggota tersusun rapi seragam (skala tetap).
                  </span>
                  <button
                    type="button"
                    onClick={handleResetRecipientCoordsKeepScale}
                    className="px-2 py-0.5 rounded bg-amber-600 text-white font-bold hover:bg-amber-700 cursor-pointer shrink-0"
                  >
                    Rapikan Posisi Nama
                  </button>
                </div>
              )}

              <p className="text-[10px] text-on-surface-variant leading-snug pt-0.5">
                Catatan: <strong>Data Pratinjau</strong> hanya simulasi tampilan desain. Untuk menambah/ubah Nama Tim pada sertifikat yang sudah dibuat, edit di tab <strong>Daftar Terbit</strong> atau menu <strong>Kelola E-Sertifikat</strong> (ikon pensil).
              </p>
            </div>
          </div>

          <div className={previewZoom > 1 ? "overflow-auto max-h-[65vh] rounded-2xl" : ""}>
            <div style={previewZoom > 1 ? { width: `${previewZoom * 100}%`, minWidth: "100%" } : undefined}>
              <CertificateCanvasPreview
                data={previewData}
                scale={Math.min(1, Number((0.5 * previewZoom).toFixed(2)))}
                interactive
                selectedBlockId={selectedBlockId}
                onSelectBlock={setSelectedBlockId}
                onBlockMove={handleBlockMove}
                onBlockResizeWidth={handleBlockResizeWidth}
                onLayoutBoxesChange={setLayoutBoxes}
              />
            </div>
          </div>

          {selectedBlockId && (
            <div className="p-3 rounded-xl bg-primary/5 border border-primary/25 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-primary truncate">
                  Blok Terpilih: {getBlockLabel(selectedBlockId)}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleResetBlockPosition(selectedBlockId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-outline-variant/40 text-[11px] font-bold text-on-surface hover:border-primary cursor-pointer"
                  >
                    <FiRotateCcw size={11} /> Reset Blok
                  </button>
                  {!isRecipientSlotBlockId(selectedBlockId) && (
                    <button
                      type="button"
                      onClick={() => handleHideBlock(selectedBlockId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <FiEyeOff size={11} /> Sembunyikan
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {selectedBlockId !== "qr" && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-on-surface">Lebar Area Teks</span>
                      <span className="font-mono text-on-surface-variant">
                        {layoutConfig.positions?.[selectedBlockId]?.width ??
                          selectedBox?.rawWidth ??
                          1200}
                        px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={220}
                      max={1900}
                      step={20}
                      value={
                        layoutConfig.positions?.[selectedBlockId]?.width ??
                        selectedBox?.rawWidth ??
                        1200
                      }
                      onChange={(e) =>
                        handleBlockResizeWidth(selectedBlockId, Number(e.target.value))
                      }
                      className="w-full"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-on-surface">Ukuran Font / Skala</span>
                    <span className="font-mono text-on-surface-variant">
                      {Math.round(
                        (selectedBlockId === "recipient" && activeHasTeamHeader
                          ? activeTeamScaleValue
                          : (layoutConfig.positions?.[selectedBlockId]?.scale ?? 1)) * 100
                      )}
                      %
                    </span>
                  </div>
                  <input
                    type="range"
                    min={selectedBlockId === "recipient" && activeHasTeamHeader ? 0.5 : 0.4}
                    max={selectedBlockId === "recipient" && activeHasTeamHeader ? 1.8 : 2.5}
                    step={0.05}
                    value={
                      selectedBlockId === "recipient" && activeHasTeamHeader
                        ? activeTeamScaleValue
                        : (layoutConfig.positions?.[selectedBlockId]?.scale ?? 1)
                    }
                    onChange={(e) => handleSelectedBlockScale(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
              </div>

              {selectedBlockId !== "qr" && (
                <p className="text-[10px] text-on-surface-variant">
                  Tips: Geser slider <strong>Lebar Area Teks</strong> atau tarik titik biru di tepi kiri/kanan kotak untuk menyempitkan paragraf tanpa mengecilkan huruf.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1.5">
              <label className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                Simulasi Nama (Enter = baris baru)
              </label>
              <textarea
                rows={Math.max(1, Math.min(6, sampleName.split("\n").length))}
                value={sampleName}
                onChange={(e) => {
                  setHasEditedSample(true);
                  setSelectedSampleId("");
                  setSampleName(e.target.value);
                }}
                className="w-full bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary resize-y leading-snug"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                Simulasi Peran / Predikat
              </label>
              <input
                type="text"
                value={sampleRole}
                onChange={(e) => {
                  setHasEditedSample(true);
                  setSampleRole(e.target.value);
                }}
                className="w-full mt-1.5 bg-background border border-outline-variant/40 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-primary"
              />
              <p className="text-[10px] text-on-surface-variant mt-1.5 leading-snug">
                Saat nama &gt; 1 baris, <strong>Pengantar Penerima</strong> dan setiap nama (<strong>Nama 1</strong>, <strong>Nama 2</strong>, dst.) otomatis menjadi kotak terpisah yang bisa digeser &amp; diatur ukurannya masing-masing.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Interactive Zoom & Drag Editor */}
      {isFullscreenPreview && (
        <div
          className="fixed inset-0 z-[95] bg-black/80 backdrop-blur-sm p-2 sm:p-5 flex flex-col"
          onClick={() => setIsFullscreenPreview(false)}
        >
          <div
            className="bg-surface w-full h-full rounded-2xl sm:rounded-3xl border border-outline-variant/30 shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-outline-variant/25 bg-surface-variant/15 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm sm:text-base font-extrabold text-on-surface">
                    Pratinjau &amp; Editor Zoom Sertifikat
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-extrabold">
                    <FiMove size={11} /> Drag &amp; Drop Aktif
                  </span>
                </div>
                <p className="text-[11px] text-on-surface-variant">
                  Gunakan zoom hingga 250% untuk mengecek detail TTD, QR, segel, serta menggeser elemen secara presisi.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-xl border border-outline-variant/40 bg-background p-0.5 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setModalZoom((z) => stepCertificateZoom(z, ZOOM_STEPS, -1))}
                    disabled={modalZoom <= ZOOM_STEPS[0]}
                    title="Perkecil"
                    className="p-1.5 rounded-lg text-on-surface-variant hover:text-primary disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  >
                    <FiZoomOut size={14} />
                  </button>
                  {ZOOM_STEPS.map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setModalZoom(z)}
                      className={`px-2 py-1 rounded-lg font-mono text-[11px] transition-colors cursor-pointer ${
                        Math.abs(modalZoom - z) < 0.01
                          ? "bg-primary text-white shadow-2xs"
                          : "text-on-surface-variant hover:text-primary"
                      }`}
                    >
                      {z === 1 ? "Fit" : `${Math.round(z * 100)}%`}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setModalZoom((z) => stepCertificateZoom(z, ZOOM_STEPS, 1))}
                    disabled={modalZoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                    title="Perbesar"
                    className="p-1.5 rounded-lg text-on-surface-variant hover:text-primary disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  >
                    <FiZoomIn size={14} />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={saveDesignTemplate}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-60 ${
                    hasUnsavedChanges
                      ? "bg-amber-600 text-white hover:bg-amber-700 shadow-xs"
                      : "bg-primary text-white hover:bg-primary/90"
                  }`}
                >
                  <FiSave size={14} />
                  <span>
                    {saving
                      ? "Menyimpan..."
                      : hasUnsavedChanges
                        ? "Simpan Perubahan*"
                        : "Simpan Desain"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsFullscreenPreview(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface border border-outline-variant/40 text-xs font-bold text-on-surface hover:border-primary hover:text-primary cursor-pointer"
                >
                  <FiX size={15} /> Tutup
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3 sm:p-6 bg-slate-100/80">
              <div
                className="mx-auto transition-[width] duration-150"
                style={{
                  width: modalZoom === 1 ? "min(100%, 1160px)" : `${Math.round(1160 * modalZoom)}px`,
                  minWidth: modalZoom > 1 ? `${Math.round(1160 * modalZoom)}px` : undefined,
                }}
              >
                <CertificateCanvasPreview
                  data={previewData}
                  scale={modalZoom > 1.25 ? 1 : 0.75}
                  interactive
                  selectedBlockId={selectedBlockId}
                  onSelectBlock={setSelectedBlockId}
                  onBlockMove={handleBlockMove}
                  onBlockResizeWidth={handleBlockResizeWidth}
                  onLayoutBoxesChange={setLayoutBoxes}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
