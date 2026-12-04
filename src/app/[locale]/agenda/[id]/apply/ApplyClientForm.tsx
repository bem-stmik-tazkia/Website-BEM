"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Turnstile } from "@marsidev/react-turnstile";
import { Link, useRouter } from "@/i18n/routing";
import NativeLink from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiArrowLeft,
  FiAlertCircle,
  FiAlertTriangle,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiUpload,
  FiLoader,
  FiImage,
  FiX,
  FiExternalLink,
  FiUsers,
  FiUser,
  FiEdit3,
  FiLogOut,
  FiLock,
  FiLogIn,
  FiGrid,
  FiLink,
  FiPlus,
  FiRefreshCw,
  FiSlash,
  FiTrash2,
  FiZap,
} from "react-icons/fi";
import { AgendaItem, AgendaKegiatan, DynamicFormField } from "@/types/agenda";
import { hasAnyFormQuestions, isAnswerableFormField } from "@/lib/registration-validation";
import { formatDeadlineWib } from "@/utils/dateFormatter";
import { useToast } from "@/components/ui/Toast";
import SafeLottie from "@/components/ui/SafeLottie";
import { useTranslations, useLocale } from "next-intl";
import { useTranslatedList } from "@/hooks/useTranslatedContent";
import { compressImage } from "@/lib/imageCompression";
import {
  createEmptyRepeaterRow,
  getRegistrationImagePreviewUrl,
  getRepeaterSubFields,
  getSafeAgendaImageUrl,
  getSafeHttpsUrl,
  groupAgendaItems,
  isInAppBrowser,
  isRegistrationPrivatePath,
  isRepeaterRowEmpty,
  localizeVariantLabel,
  parseRepeaterValue,
  splitItemVariantName,
} from "@/lib/registration-utils";
import {
  MIXED_JURUSAN_VALUE,
  SLOT_ANGKATAN_FIELD_ID,
  SLOT_JURUSAN_FIELD_ID,
  getWajibBucketKey,
  isMixedOptionAvailable,
  isSlotRuleFieldId,
  isSlotRulesActive,
  resolveSlotAllocation,
} from "@/lib/slot-quota";

function matchSlotOptionValue(
  slotVal: string,
  sfType: "text" | "select" | undefined,
  sfOptions: string[]
): string | null {
  const clean = slotVal.trim();
  if (!clean) return null;
  if (sfType === "select" && sfOptions.length > 0) {
    const exact = sfOptions.find((o) => o.toLowerCase() === clean.toLowerCase());
    if (exact) return exact;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i");
    const wordMatch = sfOptions.find((o) => wordRe.test(o));
    if (wordMatch) return wordMatch;
    return null;
  }
  return clean;
}

function getAutoLockedRepeaterValue(
  sf: { key: string; label: string; type?: "text" | "select"; options?: string[] },
  lockedJurusan: string,
  lockedAngkatan: string
): string | null {
  const sfOptions =
    sf.type === "select" && Array.isArray(sf.options)
      ? sf.options.map((o) => o.trim()).filter(Boolean)
      : [];
  const meta = `${sf.key} ${sf.label}`;
  if (lockedJurusan && /jurusan|prodi|department|major/i.test(meta)) {
    return matchSlotOptionValue(lockedJurusan, sf.type, sfOptions);
  }
  if (lockedAngkatan && /angkatan|batch/i.test(meta)) {
    return matchSlotOptionValue(lockedAngkatan, sf.type, sfOptions);
  }
  return null;
}

function getRemainingCooldownMinutes(keys: string[], cooldownMinutes: number): number | null {
  const now = Date.now();
  const cooldownMs = cooldownMinutes * 60 * 1000;
  for (const key of keys) {
    const lastSubmitTime = localStorage.getItem(key);
    if (lastSubmitTime) {
      const timeDiff = now - parseInt(lastSubmitTime, 10);
      if (timeDiff < cooldownMs) {
        return Math.ceil((cooldownMs - timeDiff) / 60000);
      }
    }
  }
  return null;
}

function recordCooldownTimestamps(keys: string[]) {
  const nowStr = Date.now().toString();
  keys.forEach((key) => localStorage.setItem(key, nowStr));
}

