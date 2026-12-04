import test from "node:test";
import assert from "node:assert/strict";
import { isValidImageSignature } from "../src/lib/imageValidation";
import {
  buildBaseAgendaSlug,
  combineDeadlineWib,
  combineRegistrationOpenWib,
  extractGoogleDriveFileId,
  formatAgendaSaveErrorMessage,
  getRegistrationImagePreviewUrl,
  getSafeHttpsUrl,
  groupAgendaItems,
  isInAppBrowser,
  isMissingColumnError,
  isOwnRegistrationStorageUrl,
  isRegistrationPrivatePath,
  parseDeadlineInstant,
  parsePositiveQuota,
  parseRegistrationOpenInstant,
  splitDeadlineWib,
  splitItemVariantName,
  splitRegistrationOpenWib,
} from "../src/lib/registration-utils";
import {
  DEFAULT_POSTERS,
  getDefaultPosterPath,
  getKegiatanPosterUrl,
  isDefaultPosterPath,
  isSvgImageUrl,
} from "../src/lib/default-posters";
import {
  aggregateAgendaItemsAndCounts,
  getRegistrationWindowStatus,
  hasAnyFormQuestions,
  hasAnyImageField,
  isAllowedDocumentUrl,
  isAnswerableFormField,
  isDeadlinePassedJakarta,
  isHostnameAllowed,
  isRegistrationNotYetOpenJakarta,
  isRegistrationWindowValid,
  sanitizeFormFields,
  validateAdminEditedResponses,
  validateItemSelection,
  validateMultiItemRegistrationResponses,
  validateRegistrationResponses,
} from "../src/lib/registration-validation";
import { getPublicApiMessage } from "../src/lib/public-api-i18n";
import {
  DEFAULT_SLOT_QUOTA_RULES,
  MIXED_JURUSAN_VALUE,
  computeSlotCapacity,
  detectSlotMemberMismatch,
  resolveSlotAllocation,
} from "../src/lib/slot-quota";
import type { AgendaItem, AgendaKegiatan, DynamicFormField } from "../src/types/agenda";

// -----------------------------------------------------------------------------
// 1. Magic Bytes Validation (Image Upload Security)
// -----------------------------------------------------------------------------
test("isValidImageSignature accepts JPEG, PNG, WebP, and GIF magic bytes", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const webp = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
  ]);
  const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00", "binary");

  assert.equal(isValidImageSignature(jpeg), true);
  assert.equal(isValidImageSignature(png), true);
  assert.equal(isValidImageSignature(webp), true);
  assert.equal(isValidImageSignature(gif), true);
});

test("isValidImageSignature rejects SVG XSS, executables, PDF, and short buffers", () => {
  const svg = Buffer.from('<svg onload="alert(1)"></svg>');
  const pdf = Buffer.from("%PDF-1.7\n1 0 obj");
  const aviRiff = Buffer.from("RIFF\x00\x00\x00\x00AVI ");
  const tooShort = Buffer.from([0xff, 0xd8, 0xff]);

  assert.equal(isValidImageSignature(svg), false);
  assert.equal(isValidImageSignature(pdf), false);
  assert.equal(isValidImageSignature(aviRiff), false);
  assert.equal(isValidImageSignature(tooShort), false);
});

// -----------------------------------------------------------------------------
// 2. URL Safety & Photo Preview Resolution
// -----------------------------------------------------------------------------
test("getSafeHttpsUrl allows https only and blocks http/javascript/invalid URLs", () => {
  assert.deepEqual(getSafeHttpsUrl("https://drive.google.com/file/d/abc123/view"), {
    href: "https://drive.google.com/file/d/abc123/view",
    hostname: "drive.google.com",
  });
  assert.equal(getSafeHttpsUrl("http://drive.google.com/file/d/abc"), null);
  assert.equal(getSafeHttpsUrl("javascript:alert(1)"), null);
  assert.equal(getSafeHttpsUrl("not-a-url"), null);
  assert.equal(getSafeHttpsUrl(null), null);
});

test("getRegistrationImagePreviewUrl converts Google Drive & preserves Supabase/direct image URLs", () => {
  assert.equal(extractGoogleDriveFileId("https://drive.google.com/file/d/1AbC_xYz99/view?usp=sharing"), "1AbC_xYz99");
  assert.equal(extractGoogleDriveFileId("https://drive.google.com/open?id=99Zz_11"), "99Zz_11");

  assert.equal(
    getRegistrationImagePreviewUrl("https://drive.google.com/file/d/1AbC_xYz99/view"),
    "https://drive.google.com/thumbnail?id=1AbC_xYz99&sz=w800"
  );
  assert.equal(
    getRegistrationImagePreviewUrl(
      "https://example.supabase.co/storage/v1/object/public/public_images/pendaftaran/123/photo.webp"
    ),
    "https://example.supabase.co/storage/v1/object/public/public_images/pendaftaran/123/photo.webp"
  );
  assert.equal(
    getRegistrationImagePreviewUrl("https://cdn.example.com/poster.png?v=1"),
    "https://cdn.example.com/poster.png?v=1"
  );
  assert.equal(getRegistrationImagePreviewUrl("https://notion.so/my-doc"), null);
});

test("isOwnRegistrationStorageUrl strictly validates project host and pendaftaran folder", () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://myproj.supabase.co";

  try {
    assert.equal(
      isOwnRegistrationStorageUrl(
        "https://myproj.supabase.co/storage/v1/object/public/public_images/pendaftaran/ag1/img.jpg"
      ),
      true
    );
    assert.equal(
      isOwnRegistrationStorageUrl(
        "https://other.supabase.co/storage/v1/object/public/public_images/pendaftaran/ag1/img.jpg"
      ),
      false
    );
    assert.equal(
      isOwnRegistrationStorageUrl(
        "https://myproj.supabase.co/storage/v1/object/public/public_images/berita/img.jpg"
      ),
      false
    );

    const agId = "11111111-1111-1111-1111-111111111111";
    const usrId = "22222222-2222-2222-2222-222222222222";
    const otherUsrId = "33333333-3333-3333-3333-333333333333";
    const validPrivatePath = `pendaftaran/${agId}/${usrId}/1700000000_abc.jpg`;

    assert.equal(isRegistrationPrivatePath(validPrivatePath), true);
    assert.equal(
      isRegistrationPrivatePath(validPrivatePath, { agendaId: agId, userId: usrId }),
      true
    );
    assert.equal(
      isRegistrationPrivatePath(validPrivatePath, { agendaId: agId, userId: otherUsrId }),
      false
    );
    assert.equal(
      isRegistrationPrivatePath(validPrivatePath, { agendaId: agId, userId: null }),
      false
    );
    assert.equal(
      isRegistrationPrivatePath(`pendaftaran/${agId}/${usrId}/../secret.jpg`),
      false
    );
    assert.equal(getRegistrationImagePreviewUrl(validPrivatePath), null);
  } finally {
    if (prevUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    }
  }
});

