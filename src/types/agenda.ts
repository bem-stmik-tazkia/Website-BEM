export type DynamicFieldType =
  | "text"
  | "textarea"
  | "number"
  | "email"
  | "tel"
  | "select"
  | "file"
  | "image"
  | "info_image"
  | "repeater";

export interface RepeaterSubField {
  key: string;
  label: string;
  type?: "text" | "select";
  placeholder?: string;
  options?: string[]; // Used when type === 'select'
  required?: boolean;
}

export interface DynamicFormField {
  id: string;
  type: DynamicFieldType;
  label: string;
  required: boolean;
  placeholder?: string;
  options?: string[]; // Used when type === 'select'
  image_url?: string; // Optional photo embedded by admin (standalone info or question attachment)
  sub_fields?: RepeaterSubField[]; // Used when type === 'repeater'
  min_items?: number; // Minimum rows for repeater
  max_items?: number; // Maximum rows for repeater
  item_label?: string; // Row title prefix, e.g. "Anggota"
}

export interface AgendaItem {
  id: string;
  agenda_id: string;
  name: string;
  description?: string | null;
  quota: number | null;
  participant_type: "individu" | "tim";
  rulebook_url?: string | null;
  extra_fields?: DynamicFormField[]; // Pertanyaan tambahan khusus cabang lomba / posisi ini
  sort_order: number;
  created_at?: string;
  updated_at?: string;
  filled_count?: number;
  rejected_count?: number;
  quota_rules?: SlotQuotaRules | null; // Aturan jatah wajib per Angkatan × Jurusan + slot tambahan
  slot_counts?: Record<string, number>; // Live active count per slot bucket (diisi server)
  slot_extra_details?: SlotExtraOccupant[]; // Rincian angkatan + jurusan/Campuran pengisi Slot Tambahan (non-PII)
}

export interface SlotExtraOccupant {
  angkatan: string;
  jurusan: string;
  count: number;
}

/**
 * Aturan jatah slot per cabang lomba:
 * - Setiap kombinasi Angkatan × Jurusan mendapat jatah wajib (per_class_quota).
 * - Sisa kuota (quota - total jatah wajib) menjadi Slot Tambahan.
 * - Pendaftar otomatis diarahkan ke jatah wajib kelasnya dulu (tidak bisa memilih sendiri).
 */
export interface SlotQuotaRules {
  enabled: boolean;
  angkatan_options: string[];
  jurusan_options: string[];
  per_class_quota: number;
  /** after_own_class: tambahan terbuka begitu jatah wajib kelas sendiri penuh.
   *  after_all_classes: tambahan terbuka setelah SEMUA jatah wajib penuh / dilepas.
   *  always_open: tambahan terbuka sejak awal tanpa menunggu jatah wajib penuh (tim 1 jurusan tetap prioritaskan wajibnya dulu). */
  extra_mode: "after_own_class" | "after_all_classes" | "always_open";
  /** Aturan jenis tim yang boleh masuk Slot Tambahan (Rebutan):
   *  - "any": Bebas (Per Jurusan maupun Campuran) [default]
   *  - "per_jurusan": Hanya tim per jurusan (TI / SI), tidak boleh Campuran
   *  - "mixed_only": Hanya tim Campuran */
  extra_team_mode?: "any" | "per_jurusan" | "mixed_only";
  max_extra_per_angkatan: number | null;
  allow_mixed: boolean;
  /** Jika diisi (tidak kosong), hanya angkatan di daftar ini yang boleh memilih Campuran di Jatah Wajib.
   *  Jika kosong/undefined dan allow_mixed=true, semua angkatan boleh memilih Campuran di Jatah Wajib. */
  mixed_allowed_angkatan?: string[];
  /** Batas waktu fase wajib (ISO, WIB). Setelah lewat, jatah wajib yang kosong otomatis dilepas. */
  release_at: string | null;
  /** Dilepas manual oleh admin sekarang juga. */
  released: boolean;
}

export interface AgendaItemInput {
  id?: string;
  name: string;
  description?: string | null;
  quota: number | null;
  participant_type?: "individu" | "tim";
  rulebook_url?: string | null;
  extra_fields?: DynamicFormField[];
  sort_order?: number;
  quota_rules?: SlotQuotaRules | null;
}

export interface AgendaKegiatan {
  id: string;
  title: string;
  slug: string;
  type: "event" | "lomba" | "volunteer" | "dokumentasi";
  date: string | null;
  end_date?: string;
  location: string | null;
  image_url: string | null;
  registration_link: string | null;
  status: string | null; // e.g., "Akan Datang", "Sedang Berjalan", "Selesai"
  description: string | null;
  created_at: string;
  category: string | null; // e.g., "Kaderisasi", "TEKNOLOGI & WEB"
  time_range: string | null; // e.g., "08:00 - 15:00 WIB"
  registration_open_at?: string | null; // registration opening timestamp (WIB)
  deadline: string | null; // for volunteer or registration cutoff
  is_urgent: boolean; // for volunteer
  is_published: boolean; // Live / Draft
  gallery?: string[]; // for finished event documentation
  video_url?: string | null; // for youtube/instagram video link
  online_link?: string | null; // for online event link
  form_schema?: DynamicFormField[]; // Dynamic form for registrations
  speakers?: { name: string; role: string; photo: string }[]; // Array of event speakers
  max_participants?: number | null; // Global quota fallback when no sub-items
  allow_multiple_items?: boolean; // For multi-competition events
  require_login?: boolean; // Require authenticated user account to register
  items?: AgendaItem[]; // Sub-positions (volunteer) or competitions (event)
  accepted_count?: number; // Live filled count across active registrations
  pending_count?: number; // Live count of pending review registrations
}

export type KegiatanFormInput = Omit<Partial<AgendaKegiatan>, "items"> & {
  items?: AgendaItemInput[];
};

export type ApplicationStatus = "pending" | "accepted" | "rejected";

export interface VolunteerApplication {
  id: string;
  agenda_id: string;
  item_id?: string | null;
  item_name?: string | null;
  user_id?: string | null;
  applicant_email?: string | null;
  status?: ApplicationStatus;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  rejection_reason?: string | null;
  batch_id?: string | null;
  responses: Record<string, string>; // Maps field ID to the response value (or file/image URL)
  portofolio_url?: string | null;
  created_at: string;
  slot_bucket?: string | null; // "wajib:<angkatan>:<jurusan>" | "tambahan:<angkatan>"
}
