import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCertificateShareMessage,
  buildLinkedInAddCertificationUrl,
  buildTemplateSnapshot,
  buildWhatsAppShareUrl,
  certificateRecordToRenderData,
  clampCertificateLayoutConfig,
  compactCertificateQrUrl,
  computeCertificateAccountStats,
  extractApplicantDetailForCertificate,
  extractApplicantInfoForCertificate,
  extractSequenceFromCertificateNumber,
  findCertificateNumberConflict,
  formatCertificateNumber,
  formatCertificateTeamName,
  formatRecipientInlineSummary,
  generateCertificateCode,
  getCertificateUserLinkState,
  getCertificateVerifyUrl,
  getRecipientSlotBlockId,
  isRecipientSlotBlockId,
  isValidCertificateCodeFormat,
  normalizeCertificateRecipientEmail,
  parseCertificateCsvImport,
  parseScannedCertificateQrPayload,
  resolveCertificateDescription,
  safeDecodeURIComponent,
  sanitizeCertificateAssetUrl,
  sanitizeCertificateMultilineText,
  sanitizeCertificateText,
  sortCertificatesForNumberSwap,
  splitRecipientTeamLines,
  stepCertificateZoom,
  stripWhitePaperFromRgbaPixels,
  toSameOriginStorageUrl,
} from "../src/lib/certificate-utils";
import {
  computeCertificateSealWithSecret,
  verifyCertificateSealMatch,
} from "../src/lib/certificate-seal";
import { isSafePdfBuffer } from "../src/lib/imageValidation";
import QRCode from "qrcode";
import { buildA4LandscapePdfFromJpeg } from "../src/lib/certificate-pdf";
import { decodeQrWithEnhancements } from "../src/lib/qr-scanner-decode";

test("generateCertificateCode returns TZK-YYYY-XXXXXXXXXX formatted 10-char unique codes", () => {
  const code1 = generateCertificateCode(new Date("2026-11-27T00:00:00Z"));
  const code2 = generateCertificateCode(new Date("2026-11-27T00:00:00Z"));

  assert.match(code1, /^TZK-2026-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
  assert.match(code2, /^TZK-2026-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/);
  assert.notEqual(code1, code2);
});

test("formatCertificateNumber builds Roman-month official numbers and resolves placeholders", () => {
  const date = new Date("2026-11-27T12:00:00+07:00");
  assert.equal(
    formatCertificateNumber({ prefix: "SERT/BEM-TAZKIA", sequence: 7, issuedDate: date }),
    "007/SERT/BEM-TAZKIA/XI/2026"
  );
  assert.equal(
    formatCertificateNumber({
      prefix: "NO.{SEQ}/PANITIA/{ROMAN_MONTH}-{YEAR}",
      sequence: 12,
      issuedDate: date,
    }),
    "NO.012/PANITIA/XI-2026"
  );
});

test("extractApplicantInfoForCertificate resolves only name and role across form schemas (no NIM/email)", () => {
  const info = extractApplicantInfoForCertificate(
    {
      id: "app-1",
      agenda_id: "ag-1",
      item_id: "item-1",
      item_name: "Div. Logistik",
      applicant_email: "Nazwa@student.stmik.tazkia.ac.id",
      status: "accepted",
      responses: {
        f_nama: "Nazwa Azahra",
        f_alasan: "Ingin berkontribusi",
      },
      created_at: "2026-11-26T15:07:00Z",
    },
    [{ id: "f_nama", type: "text", label: "Nama Lengkap", required: true }],
    [],
    "volunteer"
  );

  assert.equal(info.recipient_name, "Nazwa Azahra");
  assert.equal(info.role_title, "Panitia — Div. Logistik");
  assert.deepEqual(Object.keys(info).sort(), ["recipient_name", "role_title"]);
});

test("parseCertificateCsvImport parses semicolon CSV with BOM using nama and peran columns", () => {
  const csv =
    "\uFEFFnama;peran;nomor;keterangan\r\n" +
    '"Lailatul Qodria";Div. PDD;001/BEM/XI/2026;Panitia Terbaik\r\n' +
    "Ahmad Fauzan;Narasumber;;\r\n" +
    ";Peserta;;";

  const parsed = parseCertificateCsvImport(csv, "Peserta");
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].recipient_name, "Lailatul Qodria");
  assert.equal(parsed.rows[0].role_title, "Div. PDD");
  assert.equal(parsed.rows[0].certificate_number, "001/BEM/XI/2026");
  assert.equal(parsed.rows[0].description_override, "Panitia Terbaik");
  assert.equal(parsed.rows[1].recipient_name, "Ahmad Fauzan");
  assert.equal(parsed.rows[1].role_title, "Narasumber");
  assert.equal(parsed.errors.length, 1);
});

test("toSameOriginStorageUrl rewrites Supabase public storage URLs to same-origin /storage paths", () => {
  assert.equal(
    toSameOriginStorageUrl(
      "https://dfeokmrfwgrufruieunh.supabase.co/storage/v1/object/public/public_images/certificates/bg/sample.png"
    ),
    "/storage/public_images/certificates/bg/sample.png"
  );
  assert.equal(toSameOriginStorageUrl("/images/logo2.webp"), "/images/logo2.webp");
  assert.equal(toSameOriginStorageUrl(null), null);
});

