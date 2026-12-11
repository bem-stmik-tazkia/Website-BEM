export interface DetectedImageFormat {
  ext: "jpg" | "png" | "webp" | "gif";
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
}

/**
 * Deteksi format raster gambar murni dari magic bytes biner (JPEG/PNG/WebP/GIF).
 * Mengembalikan null bila berkas bukan gambar raster asli (mencegah SVG XSS, polyglot, webshell).
 */
export function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }

  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: "png", mime: "image/png" };
  }

  // WebP: RIFF .... WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { ext: "webp", mime: "image/webp" };
  }

  // GIF: GIF87a or GIF89a
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
    return { ext: "gif", mime: "image/gif" };
  }

  return null;
}

/**
 * Validasi Magic Bytes biner gambar.
 * Memastikan file yang diunggah benar-benar file raster gambar murni (JPEG/PNG/WebP/GIF)
 * dan menolak executable, script berbahaya, SVG XSS, atau berkas polyglot.
 */
export function isValidImageSignature(buffer: Buffer): boolean {
  return detectImageFormat(buffer) !== null;
}

/**
 * Validasi Magic Bytes biner PDF (%PDF-).
 */
export function isValidPdfSignature(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  return (
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d    // -
  );
}

/**
 * Validasi PDF aman: memastikan header %PDF- valid dan bebas dari action/skrip aktif
 * berbahaya (/JavaScript, /JS, /Launch, /OpenAction, /AA, /GoToR, /ImportData, /RichMedia, /SubmitForm, /AcroForm, /XFA, /EmbeddedFiles),
 * termasuk varian hex-escaped nama PDF seperti `/J#61vaScript`.
 */
export function isSafePdfBuffer(buffer: Buffer): boolean {
  if (!isValidPdfSignature(buffer)) return false;
  const dangerousMarkers = [
    "/JavaScript",
    "/JS",
    "/Launch",
    "/OpenAction",
    "/AA",
    "/GoToR",
    "/ImportData",
    "/RichMedia",
    "/SubmitForm",
    "/AcroForm",
    "/XFA",
    "/EmbeddedFiles",
  ];
  for (const marker of dangerousMarkers) {
    if (buffer.includes(Buffer.from(marker, "ascii"))) {
      return false;
    }
  }

  // Dekode PDF name hex escapes (#XX) untuk mendeteksi teknik obfuskasi seperti /J#61vaScript
  const rawAscii = buffer.toString("latin1");
  const normalizedNames = rawAscii.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  );
  const lowerNormalized = normalizedNames.toLowerCase();
  for (const marker of dangerousMarkers) {
    const token = marker.toLowerCase();
    const pattern = new RegExp(`${token}(?![a-z0-9_])`, "i");
    if (pattern.test(lowerNormalized)) {
      return false;
    }
  }

  return true;
}
