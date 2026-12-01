"use client";

import React from "react";
import {
  FiPlus,
  FiTrash2,
  FiAlignLeft,
  FiType,
  FiFile,
  FiImage,
  FiHash,
  FiMail,
  FiPhone,
  FiMenu,
  FiList,
  FiUsers,
  FiX,
  FiZap,
  FiAward,
  FiCalendar,
} from "react-icons/fi";
import { DynamicFieldType, DynamicFormField, RepeaterSubField } from "@/types/agenda";
import { DEFAULT_REPEATER_SUB_FIELDS } from "@/lib/registration-utils";
import ImageUpload from "@/components/ui/ImageUpload";

interface FormBuilderProps {
  fields: DynamicFormField[];
  onChange: (fields: DynamicFormField[]) => void;
  mode?: "event" | "volunteer";
  compact?: boolean;
  title?: string;
  subtitle?: string;
  idPrefix?: string;
}

const DEFAULT_LABELS: Record<DynamicFieldType, string> = {
  text: "Pertanyaan Teks Baru",
  textarea: "Pertanyaan Paragraf Baru",
  number: "Pertanyaan Angka Baru",
  email: "Alamat Email",
  tel: "Nomor WhatsApp",
  select: "Pilih Salah Satu",
  file: "Tautan Dokumen / Berkas",
  image: "Upload Foto / Gambar",
  info_image: "",
  repeater: "Daftar Anggota Tim",
};

const FIELD_TYPE_OPTIONS: Array<{ value: DynamicFieldType; label: string }> = [
  { value: "info_image", label: "Tanpa Jawaban (Foto / Info Saja)" },
  { value: "text", label: "Teks Pendek" },
  { value: "textarea", label: "Paragraf / Teks Panjang" },
  { value: "number", label: "Angka" },
  { value: "email", label: "Alamat Email" },
  { value: "tel", label: "Nomor WhatsApp / Telp" },
  { value: "select", label: "Pilihan Dropdown" },
  { value: "repeater", label: "Daftar Anggota / Isian Berulang" },
  { value: "file", label: "Link Dokumen / Berkas" },
  { value: "image", label: "Upload Foto / Gambar (Pendaftar)" },
];

function createTemplateFields(templateKey: "oprec" | "lomba" | "rsvp"): DynamicFormField[] {
  const ts = Date.now();
  const prodiOpts = ["Teknik Informatika", "Sistem Informasi"];

  if (templateKey === "oprec") {
    return [
      { id: `field_${ts}_1`, type: "text", label: "Nama Lengkap", required: true, placeholder: "Contoh: Ahmad Fauzi" },
      { id: `field_${ts}_2`, type: "number", label: "NIM", required: true, placeholder: "Contoh: 24101001" },
      { id: `field_${ts}_3`, type: "select", label: "Program Studi", required: true, placeholder: "Pilih Program Studi", options: prodiOpts },
      { id: `field_${ts}_4`, type: "tel", label: "Nomor WhatsApp Aktif", required: true, placeholder: "81234567890" },
      { id: `field_${ts}_5`, type: "image", label: "Pas Foto / Foto Diri", required: true },
      { id: `field_${ts}_6`, type: "textarea", label: "Alasan Bergabung & Pengalaman", required: true, placeholder: "Ceritakan singkat motivasi dan pengalamanmu..." },
      { id: `field_${ts}_7`, type: "file", label: "Link CV / Portofolio (Jika Ada)", required: false, placeholder: "https://drive.google.com/..." },
    ];
  }

  if (templateKey === "lomba") {
    return [
      { id: `field_${ts}_1`, type: "text", label: "Nama Lengkap / Ketua Tim", required: true, placeholder: "Contoh: Siti Rahmawati" },
      { id: `field_${ts}_2`, type: "text", label: "Nama Tim & Anggota (Isi '-' jika lomba individu)", required: false, placeholder: "Tim Tazkia — 1. Andi, 2. Budi" },
      { id: `field_${ts}_3`, type: "number", label: "NIM", required: true, placeholder: "Contoh: 24101001" },
      { id: `field_${ts}_4`, type: "select", label: "Program Studi", required: true, placeholder: "Pilih Program Studi", options: prodiOpts },
      { id: `field_${ts}_5`, type: "tel", label: "Nomor WhatsApp Aktif", required: true, placeholder: "81234567890" },
      { id: `field_${ts}_6`, type: "image", label: "Foto KTM / Kartu Mahasiswa", required: true },
      { id: `field_${ts}_7`, type: "file", label: "Link Karya / Berkas Pendaftaran", required: false, placeholder: "https://drive.google.com/..." },
    ];
  }

  return [
    { id: `field_${ts}_1`, type: "text", label: "Nama Lengkap", required: true, placeholder: "Contoh: Ahmad Fauzi" },
    { id: `field_${ts}_2`, type: "number", label: "NIM", required: true, placeholder: "Contoh: 24101001" },
    { id: `field_${ts}_3`, type: "select", label: "Program Studi", required: true, placeholder: "Pilih Program Studi", options: prodiOpts },
    { id: `field_${ts}_4`, type: "email", label: "Alamat Email", required: true, placeholder: "nama@student.tazkia.ac.id" },
    { id: `field_${ts}_5`, type: "tel", label: "Nomor WhatsApp Aktif", required: true, placeholder: "81234567890" },
  ];
}