test("sanitizeCertificateAssetUrl blocks XSS, SSRF, HTTP, SVGs, and PDFs unless explicitly allowed", () => {
  assert.equal(sanitizeCertificateAssetUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeCertificateAssetUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeCertificateAssetUrl("http://example.com/cert.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://127.0.0.1/secret.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://localhost/bg.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://user:pass@example.com/a.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://cdn.example.com/evil.svg"), null);
  assert.equal(
    sanitizeCertificateAssetUrl("/storage/public_images/certificates/bg/../secret.png"),
    null
  );
  assert.equal(
    sanitizeCertificateAssetUrl("https://cdn.example.com/file.pdf", { allowPdf: false }),
    null
  );
  assert.equal(
    sanitizeCertificateAssetUrl("https://cdn.example.com/file.pdf", { allowPdf: true }),
    "https://cdn.example.com/file.pdf"
  );
  assert.equal(
    sanitizeCertificateAssetUrl("/storage/public_images/certificates/custom/cert.pdf", {
      allowPdf: true,
    }),
    "/storage/public_images/certificates/custom/cert.pdf"
  );
});

test("isSafePdfBuffer accepts valid clean PDF headers and rejects embedded scripting/launch actions", () => {
  assert.equal(isSafePdfBuffer(Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n")), true);
  assert.equal(isSafePdfBuffer(Buffer.from("<html>not pdf</html>")), false);
  assert.equal(
    isSafePdfBuffer(Buffer.from("%PDF-1.4\n<< /S /JavaScript /JS (app.alert(1)) >>")),
    false
  );
  assert.equal(isSafePdfBuffer(Buffer.from("%PDF-1.4\n<< /S /Launch >>")), false);
});

test("isValidCertificateCodeFormat & sanitizeCertificateText enforce strict formats and control char removal", () => {
  assert.equal(isValidCertificateCodeFormat("TZK-2026-A2B3C4D5E6"), true);
  assert.equal(isValidCertificateCodeFormat("'; DROP TABLE certificates; --"), false);
  assert.equal(isValidCertificateCodeFormat("../secret"), false);
  assert.equal(isValidCertificateCodeFormat("abc"), false);

  assert.equal(sanitizeCertificateText("Budi\x00\x07\n Santoso  ", 12), "Budi Santoso");
});

test("clampCertificateLayoutConfig validates hex colors and clamps numeric offsets", () => {
  const clamped = clampCertificateLayoutConfig({
    textColor: "javascript:alert(1)" as string,
    accentColor: "#143470",
    contentOffsetY: 9999,
    overlayOpacity: 5,
  });
  assert.equal(clamped.textColor, undefined);
  assert.equal(clamped.accentColor, "#143470");
  assert.equal(clamped.contentOffsetY, 220);
  assert.equal(clamped.overlayOpacity, 0.9);
});

test("buildA4LandscapePdfFromJpeg emits valid single-page PDF 1.4 with A4 Landscape MediaBox", () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
  const pdf = buildA4LandscapePdfFromJpeg(fakeJpeg, 2480, 1754);

  assert.ok(pdf instanceof Uint8Array);
  const text = new TextDecoder("latin1").decode(pdf);
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.includes("/MediaBox [0 0 841.89 595.28]"));
  assert.ok(text.includes("/Filter /DCTDecode"));
  assert.ok(text.includes("/Width 2480 /Height 1754"));
  assert.ok(text.includes("xref\n0 6\n"));
  assert.ok(text.trimEnd().endsWith("%%EOF"));
});

test("safeDecodeURIComponent handles valid and malformed percent-encoding without throwing URIError", () => {
  assert.equal(safeDecodeURIComponent("TZK-2026-ABC%2D123"), "TZK-2026-ABC-123");
  assert.equal(safeDecodeURIComponent("100%"), "100%");
  assert.equal(safeDecodeURIComponent("%E0%A4%A"), "%E0%A4%A");
});

test("extractSequenceFromCertificateNumber parses both default and custom {SEQ} placeholder numbers", () => {
  assert.equal(
    extractSequenceFromCertificateNumber("007/SERT/BEM-TAZKIA/XI/2026", "SERT/BEM-TAZKIA"),
    7
  );
  assert.equal(
    extractSequenceFromCertificateNumber(
      "NO.012/PANITIA/XI-2026",
      "NO.{SEQ}/PANITIA/{ROMAN_MONTH}-{YEAR}"
    ),
    12
  );
  assert.equal(
    extractSequenceFromCertificateNumber("CUSTOM-ABC-2026", "NO.{SEQ}/PANITIA/{YEAR}"),
    null
  );
});

test("parseCertificateCsvImport supports non-first name headers (e.g. no;nama peserta;divisi) and quoted multiline cells", () => {
  const csv =
    "no;nama peserta;divisi;nomor sertifikat;keterangan\r\n" +
    '1;Siti Aminah;Divisi Acara;010/BEM/XII/2026;"Koordinator\r\nLapangan"';

  const parsed = parseCertificateCsvImport(csv, "Peserta");
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].recipient_name, "Siti Aminah");
  assert.equal(parsed.rows[0].role_title, "Divisi Acara");
  assert.equal(parsed.rows[0].certificate_number, "010/BEM/XII/2026");
  assert.equal(parsed.rows[0].description_override, "Koordinator Lapangan");
});

test("sanitizeCertificateAssetUrl blocks IPv6 private/ULA/loopback and decimal/hex IP literals", () => {
  assert.equal(sanitizeCertificateAssetUrl("https://[::1]/bg.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://[fc00::1]/bg.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://[fe80::1]/bg.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://2130706433/bg.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://0x7f000001/bg.png"), null);
  assert.equal(sanitizeCertificateAssetUrl("https://cdn.example.com/bg.png"), "https://cdn.example.com/bg.png");
});