// -----------------------------------------------------------------------------
// 3. Deadline (Asia/Jakarta WIB) & Document URL Allowlist
// -----------------------------------------------------------------------------
test("isDeadlinePassedJakarta respects WIB midnight boundary", () => {
  // 2026-11-25 16:59:00 UTC === 2026-11-25 23:59:00 WIB (still 25 Nov in Jakarta!)
  const stillNov25Wib = new Date("2026-11-25T16:59:00.000Z");
  // 2026-11-25 17:01:00 UTC === 2026-11-26 00:01:00 WIB (already 26 Nov in Jakarta!)
  const earlyNov26Wib = new Date("2026-11-25T17:01:00.000Z");

  assert.equal(isDeadlinePassedJakarta("2026-11-25", stillNov25Wib), false);
  assert.equal(isDeadlinePassedJakarta("2026-11-25", earlyNov26Wib), true);
  assert.equal(isDeadlinePassedJakarta(null, earlyNov26Wib), false);
});

test("isAllowedDocumentUrl blocks spoofed domains, IPs, credentials, and allows allowlisted or own storage images", () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://myproj.supabase.co";

  try {
    assert.equal(isHostnameAllowed("drive.google.com"), true);
    assert.equal(isHostnameAllowed("sub.github.com"), true);
    assert.equal(isHostnameAllowed("drive.google.com.evil.com"), false);
    assert.equal(isHostnameAllowed("evildrive.google.com"), false);

    assert.equal(isAllowedDocumentUrl("https://drive.google.com/file/d/abc/view").valid, true);
    assert.equal(isAllowedDocumentUrl("https://127.0.0.1/secret.png").valid, false);
    assert.equal(isAllowedDocumentUrl("https://user:pass@drive.google.com/file").valid, false);
    assert.equal(isAllowedDocumentUrl("https://drive.google.com:8443/file").valid, false);
    assert.equal(isAllowedDocumentUrl("https://drive.google.com/file with space").valid, false);

    const ownPhoto =
      "https://myproj.supabase.co/storage/v1/object/public/public_images/pendaftaran/abc/foto.webp";
    assert.equal(isAllowedDocumentUrl(ownPhoto, { allowOwnStorageImage: false }).valid, false);
    assert.equal(isAllowedDocumentUrl(ownPhoto, { allowOwnStorageImage: true }).valid, true);
  } finally {
    if (prevUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    }
  }
});

// -----------------------------------------------------------------------------
// 4. Multi-Position Oprec & Multi-Competition Event Selection Validation
// -----------------------------------------------------------------------------
test("validateItemSelection enforces 1 position for Oprec and multi-selection for Event", () => {
  const items = [
    { id: "11111111-1111-1111-1111-111111111111", name: "Posisi A", quota: 5 },
    { id: "22222222-2222-2222-2222-222222222222", name: "Posisi B", quota: 3 },
  ];

  // Oprec: must choose exactly 1
  const oprecEmpty = validateItemSelection({
    agendaType: "volunteer",
    availableItems: items,
    requestedItemIds: [],
  });
  assert.equal(oprecEmpty.valid, false);

  const oprecMulti = validateItemSelection({
    agendaType: "volunteer",
    availableItems: items,
    requestedItemIds: [items[0].id, items[1].id],
  });
  assert.equal(oprecMulti.valid, false);

  const oprecOne = validateItemSelection({
    agendaType: "volunteer",
    availableItems: items,
    requestedItemIds: [items[0].id, items[0].id], // duplicates deduplicated
  });
  assert.deepEqual(oprecOne, { valid: true, selectedItemIds: [items[0].id] });

  // Event Lomba: multi-lomba allowed when allowMultipleItems = true
  const eventMulti = validateItemSelection({
    agendaType: "event",
    allowMultipleItems: true,
    availableItems: items,
    requestedItemIds: [items[0].id, items[1].id],
  });
  assert.deepEqual(eventMulti, {
    valid: true,
    selectedItemIds: [items[0].id, items[1].id],
  });

  // Event Lomba: multi-lomba blocked when allowMultipleItems = false
  const eventSingleOnly = validateItemSelection({
    agendaType: "event",
    allowMultipleItems: false,
    availableItems: items,
    requestedItemIds: [items[0].id, items[1].id],
  });
  assert.equal(eventSingleOnly.valid, false);

  // Unknown item ID rejected
  const invalidItem = validateItemSelection({
    agendaType: "event",
    allowMultipleItems: true,
    availableItems: items,
    requestedItemIds: ["99999999-9999-9999-9999-999999999999"],
  });
  assert.equal(invalidItem.valid, false);
});