export default function FormBuilder({
  fields,
  onChange,
  mode = "event",
  compact = false,
  title,
  subtitle,
  idPrefix = "field_",
}: FormBuilderProps) {
  const [draggedIndex, setDraggedIndex] = React.useState<number | null>(null);
  const [openImageMap, setOpenImageMap] = React.useState<Record<string, boolean>>({});

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/html", index.toString());
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrag = (e: React.DragEvent) => {
    if (e.clientY > 0) {
      const buffer = 100;
      if (e.clientY < buffer) {
        window.scrollBy(0, -15);
      } else if (window.innerHeight - e.clientY < buffer) {
        window.scrollBy(0, 15);
      }
    }
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === dropIndex) {
      setDraggedIndex(null);
      return;
    }
    const newFields = [...fields];
    const draggedItem = newFields[draggedIndex];
    newFields.splice(draggedIndex, 1);
    newFields.splice(dropIndex, 0, draggedItem);
    onChange(newFields);
    setDraggedIndex(null);
  };

  const addField = (type: DynamicFieldType) => {
    const newId = `${idPrefix}${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newField: DynamicFormField = {
      id: newId,
      type,
      label: DEFAULT_LABELS[type] ?? `Pertanyaan Baru (${type})`,
      required: type !== "info_image",
      placeholder: "",
      ...(type === "info_image" ? { image_url: "" } : {}),
      ...(type === "select" ? { options: ["Opsi 1", "Opsi 2"] } : {}),
      ...(type === "repeater"
        ? {
            sub_fields: DEFAULT_REPEATER_SUB_FIELDS.map((sf) => ({ ...sf })),
            min_items: 1,
            max_items: 10,
            item_label: "Anggota",
          }
        : {}),
    };
    if (type === "info_image") {
      setOpenImageMap((prev) => ({ ...prev, [newId]: true }));
    }
    onChange([...fields, newField]);

    setTimeout(() => {
      const el = document.getElementById(newId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("ring-2", "ring-primary");
        setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 1000);
      }
    }, 100);
  };

  const applyTemplate = (templateKey: "oprec" | "lomba" | "rsvp") => {
    if (fields.length > 0) {
      if (!confirm("Pertanyaan yang sudah ada akan diganti dengan template ini. Lanjutkan?")) {
        return;
      }
    }
    onChange(createTemplateFields(templateKey));
  };

  const removeField = (id: string) => {
    onChange(fields.filter((f) => f.id !== id));
  };

  const updateField = (id: string, updates: Partial<DynamicFormField>) => {
    onChange(fields.map((f) => (f.id === id ? { ...f, ...updates } : f)));
  };

  const getIcon = (type: string) => {
    switch (type) {
      case "text":
        return <FiType />;
      case "textarea":
        return <FiAlignLeft />;
      case "number":
        return <FiHash />;
      case "email":
        return <FiMail />;
      case "tel":
        return <FiPhone />;
      case "select":
        return <FiList />;
      case "repeater":
        return <FiUsers />;
      case "file":
        return <FiFile />;
      case "image":
      case "info_image":
        return <FiImage />;
      default:
        return <FiType />;
    }
  };

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <label className={`${compact ? "text-xs" : "text-sm"} font-bold text-on-surface block`}>
            {title ||
              (compact
                ? "Pertanyaan Khusus Tambahan"
                : "Form Utama (Berlaku untuk Semua Pilihan)")}
          </label>
          <p className="text-xs text-on-surface-variant">
            {subtitle ||
              (compact ? (
                "Hanya muncul jika pendaftar memilih item ini."
              ) : (
                <>
                  Susun pertanyaan umum untuk semua pendaftar (atau kosongkan jika tiap cabang lomba memakai form masing-masing).{" "}
                  <strong className="text-on-surface">
                    Kolom pilih {mode === "volunteer" ? "Posisi" : "Cabang Lomba"} muncul otomatis.
                  </strong>
                </>
              ))}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => addField("text")}
            className="flex items-center gap-1 text-xs font-bold bg-blue-50 text-blue-600 px-3 py-1.5 rounded-lg hover:bg-blue-100 transition-colors"
            title="Tambah Teks Pendek"
          >
            <FiPlus /> Teks
          </button>
          <button
            type="button"
            onClick={() => addField("textarea")}
            className="flex items-center gap-1 text-xs font-bold bg-green-50 text-green-600 px-3 py-1.5 rounded-lg hover:bg-green-100 transition-colors"
            title="Tambah Paragraf"
          >
            <FiPlus /> Paragraf
          </button>
          <button
            type="button"
            onClick={() => addField("number")}
            className="flex items-center gap-1 text-xs font-bold bg-indigo-50 text-indigo-600 px-3 py-1.5 rounded-lg hover:bg-indigo-100 transition-colors"
            title="Tambah Angka"
          >
            <FiPlus /> Angka
          </button>
          <button
            type="button"
            onClick={() => addField("email")}
            className="flex items-center gap-1 text-xs font-bold bg-teal-50 text-teal-600 px-3 py-1.5 rounded-lg hover:bg-teal-100 transition-colors"
            title="Tambah Email"
          >
            <FiPlus /> Email
          </button>
          <button
            type="button"
            onClick={() => addField("tel")}
            className="flex items-center gap-1 text-xs font-bold bg-cyan-50 text-cyan-600 px-3 py-1.5 rounded-lg hover:bg-cyan-100 transition-colors"
            title="Tambah No Telepon/WA"
          >
            <FiPlus /> No WA
          </button>
          <button
            type="button"
            onClick={() => addField("select")}
            className="flex items-center gap-1 text-xs font-bold bg-amber-50 text-amber-700 px-3 py-1.5 rounded-lg hover:bg-amber-100 transition-colors"
            title="Tambah Pilihan Dropdown"
          >
            <FiPlus /> Pilihan
          </button>
          <button
            type="button"
            onClick={() => addField("repeater")}
            className="flex items-center gap-1 text-xs font-bold bg-emerald-50 text-emerald-700 px-3 py-1.5 rounded-lg hover:bg-emerald-100 transition-colors"
            title="Tambah Daftar Anggota / Isian Berulang (Nama, Jurusan, Kelas, dll.)"
          >
            <FiUsers /> Daftar Anggota
          </button>
          <button
            type="button"
            onClick={() => addField("file")}
            className="flex items-center gap-1 text-xs font-bold bg-orange-50 text-orange-600 px-3 py-1.5 rounded-lg hover:bg-orange-100 transition-colors"
            title="Tambah Link Dokumen"
          >
            <FiPlus /> Dokumen
          </button>
          <button
            type="button"
            onClick={() => addField("image")}
            className="flex items-center gap-1 text-xs font-bold bg-purple-50 text-purple-600 px-3 py-1.5 rounded-lg hover:bg-purple-100 transition-colors"
            title="Tambah Pertanyaan Upload Foto oleh Pendaftar"
          >
            <FiPlus /> Upload Foto
          </button>
          <button
            type="button"
            onClick={() => addField("info_image")}
            className="flex items-center gap-1 text-xs font-bold bg-rose-50 text-rose-600 px-3 py-1.5 rounded-lg hover:bg-rose-100 transition-colors"
            title="Sisipkan Foto Info di Form (tanpa jawaban atau pilih tipe jawaban)"
          >
            <FiImage /> Sisipkan Foto
          </button>
        </div>
      </div>

      {/* Template Cepat 1 Klik (hanya untuk Form Utama) */}
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-primary/5 border border-primary/20">
          <div className="flex items-center gap-2 text-xs text-on-surface">
            <FiZap className="text-secondary shrink-0" size={16} />
            <span>
              <strong>Template Cepat (1 Klik):</strong> Isi otomatis daftar pertanyaan standar lalu edit seperlunya.
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {mode === "volunteer" ? (
              <button
                type="button"
                onClick={() => applyTemplate("oprec")}
                className="inline-flex items-center gap-1.5 text-xs font-bold bg-emerald-600 text-white px-3.5 py-1.5 rounded-lg hover:bg-emerald-700 transition-colors shadow-2xs"
              >
                <FiZap size={13} className="shrink-0" />
                <span>Pakai Template Form Oprec / Volunteer</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => applyTemplate("lomba")}
                  className="inline-flex items-center gap-1.5 text-xs font-bold bg-primary text-white px-3.5 py-1.5 rounded-lg hover:bg-primary/90 transition-colors shadow-2xs"
                >
                  <FiAward size={13} className="shrink-0" />
                  <span>Pakai Template Form Lomba</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate("rsvp")}
                  className="inline-flex items-center gap-1.5 text-xs font-bold bg-surface border border-primary/30 text-primary px-3.5 py-1.5 rounded-lg hover:bg-primary/10 transition-colors"
                >
                  <FiCalendar size={13} className="shrink-0" />
                  <span>Pakai Template Event / Seminar</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {fields.length === 0 ? (
        <div
          className={`${
            compact ? "p-4 text-xs" : "p-8 text-sm space-y-2"
          } border border-dashed border-outline-variant/50 rounded-xl text-center text-on-surface-variant bg-surface-variant/10`}
        >
          {compact ? (
            <p>Belum ada pertanyaan khusus. Klik tombol tipe pertanyaan di atas jika cabang ini butuh isian tambahan.</p>
          ) : (
            <>
              <p className="font-bold text-on-surface">Belum ada pertanyaan di Form Utama.</p>
              <p className="text-xs">
                Klik <strong>Template Cepat</strong> di atas, tambah pertanyaan satu per satu, atau kosongkan bila setiap cabang lomba punya pertanyaan khusus masing-masing.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {fields.map((field, index) => (
            <div
              key={field.id}
              id={field.id}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={handleDragOver}
              onDrag={handleDrag}
              onDrop={(e) => handleDrop(e, index)}
              onDragEnd={() => setDraggedIndex(null)}
              className={`p-4 border rounded-xl bg-surface flex flex-col md:flex-row gap-4 md:items-start group transition-all ${
                draggedIndex === index
                  ? "opacity-50 border-primary border-dashed"
                  : "border-outline-variant/30 hover:border-outline-variant/60"
              }`}
            >
              <div className="flex flex-col items-center gap-2 mt-1">
                <div
                  className="w-8 h-8 rounded-full bg-surface-variant flex items-center justify-center text-on-surface-variant cursor-grab active:cursor-grabbing hover:bg-primary hover:text-white transition-colors"
                  title="Tarik untuk memindahkan (Drag & Drop)"
                >
                  <FiMenu />
                </div>
                <div className="text-xs font-bold text-on-surface-variant/50">#{index + 1}</div>
              </div>

              <div className="flex-grow space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-on-surface-variant uppercase tracking-wider">
                    {getIcon(field.type)}
                    {field.type === "info_image" && (
                      <span className="text-rose-600">
                        Sisipan Foto / Info{" "}
                        <span className="text-[10px] font-normal text-rose-500 normal-case ml-1">
                          (Hanya tampilkan foto, tanpa jawaban)
                        </span>
                      </span>
                    )}
                    {field.type === "text" && (
                      <span>
                        Teks Pendek{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Maks. 100 karakter)
                        </span>
                      </span>
                    )}
                    {field.type === "textarea" && (
                      <span>
                        Teks Panjang / Paragraf{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Maks. 500 karakter)
                        </span>
                      </span>
                    )}
                    {field.type === "number" && (
                      <span>
                        Angka{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Maks. 20 digit)
                        </span>
                      </span>
                    )}
                    {field.type === "email" && (
                      <span>
                        Alamat Email{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Maks. 100 karakter)
                        </span>
                      </span>
                    )}
                    {field.type === "tel" && (
                      <span>
                        Nomor Telepon / WA{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Maks. 15 digit)
                        </span>
                      </span>
                    )}
                    {field.type === "select" && (
                      <span>
                        Pilihan Dropdown{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Pilih salah satu dari daftar opsi)
                        </span>
                      </span>
                    )}
                    {field.type === "repeater" && (
                      <span className="text-emerald-700">
                        Daftar Anggota / Isian Berulang{" "}
                        <span className="text-[10px] font-normal text-emerald-600 normal-case ml-1">
                          (Pendaftar bisa tambah baris per anggota dengan kolom terstruktur)
                        </span>
                      </span>
                    )}
                    {field.type === "file" && (
                      <span>
                        Link Dokumen / Berkas{" "}
                        <span className="text-[10px] font-normal text-on-surface-variant/70 normal-case ml-1">
                          (Google Drive, Notion, Canva, dll.)
                        </span>
                      </span>
                    )}
                    {field.type === "image" && (
                      <span>
                        Upload Foto / Gambar{" "}
                        <span className="text-[10px] font-normal text-purple-600 normal-case ml-1">
                          (Pendaftar upload foto/link • tampil di laporan)
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-semibold text-on-surface-variant">
                      Tipe Jawaban:
                    </span>
                    <select
                      value={field.type}
                      onChange={(e) => {
                        const nextType = e.target.value as DynamicFieldType;
                        const updates: Partial<DynamicFormField> = { type: nextType };
                        if (nextType === "info_image") {
                          updates.required = false;
                          setOpenImageMap((prev) => ({ ...prev, [field.id]: true }));
                        } else if (field.type === "info_image") {
                          updates.required = true;
                          if (!field.label.trim()) {
                            updates.label = DEFAULT_LABELS[nextType] || "Pertanyaan";
                          }
                        }
                        if (nextType === "select" && (!field.options || field.options.length === 0)) {
                          updates.options = ["Opsi 1", "Opsi 2"];
                        }
                        if (nextType === "repeater") {
                          if (!field.sub_fields || field.sub_fields.length === 0) {
                            updates.sub_fields = DEFAULT_REPEATER_SUB_FIELDS.map((sf) => ({ ...sf }));
                          }
                          if (field.min_items == null) updates.min_items = 1;
                          if (field.max_items == null) updates.max_items = 10;
                          if (!field.item_label) updates.item_label = "Anggota";
                        }
                        updateField(field.id, updates);
                      }}
                      className="bg-background border border-outline-variant/60 rounded-lg px-2.5 py-1 text-xs font-bold text-on-surface focus:border-primary outline-none"
                    >
                      {FIELD_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <input
                  type="text"
                  value={field.label}
                  onChange={(e) => updateField(field.id, { label: e.target.value })}
                  className="w-full bg-background border border-outline-variant/50 rounded-xl px-4 py-2.5 text-sm focus:border-primary outline-none font-bold"
                  placeholder={
                    field.type === "info_image"
                      ? "Judul / Keterangan Foto (Opsional, misal: Scan QRIS Pembayaran)"
                      : "Pertanyaan (Contoh: Nama Lengkap / Pas Foto)"
                  }
                />

                {(field.type === "info_image" ||
                  Boolean(field.image_url) ||
                  Boolean(openImageMap[field.id])) && (
                  <div className="p-3.5 rounded-xl bg-background border border-outline-variant/50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                        <FiImage className="text-primary" />
                        {field.type === "info_image"
                          ? "Foto / Gambar yang Ditampilkan di Form"
                          : "Foto Pendukung Pertanyaan (Tampil di Atas Jawaban)"}
                      </span>
                      {field.type !== "info_image" && (
                        <button
                          type="button"
                          onClick={() => {
                            updateField(field.id, { image_url: "" });
                            setOpenImageMap((prev) => ({ ...prev, [field.id]: false }));
                          }}
                          className="text-[11px] font-bold text-red-600 hover:underline"
                        >
                          Hapus Foto Sisipan
                        </button>
                      )}
                    </div>
                    <div className="max-w-sm">
                      <ImageUpload
                        value={field.image_url || ""}
                        onChange={(url) => updateField(field.id, { image_url: url })}
                        folder="kegiatan"
                      />
                    </div>
                  </div>
                )}

                {["text", "textarea", "number", "email", "tel", "select", "file", "info_image", "repeater"].includes(
                  field.type
                ) && (
                  <input
                    type="text"
                    value={field.placeholder || ""}
                    onChange={(e) => updateField(field.id, { placeholder: e.target.value })}
                    className="w-full bg-background border border-outline-variant/50 rounded-xl px-4 py-2 text-xs focus:border-primary outline-none"
                    placeholder={
                      field.type === "info_image"
                        ? "Catatan / petunjuk tambahan di bawah foto (Opsional)"
                        : field.type === "repeater"
                          ? "Catatan / petunjuk pengisian di atas daftar anggota (Opsional)"
                          : "Teks bantuan bayangan (Placeholder) - Opsional"
                    }
                  />
                )}

                {field.type === "select" && (
                  <div className="space-y-2 p-3 rounded-xl bg-amber-50/50 border border-amber-200/70">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-900">Daftar Opsi Pilihan</span>
                      <button
                        type="button"
                        onClick={() => {
                          const current = field.options || [];
                          updateField(field.id, {
                            options: [...current, `Opsi ${current.length + 1}`],
                          });
                        }}
                        className="text-xs font-bold text-amber-700 hover:text-amber-900 bg-amber-100 hover:bg-amber-200 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1"
                      >
                        <FiPlus size={12} /> Tambah Opsi
                      </button>
                    </div>
                    <div className="space-y-2">
                      {(field.options || []).map((opt, optIdx) => (
                        <div key={optIdx} className="flex items-center gap-2">
                          <span className="text-[11px] font-bold text-amber-700 w-5 text-center">
                            {optIdx + 1}.
                          </span>
                          <input
                            type="text"
                            value={opt}
                            onChange={(e) => {
                              const next = [...(field.options || [])];
                              next[optIdx] = e.target.value;
                              updateField(field.id, { options: next });
                            }}
                            placeholder={`Opsi ${optIdx + 1}`}
                            className="flex-1 bg-white border border-amber-200 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
                          />
                          {(field.options || []).length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...(field.options || [])];
                                next.splice(optIdx, 1);
                                updateField(field.id, { options: next });
                              }}
                              className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                              title="Hapus Opsi"
                            >
                              <FiX size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {field.type === "repeater" && (
                  <div className="space-y-3 p-3.5 rounded-xl bg-emerald-50/50 border border-emerald-200/80">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="text-[11px] font-bold text-emerald-900 block mb-1">
                          Label Baris (cth: Anggota / Pemain)
                        </label>
                        <input
                          type="text"
                          value={field.item_label ?? "Anggota"}
                          onChange={(e) => updateField(field.id, { item_label: e.target.value })}
                          placeholder="Anggota"
                          maxLength={40}
                          className="w-full bg-white border border-emerald-200 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-emerald-900 block mb-1">
                          Minimal Baris
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={field.min_items ?? 1}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(30, parseInt(e.target.value || "0", 10) || 0));
                            const nextMax = Math.max(val || 1, field.max_items ?? 10);
                            updateField(field.id, { min_items: val, max_items: nextMax });
                          }}
                          className="w-full bg-white border border-emerald-200 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-emerald-900 block mb-1">
                          Maksimal Baris
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={field.max_items ?? 10}
                          onChange={(e) => {
                            const minVal = field.min_items ?? 1;
                            const val = Math.max(Math.max(1, minVal), Math.min(30, parseInt(e.target.value || "1", 10) || 1));
                            updateField(field.id, { max_items: val });
                          }}
                          className="w-full bg-white border border-emerald-200 rounded-lg px-3 py-1.5 text-xs focus:border-primary outline-none"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-900">
                          Kolom per {field.item_label?.trim() || "Anggota"} (Maks. 8 kolom)
                        </span>
                        {(field.sub_fields || DEFAULT_REPEATER_SUB_FIELDS).length < 8 && (
                          <button
                            type="button"
                            onClick={() => {
                              const current =
                                field.sub_fields && field.sub_fields.length > 0
                                  ? field.sub_fields
                                  : DEFAULT_REPEATER_SUB_FIELDS.map((sf) => ({ ...sf }));
                              const nextCol: RepeaterSubField = {
                                key: `col_${Date.now().toString(36)}_${current.length + 1}`,
                                label: `Kolom ${current.length + 1}`,
                                placeholder: "",
                                required: true,
                              };
                              updateField(field.id, { sub_fields: [...current, nextCol] });
                            }}
                            className="text-xs font-bold text-emerald-700 hover:text-emerald-900 bg-emerald-100 hover:bg-emerald-200 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1"
                          >
                            <FiPlus size={12} /> Tambah Kolom
                          </button>
                        )}
                      </div>

                      <div className="space-y-2">
                        {(field.sub_fields && field.sub_fields.length > 0
                          ? field.sub_fields
                          : DEFAULT_REPEATER_SUB_FIELDS
                        ).map((sf, sfIdx, arr) => {
                          const sfType = sf.type === "select" ? "select" : "text";
                          return (
                            <div
                              key={sf.key || sfIdx}
                              className="space-y-2 bg-white/80 p-2.5 rounded-lg border border-emerald-200/70"
                            >
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                                <div className="sm:col-span-4">
                                  <input
                                    type="text"
                                    value={sf.label}
                                    onChange={(e) => {
                                      const next = arr.map((item, i) =>
                                        i === sfIdx ? { ...item, label: e.target.value } : item
                                      );
                                      updateField(field.id, { sub_fields: next });
                                    }}
                                    placeholder={`Nama Kolom ${sfIdx + 1}`}
                                    className="w-full bg-white border border-emerald-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold focus:border-primary outline-none"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <select
                                    value={sfType}
                                    onChange={(e) => {
                                      const nextType = e.target.value as "text" | "select";
                                      const next = arr.map((item, i) => {
                                        if (i !== sfIdx) return item;
                                        return {
                                          ...item,
                                          type: nextType,
                                          ...(nextType === "select" &&
                                          (!item.options || item.options.length === 0)
                                            ? {
                                                options: [
                                                  "Teknik Informatika (TI)",
                                                  "Sistem Informasi (SI)",
                                                ],
                                              }
                                            : {}),
                                        };
                                      });
                                      updateField(field.id, { sub_fields: next });
                                    }}
                                    className="w-full bg-white border border-emerald-200 rounded-lg px-2 py-1.5 text-xs font-semibold text-emerald-900 focus:border-primary outline-none"
                                  >
                                    <option value="text">Teks</option>
                                    <option value="select">Pilihan</option>
                                  </select>
                                </div>
                                <div className="sm:col-span-4">
                                  <input
                                    type="text"
                                    value={sf.placeholder || ""}
                                    onChange={(e) => {
                                      const next = arr.map((item, i) =>
                                        i === sfIdx ? { ...item, placeholder: e.target.value } : item
                                      );
                                      updateField(field.id, { sub_fields: next });
                                    }}
                                    placeholder={
                                      sfType === "select"
                                        ? "Teks default dropdown (opsional)"
                                        : "Contoh isian (opsional)"
                                    }
                                    className="w-full bg-white border border-emerald-200 rounded-lg px-2.5 py-1.5 text-xs focus:border-primary outline-none"
                                  />
                                </div>
                                <div className="sm:col-span-2 flex items-center justify-between sm:justify-end gap-2">
                                  <label className="flex items-center gap-1 cursor-pointer text-[11px] font-semibold text-emerald-900">
                                    <input
                                      type="checkbox"
                                      checked={sf.required !== false}
                                      onChange={(e) => {
                                        const next = arr.map((item, i) =>
                                          i === sfIdx ? { ...item, required: e.target.checked } : item
                                        );
                                        updateField(field.id, { sub_fields: next });
                                      }}
                                      className="w-3.5 h-3.5 text-primary rounded"
                                    />
                                    Wajib
                                  </label>
                                  {arr.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = arr.filter((_, i) => i !== sfIdx);
                                        updateField(field.id, { sub_fields: next });
                                      }}
                                      className="p-1 text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                                      title="Hapus Kolom"
                                    >
                                      <FiX size={14} />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {sfType === "select" && (
                                <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200/80 space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-bold text-amber-900">
                                      Opsi Pilihan untuk &ldquo;{sf.label || `Kolom ${sfIdx + 1}`}&rdquo;
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = arr.map((item, i) =>
                                            i === sfIdx
                                              ? {
                                                  ...item,
                                                  options: [
                                                    "Teknik Informatika (TI)",
                                                    "Sistem Informasi (SI)",
                                                  ],
                                                }
                                              : item
                                          );
                                          updateField(field.id, { sub_fields: next });
                                        }}
                                        className="text-[11px] font-bold text-emerald-700 bg-emerald-100 hover:bg-emerald-200 px-2 py-0.5 rounded-md transition-colors"
                                        title="Isi cepat opsi TI / SI"
                                      >
                                        Preset TI / SI
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const currentOpts = sf.options || [];
                                          const next = arr.map((item, i) =>
                                            i === sfIdx
                                              ? {
                                                  ...item,
                                                  options: [
                                                    ...currentOpts,
                                                    `Opsi ${currentOpts.length + 1}`,
                                                  ],
                                                }
                                              : item
                                          );
                                          updateField(field.id, { sub_fields: next });
                                        }}
                                        className="text-[11px] font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 px-2 py-0.5 rounded-md transition-colors flex items-center gap-0.5"
                                      >
                                        <FiPlus size={11} /> Opsi
                                      </button>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                    {(sf.options || []).map((opt, optIdx) => (
                                      <div key={optIdx} className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-bold text-amber-700 w-4 text-center">
                                          {optIdx + 1}.
                                        </span>
                                        <input
                                          type="text"
                                          value={opt}
                                          onChange={(e) => {
                                            const nextOpts = [...(sf.options || [])];
                                            nextOpts[optIdx] = e.target.value;
                                            const next = arr.map((item, i) =>
                                              i === sfIdx ? { ...item, options: nextOpts } : item
                                            );
                                            updateField(field.id, { sub_fields: next });
                                          }}
                                          placeholder={`Opsi ${optIdx + 1}`}
                                          className="flex-1 min-w-0 bg-white border border-amber-200 rounded-md px-2.5 py-1 text-xs focus:border-primary outline-none"
                                        />
                                        {(sf.options || []).length > 1 && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const nextOpts = (sf.options || []).filter(
                                                (_, oi) => oi !== optIdx
                                              );
                                              const next = arr.map((item, i) =>
                                                i === sfIdx ? { ...item, options: nextOpts } : item
                                              );
                                              updateField(field.id, { sub_fields: next });
                                            }}
                                            className="p-1 text-red-500 hover:bg-red-50 rounded-md transition-colors"
                                            title="Hapus Opsi"
                                          >
                                            <FiX size={12} />
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
                  <div className="flex flex-wrap items-center gap-3">
                    {field.type === "info_image" ? (
                      <span className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
                        Hanya Tampilan Foto (Tanpa Kotak Jawaban)
                      </span>
                    ) : (
                      <>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={field.required}
                            onChange={(e) => updateField(field.id, { required: e.target.checked })}
                            className="w-4 h-4 text-primary focus:ring-primary rounded"
                          />
                          <span className="text-xs font-bold text-on-surface">Wajib Diisi</span>
                        </label>
                        {!field.image_url && !openImageMap[field.id] && (
                          <button
                            type="button"
                            onClick={() =>
                              setOpenImageMap((prev) => ({ ...prev, [field.id]: true }))
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-primary/10 hover:bg-primary/15 px-2.5 py-1 rounded-lg transition-colors"
                          >
                            <FiImage size={13} /> Sisipkan Foto di Pertanyaan Ini
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => removeField(field.id)}
                    className="text-red-500 hover:bg-red-50 p-2 rounded-lg transition-colors"
                    title="Hapus Pertanyaan"
                  >
                    <FiTrash2 size={16} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