test("isSafePdfBuffer rejects hex-escaped PDF action obfuscation and embedded files", () => {
  assert.equal(
    isSafePdfBuffer(Buffer.from("%PDF-1.4\n<< /S /J#61vaScript /J#53 (alert(1)) >>")),
    false
  );
  assert.equal(
    isSafePdfBuffer(Buffer.from("%PDF-1.4\n<< /Ope#6eAction 1 0 R >>")),
    false
  );
  assert.equal(
    isSafePdfBuffer(Buffer.from("%PDF-1.4\n<< /Names << /EmbeddedFiles 2 0 R >> >>")),
    false
  );
});

test("certificateRecordToRenderData preserves certificate status for revoked stamp/download blocking", () => {
  const renderData = certificateRecordToRenderData({
    id: "cert-1",
    certificate_code: "TZK-2026-ABCDEFGHJK",
    certificate_number: "001/SERT/BEM-TAZKIA/XII/2026",
    template_id: "tpl-1",
    agenda_id: null,
    application_id: null,
    user_id: null,
    recipient_name: "Budi Santoso",
    role_title: "Peserta",
    activity_title: "Seminar AI",
    activity_date_label: "11 Desember 2026",
    description_override: null,
    issued_at: "2026-12-11T00:00:00Z",
    issued_date_label: "11 Desember 2026",
    custom_file_url: null,
    render_snapshot: {},
    status: "revoked",
    revoked_reason: "Kesalahan data",
    revoked_at: "2026-12-11T01:00:00Z",
    created_at: "2026-12-11T00:00:00Z",
    updated_at: "2026-12-11T01:00:00Z",
  });

  assert.equal(renderData.status, "revoked");
});

test("computeCertificateSealWithSecret produces deterministic tamper-evident HMAC-SHA256 seals", () => {
  const base = {
    certificate_code: "TZK-2026-ABCDEFGHJK",
    certificate_number: "001/SERT/BEM-TAZKIA/XII/2026",
    recipient_name: "Nazwa Azahra",
    role_title: "Panitia — Div. Logistik",
    activity_title: "Open Volunteer HUT Tazkia",
    issued_at: "2026-12-11T09:00:00.000Z",
  };
  const secret = "unit-test-certificate-secret";

  const seal1 = computeCertificateSealWithSecret(base, secret);
  const seal2 = computeCertificateSealWithSecret(
    { ...base, issued_at: "2026-12-11T09:00:00+00:00" },
    secret
  );
  assert.match(seal1, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.equal(seal1, seal2);
  assert.equal(verifyCertificateSealMatch(seal1, seal1.toLowerCase().replace(/-/g, "")), true);

  const tampered = computeCertificateSealWithSecret(
    { ...base, recipient_name: "Nama Palsu" },
    secret
  );
  assert.notEqual(tampered, seal1);
  assert.equal(verifyCertificateSealMatch(seal1, tampered), false);
  assert.equal(verifyCertificateSealMatch(seal1, "INVALID-SIG"), false);
});

test("getCertificateVerifyUrl encodes seal and signer index parameters cleanly", () => {
  assert.equal(
    getCertificateVerifyUrl("tzk-2026-abcdefghjk", "https://bem.stmik.tazkia.ac.id/", {
      seal: "A1B2-C3D4-E5F6-7890",
      signerIndex: 2,
    }),
    "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-ABCDEFGHJK?sig=A1B2-C3D4-E5F6-7890&signer=2"
  );
});

test("clampCertificateLayoutConfig and buildTemplateSnapshot handle Canva offsets, QR position, and QR TTE signer modes", () => {
  const cfg = clampCertificateLayoutConfig({
    contentOffsetX: 9999,
    qrPosition: "bottom-right",
    showHeader: false,
    showSigners: false,
  });
  assert.equal(cfg.contentOffsetX, 550);
  assert.equal(cfg.qrPosition, "bottom-right");
  assert.equal(cfg.showHeader, false);
  assert.equal(cfg.showSigners, false);

  const invalidQr = clampCertificateLayoutConfig({
    qrPosition: "center-floating" as never,
  });
  assert.equal(invalidQr.qrPosition, "bottom-left");

  const snap = buildTemplateSnapshot({
    design_preset: "custom-bg",
    signers: [
      {
        name: "Ketua BEM",
        role: "Ketua",
        signature_mode: "qr-tte",
        signature_url: "/storage/public_images/certificates/signature/old.png",
      },
      {
        name: "Pemateri",
        role: "Narasumber",
        signature_mode: "image",
        signature_url: "/storage/public_images/certificates/signature/speaker.png",
      },
    ],
  });
  assert.equal(snap.signers[0].signature_mode, "qr-tte");
  assert.equal(snap.signers[0].signature_url, null);
  assert.equal(snap.signers[1].signature_mode, "image");
  assert.equal(
    snap.signers[1].signature_url,
    "/storage/public_images/certificates/signature/speaker.png"
  );
});

test("buildA4LandscapePdfFromJpeg embeds escaped /Info metadata dictionary when provided", () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
  const pdf = buildA4LandscapePdfFromJpeg(fakeJpeg, 2480, 1754, {
    title: "E-Sertifikat (Uji)",
    author: "BEM STMIK Tazkia",
    subject: "Seminar — AI",
    keywords: "TZK-2026-ABCDEFGHJK | SEAL:A1B2-C3D4-E5F6-7890",
  });

  const text = new TextDecoder("latin1").decode(pdf);
  assert.ok(text.includes("/Info 6 0 R"));
  assert.ok(text.includes("/Title (E-Sertifikat \\(Uji\\))"));
  assert.ok(text.includes("/Subject (Seminar - AI)"));
  assert.ok(text.includes("xref\n0 7\n"));
});

