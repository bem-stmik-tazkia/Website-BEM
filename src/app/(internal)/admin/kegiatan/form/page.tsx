"use client";

import React, { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FiSave, FiArrowLeft, FiAlertCircle, FiAlertTriangle, FiCheck, FiUpload, FiPlus, FiTrash2, FiChevronUp, FiChevronDown, FiLayers, FiCalendar, FiUsers, FiInfo, FiAward } from "react-icons/fi";
import Link from "next/link";
import { getKegiatanById, saveKegiatan } from "../actions";
import { motion, AnimatePresence } from "framer-motion";
import { AgendaItemInput, KegiatanFormInput, SlotQuotaRules } from "@/types/agenda";
import ImageUpload from "@/components/ui/ImageUpload";
import { useToast } from "@/components/ui/Toast";
import FormBuilder from "./FormBuilder";
import { createClient } from "@/utils/supabase/client";
import { compressImage } from "@/lib/imageCompression";
import { clearPublicLatestDatesCache } from "@/lib/public-update-cache";
import { toPublicStorageProxyUrl } from "@/lib/storage-paths";
import {
  combineDeadlineWib,
  combineRegistrationOpenWib,
  groupAgendaItems,
  splitDeadlineWib,
  splitItemVariantName,
  splitRegistrationOpenWib,
} from "@/lib/registration-utils";
import {
  DEFAULT_SLOT_QUOTA_RULES,
  computeSlotCapacity,
  isSlotRuleFieldId,
  validateSlotReleaseWindow,
} from "@/lib/slot-quota";
import { isAnswerableFormField, isRegistrationWindowValid } from "@/lib/registration-validation";
import { formatDeadlineWib } from "@/utils/dateFormatter";
import { DEFAULT_POSTERS, getDefaultPosterBgClass, getDefaultPosterPath, isDefaultPosterPath } from "@/lib/default-posters";

const OPEN_TIME_PRESETS = ["00:00", "08:00", "09:00", "12:00"] as const;
const DEADLINE_TIME_PRESETS = ["17:00", "21:00", "23:59"] as const;

function parseTimeRangeParts(raw?: string | null): { start: string; end: string } {
  if (!raw) return { start: "", end: "" };
  const match = raw.match(/(\d{1,2})[:.](\d{2})\s*(?:-|s\/d|to)\s*(\d{1,2})[:.](\d{2})/i);
  if (!match) return { start: "", end: "" };
  return {
    start: `${match[1].padStart(2, "0")}:${match[2]}`,
    end: `${match[3].padStart(2, "0")}:${match[4]}`,
  };
}