// -----------------------------------------------------------------------------
// 5. Dynamic Form Responses Validation (including select & image fields)
// -----------------------------------------------------------------------------
test("validateRegistrationResponses validates required, select options, email, number, and image URLs", () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://myproj.supabase.co";

  try {
    const schema: DynamicFormField[] = [
      { id: "f_name", type: "text", label: "Nama", required: true },
      { id: "f_email", type: "email", label: "Email", required: true },
      { id: "f_nim", type: "number", label: "NIM", required: true },
      {
        id: "f_prodi",
        type: "select",
        label: "Prodi",
        required: true,
        options: ["Teknik Informatika", "Sistem Informasi"],
      },
      { id: "f_photo", type: "image", label: "Pas Foto", required: true },
    ];

    const validPrivatePhoto =
      "pendaftaran/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/budi.webp";
    const validRes = validateRegistrationResponses(schema, {
      f_name: "Budi Santoso",
      f_email: "budi@student.tazkia.ac.id",
      f_nim: "202401001",
      f_prodi: "Teknik Informatika",
      f_photo: validPrivatePhoto,
    });
    assert.deepEqual(validRes, {
      valid: true,
      extractedPortofolioUrl: validPrivatePhoto,
    });

    // Reject pasted external URL on image field (direct upload required)
    const badImageUrl = validateRegistrationResponses(schema, {
      f_name: "Budi",
      f_email: "budi@student.tazkia.ac.id",
      f_nim: "202401001",
      f_prodi: "Teknik Informatika",
      f_photo: "https://drive.google.com/file/d/abc/view",
    });
    assert.equal(badImageUrl.valid, false);

    // Reject option not in select list
    const badSelect = validateRegistrationResponses(schema, {
      f_name: "Budi",
      f_email: "budi@student.tazkia.ac.id",
      f_nim: "202401001",
      f_prodi: "Hacking Prodi",
      f_photo: validPrivatePhoto,
    });
    assert.equal(badSelect.valid, false);

    // Reject unexpected field key
    const extraKey = validateRegistrationResponses(schema, {
      f_name: "Budi",
      f_email: "budi@student.tazkia.ac.id",
      f_nim: "202401001",
      f_prodi: "Sistem Informasi",
      f_photo: validPrivatePhoto,
      injected_field: "hack",
    });
    assert.equal(extraKey.valid, false);
  } finally {
    if (prevUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    }
  }
});

// -----------------------------------------------------------------------------
// 6. Quota Aggregation & Rejected Slot Reopening
// -----------------------------------------------------------------------------
test("aggregateAgendaItemsAndCounts excludes rejected applications from filled_count and frees slots", () => {
  const agendas: Partial<AgendaKegiatan>[] = [
    { id: "ag-1", title: "Oprec Panitia" },
    { id: "ag-2", title: "Event Tanpa Sub-Item" },
  ];

  const items: AgendaItem[] = [
    {
      id: "pos-a",
      agenda_id: "ag-1",
      name: "Posisi A",
      quota: 2,
      participant_type: "individu",
      sort_order: 0,
    },
    {
      id: "pos-b",
      agenda_id: "ag-1",
      name: "Posisi B",
      quota: 3,
      participant_type: "individu",
      sort_order: 1,
    },
  ];

  const apps = [
    { agenda_id: "ag-1", item_id: "pos-a", status: "accepted" },
    { agenda_id: "ag-1", item_id: "pos-a", status: "pending" }, // pending counts toward active slot & pending_count
    { agenda_id: "ag-1", item_id: "pos-a", status: "rejected" }, // rejected frees slot!
    { agenda_id: "ag-1", item_id: "pos-b", status: "accepted" },
    { agenda_id: "ag-1", item_id: "pos-b", status: null }, // legacy null counts as filled
    { agenda_id: "ag-2", item_id: null, status: "accepted" },
    { agenda_id: "ag-2", item_id: null, status: "rejected" },
  ];

  const enriched = aggregateAgendaItemsAndCounts(agendas, items, apps);

  const ag1Items = enriched[0].items || [];
  assert.equal(ag1Items[0].filled_count, 2); // 1 accepted + 1 pending (rejected does not consume quota)
  assert.equal(ag1Items[0].rejected_count, 1);
  assert.equal(ag1Items[1].filled_count, 2);
  assert.equal(ag1Items[1].rejected_count, 0);
  assert.equal(enriched[0].accepted_count, 4);
  assert.equal(enriched[0].pending_count, 1);

  assert.equal(enriched[1].items?.length, 0);
  assert.equal(enriched[1].accepted_count, 1);
  assert.equal(enriched[1].pending_count, 0);

  // Verify pre-aggregated RPC rows with row_count match raw per-row tallies
  const grouped = aggregateAgendaItemsAndCounts(agendas, items, [
    { agenda_id: "ag-1", item_id: "pos-a", status: "accepted", row_count: 1 },
    { agenda_id: "ag-1", item_id: "pos-a", status: "pending", row_count: 1 },
    { agenda_id: "ag-1", item_id: "pos-a", status: "rejected", row_count: 1 },
    { agenda_id: "ag-1", item_id: "pos-b", status: null, row_count: 2 },
    { agenda_id: "ag-2", item_id: null, status: "accepted", row_count: 1 },
    { agenda_id: "ag-2", item_id: null, status: "rejected", row_count: 1 },
  ]);
  assert.equal(grouped[0].items?.[0].filled_count, 2);
  assert.equal(grouped[0].items?.[0].rejected_count, 1);
  assert.equal(grouped[0].items?.[1].filled_count, 2);
  assert.equal(grouped[0].pending_count, 1);
  assert.equal(grouped[1].accepted_count, 1);
});

// -----------------------------------------------------------------------------
// 7. Per-Competition / Per-Position Extra Fields Validation & Helpers
// -----------------------------------------------------------------------------
test("hasAnyFormQuestions and hasAnyImageField inspect both common schema and item extra_fields", () => {
  const textField: DynamicFormField = {
    id: "common_name",
    type: "text",
    label: "Nama",
    required: true,
  };
  const extraTextField: DynamicFormField = {
    id: "extra_team",
    type: "text",
    label: "Nama Tim",
    required: true,
  };
  const extraImageField: DynamicFormField = {
    id: "extra_photo",
    type: "image",
    label: "Foto Karya",
    required: true,
  };

  assert.equal(hasAnyFormQuestions([], []), false);
  assert.equal(hasAnyFormQuestions([], [{ extra_fields: [] }]), false);
  assert.equal(hasAnyFormQuestions([], [{ extra_fields: [extraTextField] }]), true);
  assert.equal(hasAnyImageField([], [{ extra_fields: [extraTextField] }]), false);
  assert.equal(hasAnyImageField([textField], [{ extra_fields: [extraImageField] }]), true);
});