test("resolveCertificateDescription interpolates {ACARA}, {TANGGAL}, {LOKASI}, {PERAN} and cleans empty gaps", () => {
  const filled = resolveCertificateDescription(
    "In recognition of participation in {ACARA} held on {TANGGAL} at {LOKASI} as {PERAN}.",
    {
      activity_title: "Seminar AI 2026",
      activity_date_label: "11 Desember 2026",
      location: "",
      role_title: "Narasumber",
    }
  );
  assert.equal(
    filled,
    "In recognition of participation in Seminar AI 2026 held on 11 Desember 2026 at as Narasumber."
  );

  const full = resolveCertificateDescription(
    "Atas kontribusi pada {KEGIATAN} ({TANGGAL}, {LOKASI}).",
    {
      activity_title: "Open Volunteer HUT Tazkia",
      activity_date_label: "11 Desember 2026",
      location: "Kampus Tazkia",
    }
  );
  assert.equal(
    full,
    "Atas kontribusi pada Open Volunteer HUT Tazkia (11 Desember 2026, Kampus Tazkia)."
  );
});

test("clampCertificateLayoutConfig validates draggable positions, scale bounds, and custom text labels", () => {
  const cfg = clampCertificateLayoutConfig({
    institutionLabel: "BEM\x00 STMIK",
    numberLabelPrefix: "No:",
    recipientIntroText: "PROUDLY PRESENTED TO",
    roleIntroText: "",
    showActivityTitle: false,
    positions: {
      recipient: { x: 9999, y: -50, scale: 3 },
      role: { scale: 0.4 },
      qr: { x: 1800, y: 1400, scale: 0.8 },
      // @ts-expect-error testing runtime filtering of invalid block id
      unknown_block: { x: 500, y: 500 },
    },
  });

  assert.equal(cfg.institutionLabel, "BEM STMIK");
  assert.equal(cfg.numberLabelPrefix, "No:");
  assert.equal(cfg.recipientIntroText, "PROUDLY PRESENTED TO");
  assert.equal(cfg.roleIntroText, "");
  assert.equal(cfg.showActivityTitle, false);
  assert.deepEqual(cfg.positions, {
    recipient: { x: 2400, y: 60, scale: 2.5 },
    role: { scale: 0.4 },
    qr: { x: 1800, y: 1400, scale: 0.8 },
  });

  const teamCfg = clampCertificateLayoutConfig({
    treatFirstLineAsTeam: true,
    teamHeaderScale: 4,
    positions: { recipient: { scale: 2.2 } },
  });
  assert.equal(teamCfg.treatFirstLineAsTeam, true);
  assert.equal(teamCfg.teamHeaderScale, 1.8);
  assert.equal(teamCfg.positions?.recipient?.scale, 2.2);
});

test("clampCertificateLayoutConfig validates fontFamily, recipientItalic default, certificateLanguage, showActivityMeta, and width bounds", () => {
  const defaulted = clampCertificateLayoutConfig({});
  assert.equal(defaulted.recipientItalic, false);
  assert.equal(defaulted.showActivityMeta, true);

  const custom = clampCertificateLayoutConfig({
    fontFamily: "geometric-sans",
    recipientItalic: false,
    certificateLanguage: "en",
    showActivityMeta: false,
    positions: {
      activity: { x: 1580, y: 1000, width: 980 },
      header: { width: 100 },
    },
  });
  assert.equal(custom.fontFamily, "geometric-sans");
  assert.equal(custom.recipientItalic, false);
  assert.equal(custom.certificateLanguage, "en");
  assert.equal(custom.showActivityMeta, false);
  assert.deepEqual(custom.positions, {
    activity: { x: 1580, y: 1000, width: 980 },
    header: { width: 220 },
  });

  const invalid = clampCertificateLayoutConfig({
    fontFamily: "comic-sans" as never,
    certificateLanguage: "jp" as never,
  });
  assert.equal(invalid.fontFamily, undefined);
  assert.equal(invalid.certificateLanguage, undefined);
});

test("stripWhitePaperFromRgbaPixels removes white paper background while preserving ink and transparent PNGs", () => {
  const width = 6;
  const height = 6;
  const opaqueBuf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    opaqueBuf[i * 4] = 252;
    opaqueBuf[i * 4 + 1] = 250;
    opaqueBuf[i * 4 + 2] = 248;
    opaqueBuf[i * 4 + 3] = 255;
  }
  // Center black ink pixel & blue ink pixel
  const blackIdx = (2 * width + 2) * 4;
  opaqueBuf[blackIdx] = 18;
  opaqueBuf[blackIdx + 1] = 18;
  opaqueBuf[blackIdx + 2] = 22;
  opaqueBuf[blackIdx + 3] = 255;

  const blueIdx = (3 * width + 3) * 4;
  opaqueBuf[blueIdx] = 24;
  opaqueBuf[blueIdx + 1] = 78;
  opaqueBuf[blueIdx + 2] = 185;
  opaqueBuf[blueIdx + 3] = 255;

  const changed = stripWhitePaperFromRgbaPixels(opaqueBuf, width, height);
  assert.equal(changed, true);
  assert.equal(opaqueBuf[3], 0); // border paper became transparent
  assert.equal(opaqueBuf[blackIdx + 3], 255); // black signature stroke preserved
  assert.equal(opaqueBuf[blueIdx + 3], 255); // blue ink stroke preserved

  // Already transparent border PNG should not be altered
  const transparentPng = new Uint8ClampedArray(width * height * 4);
  transparentPng[blackIdx] = 30;
  transparentPng[blackIdx + 1] = 30;
  transparentPng[blackIdx + 2] = 30;
  transparentPng[blackIdx + 3] = 180;
  const unchanged = stripWhitePaperFromRgbaPixels(transparentPng, width, height);
  assert.equal(unchanged, false);
  assert.equal(transparentPng[blackIdx + 3], 180);
});