function SlotTagListEditor({
  label,
  values,
  onChange,
  placeholder,
  presetLabel,
  presetValues,
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  presetLabel: string;
  presetValues: string[];
}) {
  const [draft, setDraft] = useState("");

  const addFromDraft = () => {
    const parts = draft
      .split(",")
      .map((s) => s.replace(/:/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const seen = new Set(values.map((v) => v.toLowerCase()));
    const next = [...values];
    for (const p of parts) {
      if (!seen.has(p.toLowerCase()) && next.length < 12) {
        seen.add(p.toLowerCase());
        next.push(p);
      }
    }
    onChange(next);
    setDraft("");
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11px] font-bold text-on-surface block">{label}</label>
        <button
          type="button"
          onClick={() => onChange([...presetValues])}
          className="text-[10px] font-bold text-primary bg-primary/10 hover:bg-primary/15 px-2 py-0.5 rounded-md transition-colors"
        >
          Preset: {presetLabel}
        </button>
      </div>

      {values.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {values.map((val, vIdx) => (
            <span
              key={`${val}-${vIdx}`}
              className="inline-flex items-center gap-1 text-xs font-bold bg-indigo-50 text-indigo-900 border border-indigo-200 px-2.5 py-1 rounded-lg"
            >
              <span>{val}</span>
              <button
                type="button"
                onClick={() => onChange(values.filter((_, i) => i !== vIdx))}
                className="text-indigo-500 hover:text-red-600 transition-colors ml-0.5 font-extrabold"
                title={`Hapus ${val}`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addFromDraft();
            }
          }}
          placeholder={placeholder}
          className="flex-1 min-w-0 bg-background border border-outline-variant/50 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
        />
        <button
          type="button"
          onClick={addFromDraft}
          disabled={!draft.trim()}
          className="shrink-0 inline-flex items-center gap-1 text-xs font-bold bg-primary text-white px-2.5 py-1.5 rounded-lg hover:bg-primary/90 disabled:opacity-40 transition-colors"
        >
          <FiPlus size={12} /> Tambah
        </button>
      </div>
    </div>
  );
}

function WibDateTimeField({
  mode = "close",
  value,
  onChange,
  hasError = false,
  optional = false,
  minDate,
  maxDate,
}: {
  mode?: "open" | "close";
  value?: string | null;
  onChange: (nextValue: string) => void;
  hasError?: boolean;
  optional?: boolean;
  minDate?: string;
  maxDate?: string;
}) {
  const isOpenMode = mode === "open";
  const defaultTime = isOpenMode ? "00:00" : "23:59";
  const presets = isOpenMode ? OPEN_TIME_PRESETS : DEADLINE_TIME_PRESETS;
  const { date, time } = isOpenMode ? splitRegistrationOpenWib(value) : splitDeadlineWib(value);
  const combineFn = isOpenMode ? combineRegistrationOpenWib : combineDeadlineWib;

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) {
      onChange("");
      return;
    }
    onChange(combineFn(nextDate, time || defaultTime) || "");
  };

  const handleTimeChange = (nextTime: string) => {
    if (!date) return;
    onChange(combineFn(date, nextTime || defaultTime) || "");
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-on-surface-variant block">
            {isOpenMode ? "Tanggal Buka" : "Tanggal Tutup"}{" "}
            {!optional && <span className="text-red-500">*</span>}
          </span>
          <input
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            onChange={(e) => handleDateChange(e.target.value)}
            className={`w-full bg-background border ${
              hasError ? "border-red-500 bg-red-50" : "border-outline-variant/50"
            } rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`}
          />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] font-bold text-on-surface-variant block">
            {isOpenMode ? "Mulai Jam (WIB)" : "Sampai Jam (WIB)"}
          </span>
          <input
            type="time"
            value={date ? time : ""}
            disabled={!date}
            onChange={(e) => handleTimeChange(e.target.value)}
            className="w-full bg-background border border-outline-variant/50 rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          />
        </div>
      </div>

      {date && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={`font-semibold ${isOpenMode ? "text-emerald-700" : "text-primary"}`}>
            {isOpenMode ? "Dibuka otomatis:" : "Ditutup otomatis:"} {formatDeadlineWib(value)}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleTimeChange(preset)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  time === preset
                    ? "bg-primary text-white border-primary"
                    : "bg-surface text-on-surface-variant border-outline-variant/50 hover:border-primary"
                }`}
              >
                {preset} WIB
              </button>
            ))}
            {optional && (
              <button
                type="button"
                onClick={() => onChange("")}
                className="px-2 py-0.5 rounded-lg text-[11px] font-bold text-red-600 border border-red-200 bg-red-50 hover:bg-red-100 transition-colors"
              >
                Kosongkan
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function KegiatanFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = searchParams.get("id");
  const fromParam = searchParams.get("from");
  const { success, error: showError } = useToast();

  const [isLoading, setIsLoading] = useState(false);
  const [isFetching, setIsFetching] = useState(!!id);
  const typeParam = searchParams.get("type");
  
  const initialFormState: KegiatanFormInput = {
    title: "",
    type: (typeParam as any) || (fromParam === 'dokumentasi' ? 'dokumentasi' : 'event'),
    category: "",
    date: "",
    end_date: "",
    time_range: "",
    registration_open_at: "",
    deadline: "",
    location: "",
    image_url: typeParam === 'lomba' ? DEFAULT_POSTERS.lomba : "",
    registration_link: "",
    online_link: "",
    description: "",
    is_urgent: false,
    is_published: false,
    form_schema: [],
    speakers: [{ name: "", role: "", photo: "" }],
    max_participants: null,
    allow_multiple_items: true,
    require_login: true,
    items: [],
  };

  const [formData, setFormData] = useState<KegiatanFormInput>(initialFormState);
  const [requiresRegistration, setRequiresRegistration] = useState(typeParam === 'lomba');
  const [initialData, setInitialData] = useState<KegiatanFormInput>(initialFormState);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const toastShown = React.useRef(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const supabase = createClient();

  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const [sendDiscord, setSendDiscord] = useState(!id);
  const [expandedExtraMap, setExpandedExtraMap] = useState<Record<number, boolean>>({});

  const draftScope = id || typeParam || fromParam || 'new';

  useEffect(() => {
    const draftKey = `kegiatan_draft_${draftScope}`;

    if (!id) {
      // Untuk form BARU: hanya muat draft jika user sedang refresh halaman
      // (bukan navigasi baru). Ini dideteksi via sessionStorage flag.
      const sessionFlag = sessionStorage.getItem(`kegiatan_form_session_${draftKey}`);
      if (sessionFlag) {
        // User sedang refresh → muat draft
        const saved = localStorage.getItem(draftKey);
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            if (typeParam === 'event' || typeParam === 'lomba' || typeParam === 'volunteer') {
              parsed.type = typeParam;
            }
            setFormData(parsed);
            if (parsed.type === 'lomba') {
              setRequiresRegistration(true);
            }
            if (!toastShown.current) {
              toast("Draft tersimpan dimuat ulang.", "success");
              toastShown.current = true;
            }
          } catch(e) {}
        }
      } else {
        // Navigasi baru → hapus draft lama, mulai bersih
        localStorage.removeItem(draftKey);
      }
      setIsFetching(false);
    } else {
      // Untuk form EDIT: selalu coba muat draft tersimpan
      const saved = localStorage.getItem(draftKey);
      if (saved) {
        try {
          const parsedSaved = JSON.parse(saved);
          setFormData(parsedSaved);
          if (parsedSaved.type === 'lomba') {
            setRequiresRegistration(true);
          }
          if (!toastShown.current) {
            toast("Draft tersimpan dimuat ulang.", "success");
            toastShown.current = true;
          }
        } catch(e) {}
      }

      getKegiatanById(id).then((data) => {
        if (data) {
          if (data.date) data.date = data.date.split('T')[0];
          if (data.end_date) data.end_date = data.end_date.split('T')[0];
          if (data.registration_open_at) {
            const { date: openDate, time: openTime } = splitRegistrationOpenWib(data.registration_open_at);
            data.registration_open_at = combineRegistrationOpenWib(openDate, openTime) || "";
          }
          if (data.deadline) {
            const { date: dlDate, time: dlTime } = splitDeadlineWib(data.deadline);
            data.deadline = combineDeadlineWib(dlDate, dlTime) || "";
          }
          const cleanItems: AgendaItemInput[] = Array.isArray(data.items)
            ? data.items.map((it, idx) => ({
                id: it.id,
                name: it.name || "",
                description: it.description || "",
                quota: it.quota ?? null,
                participant_type: it.participant_type === "tim" ? "tim" : "individu",
                rulebook_url: it.rulebook_url || "",
                extra_fields: Array.isArray(it.extra_fields)
                  ? it.extra_fields.filter((ef) => !isSlotRuleFieldId(ef.id))
                  : [],
                quota_rules: it.quota_rules ?? null,
                sort_order: it.sort_order ?? idx,
              }))
            : [];
          const initialExpanded: Record<number, boolean> = {};
          cleanItems.forEach((it, idx) => {
            if (it.extra_fields && it.extra_fields.length > 0) {
              initialExpanded[idx] = true;
            }
          });
          setExpandedExtraMap(initialExpanded);
          const trimmedImg = typeof data.image_url === "string" ? data.image_url.trim() : "";
          const isLombaCover =
            data.type === "lomba"
              ? !trimmedImg || isDefaultPosterPath(trimmedImg)
              : data.type === "event" && trimmedImg === DEFAULT_POSTERS.lomba;
          const normalizedData: KegiatanFormInput = {
            ...data,
            image_url: isLombaCover
              ? DEFAULT_POSTERS.lomba
              : trimmedImg && !isDefaultPosterPath(trimmedImg)
                ? trimmedImg
                : "",
            allow_multiple_items: data.allow_multiple_items !== false,
            require_login: true,
            items: cleanItems,
          };
          delete (normalizedData as any).accepted_count;
          setFormData(normalizedData);
          setInitialData(JSON.parse(JSON.stringify(normalizedData)));
          const hasAnyExtra = cleanItems.some(
            (it) => Array.isArray(it.extra_fields) && it.extra_fields.length > 0
          );
          if (
            data.type === 'lomba' ||
            (data.type === 'event' &&
              ((data.form_schema && data.form_schema.length > 0) || cleanItems.length > 0 || hasAnyExtra))
          ) {
            setRequiresRegistration(true);
          }
        }
        setIsFetching(false);
      });
    }
  }, [id, toast, draftScope, typeParam]);

  // Simpan draft ke localStorage + set sessionStorage flag agar tau user sedang mid-session
  useEffect(() => {
    if (isFetching) return;
    const draftKey = `kegiatan_draft_${draftScope}`;
    localStorage.setItem(draftKey, JSON.stringify(formData));
    // Tandai bahwa user sedang aktif mengisi form ini
    sessionStorage.setItem(`kegiatan_form_session_${draftKey}`, "1");
  }, [formData, draftScope, isFetching]);

  const isDirty = JSON.stringify(formData) !== JSON.stringify(initialData);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const handleBackNavigation = (e: React.MouseEvent, url: string) => {
    if (isDirty) {
      e.preventDefault();
      setPendingUrl(url);
      setShowLeaveConfirm(true);
    } else {
      router.push(url);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData(prev => ({ ...prev, [name]: checked }));
    } else if (name === 'max_participants') {
      const numValue = value === "" ? null : parseInt(value, 10);
      setFormData(prev => ({ ...prev, [name]: numValue }));
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
    }
    
    if (formErrors[name]) {
      setFormErrors(prev => {
        const newErr = { ...prev };
        delete newErr[name];
        return newErr;
      });
    }
  };

  const handleBulkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    e.target.value = "";

    toast(`Memulai proses upload ${files.length} foto...`, "success");

    let successCount = 0;
    const errors: string[] = [];
    
    const uploading = files.map(async (file) => {
      if (!file.type.startsWith("image/")) {
        errors.push(`${file.name} bukan gambar.`);
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        errors.push(`${file.name} melebihi 5MB.`);
        return;
      }

      try {
        const compressedFile = await compressImage(file, 1, 1920);
        const ext = compressedFile.name.split(".").pop();
        const randId =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
            : Math.random().toString(36).slice(2);
        const fileName = `${Date.now()}_${randId}.${ext}`;
        
        const { error } = await supabase.storage.from("public_images").upload(`dokumentasi/${fileName}`, compressedFile, { cacheControl: "3600" });
        if (error) throw error;
        
        const publicUrl = toPublicStorageProxyUrl(`dokumentasi/${fileName}`);
        
        setFormData((prev) => ({
          ...prev,
          gallery: [...(prev.gallery || []).filter(Boolean), publicUrl],
        }));
        successCount++;
      } catch (err: any) {
        errors.push(`Gagal upload ${file.name}: ${err.message}`);
      }
    });

    await Promise.all(uploading);
    
    if (successCount > 0) {
      if (formErrors.gallery) setFormErrors((errs) => { const n = { ...errs }; delete n.gallery; return n; });
      toast(`${successCount} dari ${files.length} foto berhasil diunggah!`, "success");
    }
    
    if (errors.length > 0) {
      toast(`Gagal mengunggah ${errors.length} foto. Cek ukuran/tipe file.`, "error");
      console.error("Upload errors:", errors);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // --- VALIDASI FORM CUSTOM ---
    const newErrors: Record<string, string> = {};

    if (formData.type === 'event' || formData.type === 'lomba' || formData.type === 'dokumentasi') {
      if (!formData.title?.trim()) newErrors.title = "Judul kegiatan wajib diisi";
      if (!formData.category?.trim()) newErrors.category = "Kategori wajib diisi";
      if (!formData.date) newErrors.date = "Tanggal pelaksanaan wajib diisi";
      if (!formData.time_range?.trim()) newErrors.time_range = "Rentang waktu wajib diisi";
      if (!formData.location?.trim()) newErrors.location = "Lokasi wajib diisi";
      if (!formData.description?.trim()) newErrors.description = "Deskripsi wajib diisi";
      
      if (formData.type === 'event' || formData.type === 'dokumentasi') {
        if (formData.speakers && formData.speakers.length > 0) {
          formData.speakers.forEach((s, idx) => {
            if (s.name?.trim() || s.role?.trim() || s.photo?.trim()) {
              if (!s.name?.trim()) newErrors[`speaker_${idx}_name`] = "Nama wajib diisi";
              if (!s.role?.trim()) newErrors[`speaker_${idx}_role`] = "Profesi wajib diisi";
            }
          });
        }
      }

      if (formData.type === 'dokumentasi') {
        const validGallery = formData.gallery?.filter(Boolean) || [];
        if (validGallery.length === 0) {
          newErrors.gallery = "Minimal upload 1 foto dokumentasi";
        }
      }
    } else if (formData.type === 'volunteer') {
      if (!formData.title?.trim()) newErrors.title = "Judul/Posisi wajib diisi";
      if (!formData.category?.trim()) newErrors.category = "Kategori wajib diisi";
      if (!formData.deadline) newErrors.deadline = "Deadline pendaftaran wajib diisi";
      if (!formData.description?.trim()) newErrors.description = "Deskripsi wajib diisi";
    }

    const registrationActive =
      formData.type === 'volunteer' ||
      formData.type === 'lomba' ||
      (formData.type === 'event' && requiresRegistration);

    if (
      registrationActive &&
      (formData.type === 'lomba' || formData.type === 'event') &&
      formData.registration_open_at &&
      formData.deadline &&
      !isRegistrationWindowValid(formData.registration_open_at, formData.deadline)
    ) {
      newErrors.registration_open_at =
        "Waktu buka pendaftaran harus lebih awal dari waktu penutupan pendaftaran.";
    }

    if (registrationActive && formData.items && formData.items.length > 0) {
      formData.items.forEach((item, idx) => {
        if (!item.name?.trim()) {
          newErrors[`item_${idx}_name`] =
            formData.type === 'volunteer'
              ? "Nama posisi wajib diisi"
              : "Nama cabang lomba wajib diisi";
        }
        if (item.rulebook_url?.trim() && !item.rulebook_url.trim().startsWith("https://")) {
          newErrors[`item_${idx}_rulebook`] = "Link juknis wajib diawali https://";
        }
        if (item.quota_rules?.enabled && item.quota_rules.release_at) {
          const releaseCheck = validateSlotReleaseWindow(
            item.quota_rules.release_at,
            formData.registration_open_at,
            formData.deadline
          );
          if (!releaseCheck.valid) {
            newErrors[`item_${idx}_release_at`] = releaseCheck.error;
          }
        }
      });
    }

    const itemsList = formData.items || [];
    const hasMainSchema = Boolean(
      formData.form_schema && formData.form_schema.some(isAnswerableFormField)
    );
    const allItemsHaveExtra =
      itemsList.length > 0 &&
      itemsList.every(
        (it) => Array.isArray(it.extra_fields) && it.extra_fields.some(isAnswerableFormField)
      );

    if (registrationActive && !hasMainSchema && !allItemsHaveExtra) {
      newErrors.form_schema =
        "Tambahkan minimal 1 pertanyaan yang dapat diisi di Form Utama, atau isi Pertanyaan Khusus pada setiap cabang lomba/posisi.";
    } else if (registrationActive) {
      const allFields = [
        ...(formData.form_schema || []),
        ...itemsList.flatMap((it) => it.extra_fields || []),
      ];
      const hasEmptyInfoImage = allFields.some(
        (f) => f.type === "info_image" && !f.image_url?.trim()
      );
      if (hasEmptyInfoImage) {
        newErrors.form_schema =
          "Blok 'Sisipkan Foto' wajib memiliki gambar yang diunggah.";
      } else {
        const hasInvalidSelect = allFields.some(
          (f) =>
            f.type === "select" &&
            (!Array.isArray(f.options) || f.options.filter((o) => o.trim()).length === 0)
        );
        if (hasInvalidSelect) {
          newErrors.form_schema = "Pertanyaan bertipe Pilihan (Dropdown) wajib memiliki minimal 1 opsi.";
        }
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setFormErrors(newErrors);
      showError("Harap lengkapi semua kolom yang ditandai merah.");
      
      // Auto focus & scroll ke elemen pertama yang error
      const firstErrorKey = Object.keys(newErrors)[0];
      
      // Coba cari field wrapper-nya terlebih dahulu
      let el = document.getElementById(`field-${firstErrorKey}`);
      
      // Khusus untuk error array speakers atau items
      if (firstErrorKey.startsWith("speaker")) {
        el = document.getElementById("field-speakers");
      } else if (firstErrorKey.startsWith("item_")) {
        el = document.getElementById("field-items");
      } else if (firstErrorKey === "form_schema") {
        el = document.getElementById("field-form-builder");
      }
      
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        
        // Cari input di dalamnya untuk difokuskan
        const input = el.querySelector('input, textarea') as HTMLElement;
        if (input) input.focus();
      }
      return;
    }

    // Build clean copy of data to save (do not mutate state directly)
    let dataToSave: KegiatanFormInput = { ...formData };

    if (dataToSave.form_schema) {
      dataToSave.form_schema = dataToSave.form_schema.map((f) =>
        f.type === "select"
          ? { ...f, options: (f.options || []).map((o) => o.trim()).filter(Boolean) }
          : f
      );
    }

    if (dataToSave.items) {
      dataToSave.items = dataToSave.items.map((it) => ({
        ...it,
        extra_fields: (it.extra_fields || []).map((f) =>
          f.type === "select"
            ? { ...f, options: (f.options || []).map((o) => o.trim()).filter(Boolean) }
            : f
        ),
      }));
    }

    // Jika Wajib Pendaftaran dinonaktifkan pada Event, hapus form_schema, kuota, dan cabang lomba
    if (dataToSave.type === 'event' && !requiresRegistration) {
      dataToSave = {
        ...dataToSave,
        form_schema: [],
        max_participants: null,
        items: [],
        registration_open_at: null,
        deadline: null,
      };
    }
    
    // Filter pembicara yang kosong
    if (dataToSave.speakers) {
      dataToSave = {
        ...dataToSave,
        speakers: dataToSave.speakers.filter(s => s.name?.trim() || s.role?.trim() || s.photo?.trim()),
      };
    }
    // ---------------------
    
    if (id && !isDirty) {
      showError("Tidak ada perubahan yang dilakukan.");
      return;
    }

    setIsLoading(true);
    
    try {
      const saveRes = await saveKegiatan(dataToSave, {
        sendDiscord: Boolean(sendDiscord && formData.is_published),
      });

      if (!saveRes?.ok) {
        showError("Gagal menyimpan data: " + (saveRes?.error || "Terjadi kesalahan di server."));
        return;
      }

      const draftKey = `kegiatan_draft_${draftScope}`;
      localStorage.removeItem(draftKey);
      sessionStorage.removeItem(`kegiatan_form_session_${draftKey}`);
      clearPublicLatestDatesCache();

      if (saveRes.discord?.ok) {
        success("Data kegiatan berhasil disimpan & disiarkan ke Discord #Pengumuman!");
      } else if (saveRes.discord && !saveRes.discord.ok) {
        success("Data kegiatan berhasil disimpan!");
        toast(`Catatan Discord: ${saveRes.discord.error || "Gagal kirim"}`, "info");
      } else {
        success("Data kegiatan berhasil disimpan!");
      }
      
      const dateStr = formData.date ? formData.date.split('T')[0] : "";
      const todayStr = new Date(new Date().getTime() - (new Date().getTimezoneOffset() * 60000)).toISOString().split('T')[0];
      const isFinished = dateStr && dateStr < todayStr;
      
      if (((formData.type === 'event' || formData.type === 'lomba') && isFinished) || formData.type === 'dokumentasi') {
        router.push("/admin/dokumentasi");
      } else {
        router.push("/admin/kegiatan");
      }
    } catch (err: any) {
      showError("Gagal menyimpan data: " + err.message);
    } finally {
      setIsLoading(false);
    }
  };

  if (isFetching) {
    return <div className="py-12 text-center text-on-surface-variant font-bold">Memuat data...</div>;
  }

  const formDateStr = formData.date ? formData.date.split('T')[0] : "";
  const currentTodayStr = new Date(new Date().getTime() - (new Date().getTimezoneOffset() * 60000)).toISOString().split('T')[0];
  const isFinishedForm = formDateStr && formDateStr < currentTodayStr;
  const backUrl = ((formData.type === 'event' || formData.type === 'lomba') && isFinishedForm) || fromParam === 'dokumentasi' ? "/admin/dokumentasi" : "/admin/kegiatan";
  const isDokumentasi = fromParam === 'dokumentasi' || formData.type === 'dokumentasi';

  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-center gap-4 mb-8">
        <button type="button" onClick={(e) => handleBackNavigation(e, backUrl)} className="p-2 text-on-surface-variant hover:bg-surface-variant/50 rounded-xl transition-colors">
          <FiArrowLeft size={20} />
        </button>
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-on-surface">
            {isDokumentasi
              ? id
                ? "Edit Dokumentasi"
                : "Tambah Dokumentasi"
              : formData.type === "volunteer"
              ? id
                ? "Edit Open Recruitment / Volunteer"
                : "Tambah Open Recruitment (Oprec / Volunteer)"
              : formData.type === "lomba"
              ? id
                ? "Edit Kompetisi & Lomba"
                : "Tambah Kompetisi & Lomba"
              : id
              ? "Edit Event"
              : "Tambah Event"}
          </h1>
          <p className="text-sm text-on-surface-variant mt-1">
            {isDokumentasi
              ? "Lengkapi foto dan detail dokumentasi kegiatan di bawah ini."
              : formData.type === "volunteer"
              ? "Buat lowongan panitia, staf BEM, atau relawan — mendukung multi-posisi & kuota per posisi."
              : formData.type === "lomba"
              ? "Buat turnamen atau kompetisi — mendukung multi-cabang lomba, juknis, dan pertanyaan khusus per cabang."
              : "Jadwalkan seminar, kajian, workshop, atau acara kampus umum — aktifkan pendaftaran jika butuh form RSVP."}
          </p>
        </div>
      </div>

      {!isDokumentasi && (
        <div
          className={`rounded-2xl border p-4 md:p-5 flex items-start gap-3.5 ${
            formData.type === "volunteer"
              ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
              : formData.type === "lomba"
              ? "bg-orange-50/70 border-orange-200 text-orange-950"
              : "bg-blue-50/70 border-blue-200 text-blue-950"
          }`}
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              formData.type === "volunteer"
                ? "bg-emerald-600 text-white"
                : formData.type === "lomba"
                ? "bg-orange-500 text-white"
                : "bg-primary text-white"
            }`}
          >
            <FiInfo size={18} />
          </div>
          <div className="text-xs leading-relaxed space-y-1">
            <p className="font-extrabold text-sm">
              {formData.type === "volunteer"
                ? "Panduan Cepat Buat Open Recruitment (Oprec):"
                : formData.type === "lomba"
                ? "Panduan Cepat Buat Kompetisi & Lomba:"
                : "Panduan Cepat Buat Event Biasa:"}
            </p>
            {formData.type === "volunteer" ? (
              <ol className="list-decimal list-inside space-y-0.5 text-emerald-900/90">
                <li>
                  Isi <strong>Judul Program Oprec</strong> (misal: <em>Oprec Panitia Tazkia Fest</em>), <strong>Kategori</strong>, dan <strong>Deadline</strong> (<strong>Poster</strong> opsional — otomatis pakai poster animasi bawaan jika kosong).
                </li>
                <li>
                  Jika membuka banyak posisi (A, B, dst.), klik <strong>+ Tambah Posisi</strong> lalu isi nama &amp; jumlah orang yang dibutuhkan di tiap posisi.
                </li>
                <li>
                  Di bagian <strong>Form Builder</strong>, cukup klik <strong>Template Form Oprec / Volunteer</strong> (1 klik) untuk mengisi pertanyaan standar otomatis.
                </li>
                <li>
                  Aktifkan toggle <strong>Live (Ditampilkan)</strong> agar langsung muncul di halaman publik &amp; bisa didaftari mahasiswa.
                </li>
              </ol>
            ) : formData.type === "lomba" ? (
              <ol className="list-decimal list-inside space-y-0.5 text-orange-900/90">
                <li>
                  Isi <strong>Judul Lomba</strong>, <strong>Tanggal Pelaksanaan</strong>, <strong>Jam</strong>, dan <strong>Lokasi</strong> (<strong>Poster</strong> opsional — otomatis pakai poster animasi lomba jika kosong).
                </li>
                <li>
                  Atur <strong>Jadwal Buka &amp; Penutupan Pendaftaran (WIB)</strong> di bagian Detail Ekstra, lalu tambahkan <strong>Cabang Lomba</strong> (individu/tim, link juknis, &amp; pertanyaan khusus).
                </li>
                <li>
                  Atur pertanyaan umum di <strong>Form Builder</strong> (misal klik <strong>Template Form Lomba / Event</strong>).
                </li>
                <li>
                  Aktifkan toggle <strong>Live (Ditampilkan)</strong> agar lomba tampil di website &amp; bisa didaftari sesuai jadwal.
                </li>
              </ol>
            ) : (
              <ol className="list-decimal list-inside space-y-0.5 text-blue-900/90">
                <li>
                  Isi <strong>Judul Event</strong>, <strong>Tanggal</strong>, <strong>Jam</strong>, dan <strong>Lokasi</strong> (<strong>Poster</strong> opsional — otomatis pakai poster animasi bawaan jika kosong).
                </li>
                <li>
                  Jika butuh pendaftaran peserta (RSVP), aktifkan toggle <strong>Wajibkan Pendaftaran</strong> di bagian Detail Ekstra.
                </li>
                <li>
                  Tambahkan <strong>Pembicara / Narasumber</strong> atau <strong>Link Online</strong> jika acara dilaksanakan daring.
                </li>
                <li>
                  Aktifkan toggle <strong>Live (Ditampilkan)</strong> agar event tampil di website.
                </li>
              </ol>
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-surface border border-outline-variant/30 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-6 md:p-8 space-y-8">
          
          {/* Tipe & Status */}
          <div className={`grid grid-cols-1 gap-6 ${!isDokumentasi ? 'lg:grid-cols-12' : ''}`}>
            {!isDokumentasi && (
              <div className="lg:col-span-8 space-y-2">
                <label className="text-sm font-bold text-on-surface block">Pilih Tipe Agenda &amp; Cover Bawaan</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setFormData((prev) => ({
                        ...prev,
                        type: "event",
                        image_url: isDefaultPosterPath(prev.image_url) ? "" : prev.image_url,
                      }));
                    }}
                    className={`text-left p-3.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                      formData.type === "event"
                        ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                        : "border-outline-variant/40 hover:border-primary/40 bg-background"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        formData.type === "event"
                          ? "bg-primary text-white"
                          : "bg-surface-variant/50 text-on-surface-variant"
                      }`}
                    >
                      <FiCalendar size={17} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-on-surface">Event Biasa</p>
                      <p className="text-[11px] text-on-surface-variant mt-0.5">
                        Seminar, kajian, workshop, atau acara kampus umum.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRequiresRegistration(true);
                      setFormData((prev) => ({
                        ...prev,
                        type: "lomba",
                        image_url:
                          !prev.image_url?.trim() || isDefaultPosterPath(prev.image_url)
                            ? DEFAULT_POSTERS.lomba
                            : prev.image_url,
                      }));
                    }}
                    className={`text-left p-3.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                      formData.type === "lomba"
                        ? "border-orange-500 bg-orange-50/70 ring-2 ring-orange-500/20"
                        : "border-outline-variant/40 hover:border-orange-400/50 bg-background"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        formData.type === "lomba"
                          ? "bg-orange-500 text-white"
                          : "bg-surface-variant/50 text-on-surface-variant"
                      }`}
                    >
                      <FiAward size={17} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-on-surface">Kompetisi &amp; Lomba</p>
                      <p className="text-[11px] text-on-surface-variant mt-0.5">
                        Turnamen, kejuaraan, atau lomba multi-cabang.
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFormData((prev) => ({
                        ...prev,
                        type: "volunteer",
                        image_url: isDefaultPosterPath(prev.image_url) ? "" : prev.image_url,
                      }));
                    }}
                    className={`text-left p-3.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                      formData.type === "volunteer"
                        ? "border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-500/20"
                        : "border-outline-variant/40 hover:border-emerald-500/40 bg-background"
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        formData.type === "volunteer"
                          ? "bg-emerald-600 text-white"
                          : "bg-surface-variant/50 text-on-surface-variant"
                      }`}
                    >
                      <FiUsers size={17} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-on-surface">Open Recruitment</p>
                      <p className="text-[11px] text-on-surface-variant mt-0.5">
                        Rekrutmen panitia, pengurus, atau relawan.
                      </p>
                    </div>
                  </button>
                </div>
              </div>
            )}

            <div className={!isDokumentasi ? "lg:col-span-4 space-y-2" : "space-y-2"}>
              <label className="text-sm font-bold text-on-surface block">Status Publikasi</label>
              <div className="flex flex-col gap-3 p-3.5 rounded-xl border border-outline-variant/40 bg-background">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input type="checkbox" name="is_published" checked={formData.is_published || false} onChange={handleChange} className="sr-only peer" />
                  <div className="relative shrink-0 w-11 h-6 bg-surface-variant/50 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-primary/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                  <span className="text-sm font-bold text-on-surface leading-snug">
                    {formData.is_published ? "Live (Tampil di Website)" : "Draft (Belum Ditampilkan)"}
                  </span>
                </label>
                {!formData.is_published && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded-lg">
                    Saat ini masih <strong>Draft</strong> (hanya terlihat di Admin). Nyalakan toggle di atas agar mahasiswa bisa melihat &amp; mendaftar.
                  </p>
                )}
                
                {formData.is_published && (
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input type="checkbox" checked={sendDiscord} onChange={(e) => setSendDiscord(e.target.checked)} className="sr-only peer" />
                    <div className="relative shrink-0 w-11 h-6 bg-surface-variant/50 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-indigo-500/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                    <span className="text-sm font-bold text-on-surface leading-snug">
                      {id ? "Siarkan Ulang ke Discord (#Pengumuman)" : "Siarkan ke Discord (#Pengumuman)"}
                    </span>
                  </label>
                )}
              </div>
            </div>
          </div>

          <hr className="border-outline-variant/20" />

          {/* Info Dasar */}
          <div className="space-y-6">
            <h3 className="text-lg font-bold text-on-surface border-b border-outline-variant/30 pb-2">Informasi Dasar</h3>
            
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              <div id="field-image_url" className="md:col-span-4 space-y-3">
                <label className="text-sm font-bold text-on-surface flex items-center gap-1.5">
                  <span>Poster / Gambar Header</span>
                  <span className="font-normal text-on-surface-variant text-xs">(Opsional)</span>
                </label>
                <ImageUpload 
                  value={isDefaultPosterPath(formData.image_url) ? "" : (formData.image_url || "")}
                  onChange={(url) => {
                    const nextUrl = url.trim()
                      ? url
                      : formData.type === "lomba"
                        ? DEFAULT_POSTERS.lomba
                        : "";
                    setFormData(prev => ({...prev, image_url: nextUrl}));
                    if (formErrors.image_url) {
                      setFormErrors(prev => { const newErr = { ...prev }; delete newErr.image_url; return newErr; });
                    }
                  }}
                  folder="kegiatan"
                  className="w-full"
                />
                {(!formData.image_url?.trim() || isDefaultPosterPath(formData.image_url)) && (
                  <div className="p-3 rounded-2xl border border-outline-variant/40 bg-background space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          formData.type === "volunteer"
                            ? "bg-orange-50 text-orange-700 border-orange-200"
                            : formData.type === "lomba"
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : "bg-blue-50 text-[#0F2458] border-blue-200"
                        }`}
                      >
                        {formData.type === "volunteer"
                          ? "Poster Bawaan Oprec (Animasi)"
                          : formData.type === "lomba"
                            ? "Poster Bawaan Lomba (Animasi)"
                            : "Poster Bawaan Event (Animasi)"}
                      </span>
                      <span className="text-[10px] text-on-surface-variant">16:9 SVG</span>
                    </div>
                    <div className={`aspect-video w-full rounded-xl overflow-hidden border border-outline-variant/30 shadow-xs ${getDefaultPosterBgClass(formData.type)}`}>
                      <img
                        src={getDefaultPosterPath(formData.type, formData.image_url)}
                        alt={
                          formData.type === "volunteer"
                            ? "Preview Poster Bawaan Oprec"
                            : formData.type === "lomba"
                              ? "Preview Poster Bawaan Lomba"
                              : "Preview Poster Bawaan Event"
                        }
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <p className="text-[11px] text-on-surface-variant leading-relaxed">
                      Karena foto tidak diupload, sistem otomatis menampilkan poster animasi ini di halaman publik.
                    </p>
                  </div>
                )}
                {formErrors.image_url && <p className="text-xs text-red-500 mt-1">{formErrors.image_url}</p>}
              </div>

              <div className="md:col-span-8 space-y-6">
                <div id="field-title" className="space-y-2">
                  <label className="text-sm font-bold text-on-surface">
                    {formData.type === "volunteer"
                      ? "Judul Program Open Recruitment"
                      : formData.type === "lomba"
                      ? "Judul Kompetisi / Lomba"
                      : "Judul Event"}{" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="title"
                    value={formData.title || ""}
                    onChange={handleChange}
                    className={`w-full bg-background border ${formErrors.title ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`}
                    placeholder={
                      formData.type === "volunteer"
                        ? "Contoh: Oprec Panitia Tazkia Fest 2026 atau Web Developer BEM"
                        : formData.type === "lomba"
                        ? "Contoh: Tazkia Tech Competition 2026"
                        : "Contoh: Seminar Nasional Teknologi 2026"
                    }
                  />
                  {formData.type === "volunteer" && (
                    <p className="text-[11px] text-on-surface-variant">
                      Jika membuka lebih dari 1 posisi (Posisi A, B, dst.), tulis nama acara/rekrutmen utamanya di sini, lalu isi daftar posisi beserta kuotanya di bagian <strong>Daftar Posisi</strong> di bawah.
                    </p>
                  )}
                  {formErrors.title && <p className="text-xs text-red-500 mt-1">{formErrors.title}</p>}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div id="field-category" className="space-y-2">
                    <label className="text-sm font-bold text-on-surface">Kategori <span className="text-red-500">*</span></label>
                    <select name="category" value={formData.category || ""} onChange={handleChange} className={`w-full bg-background border ${formErrors.category ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`}>
                      <option value="" disabled>Pilih Kategori</option>
                      {formData.type === 'volunteer' ? (
                        <>
                          <option value="Kepanitiaan">Kepanitiaan</option>
                          <option value="Pengurus BEM">Pengurus BEM</option>
                          <option value="Relawan / Volunteer">Relawan / Volunteer</option>
                          <option value="Magang / Internship">Magang / Internship</option>
                          <option value="Delegasi / Lomba">Delegasi / Lomba</option>
                          <option value="Lainnya">Lainnya</option>
                        </>
                      ) : formData.type === 'lomba' ? (
                        <>
                          <option value="Teknologi">Teknologi</option>
                          <option value="Akademik & Pendidikan">Akademik &amp; Pendidikan</option>
                          <option value="Olahraga">Olahraga</option>
                          <option value="Seni & Budaya">Seni &amp; Budaya</option>
                          <option value="Keagamaan">Keagamaan</option>
                          <option value="Kewirausahaan">Kewirausahaan</option>
                          <option value="Kompetisi & Lomba">Kompetisi &amp; Lomba</option>
                          <option value="Lainnya">Lainnya</option>
                        </>
                      ) : (
                        <>
                          <option value="Kaderisasi">Kaderisasi</option>
                          <option value="Teknologi">Teknologi</option>
                          <option value="Sosial Masyarakat">Sosial Masyarakat</option>
                          <option value="Akademik & Pendidikan">Akademik &amp; Pendidikan</option>
                          <option value="Olahraga">Olahraga</option>
                          <option value="Seni & Budaya">Seni &amp; Budaya</option>
                          <option value="Keagamaan">Keagamaan</option>
                          <option value="Kewirausahaan">Kewirausahaan</option>
                          <option value="Lainnya">Lainnya</option>
                        </>
                      )}
                    </select>
                    {formErrors.category && <p className="text-xs text-red-500 mt-1">{formErrors.category}</p>}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <hr className="border-outline-variant/20" />

          {/* Waktu & Lokasi / Batas Waktu */}
          <div className="space-y-6">
            <h3 className="text-lg font-bold text-on-surface border-b border-outline-variant/30 pb-2">
              {formData.type === "volunteer" ? "Batas Waktu & Prioritas" : "Waktu & Lokasi"}
            </h3>
            
            {formData.type === 'event' || formData.type === 'lomba' || formData.type === 'dokumentasi' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div id="field-date" className="space-y-2">
                  <label className="text-sm font-bold text-on-surface">Tanggal Mulai <span className="text-red-500">*</span></label>
                  <input type="date" name="date" value={formData.date || ""} onChange={handleChange} className={`w-full bg-background border ${formErrors.date ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`} />
                  {formErrors.date && <p className="text-xs text-red-500 mt-1">{formErrors.date}</p>}
                </div>
                <div id="field-end_date" className="space-y-2">
                  <label className="text-sm font-bold text-on-surface">Tanggal Selesai <span className="font-normal text-on-surface-variant text-xs">(Opsional)</span></label>
                  <input type="date" name="end_date" value={formData.end_date || ""} onChange={handleChange} min={formData.date || ""} className={`w-full bg-background border border-outline-variant/50 rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`} />
                </div>
                <div id="field-time_range" className="space-y-2 md:col-span-2">
                  <label className="text-sm font-bold text-on-surface">Rentang Waktu (Jam Acara WIB) <span className="text-red-500">*</span></label>
                  {(() => {
                    const { start, end } = parseTimeRangeParts(formData.time_range);
                    const updateTimeRange = (nextStart: string, nextEnd: string) => {
                      const formatted = nextStart && nextEnd ? `${nextStart} - ${nextEnd} WIB` : "";
                      setFormData((prev) => ({ ...prev, time_range: formatted }));
                      if (formErrors.time_range) {
                        setFormErrors((prev) => {
                          const newErr = { ...prev };
                          delete newErr.time_range;
                          return newErr;
                        });
                      }
                    };
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <span className="text-xs font-semibold text-on-surface-variant block mb-1">Jam Mulai (WIB)</span>
                          <input
                            type="time"
                            value={start}
                            onChange={(e) => {
                              const nextStart = e.target.value;
                              if (!nextStart) {
                                updateTimeRange("", "");
                                return;
                              }
                              updateTimeRange(nextStart, end || nextStart);
                            }}
                            className={`w-full bg-background border ${formErrors.time_range ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`}
                          />
                        </div>
                        <div>
                          <span className="text-xs font-semibold text-on-surface-variant block mb-1">Jam Selesai (WIB)</span>
                          <input
                            type="time"
                            value={end}
                            min={start || undefined}
                            onChange={(e) => {
                              const nextEnd = e.target.value;
                              if (!nextEnd) {
                                updateTimeRange("", "");
                                return;
                              }
                              updateTimeRange(start || nextEnd, nextEnd);
                            }}
                            className={`w-full bg-background border ${formErrors.time_range ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`}
                          />
                        </div>
                      </div>
                    );
                  })()}
                  <p className="text-xs text-on-surface-variant">Pilih jam mulai dan selesai agar status Live/Selesai di website &amp; notifikasi akurat.</p>
                  {formErrors.time_range && <p className="text-xs text-red-500 mt-1">{formErrors.time_range}</p>}
                </div>
                {(formData.type === 'event' || formData.type === 'dokumentasi') && (
                <div id="field-speakers" className="space-y-4 md:col-span-2 border-t border-outline-variant/30 pt-4 mt-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-on-surface">Detail Pembicara / Pemateri <span className="font-normal text-on-surface-variant text-xs">(Opsional)</span></h4>
                      {formErrors.speakers && <p className="text-xs text-red-500 mt-1">{formErrors.speakers}</p>}
                    </div>
                    <button 
                      type="button" 
                      onClick={() => {
                        setFormData(prev => ({...prev, speakers: [...(prev.speakers || []), { name: "", role: "", photo: "" }]}));
                        if (formErrors.speakers) {
                          setFormErrors(prev => { const newErr = { ...prev }; delete newErr.speakers; return newErr; });
                        }
                      }}
                      className="text-xs font-bold bg-secondary-container text-secondary px-3 py-1.5 rounded-lg hover:bg-secondary/20 transition-colors"
                    >
                      + Tambah Pembicara
                    </button>
                  </div>
                  
                  {formData.speakers && formData.speakers.length > 0 && (
                    <div className="space-y-6">
                      {formData.speakers.map((speaker, index) => (
                        <div key={index} className="grid grid-cols-1 md:grid-cols-2 gap-6 relative border border-outline-variant/30 p-4 rounded-xl bg-surface-variant/10">
                          <button 
                            type="button" 
                            onClick={() => {
                              const newSpeakers = [...(formData.speakers || [])];
                              newSpeakers.splice(index, 1);
                              setFormData(prev => ({...prev, speakers: newSpeakers}));
                            }}
                            className="absolute -top-3 -right-3 bg-red-500 text-white w-6 h-6 rounded-full flex items-center justify-center hover:bg-red-600 transition-colors shadow-sm z-10"
                            title="Hapus Pembicara"
                          >
                            &times;
                          </button>
                          
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-on-surface">Nama Pembicara</label>
                            <input 
                              type="text" 
                              name={`speaker_${index}_name`}
                              value={speaker.name || ""} 
                              onChange={(e) => {
                                const newSpeakers = [...(formData.speakers || [])];
                                newSpeakers[index].name = e.target.value;
                                setFormData(prev => ({...prev, speakers: newSpeakers}));
                                if (formErrors[`speaker_${index}_name`]) {
                                  setFormErrors(prev => { const newErr = { ...prev }; delete newErr[`speaker_${index}_name`]; return newErr; });
                                }
                              }} 
                              className={`w-full bg-background border ${formErrors[`speaker_${index}_name`] ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`} 
                              placeholder="Contoh: Nadiem Makarim" 
                            />
                            {formErrors[`speaker_${index}_name`] && <p className="text-xs text-red-500 mt-1">{formErrors[`speaker_${index}_name`]}</p>}
                          </div>
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-on-surface">Profesi / Jabatan</label>
                            <input 
                              type="text" 
                              name={`speaker_${index}_role`}
                              value={speaker.role || ""} 
                              onChange={(e) => {
                                const newSpeakers = [...(formData.speakers || [])];
                                newSpeakers[index].role = e.target.value;
                                setFormData(prev => ({...prev, speakers: newSpeakers}));
                                if (formErrors[`speaker_${index}_role`]) {
                                  setFormErrors(prev => { const newErr = { ...prev }; delete newErr[`speaker_${index}_role`]; return newErr; });
                                }
                              }} 
                              className={`w-full bg-background border ${formErrors[`speaker_${index}_role`] ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`} 
                              placeholder="Contoh: Menteri Pendidikan" 
                            />
                            {formErrors[`speaker_${index}_role`] && <p className="text-xs text-red-500 mt-1">{formErrors[`speaker_${index}_role`]}</p>}
                          </div>
                          <div className="space-y-2 md:col-span-2">
                            <label className="text-xs font-bold text-on-surface">Foto Pembicara</label>
                            <ImageUpload 
                              value={speaker.photo || ""}
                              onChange={(url) => {
                                const newSpeakers = [...(formData.speakers || [])];
                                newSpeakers[index].photo = url;
                                setFormData(prev => ({...prev, speakers: newSpeakers}));
                              }}
                              folder="kegiatan"
                              className="w-32 h-32 rounded-full mx-auto md:mx-0"
                            />
                            <input 
                              type="text" 
                              value={speaker.photo || ""} 
                              onChange={(e) => {
                                const newSpeakers = [...(formData.speakers || [])];
                                newSpeakers[index].photo = e.target.value;
                                setFormData(prev => ({...prev, speakers: newSpeakers}));
                              }} 
                              className="w-full mt-2 bg-background border border-outline-variant/50 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" 
                              placeholder="Atau paste link URL gambar" 
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                <div id="field-deadline" className="space-y-2">
                  <label className="text-sm font-bold text-on-surface">
                    Deadline Pendaftaran &amp; Jam Tutup (WIB) <span className="text-red-500">*</span>
                  </label>
                  <WibDateTimeField
                    mode="close"
                    value={formData.deadline}
                    hasError={Boolean(formErrors.deadline)}
                    onChange={(nextVal) => {
                      setFormData((prev) => ({ ...prev, deadline: nextVal }));
                      if (formErrors.deadline) {
                        setFormErrors((prev) => {
                          const next = { ...prev };
                          delete next.deadline;
                          return next;
                        });
                      }
                    }}
                  />
                  {formErrors.deadline && <p className="text-xs text-red-500 mt-1">{formErrors.deadline}</p>}
                </div>
                <div className="space-y-2 md:pt-6">
                  <label className="flex items-center gap-2 cursor-pointer bg-red-50 text-red-600 px-4 py-3 rounded-xl border border-red-200 hover:bg-red-100 transition-colors">
                    <input type="checkbox" name="is_urgent" checked={formData.is_urgent || false} onChange={handleChange} className="w-4 h-4 text-red-600 focus:ring-red-500 rounded" />
                    <span className="text-sm font-bold">Tandai sebagai URGENT (Segera)</span>
                  </label>
                </div>
              </div>
            )}

            {(formData.type === 'event' || formData.type === 'lomba' || formData.type === 'dokumentasi') && (
              <div id="field-location" className="space-y-2">
                <label className="text-sm font-bold text-on-surface">Lokasi <span className="text-red-500">*</span></label>
                <input type="text" name="location" value={formData.location || ""} onChange={handleChange} className={`w-full bg-background border ${formErrors.location ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`} placeholder="Contoh: Auditorium STMIK Tazkia (Isi 'Online' jika via Zoom)" />
                {formErrors.location && <p className="text-xs text-red-500 mt-1">{formErrors.location}</p>}
              </div>
            )}
          </div>

          <hr className="border-outline-variant/20" />

          {/* Media & Deskripsi */}
          <div className="space-y-6">
            <h3 className="text-lg font-bold text-on-surface border-b border-outline-variant/30 pb-2">Detail Ekstra</h3>
            
            <div className="space-y-6">
                {formData.type === 'event' && (
                  <div className="space-y-4 pb-4 border-b border-outline-variant/20">
                    <label className="flex items-center gap-3 p-4 border border-outline-variant/50 rounded-xl cursor-pointer hover:bg-surface-variant/20 transition-colors bg-surface">
                      <div className="relative inline-flex items-center cursor-pointer">
                        <input 
                          type="checkbox" 
                          checked={requiresRegistration} 
                          onChange={(e) => setRequiresRegistration(e.target.checked)} 
                          className="sr-only peer" 
                        />
                        <div className="w-11 h-6 bg-surface-variant/50 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-primary/20 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                      </div>
                      <div>
                        <span className="text-sm font-bold text-on-surface block">Wajibkan Pendaftaran (RSVP)</span>
                        <span className="text-xs text-on-surface-variant">Aktifkan untuk membuka formulir pendaftaran peserta dan fitur kuota.</span>
                      </div>
                    </label>
                  </div>
                )}

                {(formData.type === 'volunteer' || formData.type === 'lomba' || (formData.type === 'event' && requiresRegistration)) && (
                  <>
                    {/* Wajib Login Akun (Terkunci Aktif) */}
                    <div className="pb-4 border-b border-outline-variant/20">
                      <div className="flex items-center gap-3 p-4 border border-emerald-200 rounded-xl bg-emerald-50/50">
                        <div className="relative inline-flex items-center opacity-80 cursor-not-allowed">
                          <input
                            type="checkbox"
                            checked={true}
                            disabled
                            readOnly
                            className="sr-only peer"
                          />
                          <div className="w-11 h-6 bg-emerald-600 rounded-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:translate-x-full after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5"></div>
                        </div>
                        <div>
                          <span className="text-sm font-bold text-on-surface block">
                            Wajib Login Akun Aktif (Terkunci)
                          </span>
                          <span className="text-xs text-on-surface-variant">
                            Semua pendaftaran (Event, Lomba, dan Open Recruitment) wajib menggunakan akun login tanpa pengecualian.
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Jadwal Buka & Penutupan Pendaftaran khusus Event / Lomba */}
                    {(formData.type === 'event' || formData.type === 'lomba') && (
                      <div id="field-registration-window" className="space-y-4 pb-5 border-b border-outline-variant/20">
                        <div>
                          <label className="text-sm font-bold text-on-surface block">
                            Jadwal Pendaftaran (Buka &amp; Penutupan) <span className="font-normal text-on-surface-variant text-xs">(Opsional)</span>
                          </label>
                          <p className="text-xs text-on-surface-variant mt-0.5">
                            Atur kapan pendaftaran mulai dibuka dan ditutup (WIB). Kosongkan tanggal buka jika pendaftaran langsung dibuka saat dipublikasikan, dan kosongkan tanggal tutup jika dibuka hingga hari pelaksanaan.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          <div id="field-registration_open_at" className="p-4 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 space-y-2">
                            <label className="text-sm font-bold text-emerald-900 block">
                              Buka Pendaftaran &amp; Jam Buka (WIB) <span className="font-normal text-emerald-800/70 text-xs">(Opsional)</span>
                            </label>
                            <WibDateTimeField
                              mode="open"
                              optional
                              value={formData.registration_open_at}
                              hasError={Boolean(formErrors.registration_open_at)}
                              onChange={(nextVal) => {
                                setFormData((prev) => ({ ...prev, registration_open_at: nextVal }));
                                if (formErrors.registration_open_at || formErrors.deadline) {
                                  setFormErrors((prev) => {
                                    const next = { ...prev };
                                    delete next.registration_open_at;
                                    delete next.deadline;
                                    return next;
                                  });
                                }
                              }}
                            />
                            {formErrors.registration_open_at && (
                              <p className="text-xs text-red-500 mt-1">{formErrors.registration_open_at}</p>
                            )}
                          </div>

                          <div id="field-deadline" className="p-4 rounded-2xl border border-amber-200/80 bg-amber-50/40 space-y-2">
                            <label className="text-sm font-bold text-amber-950 block">
                              Penutupan Pendaftaran &amp; Jam Tutup (WIB) <span className="font-normal text-amber-900/70 text-xs">(Opsional)</span>
                            </label>
                            <WibDateTimeField
                              mode="close"
                              optional
                              value={formData.deadline}
                              minDate={splitRegistrationOpenWib(formData.registration_open_at).date || undefined}
                              hasError={Boolean(formErrors.deadline)}
                              onChange={(nextVal) => {
                                setFormData((prev) => ({ ...prev, deadline: nextVal }));
                                if (formErrors.deadline || formErrors.registration_open_at) {
                                  setFormErrors((prev) => {
                                    const next = { ...prev };
                                    delete next.deadline;
                                    delete next.registration_open_at;
                                    return next;
                                  });
                                }
                              }}
                            />
                            {formErrors.deadline && (
                              <p className="text-xs text-red-500 mt-1">{formErrors.deadline}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Cabang Lomba (Event) / Multi-Posisi (Oprec) */}
                    <div id="field-items" className="space-y-4 pb-6 border-b border-outline-variant/20">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <label className="text-sm font-bold text-on-surface flex items-center gap-2">
                            <FiLayers className="text-primary" />
                            {formData.type === 'volunteer'
                              ? "Daftar Posisi yang Dibuka (Opsional — untuk Multi-Posisi)"
                              : "Daftar Cabang Lomba / Sub-Pilihan (Opsional)"}
                          </label>
                          <p className="text-xs text-on-surface-variant mt-1">
                            {formData.type === 'volunteer'
                              ? "Tambahkan posisi jika Oprec ini membuka beberapa divisi/posisi (misal: Posisi A, Posisi B) agar terlihat kuota dibutuhkan & yang sudah terisi per posisi."
                              : "Tambahkan cabang lomba jika dalam 1 event ini peserta bisa memilih/mendaftar ke beberapa cabang lomba."}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextItems = [
                              ...(formData.items || []),
                              {
                                name: "",
                                description: "",
                                quota: null,
                                participant_type: "individu" as const,
                                rulebook_url: "",
                                extra_fields: [],
                                sort_order: (formData.items || []).length,
                              },
                            ];
                            setFormData((prev) => ({ ...prev, items: nextItems }));
                          }}
                          className="shrink-0 inline-flex items-center gap-1.5 text-xs font-bold bg-primary text-white px-3.5 py-2 rounded-xl hover:bg-primary/90 transition-colors shadow-xs"
                        >
                          <FiPlus size={14} />
                          {formData.type === 'volunteer' ? "Tambah Posisi" : "Tambah Cabang Lomba"}
                        </button>
                      </div>

                      {formData.items && formData.items.length > 0 && (
                        <div className="space-y-4">
                          {(formData.type === 'event' || formData.type === 'lomba') && formData.items.length > 1 && (
                            <label className="flex items-center gap-3 p-3.5 rounded-xl bg-blue-50/60 border border-blue-200/70 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={formData.allow_multiple_items !== false}
                                onChange={(e) =>
                                  setFormData((prev) => ({
                                    ...prev,
                                    allow_multiple_items: e.target.checked,
                                  }))
                                }
                                className="w-4 h-4 text-primary focus:ring-primary rounded"
                              />
                              <div>
                                <span className="text-xs font-bold text-on-surface block">
                                  Izinkan peserta mendaftar lebih dari 1 cabang lomba sekaligus
                                </span>
                                <span className="text-[11px] text-on-surface-variant">
                                  Peserta cukup isi biodata 1x dan bisa mencentang beberapa lomba sekaligus.
                                </span>
                              </div>
                            </label>
                          )}

                          {(formData.type === 'event' || formData.type === 'lomba') && (() => {
                            const adminGroups = groupAgendaItems(
                              (formData.items || []).map((it) => ({
                                id: it.id,
                                name: it.name || "",
                                quota: it.quota,
                              }))
                            ).filter((g) => g.isGrouped);
                            if (adminGroups.length === 0) return null;
                            return (
                              <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-2">
                                <p className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
                                  <FiLayers size={14} className="text-emerald-700" />
                                  Cabang dengan Sub-Slot Terpisah (Otomatis Dikelompokkan di Form Daftar)
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {adminGroups.map((g) => (
                                    <span
                                      key={g.key}
                                      className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-white text-emerald-900 border border-emerald-200 px-2.5 py-1 rounded-lg"
                                    >
                                      <span>{g.baseName}:</span>
                                      <span className="text-emerald-700">
                                        {g.variants.map((v) => v.variantLabel).join(" + ")}
                                      </span>
                                      <span className="text-on-surface-variant font-semibold">
                                        • Total{" "}
                                        {g.totalQuota !== null ? `${g.totalQuota} slot` : "Tanpa batas"}
                                      </span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}

                          <div className="space-y-3">
                            {(() => {
                              const groupedByIndex = new Map<
                                number,
                                { baseName: string; totalQuota: number | null; variantLabel: string }
                              >();
                              for (const g of groupAgendaItems(
                                (formData.items || []).map((it) => ({
                                  id: it.id,
                                  name: it.name || "",
                                  quota: it.quota,
                                }))
                              )) {
                                if (!g.isGrouped) continue;
                                for (const v of g.variants) {
                                  groupedByIndex.set(v.index, {
                                    baseName: g.baseName,
                                    totalQuota: g.totalQuota,
                                    variantLabel: v.variantLabel,
                                  });
                                }
                              }

                              const splitItemIntoGenderSlots = (targetIdx: number) => {
                                const arr = [...(formData.items || [])];
                                const target = arr[targetIdx];
                                if (!target) return;
                                const { baseName } = splitItemVariantName(target.name || "");
                                const cleanBase = baseName || "Cabang Lomba";
                                const ts = Date.now();
                                const clonedExtra = (target.extra_fields || []).map((ef, eIdx) => ({
                                  ...ef,
                                  id: `field_${ts}_${eIdx}`,
                                }));
                                arr[targetIdx] = {
                                  ...target,
                                  name: `${cleanBase} — Putra`,
                                };
                                arr.splice(targetIdx + 1, 0, {
                                  name: `${cleanBase} — Putri`,
                                  description: target.description || "",
                                  quota: target.quota ?? null,
                                  participant_type: target.participant_type || "individu",
                                  rulebook_url: target.rulebook_url || "",
                                  extra_fields: clonedExtra,
                                  quota_rules: target.quota_rules ? { ...target.quota_rules } : null,
                                  sort_order: targetIdx + 1,
                                });
                                setFormData((prev) => ({ ...prev, items: arr }));
                              };

                              const addGroupVariant = (targetIdx: number) => {
                                const arr = [...(formData.items || [])];
                                const target = arr[targetIdx];
                                if (!target) return;
                                const { baseName } = splitItemVariantName(target.name || "");
                                const cleanBase = baseName || "Cabang Lomba";
                                const ts = Date.now();
                                const clonedExtra = (target.extra_fields || []).map((ef, eIdx) => ({
                                  ...ef,
                                  id: `field_${ts}_${eIdx}`,
                                }));
                                arr.splice(targetIdx + 1, 0, {
                                  name: `${cleanBase} — Campuran`,
                                  description: target.description || "",
                                  quota: target.quota ?? null,
                                  participant_type: target.participant_type || "individu",
                                  rulebook_url: target.rulebook_url || "",
                                  extra_fields: clonedExtra,
                                  quota_rules: target.quota_rules ? { ...target.quota_rules } : null,
                                  sort_order: targetIdx + 1,
                                });
                                setFormData((prev) => ({ ...prev, items: arr }));
                              };

                              return formData.items!.map((item, idx) => {
                                const groupMeta = groupedByIndex.get(idx);
                                return (
                              <div
                                key={item.id || `new-item-${idx}`}
                                className={`p-4 rounded-2xl border space-y-3 relative ${
                                  groupMeta
                                    ? "border-emerald-300/80 bg-emerald-50/20"
                                    : "border-outline-variant/40 bg-surface-variant/10"
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-extrabold uppercase tracking-wider text-primary">
                                      {formData.type === 'volunteer'
                                        ? `Posisi #${idx + 1}`
                                        : `Cabang Lomba #${idx + 1}`}
                                    </span>
                                    {groupMeta && (
                                      <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                                        Grup {groupMeta.baseName} • {groupMeta.variantLabel}
                                        {groupMeta.totalQuota !== null
                                          ? ` (Total ${groupMeta.totalQuota})`
                                          : ""}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {(formData.type === 'event' || formData.type === 'lomba') && (
                                      groupMeta ? (
                                        <button
                                          type="button"
                                          onClick={() => addGroupVariant(idx)}
                                          className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-1 rounded-lg transition-colors mr-1"
                                          title="Tambah sub-slot lain dalam grup cabang ini"
                                        >
                                          <FiPlus size={12} /> Varian Slot
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => splitItemIntoGenderSlots(idx)}
                                          className="inline-flex items-center gap-1 text-[11px] font-bold text-primary bg-primary/10 hover:bg-primary/15 border border-primary/20 px-2.5 py-1 rounded-lg transition-colors mr-1"
                                          title="Pecah cabang ini menjadi 2 slot kuota terpisah (Putra & Putri)"
                                        >
                                          <FiUsers size={12} /> Pecah Slot Putra / Putri
                                        </button>
                                      )
                                    )}
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => {
                                        const arr = [...(formData.items || [])];
                                        [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                                        setFormData((prev) => ({ ...prev, items: arr }));
                                      }}
                                      className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-variant/50 disabled:opacity-30"
                                      title="Geser Atas"
                                    >
                                      <FiChevronUp size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === (formData.items?.length || 0) - 1}
                                      onClick={() => {
                                        const arr = [...(formData.items || [])];
                                        [arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]];
                                        setFormData((prev) => ({ ...prev, items: arr }));
                                      }}
                                      className="p-1.5 rounded-lg text-on-surface-variant hover:bg-surface-variant/50 disabled:opacity-30"
                                      title="Geser Bawah"
                                    >
                                      <FiChevronDown size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const arr = [...(formData.items || [])];
                                        arr.splice(idx, 1);
                                        setFormData((prev) => ({ ...prev, items: arr }));
                                      }}
                                      className="p-1.5 rounded-lg text-red-500 hover:bg-red-50"
                                      title="Hapus"
                                    >
                                      <FiTrash2 size={15} />
                                    </button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                                  <div className="md:col-span-6 space-y-1">
                                    <label className="text-xs font-bold text-on-surface">
                                      {formData.type === 'volunteer' ? "Nama Posisi" : "Nama Cabang Lomba"}{" "}
                                      <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="text"
                                      value={item.name || ""}
                                      onChange={(e) => {
                                        const arr = [...(formData.items || [])];
                                        arr[idx] = { ...arr[idx], name: e.target.value };
                                        setFormData((prev) => ({ ...prev, items: arr }));
                                        if (formErrors[`item_${idx}_name`]) {
                                          setFormErrors((prev) => {
                                            const n = { ...prev };
                                            delete n[`item_${idx}_name`];
                                            return n;
                                          });
                                        }
                                      }}
                                      placeholder={
                                        formData.type === 'volunteer'
                                          ? "Contoh: Posisi A - Desain Grafis"
                                          : "Contoh: Lomba UI/UX Design"
                                      }
                                      className={`w-full bg-background border ${
                                        formErrors[`item_${idx}_name`]
                                          ? "border-red-500 bg-red-50"
                                          : "border-outline-variant/50"
                                      } rounded-xl px-3.5 py-2.5 text-sm focus:border-primary outline-none`}
                                    />
                                    {formErrors[`item_${idx}_name`] && (
                                      <p className="text-xs text-red-500">{formErrors[`item_${idx}_name`]}</p>
                                    )}
                                  </div>

                                  <div className="md:col-span-3 space-y-1">
                                    <label className="text-xs font-bold text-on-surface">
                                      {formData.type === 'volunteer' ? "Dibutuhkan (Kuota)" : "Kuota Peserta/Tim"}
                                    </label>
                                    <input
                                      type="number"
                                      min="1"
                                      value={item.quota == null ? "" : item.quota}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        const num = val === "" ? null : parseInt(val, 10);
                                        const arr = [...(formData.items || [])];
                                        arr[idx] = {
                                          ...arr[idx],
                                          quota: num && num > 0 ? num : null,
                                        };
                                        setFormData((prev) => ({ ...prev, items: arr }));
                                      }}
                                      placeholder="Tanpa batas"
                                      className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm focus:border-primary outline-none"
                                    />
                                  </div>

                                  {(formData.type === 'event' || formData.type === 'lomba') && (
                                    <div className="md:col-span-3 space-y-1">
                                      <label className="text-xs font-bold text-on-surface">Tipe Peserta</label>
                                      <select
                                        value={item.participant_type || "individu"}
                                        onChange={(e) => {
                                          const arr = [...(formData.items || [])];
                                          arr[idx] = {
                                            ...arr[idx],
                                            participant_type: e.target.value === "tim" ? "tim" : "individu",
                                          };
                                          setFormData((prev) => ({ ...prev, items: arr }));
                                        }}
                                        className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-sm focus:border-primary outline-none"
                                      >
                                        <option value="individu">Individu</option>
                                        <option value="tim">Tim / Kelompok</option>
                                      </select>
                                    </div>
                                  )}
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  <div className={`space-y-1 ${formData.type === 'volunteer' ? 'md:col-span-2' : ''}`}>
                                    <label className="text-xs font-bold text-on-surface">
                                      Deskripsi / Ketentuan Singkat <span className="font-normal text-on-surface-variant">(Opsional)</span>
                                    </label>
                                    <textarea
                                      rows={3}
                                      value={item.description || ""}
                                      onChange={(e) => {
                                        const arr = [...(formData.items || [])];
                                        arr[idx] = { ...arr[idx], description: e.target.value };
                                        setFormData((prev) => ({ ...prev, items: arr }));
                                      }}
                                      placeholder={
                                        formData.type === 'volunteer'
                                          ? "Contoh:\n- Menguasai Figma/Canva\n- Siap koordinasi rutin"
                                          : "Contoh:\n- 1 Tim maks 3 orang\n- Wajib melampirkan KTM"
                                      }
                                      className="w-full bg-background border border-outline-variant/50 rounded-xl px-3.5 py-2.5 text-xs focus:border-primary outline-none resize-y min-h-[76px]"
                                    />
                                  </div>

                                  {(formData.type === 'event' || formData.type === 'lomba') && (
                                    <div className="space-y-1">
                                      <label className="text-xs font-bold text-on-surface">
                                        Link Juknis / Rulebook <span className="font-normal text-on-surface-variant">(Opsional)</span>
                                      </label>
                                      <input
                                        type="url"
                                        value={item.rulebook_url || ""}
                                        onChange={(e) => {
                                          const arr = [...(formData.items || [])];
                                          arr[idx] = { ...arr[idx], rulebook_url: e.target.value };
                                          setFormData((prev) => ({ ...prev, items: arr }));
                                          if (formErrors[`item_${idx}_rulebook`]) {
                                            setFormErrors((prev) => {
                                              const n = { ...prev };
                                              delete n[`item_${idx}_rulebook`];
                                              return n;
                                            });
                                          }
                                        }}
                                        placeholder="https://drive.google.com/..."
                                        className={`w-full bg-background border ${
                                          formErrors[`item_${idx}_rulebook`]
                                            ? "border-red-500 bg-red-50"
                                            : "border-outline-variant/50"
                                        } rounded-xl px-3.5 py-2 text-xs focus:border-primary outline-none`}
                                      />
                                      {formErrors[`item_${idx}_rulebook`] && (
                                        <p className="text-xs text-red-500">{formErrors[`item_${idx}_rulebook`]}</p>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* Aturan Jatah Slot (Angkatan × Jurusan + Slot Tambahan) */}
                                {(formData.type === "event" || formData.type === "lomba") && (() => {
                                  const rules = item.quota_rules;
                                  const enabled = Boolean(rules?.enabled);
                                  const updateRules = (nextRules: SlotQuotaRules | null) => {
                                    const arr = [...(formData.items || [])];
                                    arr[idx] = { ...arr[idx], quota_rules: nextRules };
                                    setFormData((prev) => ({ ...prev, items: arr }));
                                  };
                                  const cap = enabled && rules ? computeSlotCapacity(rules, item.quota) : null;
                                  return (
                                    <div className="pt-2 border-t border-outline-variant/30 space-y-2.5">
                                      <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-indigo-50/50 border border-indigo-200/70 cursor-pointer">
                                        <div className="flex items-start gap-2.5">
                                          <input
                                            type="checkbox"
                                            checked={enabled}
                                            onChange={(e) => {
                                              if (e.target.checked) {
                                                updateRules({
                                                  ...(rules || DEFAULT_SLOT_QUOTA_RULES),
                                                  enabled: true,
                                                });
                                              } else {
                                                updateRules(
                                                  rules ? { ...rules, enabled: false } : null
                                                );
                                              }
                                            }}
                                            className="mt-0.5 w-4 h-4 text-primary focus:ring-primary rounded"
                                          />
                                          <div>
                                            <span className="text-xs font-bold text-indigo-950 block">
                                              Aktifkan Aturan Jatah per Angkatan & Jurusan + Slot Tambahan
                                            </span>
                                            <span className="text-[11px] text-indigo-900/75">
                                              Tiap kelas otomatis dapat jatah wajib dulu; sisa kuota jadi Slot Tambahan (peserta tidak bisa lompat ke tambahan sebelum wajibnya terisi).
                                            </span>
                                          </div>
                                        </div>
                                      </label>

                                      {enabled && rules && (
                                        <div className="p-3.5 rounded-xl bg-surface border border-indigo-200/80 space-y-3">
                                          {cap && (
                                            <div
                                              className={`text-[11px] font-semibold px-3 py-2 rounded-lg border ${
                                                cap.overQuota
                                                  ? "bg-amber-50 border-amber-300 text-amber-900"
                                                  : "bg-emerald-50 border-emerald-200 text-emerald-900"
                                              }`}
                                            >
                                              {cap.overQuota ? (
                                                <span className="inline-flex items-start gap-1.5">
                                                  <FiAlertTriangle size={13} className="shrink-0 mt-0.5 text-amber-600" />
                                                  <span>
                                                    Total jatah wajib ({cap.wajibTotal} slot) melebihi Kuota Cabang ({item.quota}). Naikkan Kuota Cabang minimal ke <strong>{cap.wajibTotal}</strong>.
                                                  </span>
                                                </span>
                                              ) : (
                                                <>
                                                  Simulasi Kuota: <strong>{cap.wajibTotal} Slot Wajib</strong> ({rules.angkatan_options.length} angkatan × {rules.jurusan_options.length} jurusan × {rules.per_class_quota})
                                                  {cap.extraSlots !== null ? (
                                                    <> + <strong>{cap.extraSlots} Slot Tambahan</strong> = Total <strong>{item.quota} slot</strong></>
                                                  ) : (
                                                    <> + <strong>Slot Tambahan tanpa batas</strong></>
                                                  )}
                                                </>
                                              )}
                                            </div>
                                          )}

                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <SlotTagListEditor
                                              label="Daftar Angkatan"
                                              values={rules.angkatan_options}
                                              onChange={(list) =>
                                                updateRules({ ...rules, angkatan_options: list })
                                              }
                                              placeholder="Ketik angkatan (cth: 2024) lalu Enter"
                                              presetLabel="2023, 2024, 2025"
                                              presetValues={["2023", "2024", "2025"]}
                                            />
                                            <SlotTagListEditor
                                              label="Daftar Jurusan / Kelas"
                                              values={rules.jurusan_options}
                                              onChange={(list) =>
                                                updateRules({ ...rules, jurusan_options: list })
                                              }
                                              placeholder="Ketik jurusan (cth: TI / SI) lalu Enter"
                                              presetLabel="TI, SI"
                                              presetValues={["TI", "SI"]}
                                            />
                                          </div>

                                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                            <div className="space-y-1">
                                              <label className="text-[11px] font-bold text-on-surface block">
                                                Jatah Wajib per Kelas
                                              </label>
                                              <input
                                                type="number"
                                                min={1}
                                                max={20}
                                                value={rules.per_class_quota}
                                                onChange={(e) =>
                                                  updateRules({
                                                    ...rules,
                                                    per_class_quota: Math.max(
                                                      1,
                                                      parseInt(e.target.value || "1", 10) || 1
                                                    ),
                                                  })
                                                }
                                                className="w-full bg-background border border-outline-variant/50 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <label className="text-[11px] font-bold text-on-surface block">
                                                Maks. Tambahan / Angkatan
                                              </label>
                                              <input
                                                type="number"
                                                min={1}
                                                max={20}
                                                value={
                                                  rules.max_extra_per_angkatan === null ||
                                                  rules.max_extra_per_angkatan <= 0
                                                    ? ""
                                                    : rules.max_extra_per_angkatan
                                                }
                                                onChange={(e) => {
                                                  const v = e.target.value.trim();
                                                  const parsed = parseInt(v, 10);
                                                  updateRules({
                                                    ...rules,
                                                    max_extra_per_angkatan:
                                                      v === "" || !Number.isFinite(parsed) || parsed <= 0
                                                        ? null
                                                        : parsed,
                                                  });
                                                }}
                                                placeholder="Bebas (rebutan)"
                                                className="w-full bg-background border border-outline-variant/50 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
                                              />
                                            </div>
                                            <div className="space-y-1">
                                              <label className="text-[11px] font-bold text-on-surface block">
                                                Aturan Buka Slot Tambahan
                                              </label>
                                              <select
                                                value={rules.extra_mode}
                                                onChange={(e) =>
                                                  updateRules({
                                                    ...rules,
                                                    extra_mode:
                                                      e.target.value === "after_all_classes"
                                                        ? "after_all_classes"
                                                        : e.target.value === "always_open"
                                                          ? "always_open"
                                                          : "after_own_class",
                                                  })
                                                }
                                                className="w-full bg-background border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs focus:border-primary outline-none"
                                              >
                                                <option value="after_own_class">
                                                  Setelah wajib kelasnya penuh
                                                </option>
                                                <option value="after_all_classes">
                                                  Setelah SEMUA kelas wajib penuh
                                                </option>
                                                <option value="always_open">
                                                  Terbuka sejak awal (tanpa tunggu wajib)
                                                </option>
                                              </select>
                                            </div>
                                            <div className="space-y-1">
                                              <label className="text-[11px] font-bold text-on-surface block">
                                                Jenis Tim di Slot Tambahan
                                              </label>
                                              <select
                                                value={rules.extra_team_mode || "any"}
                                                onChange={(e) =>
                                                  updateRules({
                                                    ...rules,
                                                    extra_team_mode:
                                                      e.target.value === "per_jurusan"
                                                        ? "per_jurusan"
                                                        : e.target.value === "mixed_only"
                                                          ? "mixed_only"
                                                          : "any",
                                                  })
                                                }
                                                className="w-full bg-background border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs focus:border-primary outline-none"
                                              >
                                                <option value="any">
                                                  Bebas (Per Jurusan / Campuran)
                                                </option>
                                                <option value="per_jurusan">
                                                  Hanya Per Jurusan (1 jurusan)
                                                </option>
                                                <option value="mixed_only">
                                                  Hanya Tim Campuran
                                                </option>
                                              </select>
                                              <p className="text-[10px] text-on-surface-variant leading-snug">
                                                {(rules.extra_team_mode || "any") === "any"
                                                  ? "Semua angkatan bebas pilih Per Jurusan atau Campuran saat ambil Slot Tambahan."
                                                  : rules.extra_team_mode === "per_jurusan"
                                                    ? "Slot Tambahan hanya untuk tim 1 jurusan (tidak boleh Campuran)."
                                                    : "Slot Tambahan khusus tim Campuran antar jurusan."}
                                              </p>
                                            </div>
                                          </div>

                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start pt-1">
                                            <div className="space-y-2">
                                              <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-on-surface">
                                                <input
                                                  type="checkbox"
                                                  checked={rules.allow_mixed}
                                                  onChange={(e) =>
                                                    updateRules({
                                                      ...rules,
                                                      allow_mixed: e.target.checked,
                                                    })
                                                  }
                                                  className="w-4 h-4 text-primary rounded"
                                                />
                                                Izinkan Tim Campuran di Jatah Wajib (antar jurusan, 1 angkatan)
                                              </label>

                                              {rules.allow_mixed && rules.angkatan_options.length > 0 && (
                                                <div className="pl-6 space-y-1.5">
                                                  <p className="text-[11px] font-bold text-on-surface-variant">
                                                    Khusus Angkatan mana yang boleh Campuran di Jatah Wajib?{" "}
                                                    <span className="font-normal">
                                                      (kosongkan = semua angkatan boleh)
                                                    </span>
                                                  </p>
                                                  <div className="flex flex-wrap gap-1.5">
                                                    {rules.angkatan_options.map((ang) => {
                                                      const selectedList =
                                                        rules.mixed_allowed_angkatan || [];
                                                      const isPicked = selectedList.includes(ang);
                                                      return (
                                                        <button
                                                          key={ang}
                                                          type="button"
                                                          onClick={() => {
                                                            const next = isPicked
                                                              ? selectedList.filter((a) => a !== ang)
                                                              : [...selectedList, ang];
                                                            updateRules({
                                                              ...rules,
                                                              mixed_allowed_angkatan: next,
                                                            });
                                                          }}
                                                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                                            isPicked
                                                              ? "bg-primary text-white border-primary"
                                                              : "bg-background text-on-surface border-outline-variant/60 hover:border-primary/60"
                                                          }`}
                                                        >
                                                          {isPicked && <FiCheck size={11} className="shrink-0" />}
                                                          <span>{ang}</span>
                                                        </button>
                                                      );
                                                    })}
                                                  </div>
                                                </div>
                                              )}
                                            </div>

                                            <div className="space-y-1">
                                              <label className="text-[11px] font-bold text-on-surface block">
                                                Batas Fase Wajib — Otomatis Lepas Slot Kosong (Opsional)
                                              </label>
                                              {(() => {
                                                const openYmd = formData.registration_open_at
                                                  ? splitRegistrationOpenWib(
                                                      formData.registration_open_at
                                                    ).date
                                                  : undefined;
                                                const closeYmd = formData.deadline
                                                  ? splitDeadlineWib(formData.deadline).date
                                                  : undefined;
                                                const liveReleaseCheck = validateSlotReleaseWindow(
                                                  rules.release_at,
                                                  formData.registration_open_at,
                                                  formData.deadline
                                                );
                                                const releaseErr =
                                                  formErrors[`item_${idx}_release_at`] ||
                                                  (!liveReleaseCheck.valid
                                                    ? liveReleaseCheck.error
                                                    : "");
                                                return (
                                                  <>
                                                    <WibDateTimeField
                                                      mode="close"
                                                      optional
                                                      minDate={openYmd}
                                                      maxDate={closeYmd}
                                                      hasError={Boolean(releaseErr)}
                                                      value={rules.release_at || ""}
                                                      onChange={(val) => {
                                                        updateRules({
                                                          ...rules,
                                                          release_at: val || null,
                                                        });
                                                        if (formErrors[`item_${idx}_release_at`]) {
                                                          setFormErrors((prev) => {
                                                            const n = { ...prev };
                                                            delete n[`item_${idx}_release_at`];
                                                            return n;
                                                          });
                                                        }
                                                      }}
                                                    />
                                                    {releaseErr && (
                                                      <p className="text-[11px] font-semibold text-red-600">
                                                        {releaseErr}
                                                      </p>
                                                    )}
                                                  </>
                                                );
                                              })()}
                                            </div>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                {/* Pertanyaan Khusus per Lomba / Posisi */}
                                <div className="pt-2 border-t border-outline-variant/30">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedExtraMap((prev) => ({
                                        ...prev,
                                        [idx]: !prev[idx],
                                      }))
                                    }
                                    className="w-full flex items-center justify-between gap-2 py-2 px-3 rounded-xl bg-background border border-outline-variant/40 hover:border-primary/50 transition-colors text-left"
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-bold text-on-surface">
                                        {formData.type === "volunteer"
                                          ? "Pertanyaan Khusus Posisi Ini (Opsional)"
                                          : "Pertanyaan Khusus Lomba Ini (Opsional)"}
                                      </span>
                                      <span
                                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                          (item.extra_fields?.length || 0) > 0
                                            ? "bg-primary/15 text-primary"
                                            : "bg-surface-variant/60 text-on-surface-variant"
                                        }`}
                                      >
                                        {item.extra_fields?.length || 0} pertanyaan
                                      </span>
                                    </div>
                                    <span className="text-xs font-bold text-primary flex items-center gap-1">
                                      {expandedExtraMap[idx] ? (
                                        <>
                                          Tutup <FiChevronUp size={14} />
                                        </>
                                      ) : (
                                        <>
                                          Atur Form Khusus <FiChevronDown size={14} />
                                        </>
                                      )}
                                    </span>
                                  </button>

                                  {expandedExtraMap[idx] && (
                                    <div className="mt-3 p-3.5 rounded-xl bg-surface border border-outline-variant/30">
                                      <FormBuilder
                                        compact
                                        idPrefix={`extra_${idx}_`}
                                        title={`Pertanyaan Khusus: ${item.name || `#${idx + 1}`}`}
                                        subtitle="Pertanyaan ini hanya muncul jika peserta memilih cabang/posisi ini."
                                        fields={item.extra_fields || []}
                                        onChange={(newExtra) => {
                                          const arr = [...(formData.items || [])];
                                          arr[idx] = { ...arr[idx], extra_fields: newExtra };
                                          setFormData((prev) => ({ ...prev, items: arr }));
                                          if (formErrors.form_schema) {
                                            setFormErrors((prev) => {
                                              const n = { ...prev };
                                              delete n.form_schema;
                                              return n;
                                            });
                                          }
                                        }}
                                      />
                                    </div>
                                  )}
                                </div>
                              </div>
                                );
                              });
                            })()}
                          </div>

                          <div className="text-xs text-on-surface-variant bg-emerald-50/70 border border-emerald-200/80 text-emerald-800 px-3.5 py-2.5 rounded-xl">
                            {(() => {
                              const totalNamed = formData.items.filter((i) => i.name.trim()).length;
                              const totalQuota = formData.items.reduce(
                                (sum, i) => sum + (typeof i.quota === "number" && i.quota > 0 ? i.quota : 0),
                                0
                              );
                              const hasUnlimited = formData.items.some((i) => !i.quota);
                              return formData.type === "volunteer"
                                ? `Ringkasan: ${totalNamed} posisi dibuka • Total kuota dibutuhkan: ${
                                    hasUnlimited ? `${totalQuota}+ orang (sebagian tanpa batas)` : `${totalQuota} orang`
                                  }. Pendaftar otomatis mengisi slot (siapa cepat dia dapat) dan admin dapat menolak/menghapus jika tidak sesuai.`
                                : `Ringkasan: ${totalNamed} cabang lomba • ${
                                    hasUnlimited
                                      ? `${totalQuota} kuota terbatas (+ cabang tanpa batas)`
                                      : `Total kuota ${totalQuota} slot`
                                  }.`;
                            })()}
                          </div>
                        </div>
                      )}
                    </div>

                    <div id="field-form-builder" className="space-y-2 pb-4 border-b border-outline-variant/20">
                      <FormBuilder 
                        fields={formData.form_schema || []} 
                        mode={formData.type === "volunteer" ? "volunteer" : "event"}
                        onChange={(newFields) => {
                          setFormData(prev => ({...prev, form_schema: newFields}));
                          if (formErrors.form_schema) {
                            setFormErrors((prev) => {
                              const n = { ...prev };
                              delete n.form_schema;
                              return n;
                            });
                          }
                        }} 
                      />
                      {formErrors.form_schema && (
                        <p className="text-xs text-red-500 font-semibold">{formErrors.form_schema}</p>
                      )}
                    </div>

                    {(!formData.items || formData.items.length === 0) && (
                      <div id="field-max_participants" className="space-y-2 pb-4 border-b border-outline-variant/20">
                        <label className="text-sm font-bold text-on-surface">Kuota Pendaftar Global (Opsional)</label>
                        <input 
                          type="number" 
                          name="max_participants" 
                          value={formData.max_participants == null ? "" : formData.max_participants} 
                          onChange={handleChange} 
                          className={`w-full md:w-1/2 bg-background border border-outline-variant/50 rounded-xl px-4 py-3 text-sm focus:border-primary outline-none transition-colors`} 
                          placeholder="Kosongkan jika kuota tidak terbatas" 
                          min="1"
                        />
                        <p className="text-xs text-on-surface-variant mt-1">Sistem akan otomatis menutup pendaftaran jika jumlah pendaftar sudah mencapai angka ini.</p>
                      </div>
                    )}
                  </>
                )}

                {formData.type === 'event' && (
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-on-surface">Link Event Online (Zoom/GMeet/dll)</label>
                    <input type="text" name="online_link" value={formData.online_link || ""} onChange={handleChange} className="w-full bg-background border border-outline-variant/50 rounded-xl px-4 py-3 text-sm focus:border-primary outline-none" placeholder="Kosongkan jika event offline" />
                    <p className="text-xs text-on-surface-variant mt-1">Jika dikosongkan, halaman akan otomatis memberitahu pengunjung untuk datang ke lokasi.</p>
                  </div>
                )}

                <div id="field-description" className="space-y-2">
                  <label className="text-sm font-bold text-on-surface">Deskripsi Lengkap <span className="text-red-500">*</span></label>
                  <textarea name="description" value={formData.description || ""} onChange={handleChange} className={`w-full bg-background border ${formErrors.description ? "border-red-500 bg-red-50" : "border-outline-variant/50"} rounded-xl px-4 py-3 text-sm focus:border-primary outline-none min-h-[150px] transition-colors`} placeholder="Deskripsikan secara lengkap mengenai agenda atau kriteria rekrutmen ini..." />
                  {formErrors.description && <p className="text-xs text-red-500 mt-1">{formErrors.description}</p>}
                </div>
            </div>
            
            {/* Video & Gallery Section */}
            {(formData.type === 'event' || formData.type === 'lomba' || formData.type === 'dokumentasi') && (
              <div className="space-y-6 pt-4 border-t border-outline-variant/20">
                <div id="field-video_url" className="space-y-2">
                  <label className="text-sm font-bold text-on-surface">Link Video Dokumentasi <span className="font-normal text-on-surface-variant text-xs">(Opsional)</span></label>
                  <input type="text" name="video_url" value={formData.video_url || ""} onChange={handleChange} className="w-full bg-background border border-outline-variant/50 rounded-xl px-4 py-3 text-sm focus:border-primary outline-none" placeholder="Contoh: Link YouTube, Instagram, TikTok, atau Google Drive" />
                  <p className="text-xs text-on-surface-variant mt-1">Masukkan link video dari platform eksternal (termasuk Google Drive) agar database tidak berat.</p>
                </div>
              </div>
            )}

            {(formData.type === 'event' || formData.type === 'lomba' || formData.type === 'dokumentasi') && (
              <div id="field-gallery" className="space-y-4 pt-4 border-t border-outline-variant/20">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="text-sm font-bold text-on-surface">
                      Dokumentasi Foto {formData.type === 'dokumentasi' ? <span className="text-red-500">*</span> : ""}
                    </label>
                    <p className="text-xs text-on-surface-variant font-normal">
                      {formData.type === 'dokumentasi' ? "(Wajib untuk Dokumentasi)" : "(Bisa diisi menyusul setelah event selesai)"}
                    </p>
                    {formErrors.gallery && <p className="text-xs text-red-500 mt-1">{formErrors.gallery}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={handleBulkUpload}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-2 bg-primary text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-primary/90 transition-all shadow-sm"
                    >
                      <FiUpload size={14} /> Upload Sekaligus
                    </button>
                    <button 
                      type="button" 
                      onClick={() => {
                        const newGallery = [...(formData.gallery || []), ""];
                        setFormData(prev => ({...prev, gallery: newGallery}));
                      }}
                      className="text-xs font-bold bg-secondary-container text-secondary px-3 py-1.5 rounded-lg hover:bg-secondary/20 transition-colors"
                    >
                      + Tambah Slot Foto
                    </button>
                  </div>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {((formData.gallery && formData.gallery.length > 0) ? formData.gallery : [""]).map((url, i) => (
                    <div key={i} className={`space-y-2 relative border p-4 rounded-xl ${formErrors.gallery ? "border-red-500 bg-red-50" : "border-outline-variant/30 bg-surface-variant/10"}`}>
                      <ImageUpload 
                        value={url}
                        onChange={(newUrl) => {
                          const newGallery = [...(formData.gallery || [""])];
                          newGallery[i] = newUrl;
                          setFormData(prev => ({...prev, gallery: newGallery}));
                        }}
                        folder="dokumentasi"
                        className="w-full"
                      />
                      <input 
                        type="text" 
                        value={url} 
                        onChange={(e) => {
                          const newGallery = [...(formData.gallery || [""])];
                          newGallery[i] = e.target.value;
                          setFormData(prev => ({...prev, gallery: newGallery}));
                        }} 
                        className="w-full mt-2 bg-background border border-outline-variant/50 rounded-xl px-3 py-2 text-xs focus:border-primary outline-none" 
                        placeholder={`URL Gambar ${i+1}`} 
                      />
                      {((formData.gallery?.length || 1) > 1) && (
                        <button 
                          type="button" 
                          onClick={() => {
                            const newGallery = [...(formData.gallery || [])];
                            newGallery.splice(i, 1);
                            setFormData(prev => ({...prev, gallery: newGallery}));
                          }}
                          className="absolute -top-3 -right-3 bg-red-500 text-white w-6 h-6 rounded-full flex items-center justify-center hover:bg-red-600 transition-colors shadow-sm"
                        >
                          &times;
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

        </div>

        <div className="bg-surface-container-lowest border-t border-outline-variant/30 p-6 flex justify-end">
          <button
            type="submit"
            disabled={isLoading || (Boolean(id) && !isDirty)}
            className="flex items-center gap-2 bg-primary text-white px-6 py-2.5 rounded-xl font-bold text-sm hover:bg-primary/90 transition-all hover:shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isLoading ? (
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <FiSave size={18} />
            )}
            {isLoading
              ? "Menyimpan..."
              : formData.type === "volunteer"
              ? "Simpan Open Recruitment"
              : formData.type === "lomba"
              ? "Simpan Lomba"
              : isDokumentasi
              ? "Simpan Dokumentasi"
              : "Simpan Event"}
          </button>
        </div>
      </form>

      {/* Leave Confirmation Modal */}
      <AnimatePresence>
        {showLeaveConfirm && (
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
                <FiAlertCircle size={28} />
              </div>
              <h3 className="text-xl font-bold text-on-surface mb-2">Perubahan Belum Disimpan</h3>
              <p className="text-on-surface-variant text-sm mb-8">Apakah kamu yakin ingin keluar? Semua isian pada form ini akan hilang jika belum disimpan.</p>
              <div className="flex w-full gap-3">
                <button
                  type="button"
                  onClick={() => setShowLeaveConfirm(false)}
                  className="flex-1 py-3 px-4 rounded-xl font-bold text-on-surface bg-surface-variant hover:bg-outline-variant transition-colors"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pendingUrl) router.push(pendingUrl);
                  }}
                  className="flex-1 py-3 px-4 rounded-xl font-bold text-white bg-red-500 hover:bg-red-600 transition-colors shadow-lg shadow-red-500/30"
                >
                  Ya, Keluar
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