test("validateMultiItemRegistrationResponses validates common + per-item extra fields and isolates responsesByItem", () => {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://myproj.supabase.co";

  try {
    const commonSchema: DynamicFormField[] = [
      { id: "c_name", type: "text", label: "Nama Ketua", required: true },
      { id: "c_nim", type: "number", label: "NIM", required: true },
    ];
    const itemA = {
      id: "lomba-uiux",
      name: "UI/UX Design",
      extra_fields: [
        { id: "extra_figma", type: "file" as const, label: "Link Figma", required: true },
      ],
    };
    const itemB = {
      id: "lomba-foto",
      name: "Fotografi",
      extra_fields: [
        { id: "extra_photo", type: "image" as const, label: "Karya Foto", required: true },
      ],
    };
    const itemUnselected = {
      id: "lomba-coding",
      name: "Web Dev",
      extra_fields: [
        { id: "extra_github", type: "file" as const, label: "Repo GitHub", required: true },
      ],
    };

    const photoUrl =
      "pendaftaran/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/karya.webp";

    // 1. Mixed common + multiple selected items isolates each item's responses
    const mixedValid = validateMultiItemRegistrationResponses({
      commonSchema,
      selectedItems: [itemA, itemB],
      responses: {
        c_name: "Alya Putri",
        c_nim: "202401002",
        extra_figma: "https://figma.com/file/abc123",
        extra_photo: photoUrl,
      },
    });

    assert.equal(mixedValid.valid, true);
    if (mixedValid.valid) {
      assert.deepEqual(mixedValid.responsesByItem[itemA.id], {
        c_name: "Alya Putri",
        c_nim: "202401002",
        extra_figma: "https://figma.com/file/abc123",
      });
      assert.deepEqual(mixedValid.responsesByItem[itemB.id], {
        c_name: "Alya Putri",
        c_nim: "202401002",
        extra_photo: photoUrl,
      });
      assert.equal(
        mixedValid.mergedFieldsForSummary.some((f) => f.label === "[UI/UX Design] Link Figma"),
        true
      );
      assert.equal(
        mixedValid.mergedFieldsForSummary.some((f) => f.label === "[Fotografi] Karya Foto"),
        true
      );
    }

    // 2. Reject missing required extra field on one selected item
    const missingExtra = validateMultiItemRegistrationResponses({
      commonSchema,
      selectedItems: [itemA, itemB],
      responses: {
        c_name: "Alya Putri",
        c_nim: "202401002",
        extra_figma: "https://figma.com/file/abc123",
        extra_photo: "",
      },
    });
    assert.equal(missingExtra.valid, false);

    // 3. Reject stale/injected key belonging to an unselected item
    const unselectedKey = validateMultiItemRegistrationResponses({
      commonSchema,
      selectedItems: [itemA],
      responses: {
        c_name: "Alya Putri",
        c_nim: "202401002",
        extra_figma: "https://figma.com/file/abc123",
        [itemUnselected.extra_fields[0].id]: "https://github.com/org/repo",
      },
    });
    assert.equal(unselectedKey.valid, false);

    // 4. 100% separate per-item form when commonSchema is empty
    const separateFormOnly = validateMultiItemRegistrationResponses({
      commonSchema: [],
      selectedItems: [itemA, itemB],
      responses: {
        extra_figma: "https://figma.com/file/xyz",
        extra_photo: photoUrl,
      },
    });
    assert.equal(separateFormOnly.valid, true);
    if (separateFormOnly.valid) {
      assert.deepEqual(separateFormOnly.responsesByItem[itemA.id], {
        extra_figma: "https://figma.com/file/xyz",
      });
      assert.deepEqual(separateFormOnly.responsesByItem[itemB.id], {
        extra_photo: photoUrl,
      });
    }
  } finally {
    if (prevUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    }
  }
});

// -----------------------------------------------------------------------------
// 8. Slug Normalization, Quota Parsing & Readable Save Error Mapping
// -----------------------------------------------------------------------------
test("buildBaseAgendaSlug and parsePositiveQuota handle emojis, strings, and invalid numbers safely", () => {
  assert.equal(
    buildBaseAgendaSlug("📢 Open Volunteer PJ Lomba  Perayaan HUT STMIK Tazkia ke-3"),
    "open-volunteer-pj-lomba-perayaan-hut-stmik-tazkia-ke-3"
  );
  assert.equal(buildBaseAgendaSlug("Seminar Nasional", "custom-slug-2026"), "custom-slug-2026");
  assert.match(buildBaseAgendaSlug("📢🔥"), /^kegiatan-\d+$/);

  assert.equal(parsePositiveQuota(5), 5);
  assert.equal(parsePositiveQuota("12"), 12);
  assert.equal(parsePositiveQuota(3.9), 3);
  assert.equal(parsePositiveQuota(0), null);
  assert.equal(parsePositiveQuota(-2), null);
  assert.equal(parsePositiveQuota(""), null);
  assert.equal(parsePositiveQuota("abc"), null);
});

test("formatAgendaSaveErrorMessage converts raw Postgres/auth errors into clear Indonesian messages", () => {
  assert.match(
    formatAgendaSaveErrorMessage(
      new Error("Could not find the 'extra_fields' column of 'agenda_items' in the schema cache")
    ),
    /20261125150000_add_item_extra_fields\.sql/
  );
  assert.match(
    formatAgendaSaveErrorMessage(
      new Error("Could not find the 'allow_multiple_items' column of 'agendas' in the schema cache")
    ),
    /20261125131500_multi_item_agenda_and_status\.sql/
  );
  assert.match(
    formatAgendaSaveErrorMessage({ code: "23505", message: "duplicate key value violates unique constraint" }),
    /bentrok/i
  );
  assert.match(
    formatAgendaSaveErrorMessage(new Error("Unauthorized: Sesi tidak valid")),
    /Sesi admin/i
  );
});

// -----------------------------------------------------------------------------
// 9. Deadline Timestamp & Closing Hour (WIB / Asia/Jakarta)
// -----------------------------------------------------------------------------
test("splitDeadlineWib and combineDeadlineWib round-trip dates and closing hours including 07:00 WIB", () => {
  assert.deepEqual(splitDeadlineWib(null), { date: "", time: "23:59" });
  assert.deepEqual(splitDeadlineWib("2026-11-27"), { date: "2026-11-27", time: "23:59" });

  const combined17 = combineDeadlineWib("2026-11-27", "17:00");
  assert.equal(combined17, "2026-11-27T17:00:00+07:00");
  assert.deepEqual(splitDeadlineWib(combined17), { date: "2026-11-27", time: "17:00" });

  // 07:00 WIB === 00:00:00Z must NOT be confused with a legacy midnight date
  const combined07 = combineDeadlineWib("2026-11-27", "07:00");
  assert.equal(combined07, "2026-11-27T07:00:00+07:00");
  assert.deepEqual(splitDeadlineWib("2026-11-27T00:00:00+00:00"), {
    date: "2026-11-27",
    time: "07:00",
  });

  const combined2359 = combineDeadlineWib("2026-11-27", "23:59");
  assert.equal(combined2359, "2026-11-27T23:59:59+07:00");
  assert.equal(parseDeadlineInstant("2026-11-27")?.toISOString(), "2026-11-27T16:59:59.000Z");
});