test("stepCertificateZoom steps safely within bounds", () => {
  const steps = [1, 1.25, 1.5, 2];
  assert.equal(stepCertificateZoom(1, steps, -1), 1);
  assert.equal(stepCertificateZoom(1, steps, 1), 1.25);
  assert.equal(stepCertificateZoom(1.5, steps, 1), 2);
  assert.equal(stepCertificateZoom(2, steps, 1), 2);
  assert.equal(stepCertificateZoom(1.5, steps, -1), 1.25);
});

test("extractApplicantDetailForCertificate extracts team members from repeater, skips internal slot keys, and preserves lomba item role", () => {
  const detail = extractApplicantDetailForCertificate(
    {
      id: "app-tim-1",
      agenda_id: "ag-lomba",
      item_id: "item-futsal",
      item_name: "Futsal Putra",
      applicant_email: "andi@student.tazkia.ac.id",
      status: "accepted",
      responses: {
        __slot_angkatan: "2024",
        __slot_jurusan: "Teknik Informatika (TI)",
        f_tim: "Tazkia FC",
        f_ketua: "Andi Pratama",
        f_anggota: JSON.stringify([
          { nama: "Andi Pratama", nim: "24101001" },
          { nama: "Budi Santoso", nim: "24101002", email: "budi@student.tazkia.ac.id" },
          { nama: "Citra Wijaya", nim: "24101003" },
        ]),
      },
      created_at: "2026-12-16T04:00:00Z",
    },
    [
      { id: "f_tim", type: "text", label: "Nama Tim", required: true },
      { id: "f_ketua", type: "text", label: "Nama Ketua", required: true },
      {
        id: "f_anggota",
        type: "repeater",
        label: "Daftar Anggota Tim",
        required: true,
        sub_fields: [
          { key: "nama", label: "Nama Lengkap", type: "text", required: true },
          { key: "nim", label: "NIM", type: "text", required: true },
          { key: "email", label: "Email", type: "text", required: false },
        ],
      },
    ],
    [],
    "lomba"
  );

  assert.equal(detail.recipient_name, "Andi Pratama");
  assert.equal(detail.role_title, "Peserta — Futsal Putra");
  assert.equal(detail.team_name, "Tazkia FC");
  assert.equal(detail.applicant_email, "andi@student.tazkia.ac.id");
  assert.deepEqual(detail.team_members, [
    { name: "Andi Pratama", email: null },
    { name: "Budi Santoso", email: "budi@student.tazkia.ac.id" },
    { name: "Citra Wijaya", email: null },
  ]);
});

test("parseCertificateCsvImport parses optional email column and warns on invalid email", () => {
  const csv =
    "nama;peran;nomor;keterangan;email\r\n" +
    "Rina Putri;Juara 1 — UI/UX;;;Rina@student.tazkia.ac.id\r\n" +
    "Doni Kusuma;Juara 2 — UI/UX;;;bukan-email";

  const parsed = parseCertificateCsvImport(csv, "Peserta");
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].recipient_email, "rina@student.tazkia.ac.id");
  assert.equal(parsed.rows[1].recipient_email, null);
  assert.equal(parsed.errors.length, 1);
});

test("sanitizeCertificateMultilineText preserves line breaks for team member lists while stripping unsafe control chars", () => {
  const clean = sanitizeCertificateMultilineText(
    "  Tim sorak HIHU\x00\r\n\r\n  Abrar Danendra  \t\nMaulana Septian\x07  ",
    320
  );
  assert.equal(clean, "Tim sorak HIHU\nAbrar Danendra\nMaulana Septian");

  const capped = sanitizeCertificateMultilineText("A\nB\nC\nD\nE\nF\nG", 320, 6);
  assert.equal(capped, "A\nB\nC\nD\nE\nF");

  // Tim besar (Nama Tim + 11 pemain = 12 baris) tersimpan utuh sampai 16 baris & 800 karakter
  const largeTeamInput = [
    "Tim Futsal Tazkia",
    "Pemain Satu",
    "Pemain Dua",
    "Pemain Tiga",
    "Pemain Empat",
    "Pemain Lima",
    "Pemain Enam",
    "Pemain Tujuh",
    "Pemain Delapan",
    "Pemain Sembilan",
    "Pemain Sepuluh",
    "Pemain Sebelas",
  ].join("\n");
  const largeClean = sanitizeCertificateMultilineText(largeTeamInput, 800);
  assert.equal(largeClean.split("\n").length, 12);
  assert.equal(largeClean, largeTeamInput);
});