function PublicImageField({
  fieldId,
  agendaId,
  locale,
  t,
  value,
  isInvalid,
  onChange,
  onErrorToast,
}: {
  fieldId: string;
  agendaId: string;
  locale: string;
  t: (key: string, values?: Record<string, string | number>) => string;
  value: string;
  placeholder?: string;
  isInvalid: boolean;
  onChange: (val: string) => void;
  onErrorToast: (msg: string) => void;
}) {
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [previewErr, setPreviewErr] = useState(false);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPreviewErr(false);
  }, [value]);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  const isPrivatePath = isRegistrationPrivatePath(value);
  const safeExternalUrl = !isPrivatePath ? getSafeHttpsUrl(value) : null;
  const previewUrl = isPrivatePath ? localPreviewUrl : getRegistrationImagePreviewUrl(value);

  const handleFileUpload = async (file?: File) => {
    if (!file) return;

    if (!file.type.startsWith("image/") || file.type.includes("svg")) {
      onErrorToast(t("errImageFormat"));
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      onErrorToast(t("errImageMaxRaw"));
      return;
    }

    try {
      setIsUploading(true);
      const compressed = await compressImage(file, 0.5, 1400);

      if (compressed.size > 2 * 1024 * 1024) {
        onErrorToast(t("errImageMaxCompressed"));
        return;
      }

      const fd = new FormData();
      fd.append("file", compressed);
      fd.append("agendaId", agendaId);
      fd.append("locale", locale);

      const res = await fetch("/api/volunteer/upload", {
        method: "POST",
        body: fd,
      });
      const result = await res.json();
      if (!res.ok || !result.path) {
        throw new Error(result.error || t("errImageUpload"));
      }

      const blobUrl = URL.createObjectURL(compressed);
      setLocalPreviewUrl(blobUrl);
      onChange(result.path);
    } catch (err: any) {
      onErrorToast(err?.message || t("errImageUpload"));
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  if (value) {
    return (
      <div className="p-3.5 rounded-2xl border border-outline-variant/40 bg-background flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <div className="w-24 h-24 rounded-xl overflow-hidden border border-outline-variant/30 bg-surface-variant/30 flex items-center justify-center shrink-0">
          {previewUrl && !previewErr ? (
            <img
              src={previewUrl}
              alt={t("photoPreviewAlt")}
              className="w-full h-full object-cover"
              onError={() => setPreviewErr(true)}
            />
          ) : (
            <FiImage size={24} className="text-on-surface-variant/60" />
          )}
        </div>
        <div className="flex-1 min-w-0 space-y-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600">
            <FiCheck size={14} /> {t("photoAttached")}
          </span>
          <p className="text-[11px] text-on-surface-variant truncate font-mono bg-surface-variant/20 px-2 py-1 rounded">
            {isPrivatePath ? value.split("/").pop() || value : value}
          </p>
          <div className="flex items-center gap-3 pt-1">
            {safeExternalUrl && (
              <a
                href={safeExternalUrl.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1"
              >
                {t("viewPhoto")} <FiExternalLink size={12} />
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setLocalPreviewUrl(null);
                onChange("");
              }}
              className="text-xs font-bold text-rose-500 hover:text-rose-600 inline-flex items-center gap-1"
            >
              <FiX size={13} /> {t("removeReplacePhoto")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <input
        ref={fileInputRef}
        id={fieldId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        disabled={isUploading}
        onChange={(e) => handleFileUpload(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={isUploading}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!isUploading) handleFileUpload(e.dataTransfer.files?.[0]);
        }}
        className={`w-full p-5 rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer ${
          isUploading
            ? "border-primary bg-primary/5 text-primary"
            : isDragging
            ? "border-primary bg-primary/10 text-primary"
            : isInvalid
            ? "border-red-400 bg-red-50/40 text-red-600"
            : "border-outline-variant/50 bg-background hover:border-primary hover:bg-primary/5 text-on-surface-variant"
        }`}
      >
        {isUploading ? (
          <>
            <FiLoader className="animate-spin text-2xl text-primary" />
            <span className="text-xs font-bold text-primary">
              {t("compressingUploading")}
            </span>
          </>
        ) : (
          <>
            <FiImage className="text-2xl opacity-75" />
            <span className="text-xs font-bold text-on-surface">
              {t("clickOrDragPhoto")}
            </span>
            <span className="text-[11px] opacity-75">
              {t("photoUploadHint")}
            </span>
          </>
        )}
      </button>
    </div>
  );
}

export default function ApplyClientForm({
  agenda,
  isClosed,
  isNotYetOpen = false,
  isQuotaFull = false,
  preselectedItemId,
  requiresLogin = false,
  isAdminAccount = false,
  currentUser = null,
  existingAppliedItemIds = [],
  hasExistingAgendaApplication = false,
}: {
  agenda: AgendaKegiatan;
  isClosed: boolean;
  isNotYetOpen?: boolean;
  isQuotaFull?: boolean;
  preselectedItemId?: string;
  requiresLogin?: boolean;
  isAdminAccount?: boolean;
  currentUser?: { id: string; email: string; fullName: string } | null;
  existingAppliedItemIds?: string[];
  hasExistingAgendaApplication?: boolean;
}) {
  const [responses, setResponses] = useState<Record<string, string>>({});
  const t = useTranslations("ApplyForm");
  const locale = useLocale();
  const router = useRouter();
  const rawItems: AgendaItem[] = React.useMemo(() => agenda.items || [], [agenda.items]);
  const { data: items } = useTranslatedList(rawItems, "agenda_items", locale, [
    "name",
    "description",
  ]);
  const hasItems = items.length > 0;
  const isVolunteer = agenda.type === "volunteer";
  const allowMultiple = !isVolunteer && agenda.allow_multiple_items !== false;
  const appliedItemSet = React.useMemo(
    () => new Set(existingAppliedItemIds),
    [existingAppliedItemIds]
  );

  const initialPreselectedIds = React.useMemo(() => {
    if (!hasItems || !preselectedItemId) return [];
    const target = rawItems.find((it) => it.id === preselectedItemId);
    if (!target || appliedItemSet.has(target.id)) return [];
    const isFull =
      typeof target.quota === "number" && (target.filled_count || 0) >= target.quota;
    return isFull ? [] : [target.id];
  }, [hasItems, rawItems, preselectedItemId, appliedItemSet]);

  const [selectedItemIds, setSelectedItemIds] = useState<string[]>(initialPreselectedIds);
  const [hasModifiedSelection, setHasModifiedSelection] = useState(false);
  const [itemError, setItemError] = useState<string | null>(null);
  const [submittedItemNames, setSubmittedItemNames] = useState<string[]>([]);

  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileFailed, setTurnstileFailed] = useState(false);
  const [turnstileKey, setTurnstileKey] = useState(0);
  const [inAppBrowser, setInAppBrowser] = useState(false);
  const turnstileRef = useRef<any>(null);

  useEffect(() => {
    setInAppBrowser(isInAppBrowser(navigator.userAgent || ""));
  }, []);
  const turnstileOptions = useMemo(
    () => ({
      theme: "light" as const,
      retry: "auto" as const,
      retryInterval: 3000,
      refreshExpired: "auto" as const,
      refreshTimeout: "auto" as const,
    }),
    []
  );
  const handleTurnstileSuccess = useCallback((token: string) => {
    setTurnstileToken(token);
    setTurnstileFailed(false);
  }, []);
  const handleTurnstileError = useCallback(() => {
    setTurnstileToken("");
    setTurnstileFailed(true);
  }, []);
  const handleTurnstileExpire = useCallback(() => {
    setTurnstileToken("");
  }, []);
  const handleTurnstileReset = useCallback(() => {
    setTurnstileToken("");
    setTurnstileFailed(false);
    try {
      turnstileRef.current?.reset();
    } catch {
      // Fallback via remount below
    }
    setTurnstileKey((prev) => prev + 1);
  }, []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  // Setelah submit berhasil, form panjang digantikan tampilan sukses yang ringkas.
  // Tanpa scroll ke atas, browser akan menjepit scroll ke bawah (area Footer).
  useEffect(() => {
    if (!isSuccess) return;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const frameId = requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frameId);
  }, [isSuccess]);
  const [invalidFields, setInvalidFields] = useState<Record<string, string>>({});
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [showMultiConfirmModal, setShowMultiConfirmModal] = useState(false);
  const multiConfirmAcceptedRef = useRef(false);
  const [pendingTargetUrl, setPendingTargetUrl] = useState<string | null>(null);
  const isLeavingRef = useRef(false);
  const { error: showErrorToast, success: showSuccessToast } = useToast();
  const { data: translatedAgendaArr } = useTranslatedList([agenda], "agenda_kegiatan", locale, ["title"]);
  const displayTitle = translatedAgendaArr[0]?.title || agenda.title;
  const draftStorageKey = `draft_agenda_${agenda.id}`;

  const rawCommonFields = React.useMemo(
    () =>
      (agenda.form_schema || []).map((f) => ({
        ...f,
        _tid: `${agenda.id}_${f.id}`,
      })),
    [agenda.form_schema, agenda.id]
  );
  const { data: translatedCommonFields } = useTranslatedList(
    rawCommonFields,
    "agenda_form_fields",
    locale,
    ["label", "placeholder", "item_label"],
    "_tid"
  );

  const rawAllExtraFields = React.useMemo(
    () =>
      rawItems.flatMap((it) =>
        (it.extra_fields || []).map((ef) => ({
          ...ef,
          _tid: `${agenda.id}_${it.id}_${ef.id}`,
        }))
      ),
    [rawItems, agenda.id]
  );
  const { data: translatedAllExtraFields } = useTranslatedList(
    rawAllExtraFields,
    "agenda_form_fields",
    locale,
    ["label", "placeholder", "item_label"],
    "_tid"
  );

  const rawRepeaterSubFields = React.useMemo(() => {
    const commonSubs = (agenda.form_schema || [])
      .filter((f) => f.type === "repeater")
      .flatMap((f) =>
        getRepeaterSubFields(f).map((sf) => ({
          ...sf,
          _tid: `${agenda.id}_${f.id}_sub_${sf.key}`,
        }))
      );
    const extraSubs = rawItems.flatMap((it) =>
      (it.extra_fields || [])
        .filter((ef) => ef.type === "repeater")
        .flatMap((ef) =>
          getRepeaterSubFields(ef).map((sf) => ({
            ...sf,
            _tid: `${agenda.id}_${it.id}_${ef.id}_sub_${sf.key}`,
          }))
        )
    );
    return [...commonSubs, ...extraSubs];
  }, [agenda.form_schema, agenda.id, rawItems]);

  const { data: translatedRepeaterSubFields } = useTranslatedList(
    rawRepeaterSubFields,
    "agenda_form_subfields",
    locale,
    ["label", "placeholder"],
    "_tid"
  );

  const translatedSubFieldMap = React.useMemo(() => {
    const map = new Map<string, { label: string; placeholder?: string }>();
    for (const sf of translatedRepeaterSubFields) {
      map.set(sf._tid, { label: sf.label, placeholder: sf.placeholder });
    }
    return map;
  }, [translatedRepeaterSubFields]);

  const fields: DynamicFormField[] = React.useMemo(
    () =>
      translatedCommonFields.map((f) => {
        if (f.type !== "repeater") return f;
        return {
          ...f,
          sub_fields: getRepeaterSubFields(f).map((sf) => {
            const tr = translatedSubFieldMap.get(`${agenda.id}_${f.id}_sub_${sf.key}`);
            return tr ? { ...sf, label: tr.label, placeholder: tr.placeholder } : sf;
          }),
        };
      }),
    [translatedCommonFields, translatedSubFieldMap, agenda.id]
  );

  const translatedExtraMap = React.useMemo(() => {
    const map = new Map<string, DynamicFormField>();
    for (const ef of translatedAllExtraFields) {
      if (ef.type === "repeater") {
        map.set(ef._tid, {
          ...ef,
          sub_fields: getRepeaterSubFields(ef).map((sf) => {
            const tr = translatedSubFieldMap.get(`${ef._tid}_sub_${sf.key}`);
            return tr ? { ...sf, label: tr.label, placeholder: tr.placeholder } : sf;
          }),
        });
      } else {
        map.set(ef._tid, ef);
      }
    }
    return map;
  }, [translatedAllExtraFields, translatedSubFieldMap]);

  const translatedItems: AgendaItem[] = React.useMemo(
    () =>
      items.map((it) => ({
        ...it,
        extra_fields: (it.extra_fields || []).map(
          (ef) => translatedExtraMap.get(`${agenda.id}_${it.id}_${ef.id}`) || ef
        ),
      })),
    [items, translatedExtraMap, agenda.id]
  );

  const selectedItems = translatedItems.filter((it) => selectedItemIds.includes(it.id));
  const existingAppliedItemNames = React.useMemo(
    () =>
      translatedItems
        .filter((it) => appliedItemSet.has(it.id))
        .map((it) => it.name),
    [translatedItems, appliedItemSet]
  );
  const isMultiCompetition =
    !isVolunteer &&
    (existingAppliedItemNames.length > 0 || selectedItems.length > 1);
  const activeExtraFields = selectedItems.flatMap((it) => it.extra_fields || []);
  const allActiveFields = [...fields, ...activeExtraFields].filter(isAnswerableFormField);
  const hasAnyItemExtraFields = translatedItems.some((it) => (it.extra_fields || []).length > 0);
  const hasAnyItemDetails = translatedItems.some(
    (it) =>
      Boolean(it.description?.trim()) ||
      Boolean(it.rulebook_url?.trim()) ||
      isSlotRulesActive(it.quota_rules) ||
      (it.extra_fields || []).length > 0
  );
  const hasConfiguredQuestions = hasAnyFormQuestions(fields, translatedItems);

  const fieldNumberMap = React.useMemo(() => {
    const map: Record<string, number> = {};
    let num = 0;
    for (const f of fields) {
      if (isAnswerableFormField(f)) {
        num += 1;
        map[f.id] = num;
      }
    }
    for (const item of selectedItems) {
      for (const ef of item.extra_fields || []) {
        if (isAnswerableFormField(ef) && !isSlotRuleFieldId(ef.id)) {
          num += 1;
          map[ef.id] = num;
        }
      }
    }
    return map;
  }, [fields, selectedItems]);

  const selectedItemSections = selectedItems.reduce<
    Array<{ item: AgendaItem; extra: DynamicFormField[]; questionCount: number }>
  >((acc, item) => {
    const extra = (item.extra_fields || []).filter((ef) => !isSlotRuleFieldId(ef.id));
    const hasDesc = Boolean(item.description?.trim());
    const hasRulebook = Boolean(getSafeHttpsUrl(item.rulebook_url));
    const hasSlotRules = isSlotRulesActive(item.quota_rules);
    if (extra.length === 0 && !hasDesc && !hasRulebook && !hasSlotRules) return acc;
    acc.push({
      item,
      extra,
      questionCount: extra.filter(isAnswerableFormField).length,
    });
    return acc;
  }, []);

  const persistDraft = useCallback(
    (nextResponses: Record<string, string>, nextSelectedIds: string[]) => {
      try {
        const hasAnyResp = Object.values(nextResponses).some(
          (v) => typeof v === "string" && v.trim().length > 0
        );
        const selChanged =
          nextSelectedIds.join(",") !== initialPreselectedIds.join(",");
        if (!hasAnyResp && !selChanged) {
          localStorage.removeItem(draftStorageKey);
          return;
        }
        localStorage.setItem(
          draftStorageKey,
          JSON.stringify({
            responses: nextResponses,
            selectedItemIds: nextSelectedIds,
          })
        );
      } catch {
        // ignore storage errors
      }
    },
    [draftStorageKey, initialPreselectedIds]
  );

  // Pulihkan draf tersimpan saat halaman dimuat ulang / refresh (F5 tidak menghapus data)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(draftStorageKey);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === "object") {
        if ("responses" in parsed || "selectedItemIds" in parsed) {
          if (parsed.responses && typeof parsed.responses === "object") {
            setResponses(parsed.responses);
          }
          if (Array.isArray(parsed.selectedItemIds) && hasItems) {
            const availableIds = new Set(
              items
                .filter((it) => !(typeof it.quota === "number" && (it.filled_count || 0) >= it.quota))
                .map((it) => it.id)
            );
            const validRestored = parsed.selectedItemIds.filter((id: unknown) =>
              typeof id === "string" && availableIds.has(id)
            );
            setSelectedItemIds(validRestored);
            if (validRestored.join(",") !== initialPreselectedIds.join(",")) {
              setHasModifiedSelection(true);
            }
          }
        } else {
          // Format draf lama (flat key-value responses)
          setResponses(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftStorageKey]);

  const hasNonEmptyResponse = Object.values(responses).some(
    (v) => typeof v === "string" && v.trim().length > 0
  );
  const isDirty =
    !isSuccess &&
    !isSubmitting &&
    !isClosed &&
    !isQuotaFull &&
    (hasNonEmptyResponse || hasModifiedSelection);

  const navigateCleanly = useCallback(
    (dest: string) => {
      if (/^https?:\/\//i.test(dest)) {
        try {
          const url = new URL(dest);
          if (url.origin !== window.location.origin) {
            window.location.assign(dest);
            return;
          }
          dest = `${url.pathname}${url.search}${url.hash}`;
        } catch {
          window.location.assign(dest);
          return;
        }
      }
      const localeMatch = dest.match(/^\/(id|en|ar|fr|ja)(\/.*|$)/);
      if (localeMatch) {
        const stripped = localeMatch[2] || "/";
        router.replace(stripped);
        return;
      }
      if (dest.startsWith("/admin")) {
        window.location.assign(dest);
        return;
      }
      router.replace(dest);
    },
    [router]
  );

  const requestLeave = useCallback(
    (targetUrl: string) => {
      if (!isDirty || isLeavingRef.current) {
        router.push(targetUrl);
        return;
      }
      setPendingTargetUrl(targetUrl);
      setShowLeaveModal(true);
    },
    [isDirty, router]
  );

  // Guard navigasi tautan internal (Navbar, Footer, Logo, dll) saat form sedang diisi
  useEffect(() => {
    if (!isDirty || isSubmitting) return;

    const handleLinkClick = (e: MouseEvent) => {
      if (isLeavingRef.current) return;
      const anchor = (e.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href") || "";
      if (!href || href.startsWith("#") || href.startsWith("javascript:") || href.startsWith("mailto:") || href.startsWith("tel:")) {
        return;
      }
      if (anchor.href === window.location.href) return;

      e.preventDefault();
      e.stopPropagation();
      setPendingTargetUrl(anchor.href);
      setShowLeaveModal(true);
    };

    document.addEventListener("click", handleLinkClick, true);
    return () => document.removeEventListener("click", handleLinkClick, true);
  }, [isDirty, isSubmitting]);

  // Guard tombol Back browser / swipe back saat form sedang diisi
  useEffect(() => {
    if (!isDirty || isSubmitting) return;

    if (!window.history.state?.applyLeaveGuard) {
      window.history.pushState({ applyLeaveGuard: true }, "", window.location.href);
    }

    const handlePopState = () => {
      if (isLeavingRef.current) return;
      window.history.pushState({ applyLeaveGuard: true }, "", window.location.href);
      setPendingTargetUrl(`/agenda/${agenda.id}`);
      setShowLeaveModal(true);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isDirty, isSubmitting, agenda.id]);

  const handleStayOnForm = () => {
    setPendingTargetUrl(null);
    setShowLeaveModal(false);
  };

  const handleConfirmLeave = () => {
    isLeavingRef.current = true;
    try {
      localStorage.removeItem(draftStorageKey);
    } catch {
      // ignore storage errors
    }
    setResponses({});
    setSelectedItemIds([]);
    setHasModifiedSelection(false);
    setShowLeaveModal(false);
    const dest = pendingTargetUrl || `/agenda/${agenda.id}`;
    setPendingTargetUrl(null);
    navigateCleanly(dest);
  };

  const toggleItemSelection = (item: AgendaItem) => {
    const isFull =
      typeof item.quota === "number" && (item.filled_count || 0) >= item.quota;
    if (isFull || appliedItemSet.has(item.id)) return;

    setItemError(null);
    setHasModifiedSelection(true);
    setSelectedItemIds((prev) => {
      const next = allowMultiple
        ? prev.includes(item.id)
          ? prev.filter((id) => id !== item.id)
          : [...prev, item.id]
        : [item.id];
      persistDraft(responses, next);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isClosed || isQuotaFull) return;

    // Validasi pilihan posisi / cabang lomba
    if (hasItems && selectedItemIds.length === 0) {
      const msg = isVolunteer
        ? t("errSelectPosition")
        : t("errSelectCompetition");
      setItemError(msg);
      showErrorToast(msg);
      document
        .getElementById("field-wrapper-items")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    // Cooldown per item (atau per agenda jika tanpa sub-item)
    const cooldownKeys = hasItems
      ? selectedItemIds.map((id) => `last_volunteer_submit_${agenda.id}_${id}`)
      : [`last_volunteer_submit_${agenda.id}`];

    const waitMinutes = getRemainingCooldownMinutes(cooldownKeys, 3);
    if (waitMinutes !== null) {
      showErrorToast(t("errCooldown", { minutes: waitMinutes }));
      return;
    }

    // Validate slot quota rules for any selected item with active quota_rules
    for (const item of selectedItems) {
      if (!isSlotRulesActive(item.quota_rules)) continue;
      const angkatanVal = (responses[SLOT_ANGKATAN_FIELD_ID] || "").trim();
      const jurusanVal = (responses[SLOT_JURUSAN_FIELD_ID] || "").trim();
      if (!angkatanVal || !jurusanVal) {
        showErrorToast(t("slotErrSelectBatchMajor", { item: item.name }));
        document
          .getElementById(`slot-rule-box-${item.id}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      const alloc = resolveSlotAllocation({
        rules: item.quota_rules,
        quota: item.quota,
        counts: item.slot_counts || {},
        totalActive: item.filled_count || 0,
        angkatan: angkatanVal,
        jurusan: jurusanVal,
      });
      if (alloc.kind === "blocked") {
        const errText =
          alloc.reason === "total_full"
            ? t("slotBlockedTotalFull")
            : alloc.reason === "extra_locked_all"
              ? t("slotBlockedExtraLocked")
              : alloc.reason === "angkatan_extra_limit"
                ? t("slotBlockedAngkatanLimit", {
                    batch: angkatanVal,
                    max: item.quota_rules.max_extra_per_angkatan ?? 0,
                  })
                : alloc.reason === "extra_per_jurusan_only"
                  ? t("slotBlockedExtraPerJurusanOnly")
                  : alloc.reason === "extra_mixed_only"
                    ? t("slotBlockedExtraMixedOnly")
                    : alloc.reason === "extra_full"
                      ? t("slotBlockedExtraFull")
                      : t("slotErrSelectBatchMajor", { item: item.name });
        showErrorToast(errText);
        document
          .getElementById(`slot-rule-box-${item.id}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }

    // Validate required fields and formats
    const newInvalidFields: Record<string, string> = {};
    let firstInvalidId: string | null = null;

    for (const field of allActiveFields) {
      const value = responses[field.id] || "";

      if (field.type === "repeater") {
        const subFields = getRepeaterSubFields(field);
        const minItems = Math.max(field.required ? 1 : 0, field.min_items ?? (field.required ? 1 : 0));
        const maxItems = Math.min(30, Math.max(minItems || 1, field.max_items ?? 10));
        const itemLabel = field.item_label?.trim() || t("repeaterDefaultLabel");
        const parsedRows = parseRepeaterValue(value) || [];
        const nonEmptyRows = parsedRows.filter((r) => !isRepeaterRowEmpty(r));

        if (field.required && nonEmptyRows.length === 0) {
          newInvalidFields[field.id] = t("errRequired");
          if (!firstInvalidId) firstInvalidId = field.id;
          continue;
        }
        if (nonEmptyRows.length > 0 && nonEmptyRows.length < minItems) {
          newInvalidFields[field.id] = t("repeaterErrMin", {
            min: minItems,
            label: itemLabel.toLowerCase(),
          });
          if (!firstInvalidId) firstInvalidId = field.id;
          continue;
        }
        if (nonEmptyRows.length > maxItems) {
          newInvalidFields[field.id] = t("repeaterErrMax", {
            max: maxItems,
            label: itemLabel.toLowerCase(),
          });
          if (!firstInvalidId) firstInvalidId = field.id;
          continue;
        }
        let rowError: string | null = null;
        for (let i = 0; i < nonEmptyRows.length; i++) {
          const row = nonEmptyRows[i];
          for (const sf of subFields) {
            const cell = (row[sf.key] || "").trim();
            if (sf.required !== false && !cell) {
              rowError = t("repeaterErrSubRequired", {
                itemLabel,
                index: i + 1,
                colLabel: sf.label,
              });
              break;
            }
          }
          if (rowError) break;
        }
        if (rowError) {
          newInvalidFields[field.id] = rowError;
          if (!firstInvalidId) firstInvalidId = field.id;
        }
        continue;
      }

      if (field.required && !value) {
        newInvalidFields[field.id] = t("errRequired");
        if (!firstInvalidId) firstInvalidId = field.id;
        continue;
      }

      if (value) {
        if (field.type === "email") {
          const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
          if (!emailRegex.test(value)) {
            newInvalidFields[field.id] = t("errEmail");
            if (!firstInvalidId) firstInvalidId = field.id;
          }
        } else if (field.type === "number") {
          if (isNaN(Number(value))) {
            newInvalidFields[field.id] = t("errNumber");
            if (!firstInvalidId) firstInvalidId = field.id;
          }
        } else if (field.type === "tel") {
          const telRegex = /^\+?[0-9\s\-]{8,20}$/;
          if (!telRegex.test(value)) {
            newInvalidFields[field.id] = t("errPhone");
            if (!firstInvalidId) firstInvalidId = field.id;
          }
        } else if (field.type === "file") {
          if (!value.startsWith("https://")) {
            newInvalidFields[field.id] = t("errDocHttps");
            if (!firstInvalidId) firstInvalidId = field.id;
          } else if (value.length > 500) {
            newInvalidFields[field.id] = t("errDocMaxLength");
            if (!firstInvalidId) firstInvalidId = field.id;
          }
        } else if (field.type === "image") {
          if (!isRegistrationPrivatePath(value) && !value.startsWith("https://")) {
            newInvalidFields[field.id] = t("errDocHttps");
            if (!firstInvalidId) firstInvalidId = field.id;
          } else if (value.length > 500) {
            newInvalidFields[field.id] = t("errDocMaxLength");
            if (!firstInvalidId) firstInvalidId = field.id;
          }
        }
      }
    }

    if (Object.keys(newInvalidFields).length > 0) {
      setInvalidFields(newInvalidFields);
      showErrorToast(
        t("errFixFields", { count: Object.keys(newInvalidFields).length })
      );

      if (firstInvalidId) {
        const idToScroll = firstInvalidId;
        setTimeout(() => {
          document
            .getElementById(`field-wrapper-${idToScroll}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 100);
      }
      return;
    }

    if (!turnstileToken) {
      showErrorToast(t("errCaptchaRequired"));
      document
        .getElementById("turnstile-wrapper")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    if (isMultiCompetition && !multiConfirmAcceptedRef.current) {
      setShowMultiConfirmModal(true);
      return;
    }
    multiConfirmAcceptedRef.current = false;

    setIsSubmitting(true);
    setInvalidFields({});

    try {
      const hasActiveSlotRulesForSubmit = selectedItems.some((it) =>
        isSlotRulesActive(it.quota_rules)
      );
      const submitLockedJurusan =
        hasActiveSlotRulesForSubmit &&
        responses[SLOT_JURUSAN_FIELD_ID] &&
        responses[SLOT_JURUSAN_FIELD_ID] !== MIXED_JURUSAN_VALUE
          ? responses[SLOT_JURUSAN_FIELD_ID]
          : "";
      const submitLockedAngkatan = hasActiveSlotRulesForSubmit
        ? responses[SLOT_ANGKATAN_FIELD_ID] || ""
        : "";

      const activeFieldMap = new Map(allActiveFields.map((f) => [f.id, f]));
      const filteredResponses: Record<string, string> = {};
      for (const [key, val] of Object.entries(responses)) {
        const activeField = activeFieldMap.get(key);
        if (!activeField) continue;
        if (activeField.type === "repeater") {
          const parsed = parseRepeaterValue(val) || [];
          const subFields = getRepeaterSubFields(activeField);
          const cleaned = parsed
            .filter((r) => !isRepeaterRowEmpty(r))
            .map((row) => {
              const nextRow = { ...row };
              for (const sf of subFields) {
                const locked = getAutoLockedRepeaterValue(
                  sf,
                  submitLockedJurusan,
                  submitLockedAngkatan
                );
                if (locked !== null) {
                  nextRow[sf.key] = locked;
                }
              }
              return nextRow;
            });
          filteredResponses[key] = cleaned.length > 0 ? JSON.stringify(cleaned) : "";
        } else {
          filteredResponses[key] = val;
        }
      }

      const res = await fetch("/api/volunteer/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agendaId: agenda.id,
          itemIds: hasItems ? selectedItemIds : undefined,
          responses: filteredResponses,
          turnstileToken,
          locale,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t("errorToast"));
      }

      setSubmittedItemNames(
        Array.isArray(data.selectedItems) ? data.selectedItems : []
      );
      setIsSuccess(true);
      showSuccessToast(t("successToast"));

      recordCooldownTimestamps(cooldownKeys);

      try {
        localStorage.removeItem(`draft_agenda_${agenda.id}`);
      } catch {
        // ignore
      }
    } catch (err: any) {
      showErrorToast(err.message || t("errorToast"));
      setTurnstileToken("");
      turnstileRef.current?.reset();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (id: string, value: string) => {
    setResponses((prev) => {
      const newResponses = { ...prev, [id]: value };
      persistDraft(newResponses, selectedItemIds);
      return newResponses;
    });

    if (invalidFields[id]) {
      setInvalidFields((prev) => {
        const updated = { ...prev };
        delete updated[id];
        return updated;
      });
    }
  };

  const renderFormField = (field: DynamicFormField) => {
    if (field.type === "info_image") {
      const safeInfoImg = getSafeAgendaImageUrl(field.image_url);
      return (
        <div
          key={field.id}
          id={`field-wrapper-${field.id}`}
          className="p-4 sm:p-5 rounded-2xl border border-outline-variant/30 bg-surface-variant/15 space-y-3"
        >
          {field.label && (
            <h4 className="text-sm font-bold text-on-surface break-words">
              {field.label}
            </h4>
          )}
          {safeInfoImg && (
            <div className="rounded-xl overflow-hidden border border-outline-variant/30 bg-background p-2 flex justify-center">
              <a
                href={safeInfoImg.href}
                target="_blank"
                rel="noopener noreferrer"
                className="block max-w-full"
                title={field.label || t("clickToZoom")}
              >
                <img
                  src={safeInfoImg.href}
                  alt={field.label || t("photoPreviewAlt")}
                  className="max-h-[420px] w-auto max-w-full object-contain rounded-lg"
                />
              </a>
            </div>
          )}
          {field.placeholder && (
            <p className="text-xs sm:text-sm text-on-surface-variant leading-relaxed break-words">
              {field.placeholder}
            </p>
          )}
        </div>
      );
    }

    const displayNumber = fieldNumberMap[field.id] ?? 0;
    const errorMsg = invalidFields[field.id];
    const isInvalid = !!errorMsg;
    const safeAttachedImg = getSafeAgendaImageUrl(field.image_url);
    return (
      <div
        key={field.id}
        id={`field-wrapper-${field.id}`}
        className={`space-y-2 transition-all duration-300 p-3 sm:p-4 sm:-mx-4 rounded-2xl border ${
          isInvalid
            ? "bg-red-50/50 border-red-400"
            : "border-transparent bg-transparent"
        }`}
      >
        <label
          className={`text-sm font-bold flex flex-wrap gap-1 items-baseline break-words ${
            isInvalid ? "text-red-700" : "text-on-surface"
          }`}
        >
          {displayNumber}. {field.label}
          {field.required ? (
            <span className="text-red-500">*</span>
          ) : (
            <span className="text-on-surface-variant/60 font-normal text-xs ml-1">
              ({t("optional")})
            </span>
          )}
        </label>

        {safeAttachedImg && (
          <div className="rounded-xl overflow-hidden border border-outline-variant/30 bg-surface-variant/10 p-2 flex justify-center">
            <a
              href={safeAttachedImg.href}
              target="_blank"
              rel="noopener noreferrer"
              className="block max-w-full"
              title={field.label || t("clickToZoom")}
            >
              <img
                src={safeAttachedImg.href}
                alt={field.label || t("photoPreviewAlt")}
                className="max-h-[360px] w-auto max-w-full object-contain rounded-lg"
              />
            </a>
          </div>
        )}

        {["text", "number", "email"].includes(field.type) && (
          <input
            type={field.type}
            required={field.required}
            maxLength={field.type === "number" ? 20 : 100}
            value={responses[field.id] || ""}
            onChange={(e) => handleChange(field.id, e.target.value)}
            placeholder={field.placeholder || t("placeholderText")}
            className={`w-full bg-background border rounded-xl px-4 py-3 text-sm outline-none transition-colors ${
              isInvalid
                ? "border-red-400 focus:border-red-500"
                : "border-outline-variant/50 focus:border-primary"
            }`}
          />
        )}

        {field.type === "tel" && (
          <div
            className={`flex w-full bg-background border rounded-xl overflow-hidden transition-colors ${
              isInvalid
                ? "border-red-400 focus-within:border-red-500 focus-within:ring-1 focus-within:ring-red-500"
                : "border-outline-variant/50 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary"
            }`}
          >
            <div className="flex items-center justify-center px-4 bg-surface-variant/30 text-sm font-bold border-r border-inherit">
              +62
            </div>
            <input
              type="tel"
              required={field.required}
              maxLength={15}
              value={
                responses[field.id]
                  ? responses[field.id].replace(/^\+62/, "")
                  : ""
              }
              onChange={(e) => {
                const val = e.target.value.replace(/\D/g, "");
                if (val) {
                  handleChange(field.id, `+62${val}`);
                } else {
                  handleChange(field.id, "");
                }
              }}
              placeholder={field.placeholder || t("placeholderPhone")}
              className="flex-1 min-w-0 bg-transparent px-3 sm:px-4 py-3 text-sm outline-none w-full"
            />
          </div>
        )}

        {field.type === "textarea" && (
          <textarea
            required={field.required}
            maxLength={500}
            value={responses[field.id] || ""}
            onChange={(e) => handleChange(field.id, e.target.value)}
            placeholder={field.placeholder || t("placeholderText")}
            className={`w-full bg-background border rounded-xl px-4 py-3 text-sm outline-none min-h-[120px] transition-colors ${
              isInvalid
                ? "border-red-400 focus:border-red-500"
                : "border-outline-variant/50 focus:border-primary"
            }`}
          />
        )}

        {field.type === "select" && (
          <select
            required={field.required}
            value={responses[field.id] || ""}
            onChange={(e) => handleChange(field.id, e.target.value)}
            className={`w-full bg-background border rounded-xl px-4 py-3 text-sm outline-none transition-colors ${
              isInvalid
                ? "border-red-400 focus:border-red-500"
                : "border-outline-variant/50 focus:border-primary"
            }`}
          >
            <option value="">
              {field.placeholder || t("selectPlaceholder")}
            </option>
            {(field.options || [])
              .map((o) => o.trim())
              .filter(Boolean)
              .map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
          </select>
        )}

        {field.type === "repeater" && (() => {
          const subFields = getRepeaterSubFields(field);
          const minItems = Math.max(field.required ? 1 : 0, field.min_items ?? (field.required ? 1 : 0));
          const maxItems = Math.min(30, Math.max(minItems || 1, field.max_items ?? 10));
          const initialCount = Math.max(1, minItems);
          const itemLabel = field.item_label?.trim() || t("repeaterDefaultLabel");
          const hasActiveSlotRules = selectedItems.some((it) =>
            isSlotRulesActive(it.quota_rules)
          );
          const lockedJurusan =
            hasActiveSlotRules &&
            responses[SLOT_JURUSAN_FIELD_ID] &&
            responses[SLOT_JURUSAN_FIELD_ID] !== MIXED_JURUSAN_VALUE
              ? responses[SLOT_JURUSAN_FIELD_ID]
              : "";
          const lockedAngkatan = hasActiveSlotRules
            ? responses[SLOT_ANGKATAN_FIELD_ID] || ""
            : "";

          const applyLocksToRow = (row: Record<string, string>) => {
            const next = { ...row };
            for (const sf of subFields) {
              const locked = getAutoLockedRepeaterValue(sf, lockedJurusan, lockedAngkatan);
              if (locked !== null) next[sf.key] = locked;
            }
            return next;
          };

          const parsedRows = parseRepeaterValue(responses[field.id]);
          const rows: Record<string, string>[] =
            parsedRows && parsedRows.length > 0
              ? parsedRows.map(applyLocksToRow)
              : Array.from({ length: initialCount }, () =>
                  applyLocksToRow(createEmptyRepeaterRow(subFields))
                );

          const commitRows = (nextRows: Record<string, string>[]) => {
            const hasEditableContent = nextRows.some((r) =>
              subFields.some((sf) => {
                const locked = getAutoLockedRepeaterValue(sf, lockedJurusan, lockedAngkatan);
                if (locked !== null) return false;
                return Boolean((r[sf.key] || "").trim());
              })
            );
            handleChange(
              field.id,
              hasEditableContent ? JSON.stringify(nextRows.map(applyLocksToRow)) : ""
            );
          };

          const updateCell = (rowIndex: number, key: string, val: string) => {
            const nextRows = rows.map((row, i) =>
              i === rowIndex ? { ...row, [key]: val } : row
            );
            commitRows(nextRows);
          };

          const addRow = () => {
            if (rows.length >= maxItems) return;
            const nextRows = [
              ...rows,
              applyLocksToRow(createEmptyRepeaterRow(subFields)),
            ];
            handleChange(field.id, JSON.stringify(nextRows));
          };

          const removeRow = (rowIndex: number) => {
            if (rows.length <= Math.max(1, minItems)) return;
            const nextRows = rows.filter((_, i) => i !== rowIndex);
            commitRows(nextRows);
          };

          const gridColsClass =
            subFields.length === 1
              ? "grid-cols-1"
              : subFields.length === 2
                ? "grid-cols-1 sm:grid-cols-2"
                : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

          return (
            <div className="space-y-3">
              {field.placeholder && (
                <p className="text-xs text-on-surface-variant leading-relaxed">
                  {field.placeholder}
                </p>
              )}

              <div className="space-y-2.5">
                {rows.map((row, rowIdx) => (
                  <div
                    key={rowIdx}
                    className={`p-3.5 sm:p-4 rounded-xl border bg-surface-variant/10 space-y-3 transition-colors ${
                      isInvalid
                        ? "border-red-300"
                        : "border-outline-variant/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary">
                        <span className="w-5 h-5 rounded-full bg-primary/10 text-primary flex items-center justify-center text-[11px]">
                          {rowIdx + 1}
                        </span>
                        {itemLabel} {rowIdx + 1}
                      </span>
                      {rows.length > Math.max(1, minItems) && (
                        <button
                          type="button"
                          onClick={() => removeRow(rowIdx)}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600 hover:bg-red-50 px-2 py-1 rounded-lg transition-colors"
                          title={t("repeaterRemoveBtn")}
                        >
                          <FiTrash2 size={13} />
                          <span>{t("repeaterRemoveBtn")}</span>
                        </button>
                      )}
                    </div>

                    <div className={`grid ${gridColsClass} gap-2.5`}>
                      {subFields.map((sf) => {
                        const sfOptions =
                          sf.type === "select" && Array.isArray(sf.options)
                            ? sf.options.map((o) => o.trim()).filter(Boolean)
                            : [];
                        const lockedVal = getAutoLockedRepeaterValue(
                          sf,
                          lockedJurusan,
                          lockedAngkatan
                        );
                        return (
                          <div key={sf.key} className="space-y-1">
                            <label className="text-xs font-semibold text-on-surface-variant flex items-center justify-between gap-1">
                              <span>
                                {sf.label}
                                {sf.required !== false && (
                                  <span className="text-red-500 ml-0.5">*</span>
                                )}
                              </span>
                              {lockedVal !== null && (
                                <span className="text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                                  {t("slotAutoBadge")}
                                </span>
                              )}
                            </label>
                            {lockedVal !== null ? (
                              <input
                                type="text"
                                readOnly
                                value={lockedVal}
                                className="w-full bg-surface-variant/30 border border-outline-variant/40 text-on-surface font-semibold rounded-xl px-3.5 py-2.5 text-sm outline-none cursor-not-allowed"
                              />
                            ) : sf.type === "select" && sfOptions.length > 0 ? (
                              <select
                                value={row[sf.key] || ""}
                                onChange={(e) => updateCell(rowIdx, sf.key, e.target.value)}
                                className="w-full bg-background border border-outline-variant/50 focus:border-primary rounded-xl px-3.5 py-2.5 text-sm outline-none transition-colors"
                              >
                                <option value="">
                                  {sf.placeholder || t("selectPlaceholder")}
                                </option>
                                {sfOptions.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                maxLength={200}
                                value={row[sf.key] || ""}
                                onChange={(e) => updateCell(rowIdx, sf.key, e.target.value)}
                                placeholder={sf.placeholder || sf.label}
                                className="w-full bg-background border border-outline-variant/50 focus:border-primary rounded-xl px-3.5 py-2.5 text-sm outline-none transition-colors"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {rows.length < maxItems ? (
                  <button
                    type="button"
                    onClick={addRow}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-primary/10 hover:bg-primary/15 px-3.5 py-2 rounded-xl transition-colors"
                  >
                    <FiPlus size={14} />
                    <span>{t("repeaterAddBtn", { label: itemLabel })}</span>
                  </button>
                ) : (
                  <span className="text-xs text-on-surface-variant">
                    {t("repeaterMaxReached", {
                      max: maxItems,
                      label: itemLabel.toLowerCase(),
                    })}
                  </span>
                )}

                <span className="text-[11px] font-semibold text-on-surface-variant">
                  {rows.length} / {maxItems}
                  {minItems > 1 ? ` (${t("repeaterMinHint", { min: minItems })})` : ""}
                </span>
              </div>
            </div>
          );
        })()}

        {field.type === "file" && (
          <div className="space-y-1.5">
            <input
              type="url"
              id={field.id}
              required={field.required}
              maxLength={500}
              value={responses[field.id] || ""}
              onChange={(e) => handleChange(field.id, e.target.value)}
              placeholder={
                field.placeholder ||
                "https://drive.google.com/... atau https://notion.so/..."
              }
              className={`w-full bg-background border rounded-xl px-4 py-3 text-sm outline-none transition-colors ${
                isInvalid
                  ? "border-red-400 focus:border-red-500"
                  : "border-outline-variant/50 focus:border-primary"
              }`}
            />
            <p className="text-[11px] text-on-surface-variant flex items-start gap-1.5">
              <FiLink size={12} className="shrink-0 mt-0.5" />
              <span>{t("fileHint")}</span>
            </p>
          </div>
        )}

        {field.type === "image" && (
          <PublicImageField
            fieldId={field.id}
            agendaId={agenda.id}
            locale={locale}
            t={t}
            value={responses[field.id] || ""}
            placeholder={field.placeholder}
            isInvalid={isInvalid}
            onChange={(val) => handleChange(field.id, val)}
            onErrorToast={showErrorToast}
          />
        )}

        {isInvalid && (
          <div className="text-red-600 text-xs font-bold flex items-center gap-1.5 mt-2">
            <FiAlertCircle size={14} />
            {t("questionError")} {errorMsg}
          </div>
        )}
      </div>
    );
  };

  if (isSuccess) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-8 pb-24 lg:pb-8 text-center">
        <div className="w-40 h-40 sm:w-48 sm:h-48 mx-auto mb-2">
          <SafeLottie src="/animations/Succes.lottie" autoplay />
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-on-surface mb-4">
          {t("successTitle")}
        </h1>
        <p className="text-on-surface-variant text-base sm:text-lg mb-6">
          {t("successDescPart1")}{" "}
          <strong className="text-on-surface">{displayTitle}</strong>.{" "}
          {t("successDescPart2")}
        </p>
        {submittedItemNames.length > 0 && (
          <div className="inline-flex flex-wrap items-center justify-center gap-2 mb-6 bg-emerald-50 border border-emerald-200 px-4 py-2.5 rounded-2xl max-w-full">
            <span className="text-xs font-bold text-emerald-800">
              {isVolunteer ? t("selectedPositionsSummary") : t("selectedCompetitionsSummary")}
            </span>
            {submittedItemNames.map((name) => (
              <span
                key={name}
                className="text-xs font-extrabold bg-emerald-600 text-white px-3 py-1 rounded-full"
              >
                {name}
              </span>
            ))}
          </div>
        )}
        {currentUser && (
          <div className="max-w-lg mx-auto mb-7 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-start flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
              <FiClock size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-extrabold text-amber-900">
                {t("statusPendingBadge")}
              </p>
              <p className="text-xs text-amber-800/90 mt-1 leading-relaxed">
                {t("successPendingHint")}
              </p>
            </div>
          </div>
        )}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
          {currentUser && (
            <Link
              href="/dashboard/kegiatan"
              className="inline-flex items-center justify-center gap-2 bg-primary text-white font-bold px-6 sm:px-7 py-3.5 rounded-xl hover:bg-primary/90 transition-all hover:-translate-y-0.5 hover:shadow-lg text-sm"
            >
              <FiGrid size={16} />
              <span>{t("viewStatusDashboard")}</span>
            </Link>
          )}
          <Link
            href={`/agenda/${agenda.id}`}
            className={`inline-flex items-center justify-center font-bold px-6 sm:px-7 py-3.5 rounded-xl transition-all text-sm ${
              currentUser
                ? "bg-surface border border-outline-variant/40 text-on-surface hover:border-primary hover:text-primary"
                : "bg-primary text-white hover:bg-primary/90 hover:-translate-y-0.5 hover:shadow-lg"
            }`}
          >
            {t("backToDetail")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-5 pb-24 lg:pb-8">
      <div className="mb-4 sm:mb-6">
        <button
          type="button"
          onClick={() => requestLeave(`/agenda/${agenda.id}`)}
          className="inline-flex items-center gap-2 text-on-surface-variant hover:text-primary transition-colors font-medium text-sm cursor-pointer"
        >
          <FiArrowLeft size={16} /> {t("backToDetail")}
        </button>
      </div>

      <div className="bg-surface rounded-2xl md:rounded-3xl border border-outline-variant/30 shadow-lg overflow-hidden">
        {/* HEADER */}
        <div className="bg-primary p-5 sm:p-6 md:p-8 text-white">
          <span className="inline-block bg-white/20 text-white text-[10px] md:text-xs font-bold px-3 py-1.5 rounded-full uppercase tracking-wider mb-3 sm:mb-4">
            {t("formLabel")}
          </span>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold mb-2 break-words leading-tight">
            {displayTitle}
          </h1>
          <p className="text-white/80 text-xs sm:text-sm">
            {isNotYetOpen
              ? t("notOpenMsg")
              : isClosed
              ? t("closedMsg")
              : isQuotaFull
              ? t("fullMsg")
              : agenda.registration_open_at || agenda.deadline
              ? [
                  agenda.registration_open_at
                    ? `${t("opensAtLabel")} ${formatDeadlineWib(agenda.registration_open_at, locale)}`
                    : null,
                  agenda.deadline
                    ? `${t("deadlineMsg")}: ${formatDeadlineWib(agenda.deadline, locale)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" • ")
              : t("fillBelow")}
          </p>
        </div>

        {/* BODY */}
        <div className="p-4 sm:p-6 md:p-8">
          {inAppBrowser && (
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50/90 border border-amber-200 px-3.5 py-2 text-xs text-amber-900 leading-snug">
              <FiExternalLink size={14} className="shrink-0 text-amber-700" aria-hidden="true" />
              <span>{t("inAppBrowserHint")}</span>
            </div>
          )}
          {isNotYetOpen ? (
            <div className="bg-amber-50 text-amber-800 p-6 rounded-xl border border-amber-200 flex flex-col items-center text-center">
              <FiClock size={32} className="mb-3" />
              <h3 className="font-bold text-lg mb-1">{t("regNotOpen")}</h3>
              <p className="text-sm opacity-90">
                {t("cannotSubmitNotOpen")}
                {agenda.registration_open_at
                  ? ` (${t("opensAtLabel")} ${formatDeadlineWib(agenda.registration_open_at, locale)})`
                  : ""}
              </p>
            </div>
          ) : isClosed || isQuotaFull ? (
            <div className="bg-red-50 text-red-600 p-6 rounded-xl border border-red-200 flex flex-col items-center text-center">
              <FiAlertCircle size={32} className="mb-3" />
              <h3 className="font-bold text-lg mb-1">
                {isQuotaFull ? t("quotaFull") : t("regClosed")}
              </h3>
              <p className="text-sm opacity-80">
                {t("cannotSubmit")}
                {isClosed && agenda.deadline ? ` (${t("closedAtLabel")} ${formatDeadlineWib(agenda.deadline, locale)})` : ""}
              </p>
            </div>
          ) : requiresLogin && !currentUser ? (
            <div className="bg-primary/5 border border-primary/20 p-6 md:p-8 rounded-2xl flex flex-col items-center text-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
                <FiLock size={26} />
              </div>
              <div className="max-w-md space-y-1.5">
                <h3 className="font-extrabold text-lg text-on-surface">
                  {t("loginRequiredTitle")}
                </h3>
                <p className="text-xs sm:text-sm text-on-surface-variant leading-relaxed">
                  {t("loginRequiredDesc")}
                </p>
              </div>
              <NativeLink
                href={`/masuk?next=${encodeURIComponent(
                  `/${locale}/agenda/${agenda.id}/apply${
                    preselectedItemId ? `?item=${preselectedItemId}` : ""
                  }`
                )}`}
                className="inline-flex items-center gap-2 bg-primary text-white font-bold text-sm px-6 py-3 rounded-xl hover:bg-primary/90 transition-all shadow-md"
              >
                <FiLogIn size={16} /> {t("loginNowBtn")}
              </NativeLink>
            </div>
          ) : isAdminAccount ? (
            <div className="bg-amber-50 border border-amber-200 p-6 md:p-8 rounded-2xl flex flex-col items-center text-center gap-4 text-amber-950">
              <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <FiAlertTriangle size={26} />
              </div>
              <div className="max-w-md space-y-1.5">
                <h3 className="font-extrabold text-lg">
                  {t("adminBlockedTitle")}
                </h3>
                <p className="text-xs sm:text-sm text-amber-900/85 leading-relaxed">
                  {t("adminBlockedDesc")}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 w-full sm:w-auto">
                <Link
                  href={`/agenda/${agenda.id}`}
                  className="inline-flex items-center justify-center gap-2 bg-primary text-white font-bold px-5 py-2.5 rounded-xl hover:bg-primary/90 transition-colors text-xs sm:text-sm"
                >
                  {t("backToDetail")}
                </Link>
                <NativeLink
                  href="/admin/kegiatan"
                  className="inline-flex items-center justify-center bg-white border border-amber-300 text-amber-900 font-bold px-5 py-2.5 rounded-xl hover:bg-amber-100/60 transition-colors text-xs sm:text-sm"
                >
                  {t("openAdminPortal")}
                </NativeLink>
              </div>
            </div>
          ) : (!hasItems && hasExistingAgendaApplication) || (hasItems && !allowMultiple && appliedItemSet.size > 0) ? (
            <div className="bg-emerald-50 text-emerald-800 p-5 sm:p-6 rounded-2xl border border-emerald-200 flex flex-col items-center text-center gap-2">
              <FiCheckCircle size={32} className="text-emerald-600" />
              <h3 className="font-bold text-lg">{t("alreadyRegisteredTitle")}</h3>
              <p className="text-sm opacity-90 max-w-md">{t("alreadyRegisteredDesc")}</p>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 w-full sm:w-auto mt-3">
                <Link
                  href="/dashboard/kegiatan"
                  className="inline-flex items-center justify-center gap-2 bg-primary text-white font-bold px-5 py-2.5 rounded-xl hover:bg-primary/90 transition-colors text-xs sm:text-sm"
                >
                  <FiGrid size={15} />
                  <span>{t("viewStatusDashboard")}</span>
                </Link>
                <Link
                  href={`/agenda/${agenda.id}`}
                  className="inline-flex items-center justify-center bg-white border border-emerald-300 text-emerald-900 font-bold px-5 py-2.5 rounded-xl hover:bg-emerald-100/60 transition-colors text-xs sm:text-sm"
                >
                  {t("backToDetail")}
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6" noValidate>
              {currentUser && (
                <div className="p-3 sm:p-4 rounded-xl bg-primary/5 border border-primary/20 flex flex-col gap-2 text-xs">
                  <div className="flex items-start sm:items-center gap-2 text-on-surface min-w-0">
                    <FiUser size={14} className="text-primary shrink-0 mt-0.5 sm:mt-0" />
                    <span className="min-w-0 break-words leading-relaxed">
                      {t("loggedInAs")}:{" "}
                      <strong className="font-bold break-all">
                        {currentUser.email || currentUser.fullName}
                      </strong>
                    </span>
                  </div>
                  <div className="inline-flex items-start sm:items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg font-semibold w-fit max-w-full leading-snug">
                    <FiClock size={12} className="shrink-0 mt-0.5 sm:mt-0" />
                    <span>{t("pendingStatusNotice")}</span>
                  </div>
                </div>
              )}
              {/* PILIHAN POSISI / CABANG LOMBA */}
              {hasItems && (
                <div
                  id="field-wrapper-items"
                  className={`p-3.5 sm:p-4 md:p-5 rounded-2xl border space-y-3 transition-colors ${
                    itemError
                      ? "bg-red-50/50 border-red-400"
                      : "bg-primary/5 border-primary/20"
                  }`}
                >
                  <div>
                    <label className="text-sm font-extrabold text-on-surface flex items-center gap-1.5">
                      {isVolunteer
                        ? t("selectPositionLabel")
                        : allowMultiple
                        ? t("selectCompetitionMultiLabel")
                        : t("selectCompetitionLabel")}
                      <span className="text-red-500">*</span>
                    </label>
                    <p className="text-xs text-on-surface-variant mt-0.5">
                      {isVolunteer
                        ? t("selectPositionHint")
                        : allowMultiple
                        ? t("selectCompetitionMultiHint")
                        : t("selectCompetitionHint")}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(() => {
                      const translatedById = new Map(items.map((it) => [it.id, it]));
                      const groups = groupAgendaItems(rawItems);
                      return groups.map((group) => {
                        if (!group.isGrouped) {
                          const item = translatedById.get(group.variants[0].item.id) || group.variants[0].item;
                          const filled = item.filled_count || 0;
                          const hasQuota = typeof item.quota === "number";
                          const isFull = hasQuota && filled >= item.quota!;
                          const isAlreadyApplied = appliedItemSet.has(item.id);
                          const isDisabled = isFull || isAlreadyApplied;
                          const remaining = hasQuota ? Math.max(0, item.quota! - filled) : null;
                          const isChecked = selectedItemIds.includes(item.id);
                          const pct =
                            hasQuota && item.quota! > 0
                              ? Math.min(100, Math.round((filled / item.quota!) * 100))
                              : 0;

                          return (
                            <button
                              key={item.id}
                              type="button"
                              disabled={isDisabled}
                              onClick={() => toggleItemSelection(item)}
                              className={`text-left p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
                                isDisabled
                                  ? "bg-surface-variant/30 border-outline-variant/30 opacity-60 cursor-not-allowed"
                                  : isChecked
                                  ? "bg-surface border-primary ring-2 ring-primary/25 shadow-xs"
                                  : "bg-surface border-outline-variant/40 hover:border-primary/50"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2 w-full">
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <div
                                    className={`mt-0.5 w-4 h-4 shrink-0 border flex items-center justify-center transition-colors ${
                                      allowMultiple ? "rounded" : "rounded-full"
                                    } ${
                                      isChecked
                                        ? "bg-primary border-primary text-white"
                                        : "border-outline-variant bg-background"
                                    }`}
                                  >
                                    {isChecked && <FiCheck size={11} />}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="font-bold text-sm text-on-surface leading-snug break-words">
                                      {item.name}
                                    </p>
                                    {(agenda.type === "event" || agenda.type === "lomba") && (
                                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-on-surface-variant mt-0.5">
                                        {item.participant_type === "tim" ? (
                                          <>
                                            <FiUsers size={10} /> {t("teamCategory")}
                                          </>
                                        ) : (
                                          <>
                                            <FiUser size={10} /> {t("individualCategory")}
                                          </>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <span
                                  className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase ${
                                    isAlreadyApplied
                                      ? "bg-primary/15 text-primary"
                                      : isFull
                                      ? "bg-rose-100 text-rose-700"
                                      : "bg-emerald-100 text-emerald-700"
                                  }`}
                                >
                                  {isAlreadyApplied
                                    ? t("alreadyRegisteredBadge")
                                    : isFull
                                    ? t("fullBadge")
                                    : hasQuota
                                    ? t("leftBadge", { count: remaining ?? 0 })
                                    : t("openBadge")}
                                </span>
                              </div>

                              <div className="w-full space-y-1 pt-1">
                                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-on-surface-variant">
                                  <span>
                                    {t("filledLabel")} <strong className="text-on-surface">{filled}</strong>
                                    {hasQuota ? ` / ${item.quota}` : ""}
                                  </span>
                                  <span>
                                    {hasQuota ? t("neededLabel", { count: item.quota ?? 0 }) : t("unlimitedLabel")}
                                  </span>
                                </div>
                                {hasQuota && (
                                  <div className="w-full h-1.5 rounded-full bg-surface-variant/50 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        isFull
                                          ? "bg-rose-500"
                                          : pct >= 80
                                          ? "bg-amber-500"
                                          : "bg-emerald-500"
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            </button>
                          );
                        }

                        const firstTranslated =
                          translatedById.get(group.variants[0].item.id) || group.variants[0].item;
                        const translatedSplit = splitItemVariantName(firstTranslated.name);
                        const groupTitle = translatedSplit.baseName || group.baseName;
                        const hasTotalQuota = group.totalQuota !== null;
                        const allFull = group.variants.every((v) => {
                          const q = v.item.quota;
                          return typeof q === "number" && (v.item.filled_count || 0) >= q;
                        });
                        const totalRemaining = hasTotalQuota
                          ? Math.max(0, (group.totalQuota || 0) - group.totalFilled)
                          : null;
                        const totalPct =
                          hasTotalQuota && (group.totalQuota || 0) > 0
                            ? Math.min(100, Math.round((group.totalFilled / group.totalQuota!) * 100))
                            : 0;
                        const anyChecked = group.variants.some((v) =>
                          selectedItemIds.includes(v.item.id)
                        );

                        return (
                          <div
                            key={group.key}
                            className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                              anyChecked
                                ? "bg-surface border-primary ring-2 ring-primary/25 shadow-xs"
                                : "bg-surface border-outline-variant/40 hover:border-primary/40"
                            }`}
                          >
                            <div className="space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="font-bold text-sm text-on-surface leading-snug break-words">
                                    {groupTitle}
                                  </p>
                                  {(agenda.type === "event" || agenda.type === "lomba") && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-on-surface-variant mt-0.5">
                                      {firstTranslated.participant_type === "tim" ? (
                                        <>
                                          <FiUsers size={10} /> {t("teamCategory")}
                                        </>
                                      ) : (
                                        <>
                                          <FiUser size={10} /> {t("individualCategory")}
                                        </>
                                      )}
                                    </span>
                                  )}
                                </div>
                                <span
                                  className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase ${
                                    allFull
                                      ? "bg-rose-100 text-rose-700"
                                      : "bg-emerald-100 text-emerald-700"
                                  }`}
                                >
                                  {allFull
                                    ? t("fullBadge")
                                    : hasTotalQuota
                                    ? t("leftBadge", { count: totalRemaining ?? 0 })
                                    : t("openBadge")}
                                </span>
                              </div>

                              <div className="w-full space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-on-surface-variant">
                                  <span>
                                    {t("filledLabel")}{" "}
                                    <strong className="text-on-surface">{group.totalFilled}</strong>
                                    {hasTotalQuota ? ` / ${group.totalQuota}` : ""}
                                  </span>
                                  <span>
                                    {hasTotalQuota
                                      ? t("neededLabel", { count: group.totalQuota ?? 0 })
                                      : t("unlimitedLabel")}
                                  </span>
                                </div>
                                {hasTotalQuota && (
                                  <div className="w-full h-1.5 rounded-full bg-surface-variant/50 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        allFull
                                          ? "bg-rose-500"
                                          : totalPct >= 80
                                          ? "bg-amber-500"
                                          : "bg-emerald-500"
                                      }`}
                                      style={{ width: `${totalPct}%` }}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-outline-variant/25">
                              {group.variants.map((v) => {
                                const trItem = translatedById.get(v.item.id) || v.item;
                                const vSplit = splitItemVariantName(trItem.name);
                                const vLabel = localizeVariantLabel(
                                  v.variantLabel,
                                  locale,
                                  vSplit.variantLabel
                                );
                                const vFilled = trItem.filled_count || 0;
                                const vHasQuota = typeof trItem.quota === "number";
                                const vFull = vHasQuota && vFilled >= trItem.quota!;
                                const vApplied = appliedItemSet.has(trItem.id);
                                const vDisabled = vFull || vApplied;
                                const vChecked = selectedItemIds.includes(trItem.id);
                                const vRem = vHasQuota ? Math.max(0, trItem.quota! - vFilled) : null;

                                return (
                                  <button
                                    key={trItem.id}
                                    type="button"
                                    disabled={vDisabled}
                                    onClick={() => toggleItemSelection(trItem)}
                                    className={`text-left px-2.5 py-2 rounded-lg border transition-all flex flex-col gap-0.5 ${
                                      vDisabled
                                        ? "bg-surface-variant/30 border-outline-variant/30 opacity-55 cursor-not-allowed"
                                        : vChecked
                                        ? "bg-primary text-white border-primary shadow-2xs"
                                        : "bg-background border-outline-variant/50 hover:border-primary/60 text-on-surface"
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1.5">
                                      <span className="text-xs font-bold truncate">{vLabel}</span>
                                      <span
                                        className={`w-3.5 h-3.5 shrink-0 border flex items-center justify-center ${
                                          allowMultiple ? "rounded" : "rounded-full"
                                        } ${
                                          vChecked
                                            ? "bg-white border-white text-primary"
                                            : "border-outline-variant bg-surface"
                                        }`}
                                      >
                                        {vChecked && <FiCheck size={9} />}
                                      </span>
                                    </div>
                                    <span
                                      className={`text-[10px] font-semibold ${
                                        vChecked ? "text-white/90" : "text-on-surface-variant"
                                      }`}
                                    >
                                      {vApplied
                                        ? t("alreadyRegisteredBadge")
                                        : vFull
                                        ? t("fullBadge")
                                        : vHasQuota
                                        ? `${vFilled}/${trItem.quota} (${t("leftBadge", { count: vRem ?? 0 })})`
                                        : `${vFilled} • ${t("openBadge")}`}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>

                  {itemError && (
                    <div className="text-red-600 text-xs font-bold flex items-center gap-1.5">
                      <FiAlertCircle size={14} /> {itemError}
                    </div>
                  )}

                  {isMultiCompetition && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex items-start gap-2.5 text-xs leading-relaxed">
                      <FiAlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        {existingAppliedItemNames.length > 0 ? (
                          <p className="font-bold">
                            {t("multiCompAlreadyTitle", {
                              items: existingAppliedItemNames.join(", "),
                            })}
                          </p>
                        ) : (
                          <p className="font-bold">
                            {t("multiCompMultipleTitle", { count: selectedItems.length })}
                          </p>
                        )}
                        <p className="text-[11px] text-amber-900/90">
                          {t("multiCompConflictDesc")}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!hasConfiguredQuestions ? (
                <div className="text-center p-8 bg-surface-variant/20 rounded-xl text-on-surface-variant text-sm">
                  {t("noQuestions")}
                </div>
              ) : (
                <>
                  {fields.length > 0 && (
                    <div className="space-y-4">
                      {hasAnyItemExtraFields && (
                        <div className="pb-1 border-b border-outline-variant/20">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider text-on-surface-variant">
                            {t("generalInfoTitle")}
                          </h3>
                        </div>
                      )}
                      {fields.map((field) => renderFormField(field))}
                    </div>
                  )}

                  {hasItems && hasAnyItemDetails && selectedItems.length === 0 && (
                    <div className="p-4 rounded-xl bg-surface-variant/20 border border-dashed border-outline-variant/50 text-xs text-on-surface-variant text-center">
                      {isVolunteer ? t("selectItemPromptVol") : t("selectItemPromptComp")}
                    </div>
                  )}

                  {selectedItemSections.map(({ item, extra, questionCount }) => (
                    <div
                      key={item.id}
                      className="p-4 sm:p-5 rounded-2xl border border-primary/25 bg-primary/[0.03] space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-primary/15">
                        <div className="min-w-0">
                          <p className="text-[11px] font-extrabold uppercase tracking-wider text-primary">
                            {extra.length > 0
                              ? isVolunteer
                                ? t("specialQuestionsVol")
                                : t("specialQuestionsComp")
                              : isVolunteer
                              ? t("selectedPositionDetails")
                              : t("competitionRules")}
                          </p>
                          <h3 className="text-base font-extrabold text-on-surface break-words">
                            {item.name}
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {(() => {
                            const safeRulebook = getSafeHttpsUrl(item.rulebook_url);
                            if (!safeRulebook) return null;
                            return (
                              <a
                                href={safeRulebook.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-secondary/15 text-secondary hover:bg-secondary/25 transition-colors"
                              >
                                <FiExternalLink size={11} /> {t("rulebook")}
                              </a>
                            );
                          })()}
                          {questionCount > 0 && (
                            <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-primary/10 text-primary">
                              {t("questionsCount", { count: questionCount })}
                            </span>
                          )}
                        </div>
                      </div>
                      {item.description?.trim() && (
                        <div className="p-3.5 rounded-xl bg-surface border border-outline-variant/40 text-xs sm:text-sm text-on-surface-variant leading-relaxed whitespace-pre-line">
                          {item.description}
                        </div>
                      )}
                      {isSlotRulesActive(item.quota_rules) && (() => {
                        const rules = item.quota_rules;
                        const counts = item.slot_counts || {};
                        const selectedAngkatan = responses[SLOT_ANGKATAN_FIELD_ID] || "";
                        const selectedJurusan = responses[SLOT_JURUSAN_FIELD_ID] || "";
                        const alloc =
                          selectedAngkatan && selectedJurusan
                            ? resolveSlotAllocation({
                                rules,
                                quota: item.quota,
                                counts,
                                totalActive: item.filled_count || 0,
                                angkatan: selectedAngkatan,
                                jurusan: selectedJurusan,
                              })
                            : null;

                        return (
                          <div
                            id={`slot-rule-box-${item.id}`}
                            className="p-4 rounded-xl bg-surface border border-indigo-200/80 space-y-3.5"
                          >
                            <div>
                              <p className="text-xs font-extrabold text-indigo-950">
                                {t("slotBoxTitle")}
                                <span className="text-red-500 ml-1">*</span>
                              </p>
                              <p className="text-[11px] text-on-surface-variant mt-0.5">
                                {t("slotBoxSubtitle")}
                              </p>
                            </div>

                            <div className="space-y-2">
                              <p className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                                1. {t("slotStepBatch")}
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {rules.angkatan_options.map((ang) => {
                                  const active = selectedAngkatan === ang;
                                  const hasPrefix = /^(angkatan|batch)\b/i.test(ang.trim());
                                  const displayAng = hasPrefix
                                    ? ang
                                    : t("slotBatchLabel", { batch: ang });
                                  return (
                                    <button
                                      key={ang}
                                      type="button"
                                      onClick={() => {
                                        handleChange(SLOT_ANGKATAN_FIELD_ID, ang);
                                        if (
                                          selectedJurusan === MIXED_JURUSAN_VALUE &&
                                          !isMixedOptionAvailable(rules, ang, counts)
                                        ) {
                                          handleChange(SLOT_JURUSAN_FIELD_ID, "");
                                        }
                                      }}
                                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                                        active
                                          ? "bg-primary text-white border-primary shadow-2xs"
                                          : "bg-background text-on-surface border-outline-variant/60 hover:border-primary/60"
                                      }`}
                                    >
                                      {displayAng}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="space-y-2">
                              <p className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                                2. {t("slotStepMajor")}
                              </p>
                              <div className="flex flex-wrap gap-2">
                                {rules.jurusan_options.map((jur) => {
                                  const active = selectedJurusan === jur;
                                  const wajibUsed = selectedAngkatan
                                    ? counts[getWajibBucketKey(selectedAngkatan, jur)] || 0
                                    : 0;
                                  const wajibRem = Math.max(0, rules.per_class_quota - wajibUsed);
                                  return (
                                    <button
                                      key={jur}
                                      type="button"
                                      onClick={() => handleChange(SLOT_JURUSAN_FIELD_ID, jur)}
                                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-2 ${
                                        active
                                          ? "bg-primary text-white border-primary shadow-2xs"
                                          : "bg-background text-on-surface border-outline-variant/60 hover:border-primary/60"
                                      }`}
                                    >
                                      <span>{jur}</span>
                                      {selectedAngkatan && (
                                        <span
                                          className={`text-[10px] px-1.5 py-0.5 rounded-md font-bold ${
                                            active
                                              ? "bg-white/20 text-white"
                                              : wajibRem > 0
                                                ? "bg-emerald-100 text-emerald-800"
                                                : "bg-amber-100 text-amber-900"
                                          }`}
                                        >
                                          {wajibRem > 0
                                            ? t("slotWajibLeft", { count: wajibRem })
                                            : t("slotWajibFull")}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}

                                {isMixedOptionAvailable(rules, selectedAngkatan, counts) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleChange(SLOT_JURUSAN_FIELD_ID, MIXED_JURUSAN_VALUE)
                                    }
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${
                                      selectedJurusan === MIXED_JURUSAN_VALUE
                                        ? "bg-primary text-white border-primary shadow-2xs"
                                        : "bg-background text-on-surface border-outline-variant/60 hover:border-primary/60"
                                    }`}
                                  >
                                    <FiUsers size={12} />
                                    <span>
                                      {t("slotMixedLabel", {
                                        majors: rules.jurusan_options.join(" + "),
                                      })}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {alloc && (
                              <div
                                className={`p-3 rounded-xl border text-xs leading-relaxed ${
                                  alloc.kind === "wajib"
                                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                                    : alloc.kind === "tambahan"
                                      ? "bg-amber-50 border-amber-200 text-amber-950"
                                      : "bg-rose-50 border-rose-200 text-rose-900"
                                }`}
                              >
                                {alloc.kind === "wajib" ? (
                                  <div className="flex items-start gap-2">
                                    <FiCheckCircle size={15} className="shrink-0 mt-0.5 text-emerald-600" />
                                    <div>
                                      <p className="font-bold">
                                        {t("slotAutoWajib", {
                                          batch: alloc.angkatan,
                                          major: alloc.jurusan,
                                        })}
                                      </p>
                                      {selectedJurusan === MIXED_JURUSAN_VALUE && (
                                        <p className="mt-1 text-[11px] opacity-90">
                                          {t("slotAutoWajibMixedHint", {
                                            batch: alloc.angkatan,
                                            major: alloc.jurusan,
                                          })}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                ) : alloc.kind === "tambahan" ? (
                                  <div className="flex items-start gap-2">
                                    <FiZap size={15} className="shrink-0 mt-0.5 text-amber-600" />
                                    <div>
                                      <p className="font-bold">
                                        {t("slotAutoExtra", { batch: alloc.angkatan })}
                                      </p>
                                      <p className="mt-1 text-[11px] opacity-90">
                                        {t("slotAutoExtraHint")}
                                      </p>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-start gap-2">
                                    <FiSlash size={15} className="shrink-0 mt-0.5 text-rose-600" />
                                    <p className="font-bold">
                                      {alloc.reason === "total_full"
                                        ? t("slotBlockedTotalFull")
                                        : alloc.reason === "extra_locked_all"
                                          ? t("slotBlockedExtraLocked")
                                          : alloc.reason === "angkatan_extra_limit"
                                            ? t("slotBlockedAngkatanLimit", {
                                                batch: selectedAngkatan,
                                                max: rules.max_extra_per_angkatan ?? 0,
                                              })
                                            : alloc.reason === "extra_per_jurusan_only"
                                              ? t("slotBlockedExtraPerJurusanOnly")
                                              : alloc.reason === "extra_mixed_only"
                                                ? t("slotBlockedExtraMixedOnly")
                                                : t("slotBlockedExtraFull")}
                                    </p>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      {extra.map((field) => renderFormField(field))}
                    </div>
                  ))}
                </>
              )}

              {/* Cloudflare Turnstile Captcha */}
              <div
                id="turnstile-wrapper"
                className="flex flex-col items-center justify-center w-full my-4 gap-2"
              >
                <div className="flex justify-center w-full min-h-[65px] overflow-x-auto">
                  <Turnstile
                    key={turnstileKey}
                    ref={turnstileRef}
                    siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ""}
                    onSuccess={handleTurnstileSuccess}
                    onError={handleTurnstileError}
                    onExpire={handleTurnstileExpire}
                    onTimeout={handleTurnstileError}
                    options={turnstileOptions}
                  />
                </div>
                {turnstileFailed && (
                  <div className="flex flex-col items-center gap-1.5 text-center max-w-md px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30">
                    <p className="text-xs text-amber-700 leading-relaxed">
                      {t("errCaptchaLoad")}. {t("errCaptchaLoadHint")}
                    </p>
                    <button
                      type="button"
                      onClick={handleTurnstileReset}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-primary text-white hover:bg-primary/90 transition-colors cursor-pointer"
                    >
                      <FiRefreshCw className="w-3.5 h-3.5" />
                      {t("retryVerificationBtn")}
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-6 border-t border-outline-variant/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {hasItems && selectedItemIds.length > 0 && (
                  <p className="text-xs font-semibold text-primary">
                    {isVolunteer
                      ? t("positionsSelected", { count: selectedItemIds.length })
                      : t("competitionsSelected", { count: selectedItemIds.length })}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isSubmitting || !hasConfiguredQuestions}
                  aria-disabled={isSubmitting || !hasConfiguredQuestions || !turnstileToken}
                  className={`w-full sm:w-auto sm:ml-auto bg-primary text-white font-bold px-8 py-3.5 rounded-xl hover:bg-primary/90 transition-all hover:shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${
                    !turnstileToken && !isSubmitting ? "opacity-80" : ""
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />{" "}
                      {t("submitting")}
                    </>
                  ) : (
                    t("submitBtn")
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Modal Konfirmasi Daftar Lebih dari 1 Cabang Lomba (Peringatan Bentrok Jadwal) */}
      <AnimatePresence>
        {showMultiConfirmModal && (
          <div className="fixed inset-0 z-[115] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 10 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-surface border border-amber-300/70 rounded-2xl sm:rounded-3xl shadow-2xl p-5 sm:p-7 relative text-center"
            >
              <div className="relative mx-auto w-14 h-14 mb-4 flex items-center justify-center">
                <div className="w-14 h-14 rounded-2xl bg-amber-100 text-amber-600 border border-amber-300 flex items-center justify-center">
                  <FiAlertTriangle size={26} />
                </div>
              </div>

              <h3 className="font-black text-base sm:text-lg text-on-surface tracking-tight">
                {t("multiCompModalTitle")}
              </h3>

              <div className="mt-3 text-left p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
                {existingAppliedItemNames.length > 0 && (
                  <div>
                    <p className="font-bold text-[11px] uppercase tracking-wider text-amber-800">
                      {t("multiCompAlreadyLabel")}
                    </p>
                    <p className="font-semibold mt-0.5">{existingAppliedItemNames.join(", ")}</p>
                  </div>
                )}
                {selectedItems.length > 0 && (
                  <div>
                    <p className="font-bold text-[11px] uppercase tracking-wider text-amber-800">
                      {t("multiCompNowLabel")}
                    </p>
                    <p className="font-semibold mt-0.5">
                      {selectedItems.map((it) => it.name).join(", ")}
                    </p>
                  </div>
                )}
                <p className="pt-1.5 border-t border-amber-200/80 leading-relaxed font-medium text-amber-900">
                  {t("multiCompModalNotice")}
                </p>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2.5 mt-5">
                <button
                  type="button"
                  onClick={() => setShowMultiConfirmModal(false)}
                  className="flex-1 py-3 px-4 rounded-xl border border-outline-variant/50 hover:bg-surface-variant/30 text-on-surface text-xs sm:text-sm font-bold transition-all cursor-pointer"
                >
                  {t("multiCompReviewBtn")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    multiConfirmAcceptedRef.current = true;
                    setShowMultiConfirmModal(false);
                    const fakeEvent = {
                      preventDefault: () => {},
                    } as React.FormEvent;
                    void handleSubmit(fakeEvent);
                  }}
                  className="flex-1 py-3 px-4 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs sm:text-sm font-bold transition-all shadow-md cursor-pointer"
                >
                  {t("multiCompConfirmBtn")}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal Konfirmasi Keluar Saat Mengisi Form */}
      <AnimatePresence>
        {showLeaveModal && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 10 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-surface border border-outline-variant/30 rounded-2xl sm:rounded-3xl shadow-2xl p-5 sm:p-7 relative text-center"
            >
              <div className="relative mx-auto w-14 h-14 sm:w-16 sm:h-16 mb-4 flex items-center justify-center">
                <span className="absolute inset-0 rounded-2xl bg-amber-500/15 animate-ping opacity-30" />
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-tr from-amber-500/20 to-amber-500/10 text-amber-500 border border-amber-500/30 flex items-center justify-center shadow-inner">
                  <FiAlertTriangle size={28} className="drop-shadow-sm" />
                </div>
              </div>

              <h3 className="font-black text-base sm:text-lg text-on-surface tracking-tight">
                {t("leaveModalTitle")}
              </h3>

              <p className="text-xs sm:text-sm text-on-surface-variant mt-2 leading-relaxed px-1">
                {t("leaveModalDesc")}
              </p>

              <div className="flex flex-col-reverse sm:flex-row gap-2.5 sm:gap-3 mt-6">
                <button
                  onClick={handleStayOnForm}
                  type="button"
                  className="flex-1 py-3 px-4 rounded-xl border border-outline-variant/40 hover:bg-surface-variant/30 text-on-surface text-xs sm:text-sm font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shadow-xs"
                >
                  <FiEdit3 size={15} className="shrink-0" />
                  <span>{t("leaveModalStay")}</span>
                </button>
                <button
                  onClick={handleConfirmLeave}
                  type="button"
                  className="flex-1 py-3 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs sm:text-sm font-bold transition-all shadow-md shadow-rose-600/20 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <FiLogOut size={15} className="shrink-0" />
                  <span>{t("leaveModalConfirm")}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