test("isDeadlinePassedJakarta respects exact WIB closing hour down to the minute", () => {
  const deadline17Wib = "2026-11-25T17:00:00+07:00"; // 10:00:00 UTC
  const beforeClose = new Date("2026-11-25T09:59:59.000Z"); // 16:59:59 WIB
  const afterClose = new Date("2026-11-25T10:00:01.000Z"); // 17:00:01 WIB

  assert.equal(isDeadlinePassedJakarta(deadline17Wib, beforeClose), false);
  assert.equal(isDeadlinePassedJakarta(deadline17Wib, afterClose), true);
});

test("default poster helpers resolve event, lomba, vs volunteer SVGs and preserve custom images", () => {
  assert.equal(getDefaultPosterPath("event"), DEFAULT_POSTERS.event);
  assert.equal(getDefaultPosterPath("lomba"), DEFAULT_POSTERS.lomba);
  assert.equal(getDefaultPosterPath("event", DEFAULT_POSTERS.lomba), DEFAULT_POSTERS.lomba);
  assert.equal(getDefaultPosterPath("volunteer"), DEFAULT_POSTERS.volunteer);
  assert.equal(getDefaultPosterPath("dokumentasi"), DEFAULT_POSTERS.event);

  assert.equal(getKegiatanPosterUrl(null, "volunteer"), DEFAULT_POSTERS.volunteer);
  assert.equal(getKegiatanPosterUrl("", "event"), DEFAULT_POSTERS.event);
  assert.equal(getKegiatanPosterUrl(DEFAULT_POSTERS.lomba, "event"), DEFAULT_POSTERS.lomba);
  assert.equal(
    getKegiatanPosterUrl(DEFAULT_POSTERS.lomba, "event", ["https://example.com/gal-lomba.webp"]),
    "https://example.com/gal-lomba.webp"
  );
  assert.equal(
    getKegiatanPosterUrl("   ", "event", ["https://example.com/gal1.webp"]),
    "https://example.com/gal1.webp"
  );
  assert.equal(
    getKegiatanPosterUrl("https://example.com/custom.webp", "volunteer"),
    "https://example.com/custom.webp"
  );

  assert.equal(isDefaultPosterPath("/posters/default-oprec.svg"), true);
  assert.equal(isDefaultPosterPath("/posters/default-lomba.svg"), true);
  assert.equal(isDefaultPosterPath("https://bem.stmik.tazkia.ac.id/posters/default-event.svg"), true);
  assert.equal(isDefaultPosterPath("https://example.com/custom.webp"), false);

  assert.equal(isSvgImageUrl("/posters/default-event.svg?v=1"), true);
  assert.equal(isSvgImageUrl("https://example.com/photo.webp"), false);
});

test("validateRegistrationResponses enforces private image path ownership per agendaId and userId", () => {
  const agendaId = "11111111-1111-1111-1111-111111111111";
  const otherAgendaId = "99999999-9999-9999-9999-999999999999";
  const userId = "22222222-2222-2222-2222-222222222222";
  const otherUserId = "33333333-3333-3333-3333-333333333333";

  const schema: DynamicFormField[] = [
    { id: "bukti_bayar", label: "Bukti Pembayaran", type: "image", required: true },
  ];

  const ownPath = `pendaftaran/${agendaId}/${userId}/1700000000_xyz.png`;

  assert.equal(
    validateRegistrationResponses(schema, { bukti_bayar: ownPath }, "id", {
      agendaId,
      userId,
    }).valid,
    true
  );

  assert.equal(
    validateRegistrationResponses(schema, { bukti_bayar: ownPath }, "id", {
      agendaId,
      userId: otherUserId,
    }).valid,
    false
  );

  assert.equal(
    validateRegistrationResponses(schema, { bukti_bayar: ownPath }, "id", {
      agendaId: otherAgendaId,
      userId,
    }).valid,
    false
  );

  assert.equal(
    validateRegistrationResponses(schema, { bukti_bayar: ownPath }, "id", {
      agendaId,
      userId: null,
    }).valid,
    false
  );
});

test("registration opening helpers parse, split, combine, and evaluate window status in WIB", () => {
  const combinedOpen = combineRegistrationOpenWib("2026-12-01", "08:00");
  assert.equal(combinedOpen, "2026-12-01T08:00:00+07:00");
  assert.deepEqual(splitRegistrationOpenWib(combinedOpen), {
    date: "2026-12-01",
    time: "08:00",
  });
  assert.deepEqual(splitRegistrationOpenWib(null), {
    date: "",
    time: "00:00",
  });
  assert.equal(
    parseRegistrationOpenInstant("2026-12-01")?.toISOString(),
    "2026-11-30T17:00:00.000Z"
  );

  const openAt = "2026-12-01T08:00:00+07:00"; // 01:00:00Z
  const closeAt = "2026-12-10T23:59:59+07:00"; // 16:59:59Z

  const beforeOpen = new Date("2026-12-01T00:59:00.000Z"); // 07:59 WIB
  const duringOpen = new Date("2026-12-05T05:00:00.000Z"); // 12:00 WIB
  const afterClose = new Date("2026-12-10T17:00:05.000Z"); // Dec 11 00:00:05 WIB

  assert.equal(isRegistrationNotYetOpenJakarta(openAt, beforeOpen), true);
  assert.equal(isRegistrationNotYetOpenJakarta(openAt, duringOpen), false);
  assert.equal(isRegistrationNotYetOpenJakarta(null, beforeOpen), false);

  assert.equal(
    getRegistrationWindowStatus({ registrationOpenAt: openAt, deadline: closeAt, now: beforeOpen }),
    "not_open"
  );
  assert.equal(
    getRegistrationWindowStatus({ registrationOpenAt: openAt, deadline: closeAt, now: duringOpen }),
    "open"
  );
  assert.equal(
    getRegistrationWindowStatus({ registrationOpenAt: openAt, deadline: closeAt, now: afterClose }),
    "closed"
  );

  assert.equal(isRegistrationWindowValid(openAt, closeAt), true);
  assert.equal(isRegistrationWindowValid(closeAt, openAt), false);
  assert.equal(isRegistrationWindowValid(openAt, openAt), false);
  assert.equal(isRegistrationWindowValid(openAt, null), true);
  assert.equal(isRegistrationWindowValid(null, closeAt), true);

  const missingColMsg = formatAgendaSaveErrorMessage({
    code: "PGRST204",
    message: "Could not find the 'registration_open_at' column of 'agendas' in the schema cache",
  });
  assert.match(missingColMsg, /20261130090000_add_registration_open_at\.sql/);
});