test("formatRecipientInlineSummary collapses multi-line team names neatly and supports CSV >320 chars", () => {
  assert.equal(formatRecipientInlineSummary("Budi Santoso"), "Budi Santoso");
  assert.equal(
    formatRecipientInlineSummary("Abrar Danendra\nMaulana Septian", { maxNames: 2 }),
    "Abrar Danendra, Maulana Septian"
  );
  assert.equal(
    formatRecipientInlineSummary("Tim Futsal\nPemain 1\nPemain 2\nPemain 3", { maxNames: 1 }),
    "Tim Futsal (+3 lainnya)"
  );

  const descWithTeam = resolveCertificateDescription(
    "Kepada {PENERIMA} sebagai {PERAN}.",
    {
      recipient_name: "Abrar Danendra\nMaulana Septian",
      role_title: "Juara 1",
    }
  );
  assert.equal(descWithTeam, "Kepada Abrar Danendra, Maulana Septian sebagai Juara 1.");

  const longSingleRowCsv =
    "nama;peran\n" +
    `${"Nama Anggota Tim Panjang Sekali ".repeat(14).trim()};Juara 1`;
  const parsedLong = parseCertificateCsvImport(longSingleRowCsv, "Peserta");
  assert.equal(parsedLong.rows.length, 1);
  assert.ok(parsedLong.rows[0].recipient_name.length > 320);
});

test("clampCertificateLayoutConfig preserves separated intro block and split multi-name slots", () => {
  assert.equal(getRecipientSlotBlockId(0), "recipient");
  assert.equal(getRecipientSlotBlockId(1), "recipient_1");
  assert.equal(getRecipientSlotBlockId(99), "recipient_15");
  assert.equal(isRecipientSlotBlockId("recipient"), true);
  assert.equal(isRecipientSlotBlockId("recipient_4"), true);
  assert.equal(isRecipientSlotBlockId("intro"), false);

  const clamped = clampCertificateLayoutConfig({
    positions: {
      intro: { x: 1240, y: 500, scale: 0.9, width: 900 },
      recipient: { x: 880, y: 610, scale: 0.8, width: 620 },
      recipient_1: { x: 1600, y: 610, scale: 0.8, width: 200 },
    },
  });

  assert.deepEqual(clamped.positions?.intro, { x: 1240, y: 500, scale: 0.9, width: 900 });
  assert.deepEqual(clamped.positions?.recipient, { x: 880, y: 610, scale: 0.8, width: 620 });
  // Width di bawah minimum 220px ter-clamp aman ke 220px
  assert.deepEqual(clamped.positions?.recipient_1, { x: 1600, y: 610, scale: 0.8, width: 220 });
});

test("certificateRecordToRenderData keeps draft status intact", () => {
  const draftRender = certificateRecordToRenderData({
    id: "cert-draft-1",
    certificate_code: "TZK-2026-DRAFT12345",
    certificate_number: "001/SERT/BEM-TAZKIA/XII/2026",
    template_id: "tpl-1",
    agenda_id: null,
    application_id: null,
    user_id: null,
    recipient_name: "Abrar Danendra\nMaulana Septian",
    role_title: "Juara 1",
    activity_title: "Badmin Dies Natalis 3",
    activity_date_label: "16 Desember 2026",
    description_override: null,
    issued_at: "2026-12-17T09:00:00Z",
    issued_date_label: "17 Desember 2026",
    custom_file_url: null,
    render_snapshot: {},
    status: "draft",
    revoked_reason: null,
    revoked_at: null,
    digital_seal: null,
    created_at: "2026-12-17T09:00:00Z",
    updated_at: "2026-12-17T09:00:00Z",
  });

  assert.equal(draftRender.status, "draft");
  assert.equal(draftRender.recipient_name, "Abrar Danendra\nMaulana Septian");
});

test("normalizeCertificateRecipientEmail validates and normalizes optional emails", () => {
  assert.deepEqual(normalizeCertificateRecipientEmail(null), { ok: true, email: null });
  assert.deepEqual(normalizeCertificateRecipientEmail("   "), { ok: true, email: null });
  assert.deepEqual(
    normalizeCertificateRecipientEmail("  Ahmad.Fauzan@Student.STMIK.Tazkia.ac.id "),
    { ok: true, email: "ahmad.fauzan@student.stmik.tazkia.ac.id" }
  );
  const invalid = normalizeCertificateRecipientEmail("bukan-email-valid");
  assert.equal(invalid.ok, false);
});

test("getCertificateUserLinkState & computeCertificateAccountStats separate user link from validity", () => {
  const certs = [
    // Issued & visible on user dashboard
    { status: "issued" as const, user_id: "u1", recipient_email: "a@student.tazkia.ac.id" },
    // Issued, revoked from user ONLY -> stays valid on QR, removed from user dashboard
    { status: "issued" as const, user_id: null, recipient_email: null },
    // Revoked on QR, STILL linked to user dashboard
    { status: "revoked" as const, user_id: "u2", recipient_email: "b@student.tazkia.ac.id" },
    // Draft with user pre-linked
    { status: "draft" as const, user_id: "u3", recipient_email: "c@student.tazkia.ac.id" },
    // Issued waiting for recipient's first login (no user_id yet, email saved)
    { status: "issued" as const, user_id: null, recipient_email: "baru@student.tazkia.ac.id" },
  ];

  assert.equal(getCertificateUserLinkState(certs[0]), "active_user");
  assert.equal(getCertificateUserLinkState(certs[1]), "unlinked");
  assert.equal(getCertificateUserLinkState(certs[2]), "revoked_user");
  assert.equal(getCertificateUserLinkState(certs[3]), "draft_linked");
  assert.equal(getCertificateUserLinkState(certs[4]), "pending_email");

  assert.deepEqual(computeCertificateAccountStats(certs), {
    totalDraft: 1,
    totalIssued: 3,
    totalRevoked: 1,
    linkedToAccountCount: 2, // u1 (issued) + u2 (revoked, masih di user)
    linkedDraftCount: 1,
    pendingEmailCount: 1,
  });
});

test("findCertificateNumberConflict & sortCertificatesForNumberSwap prioritize same template and numeric order", () => {
  const list = [
    { id: "c-other", template_id: "tpl-2", certificate_number: "001/SERT/BEM-TAZKIA/XII/2026" },
    { id: "c-10", template_id: "tpl-1", certificate_number: "010/SERT/BEM-TAZKIA/XII/2026" },
    { id: "c-1", template_id: "tpl-1", certificate_number: "001/SERT/BEM-TAZKIA/XII/2026" },
    { id: "c-2", template_id: "tpl-1", certificate_number: "002/SERT/BEM-TAZKIA/XII/2026" },
  ];

  // Harus memprioritaskan c-1 dari tpl-1 dibanding c-other dari tpl-2, dan mengabaikan dirinya sendiri
  const hit = findCertificateNumberConflict(
    list,
    "c-2",
    " 001/sert/bem-tazkia/xii/2026 ",
    "tpl-1"
  );
  assert.equal(hit?.id, "c-1");
  assert.equal(findCertificateNumberConflict(list, "c-1", "001/SERT/BEM-TAZKIA/XII/2026", "tpl-1")?.id, "c-other");
  assert.equal(findCertificateNumberConflict(list, "c-2", "999/SERT/BEM-TAZKIA/XII/2026", "tpl-1"), null);

  const ordered = sortCertificatesForNumberSwap(list, { id: "c-2", template_id: "tpl-1" });
  assert.deepEqual(
    ordered.map((c) => c.id),
    ["c-1", "c-10", "c-other"]
  );
});

test("splitRecipientTeamLines separates small team header from large member names only when multiline", () => {
  // Nama tim tunggal (1 baris) tetap dianggap nama utama penuh
  const singleTeam = splitRecipientTeamLines("Tim Futsal Tazkia");
  assert.equal(singleTeam.teamHeaderLine, null);
  assert.deepEqual(singleTeam.memberLines, ["Tim Futsal Tazkia"]);

  // Tim + daftar anggota otomatis mendeteksi awalan Tim/Team/Regu/Klub/Squad
  const teamWithMembers = splitRecipientTeamLines("Tim Kaciw\nNabhan Alwi\nAbdurrahman");
  assert.equal(teamWithMembers.teamHeaderLine, "Tim Kaciw");
  assert.deepEqual(teamWithMembers.memberLines, ["Nabhan Alwi", "Abdurrahman"]);

  // 7 anggota tanpa nama tim tidak salah memotong baris pertama menjadi header tim
  const sevenMembers = splitRecipientTeamLines(
    "Bagus Ali\nRidwan\nNazril\nMaula\nJusan\nRidho\nWisnu"
  );
  assert.equal(sevenMembers.teamHeaderLine, null);
  assert.equal(sevenMembers.memberLines.length, 7);

  // Flag treatFirstLineAsTeam mendukung nama tim bebas tanpa awalan "Tim "
  const customPrefixTeam = splitRecipientTeamLines("Garuda FC\nBagus Ali\nRidwan", {
    treatFirstLineAsTeam: true,
  });
  assert.equal(customPrefixTeam.teamHeaderLine, "Garuda FC");
  assert.deepEqual(customPrefixTeam.memberLines, ["Bagus Ali", "Ridwan"]);

  assert.equal(formatCertificateTeamName("Kaciw"), "Tim Kaciw");
  assert.equal(formatCertificateTeamName("Tim Kaciw"), "Tim Kaciw");
  assert.equal(formatCertificateTeamName("Squad Alpha"), "Squad Alpha");
});

test("parseScannedCertificateQrPayload safely extracts code, seal sig, and signer while rejecting untrusted URLs", () => {
  assert.deepEqual(parseScannedCertificateQrPayload(" tzk-2026-54mf3unb8n "), {
    code: "TZK-2026-54MF3UNB8N",
    sig: null,
    signer: null,
    targetPath: "/sertifikat/TZK-2026-54MF3UNB8N",
  });

  assert.deepEqual(
    parseScannedCertificateQrPayload(
      "https://bem.example.com/en/sertifikat/TZK-2026-54MF3UNB8N?sig=a1b2c3d4e5f6&signer=2"
    ),
    {
      code: "TZK-2026-54MF3UNB8N",
      sig: "A1B2C3D4E5F6",
      signer: "2",
      targetPath: "/sertifikat/TZK-2026-54MF3UNB8N?sig=A1B2C3D4E5F6&signer=2",
    }
  );

  // Accepts hyphenated HMAC seal parameters and preserves signer index
  assert.deepEqual(
    parseScannedCertificateQrPayload(
      "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-54MF3UNB8N?sig=5072-E165-AE5C-1C97&signer=1"
    ),
    {
      code: "TZK-2026-54MF3UNB8N",
      sig: "5072E165AE5C1C97",
      signer: "1",
      targetPath: "/sertifikat/TZK-2026-54MF3UNB8N?sig=5072E165AE5C1C97&signer=1",
    }
  );

  assert.equal(
    compactCertificateQrUrl(
      "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-54MF3UNB8N?sig=5072-E165-AE5C-1C97",
      0
    ),
    "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-54MF3UNB8N?sig=5072E165AE5C1C97&signer=1"
  );

  // Reject arbitrary external URLs / XSS payloads / non-matching routes
  assert.equal(parseScannedCertificateQrPayload("https://evil.example.com/login"), null);
  assert.equal(parseScannedCertificateQrPayload("javascript:alert(1)"), null);
  assert.equal(parseScannedCertificateQrPayload(""), null);
});