test("info_image display blocks and questions with attached image_url validate cleanly", () => {
  const infoBlock: DynamicFormField = {
    id: "info_qris",
    type: "info_image",
    label: "Scan QRIS Pembayaran",
    required: false,
    image_url: "https://example.com/qris.png",
    placeholder: "Pastikan nominal sesuai cabang lomba",
  };
  const questionWithPhoto: DynamicFormField = {
    id: "q_catatan",
    type: "textarea",
    label: "Jelaskan karya berdasarkan gambar contoh di atas",
    required: true,
    image_url: "https://example.com/contoh.png",
  };

  assert.equal(isAnswerableFormField(infoBlock), false);
  assert.equal(isAnswerableFormField(questionWithPhoto), true);

  // Only info_image does not count as an answerable registration form
  assert.equal(hasAnyFormQuestions([infoBlock], []), false);
  assert.equal(hasAnyFormQuestions([infoBlock, questionWithPhoto], []), true);

  // Single-form validation skips info_image and validates answerable fields with image_url
  assert.equal(
    validateRegistrationResponses([infoBlock, questionWithPhoto], {
      [questionWithPhoto.id]: "Penjelasan karya saya",
    }).valid,
    true
  );
  // Submitting an unexpected key for info_image is still rejected
  assert.equal(
    validateRegistrationResponses([infoBlock, questionWithPhoto], {
      [infoBlock.id]: "should-not-accept-answer",
      [questionWithPhoto.id]: "Penjelasan karya saya",
    }).valid,
    false
  );

  // Multi-item validation skips info_image in both common schema and extra_fields
  const multiRes = validateMultiItemRegistrationResponses({
    commonSchema: [infoBlock, questionWithPhoto],
    selectedItems: [
      {
        id: "item-1",
        name: "Poster",
        extra_fields: [
          {
            id: "extra_info",
            type: "info_image",
            label: "Panduan Ukuran",
            required: false,
            image_url: "https://example.com/guide.png",
          },
          {
            id: "extra_doc",
            type: "file",
            label: "Link Karya",
            required: true,
            image_url: "https://example.com/contoh-link.png",
          },
        ],
      },
    ],
    responses: {
      [questionWithPhoto.id]: "Konsep desain poster",
      extra_doc: "https://drive.google.com/file/d/abc123/view",
    },
  });
  assert.equal(multiRes.valid, true);
  if (multiRes.valid) {
    assert.deepEqual(multiRes.responsesByItem["item-1"], {
      [questionWithPhoto.id]: "Konsep desain poster",
      extra_doc: "https://drive.google.com/file/d/abc123/view",
    });
  }
});

test("sanitizeFormFields strips unsafe image URLs, forces info_image optional, and drops invalid field types", () => {
  const sanitized = sanitizeFormFields([
    {
      id: " info_1 ",
      type: "info_image",
      label: "  QRIS Pembayaran  ",
      required: true, // tampered payload attempting required=true on info_image
      image_url: "javascript:alert(1)",
      placeholder: "  Catatan QRIS  ",
    },
    {
      id: "q_data_uri",
      type: "text",
      label: " ",
      required: true,
      image_url: "data:image/svg+xml,<svg onload=alert(1)>",
    },
    {
      id: "q_http",
      type: "textarea",
      label: "Deskripsi",
      required: false,
      image_url: "http://insecure.example.com/img.png",
    },
    {
      id: "q_valid_img",
      type: "select",
      label: "Pilih Cabang",
      required: true,
      image_url: "https://cdn.example.com/qris.png",
      options: ["  Basket  ", "", "  Futsal  "],
    },
    {
      id: "q_bad_type",
      type: "script" as DynamicFormField["type"],
      label: "Malicious",
      required: false,
    },
  ]);

  assert.equal(sanitized.length, 4);

  assert.equal(sanitized[0].id, "info_1");
  assert.equal(sanitized[0].label, "QRIS Pembayaran");
  assert.equal(sanitized[0].required, false);
  assert.equal(sanitized[0].image_url, undefined);
  assert.equal(sanitized[0].placeholder, "Catatan QRIS");

  assert.equal(sanitized[1].label, "Pertanyaan");
  assert.equal(sanitized[1].image_url, undefined);

  assert.equal(sanitized[2].image_url, undefined);

  assert.equal(sanitized[3].image_url, "https://cdn.example.com/qris.png");
  assert.deepEqual(sanitized[3].options, ["Basket", "Futsal"]);
});

test("hasAnyImageField ignores info_image blocks so upload endpoint stays restricted to image questions", () => {
  const infoOnly: DynamicFormField = {
    id: "info_poster",
    type: "info_image",
    label: "Poster",
    required: false,
    image_url: "https://cdn.example.com/poster.png",
  };
  const userUploadField: DynamicFormField = {
    id: "upload_ktm",
    type: "image",
    label: "Upload KTM",
    required: true,
  };

  assert.equal(hasAnyImageField([infoOnly], []), false);
  assert.equal(hasAnyImageField([], [{ extra_fields: [infoOnly] }]), false);
  assert.equal(hasAnyImageField([infoOnly, userUploadField], []), true);
});