test("decodeQrWithEnhancements recovers slightly blurred printed 88px TTE QR codes", () => {
  const targetUrl =
    "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-54MF3UNB8N?sig=5072-E165-AE5C-1C97&signer=1";
  const qr = QRCode.create(targetUrl, { errorCorrectionLevel: "M" });
  const modules = qr.modules.size;
  const box = 88;
  const pad = 8;
  const cell = (box - pad * 2) / modules;
  const size = 140;
  const offset = 26;
  const sharp = new Uint8ClampedArray(size * size * 4).fill(255);

  for (let r = 0; r < modules; r++) {
    for (let c = 0; c < modules; c++) {
      if (qr.modules.get(r, c)) {
        const x0 = Math.floor(offset + pad + c * cell);
        const y0 = Math.floor(offset + pad + r * cell);
        const cw = Math.ceil(cell);
        for (let yy = y0; yy < y0 + cw; yy++) {
          for (let xx = x0; xx < x0 + cw; xx++) {
            const idx = (yy * size + xx) * 4;
            sharp[idx] = 15;
            sharp[idx + 1] = 23;
            sharp[idx + 2] = 42;
          }
        }
      }
    }
  }

  // Apply gentle 3x3 ink-bleed blur like a smartphone photo of printed A4 paper
  const blurred = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      let weight = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = Math.min(size - 1, Math.max(0, y + dy));
          const xx = Math.min(size - 1, Math.max(0, x + dx));
          const k = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          sum += sharp[(yy * size + xx) * 4] * k;
          weight += k;
        }
      }
      const v = Math.round(sum / weight);
      const outIdx = (y * size + x) * 4;
      blurred[outIdx] = v;
      blurred[outIdx + 1] = v;
      blurred[outIdx + 2] = v;
    }
  }

  assert.equal(
    decodeQrWithEnhancements(blurred, size, size, { allowSharpenFallback: false }),
    null
  );
  assert.equal(
    decodeQrWithEnhancements(blurred, size, size, { allowSharpenFallback: true }),
    targetUrl
  );
});

test("buildLinkedInAddCertificationUrl and share helpers generate accurate LinkedIn & WhatsApp payloads", () => {
  const linkedInUrl = buildLinkedInAddCertificationUrl({
    activityTitle: "Open Volunteer PJ Lomba",
    roleTitle: "Panitia",
    certificateCode: "tzk-2026-54mf3unb8n",
    issuedAt: "2026-12-11T10:00:00Z",
    verifyUrl: "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-54MF3UNB8N?sig=ABCDEF12",
  });
  const parsed = new URL(linkedInUrl);
  assert.equal(parsed.origin + parsed.pathname, "https://www.linkedin.com/profile/add");
  assert.equal(parsed.searchParams.get("startTask"), "CERTIFICATION_NAME");
  assert.equal(parsed.searchParams.get("name"), "Panitia — Open Volunteer PJ Lomba");
  assert.equal(parsed.searchParams.get("organizationName"), "BEM STMIK Tazkia");
  assert.equal(parsed.searchParams.get("issueYear"), "2026");
  assert.equal(parsed.searchParams.get("issueMonth"), "12");
  assert.equal(parsed.searchParams.get("certId"), "TZK-2026-54MF3UNB8N");
  assert.equal(
    parsed.searchParams.get("certUrl"),
    "https://bem.stmik.tazkia.ac.id/sertifikat/TZK-2026-54MF3UNB8N?sig=ABCDEF12"
  );

  const shareId = buildCertificateShareMessage({
    locale: "id",
    mode: "owner",
    recipientName: "Muhammad Hafidz Alaziz",
    roleTitle: "Panitia",
    activityTitle: "📢 Open Volunteer PJ Lomba",
    certificateCode: "TZK-2026-54MF3UNB8N",
    certificateNumber: "001/SERT/BEM-TAZKIA/XII/2026",
    verifyUrl: "https://bem.stmik.tazkia.ac.id/id/sertifikat/TZK-2026-54MF3UNB8N",
  });
  assert.doesNotMatch(shareId.fullMessage, /📢|\uFFFD/);
  assert.match(shareId.fullMessage, /Open Volunteer PJ Lomba/);
  assert.match(shareId.fullMessage, /Panitia/);
  assert.match(shareId.fullMessage, /001\/SERT\/BEM-TAZKIA\/XII\/2026/);
  assert.match(shareId.fullMessage, /https:\/\/bem\.stmik\.tazkia\.ac\.id\/id\/sertifikat\/TZK-2026-54MF3UNB8N$/);

  const waHref = buildWhatsAppShareUrl(shareId.fullMessage);
  assert.ok(waHref.startsWith("https://wa.me/?text="));
});