test("isMissingColumnError and registrationNotOpenYet i18n messages handle DB fallback and all locales", () => {
  assert.equal(
    isMissingColumnError(
      { code: "PGRST204", message: "Could not find the 'registration_open_at' column in schema cache" },
      "registration_open_at"
    ),
    true
  );
  assert.equal(
    isMissingColumnError(
      { code: "42703", message: 'column agendas.registration_open_at does not exist' },
      "registration_open_at"
    ),
    true
  );
  assert.equal(
    isMissingColumnError({ code: "23505", message: "duplicate key value" }, "registration_open_at"),
    false
  );

  for (const loc of ["id", "en", "ar", "fr", "ja"]) {
    const msg = getPublicApiMessage(loc, "registrationNotOpenYet");
    assert.ok(msg && msg !== "registrationNotOpenYet", `Missing translation for ${loc}`);
  }

  // rulebook_url XSS guard
  assert.equal(getSafeHttpsUrl("javascript:alert(document.cookie)"), null);
  assert.equal(getSafeHttpsUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(
    getSafeHttpsUrl("https://drive.google.com/file/d/rulebook123/view")?.href,
    "https://drive.google.com/file/d/rulebook123/view"
  );
});

test("groupAgendaItems combines paired gender variants and sums their quotas automatically", () => {
  assert.deepEqual(splitItemVariantName("Badminton — Putra"), {
    baseName: "Badminton",
    variantLabel: "Putra",
  });
  assert.deepEqual(splitItemVariantName("Basket (Putri)"), {
    baseName: "Basket",
    variantLabel: "Putri",
  });

  const groups = groupAgendaItems([
    { id: "1", name: "Badminton — Putra", quota: 8, filled_count: 3 },
    { id: "2", name: "Badminton — Putri", quota: 8, filled_count: 2 },
    { id: "3", name: "Futsal - Putra", quota: 8, filled_count: 1 },
    { id: "4", name: "E-Sport | Mobile Legends", quota: 8, filled_count: 0 },
  ]);

  assert.equal(groups.length, 3);
  assert.equal(groups[0].isGrouped, true);
  assert.equal(groups[0].baseName, "Badminton");
  assert.equal(groups[0].totalQuota, 16);
  assert.equal(groups[0].totalFilled, 5);
  assert.equal(groups[0].variants.length, 2);
  assert.equal(groups[0].variants[0].variantLabel, "Putra");
  assert.equal(groups[0].variants[1].variantLabel, "Putri");

  // Single item with dash stays standalone
  assert.equal(groups[1].isGrouped, false);
  assert.equal(groups[1].baseName, "Futsal - Putra");
  assert.equal(groups[1].totalQuota, 8);

  assert.equal(groups[2].isGrouped, false);
  assert.equal(groups[2].baseName, "E-Sport | Mobile Legends");
});

test("resolveSlotAllocation enforces mandatory class slot first, extra slots, mixed teams, and release", () => {
  const rules = {
    ...DEFAULT_SLOT_QUOTA_RULES,
    angkatan_options: ["2023", "2024", "2025"],
    jurusan_options: ["TI", "SI"],
    per_class_quota: 1,
    extra_mode: "after_own_class" as const,
    max_extra_per_angkatan: 1,
    allow_mixed: true,
    release_at: null,
    released: false,
  };

  // 3 * 2 * 1 = 6 wajib + 2 extra = 8 total
  const cap = computeSlotCapacity(rules, 8);
  assert.equal(cap.wajibTotal, 6);
  assert.equal(cap.extraSlots, 2);
  assert.equal(cap.overQuota, false);

  // 1) Empty class always routes to mandatory slot first
  const r1 = resolveSlotAllocation({
    rules,
    quota: 8,
    counts: {},
    totalActive: 0,
    angkatan: "2024",
    jurusan: "TI",
  });
  assert.deepEqual(r1, {
    kind: "wajib",
    bucket: "wajib:2024:TI",
    angkatan: "2024",
    jurusan: "TI",
  });

  // 2) Once 2024:TI is 1/1, next 2024:TI routes to tambahan:2024
  const r2 = resolveSlotAllocation({
    rules,
    quota: 8,
    counts: { "wajib:2024:TI": 1 },
    totalActive: 1,
    angkatan: "2024",
    jurusan: "TI",
  });
  assert.equal(r2.kind, "tambahan");
  if (r2.kind === "tambahan") assert.equal(r2.bucket, "tambahan:2024");

  // 3) Third 2024:TI hits max_extra_per_angkatan = 1
  const r3 = resolveSlotAllocation({
    rules,
    quota: 8,
    counts: { "wajib:2024:TI": 1, "tambahan:2024": 1 },
    totalActive: 2,
    angkatan: "2024",
    jurusan: "TI",
  });
  assert.deepEqual(r3, {
    kind: "blocked",
    reason: "angkatan_extra_limit",
    angkatan: "2024",
  });

  // 4) Mixed team in 2024 fills empty wajib:2024:SI first
  const rMixed = resolveSlotAllocation({
    rules,
    quota: 8,
    counts: { "wajib:2024:TI": 1 },
    totalActive: 1,
    angkatan: "2024",
    jurusan: MIXED_JURUSAN_VALUE,
  });
  assert.deepEqual(rMixed, {
    kind: "wajib",
    bucket: "wajib:2024:SI",
    angkatan: "2024",
    jurusan: "SI",
  });

  // 5) after_all_classes locks extra until released
  const strictRules = { ...rules, extra_mode: "after_all_classes" as const };
  const rLocked = resolveSlotAllocation({
    rules: strictRules,
    quota: 8,
    counts: { "wajib:2024:TI": 1 },
    totalActive: 1,
    angkatan: "2024",
    jurusan: "TI",
  });
  assert.equal(rLocked.kind, "blocked");
  if (rLocked.kind === "blocked") assert.equal(rLocked.reason, "extra_locked_all");

  const rReleased = resolveSlotAllocation({
    rules: { ...strictRules, released: true },
    quota: 8,
    counts: { "wajib:2024:TI": 1 },
    totalActive: 1,
    angkatan: "2024",
    jurusan: "TI",
  });
  assert.equal(rReleased.kind, "tambahan");

  // 6) Mismatch detector flags SI slot filled with mostly TI members
  assert.equal(
    detectSlotMemberMismatch("wajib:2024:SI", ["Teknik Informatika (TI)", "TI", "SI"]),
    true
  );
  assert.equal(
    detectSlotMemberMismatch("wajib:2024:SI", ["Sistem Informasi (SI)", "SI", "TI"]),
    false
  );

  // 7) Per-angkatan mixed team restriction:
  //    - 2023 allowed in mandatory slot
  //    - 2024 blocked when no mandatory slot in 2024 is filled yet
  //    - 2024 allowed in Slot Tambahan once at least 1 mandatory slot in 2024 is filled (leaving SI mandatory untouched)
  const restrictedMixed = { ...rules, mixed_allowed_angkatan: ["2023"], max_extra_per_angkatan: 0 };
  assert.equal(
    resolveSlotAllocation({
      rules: restrictedMixed,
      quota: 8,
      counts: {},
      totalActive: 0,
      angkatan: "2023",
      jurusan: MIXED_JURUSAN_VALUE,
    }).kind,
    "wajib"
  );
  assert.deepEqual(
    resolveSlotAllocation({
      rules: restrictedMixed,
      quota: 8,
      counts: {},
      totalActive: 0,
      angkatan: "2024",
      jurusan: MIXED_JURUSAN_VALUE,
    }),
    { kind: "blocked", reason: "invalid" }
  );
  assert.deepEqual(
    resolveSlotAllocation({
      rules: restrictedMixed,
      quota: 8,
      counts: { "wajib:2024:TI": 1 },
      totalActive: 1,
      angkatan: "2024",
      jurusan: MIXED_JURUSAN_VALUE,
    }),
    { kind: "tambahan", bucket: "tambahan:2024", angkatan: "2024", released: false }
  );

  // 8) extra_team_mode controls allowed team types in Slot Tambahan:
  //    - per_jurusan: blocks Campuran in Slot Tambahan
  const extraPerJurusan = { ...rules, extra_team_mode: "per_jurusan" as const };
  assert.deepEqual(
    resolveSlotAllocation({
      rules: extraPerJurusan,
      quota: 8,
      counts: { "wajib:2024:TI": 1, "wajib:2024:SI": 1 },
      totalActive: 2,
      angkatan: "2024",
      jurusan: MIXED_JURUSAN_VALUE,
    }),
    { kind: "blocked", reason: "extra_per_jurusan_only", angkatan: "2024" }
  );
  //    - mixed_only: blocks single-major in Slot Tambahan, allows Campuran
  const extraMixedOnly = { ...rules, extra_team_mode: "mixed_only" as const };
  assert.deepEqual(
    resolveSlotAllocation({
      rules: extraMixedOnly,
      quota: 8,
      counts: { "wajib:2024:TI": 1 },
      totalActive: 1,
      angkatan: "2024",
      jurusan: "TI",
    }),
    { kind: "blocked", reason: "extra_mixed_only", angkatan: "2024" }
  );
  assert.equal(
    resolveSlotAllocation({
      rules: { ...extraMixedOnly, allow_mixed: false },
      quota: 8,
      counts: { "wajib:2024:TI": 1 },
      totalActive: 1,
      angkatan: "2024",
      jurusan: MIXED_JURUSAN_VALUE,
    }).kind,
    "tambahan"
  );

  // 9) extra_mode: always_open allows mixed teams for non-wajib batches to enter Slot Tambahan from the start
  //    while single-major teams still fill their own mandatory slot first
  const alwaysOpenRules = {
    ...rules,
    extra_mode: "always_open" as const,
    mixed_allowed_angkatan: ["2023"],
  };
  assert.deepEqual(
    resolveSlotAllocation({
      rules: alwaysOpenRules,
      quota: 8,
      counts: {},
      totalActive: 0,
      angkatan: "2024",
      jurusan: MIXED_JURUSAN_VALUE,
    }),
    { kind: "tambahan", bucket: "tambahan:2024", angkatan: "2024", released: false }
  );
  assert.deepEqual(
    resolveSlotAllocation({
      rules: alwaysOpenRules,
      quota: 8,
      counts: {},
      totalActive: 0,
      angkatan: "2024",
      jurusan: "TI",
    }),
    { kind: "wajib", bucket: "wajib:2024:TI", angkatan: "2024", jurusan: "TI" }
  );
});

test("isInAppBrowser detects embedded WebViews while ignoring standard Chrome/Safari", () => {
  assert.equal(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 WhatsApp/2.24.1"), true);
  assert.equal(isInAppBrowser("Mozilla/5.0 Instagram 320.0.0 Android"), true);
  assert.equal(isInAppBrowser("Mozilla/5.0 (Linux; Android 14) Chrome/120.0.0.0 Mobile Safari/537.36"), false);
  assert.equal(isInAppBrowser(""), false);
});

test("validateAdminEditedResponses preserves locked slot & image fields while validating editable answers", () => {
  const schemaFields: DynamicFormField[] = [
    { id: "nama", type: "text", label: "Nama", required: true },
    { id: "email", type: "email", label: "Email", required: true },
    { id: "doc", type: "file", label: "Berkas", required: false },
    { id: "bukti", type: "image", label: "Bukti Bayar", required: true },
    {
      id: "anggota",
      type: "repeater",
      label: "Anggota Tim",
      required: true,
      sub_fields: [{ key: "nama", label: "Nama Anggota", type: "text", required: true }],
    },
  ];
  const existing = {
    nama: "Wildn",
    email: "wildan@student.stmik.tazkia.ac.id",
    doc: "https://drive.google.com/file/d/old",
    bukti: "pendaftaran/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002/proof.jpg",
    anggota: JSON.stringify([{ nama: "Raka" }]),
    __slot_angkatan: "2025",
    __slot_jurusan: "TI",
    legacy_old_key: "nilai lama",
  };

  const ok = validateAdminEditedResponses({
    schemaFields,
    existingResponses: existing,
    editedResponses: {
      nama: "Wildan Pratama",
      email: "wildan@student.stmik.tazkia.ac.id",
      doc: "https://drive.google.com/file/d/new",
      bukti: "https://evil.example/hijack.jpg",
      __slot_angkatan: "2023",
      anggota: JSON.stringify([{ nama: "Raka Ramadhan" }, { nama: "Bagas" }]),
    },
  });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.mergedResponses.nama, "Wildan Pratama");
    assert.equal(ok.mergedResponses.doc, "https://drive.google.com/file/d/new");
    // Private image path, slot key, and legacy key stay preserved
    assert.equal(ok.mergedResponses.bukti, existing.bukti);
    assert.equal(ok.mergedResponses.__slot_angkatan, "2025");
    assert.equal(ok.mergedResponses.legacy_old_key, "nilai lama");
    // Follows schema order (same as validateRegistrationResponses): first file/image URL becomes portofolio_url
    assert.equal(ok.extractedPortofolioUrl, "https://drive.google.com/file/d/new");
  }

  const badEmail = validateAdminEditedResponses({
    schemaFields,
    existingResponses: existing,
    editedResponses: { email: "bukan-email" },
  });
  assert.equal(badEmail.valid, false);
});
