"use client";

import QRCode from "qrcode";
import type {
  CertificateDesignPreset,
  CertificateDraggableBlockId,
  CertificateFontFamily,
  CertificateRenderData,
} from "@/types/certificate";
import { buildA4LandscapePdfFromJpeg, dataUrlToUint8Array } from "./certificate-pdf";
import {
  compactCertificateQrUrl,
  formatRecipientInlineSummary,
  getRecipientSlotBlockId,
  resolveCertificateDescription,
  sanitizeCertificateFilename,
  splitRecipientTeamLines,
  stripWhitePaperFromRgbaPixels,
  toSameOriginStorageUrl,
} from "./certificate-utils";

export const CERTIFICATE_CANVAS_WIDTH = 2480;
export const CERTIFICATE_CANVAS_HEIGHT = 1754;

export interface CertificateCanvasBlockBox {
  id: CertificateDraggableBlockId;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rawWidth: number;
  anchorX: number;
  anchorY: number;
  scale: number;
}

const GOOGLE_CERT_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,700;1,700&family=Plus+Jakarta+Sans:ital,wght@0,400;0,600;0,700;1,700&family=Merriweather:ital,wght@0,400;0,700;1,700&family=Montserrat:ital,wght@0,400;0,600;0,700;1,700&family=Great+Vibes&display=swap";

let fontLoadPromise: Promise<void> | null = null;

async function ensureCertificateFontsLoaded(fontFamily?: CertificateFontFamily): Promise<void> {
  if (typeof document === "undefined") return;

  if (!document.getElementById("bem-cert-fonts")) {
    const link = document.createElement("link");
    link.id = "bem-cert-fonts";
    link.rel = "stylesheet";
    link.href = GOOGLE_CERT_FONTS_HREF;
    document.head.appendChild(link);
  }

  if (!fontLoadPromise && "fonts" in document) {
    fontLoadPromise = Promise.race([
      Promise.allSettled([
        document.fonts.load("700 48px 'Playfair Display'"),
        document.fonts.load("400 24px 'Plus Jakarta Sans'"),
        document.fonts.load("700 48px 'Plus Jakarta Sans'"),
        document.fonts.load("700 48px 'Merriweather'"),
        document.fonts.load("700 48px 'Montserrat'"),
        document.fonts.load("400 72px 'Great Vibes'"),
      ]).then(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 900)),
    ]);
  }

  if (fontLoadPromise) {
    await fontLoadPromise;
  }

  if ("fonts" in document && fontFamily) {
    const faceCheck =
      fontFamily === "calligraphy-name"
        ? "400 64px 'Great Vibes'"
        : fontFamily === "geometric-sans"
          ? "700 36px 'Montserrat'"
          : fontFamily === "editorial-serif"
            ? "700 36px 'Merriweather'"
            : fontFamily === "modern-sans"
              ? "700 36px 'Plus Jakarta Sans'"
              : "700 36px 'Playfair Display'";
    await Promise.race([
      document.fonts.load(faceCheck).then(() => undefined).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 400)),
    ]);
  }
}

function resolveCertificateFonts(
  fontFamily: CertificateFontFamily | undefined,
  preset: CertificateDesignPreset,
  recipientItalic: boolean
) {
  const effective: CertificateFontFamily =
    fontFamily || (preset === "modern-royal" ? "modern-sans" : "classic-serif");
  const italicPrefix = recipientItalic ? "bold italic" : "bold";

  switch (effective) {
    case "modern-sans":
      return {
        heading: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        name: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        body: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        intro: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        nameWeight: italicPrefix,
        isCalligraphy: false,
      };
    case "editorial-serif":
      return {
        heading: "'Merriweather', Georgia, 'Times New Roman', serif",
        name: "'Merriweather', Georgia, 'Times New Roman', serif",
        body: "'Merriweather', Georgia, 'Times New Roman', serif",
        intro: "'Merriweather', Georgia, 'Times New Roman', serif",
        nameWeight: italicPrefix,
        isCalligraphy: false,
      };
    case "geometric-sans":
      return {
        heading: "'Montserrat', 'Segoe UI', Arial, sans-serif",
        name: "'Montserrat', 'Segoe UI', Arial, sans-serif",
        body: "'Montserrat', 'Segoe UI', Arial, sans-serif",
        intro: "'Montserrat', 'Segoe UI', Arial, sans-serif",
        nameWeight: italicPrefix,
        isCalligraphy: false,
      };
    case "calligraphy-name":
      return {
        heading: "'Montserrat', 'Segoe UI', Arial, sans-serif",
        name: "'Great Vibes', 'Brush Script MT', Georgia, cursive",
        body: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        intro: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        nameWeight: "400",
        isCalligraphy: true,
      };
    case "classic-serif":
    default:
      return {
        heading: "'Playfair Display', Georgia, 'Times New Roman', serif",
        name: "'Playfair Display', Georgia, 'Times New Roman', serif",
        body: "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif",
        intro: "Georgia, 'Times New Roman', serif",
        nameWeight: italicPrefix,
        isCalligraphy: false,
      };
  }
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();
const transparentSignatureCache = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

function getTransparentSignatureSource(
  img: HTMLImageElement
): HTMLImageElement | HTMLCanvasElement {
  const cached = transparentSignatureCache.get(img);
  if (cached) return cached;

  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH || typeof document === "undefined") {
    return img;
  }

  // Cap processing dimensions so massive camera photos stay snappy in live preview
  const maxDim = 960;
  const ratio = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * ratio));
  const targetH = Math.max(1, Math.round(naturalH * ratio));

  try {
    const offscreen = document.createElement("canvas");
    offscreen.width = targetW;
    offscreen.height = targetH;
    const octx = offscreen.getContext("2d", { willReadFrequently: true });
    if (!octx) return img;

    octx.drawImage(img, 0, 0, targetW, targetH);
    const imageData = octx.getImageData(0, 0, targetW, targetH);
    const stripped = stripWhitePaperFromRgbaPixels(imageData.data, targetW, targetH);
    if (stripped) {
      octx.putImageData(imageData, 0, 0);
      transparentSignatureCache.set(img, offscreen);
      return offscreen;
    }
  } catch {
    // Fall back cleanly if canvas pixel read is blocked by cross-origin headers
  }

  return img;
}

function drawSignedImageSecurityOverlay(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  drawY: number,
  drawW: number,
  drawH: number,
  data: CertificateRenderData,
  accentColor: string,
  imageStampPrefix: string,
  sigAnchorY: number
) {
  const sealShort = data.digital_seal ? data.digital_seal.slice(0, 9) : "";
  const boxW = Math.max(180, drawW + 18);
  const boxH = Math.max(76, drawH + 8);
  const boxX = centerX - boxW / 2;
  const boxY = drawY + drawH / 2 - boxH / 2;

  // 1. Diagonal micro-watermark across signature strokes to deter clean rectangular cropping
  ctx.save();
  ctx.beginPath();
  ctx.rect(boxX, boxY, boxW, boxH);
  ctx.clip();
  ctx.translate(centerX, drawY + drawH / 2);
  ctx.rotate(-0.22);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(30, 41, 59, 0.16)";
  ctx.font = "bold 10px monospace";
  ctx.fillText(`BEM STMIK TAZKIA • ${data.certificate_code}`, 0, -13);
  ctx.fillText(
    sealShort ? `HMAC SEAL ${sealShort} • ${data.certificate_code}` : data.certificate_number,
    0,
    13
  );
  ctx.restore();

  // 2. Interlocking circular electronic stamp overlapping lower-right ink area
  ctx.save();
  const stampX = centerX + Math.min(84, boxW * 0.34);
  const stampY = drawY + drawH - 18;
  ctx.translate(stampX, stampY);
  ctx.globalAlpha = 0.42;
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([3, 2]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, 19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = accentColor;
  ctx.font = "bold 8px sans-serif";
  ctx.fillText(imageStampPrefix, 0, -5);
  ctx.font = "bold 7px monospace";
  ctx.fillText(sealShort ? sealShort.slice(0, 7) : data.certificate_code.slice(-6), 0, 5);
  ctx.restore();

  // 3. Verification micro-caption right above the signature underline
  ctx.save();
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(15, 23, 42, 0.58)";
  ctx.font = "bold 11px monospace";
  const sealSuffix = sealShort ? ` • ${sealShort}` : "";
  ctx.fillText(`${imageStampPrefix} • ${data.certificate_code}${sealSuffix}`, centerX, sigAnchorY + 10);
  ctx.restore();
}

function loadCanvasImage(rawUrl: string | null | undefined): Promise<HTMLImageElement | null> {
  const src = toSameOriginStorageUrl(rawUrl);
  if (!src) return Promise.resolve(null);

  const cached = imageCache.get(src);
  if (cached) return cached;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => {
      imageCache.delete(src);
      resolve(null);
    };
    img.src = src;
  });

  imageCache.set(src, promise);
  return promise;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3
): string[] {
  const paragraphs = text
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return [];

  const lines: string[] = [];
  let truncated = false;

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          if (lines.length >= maxLines) {
            truncated = true;
            break;
          }
        }
        current = word;
      }
    }
    if (truncated) break;
    if (current) {
      lines.push(current);
      if (lines.length >= maxLines) {
        if (para !== paragraphs[paragraphs.length - 1]) truncated = true;
        break;
      }
    }
  }

  if (truncated && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 3 ? `${last.slice(0, -1)}…` : `${last}…`;
  }

  return lines;
}

function fitTextFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontBuilder: (size: number) => string,
  maxSize: number,
  minSize: number
): number {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = fontBuilder(size);
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 2;
  }
  return minSize;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createAdaptiveQrMatrix(payload: string) {
  const primary = QRCode.create(payload, { errorCorrectionLevel: "M" });
  if (primary.modules.size <= 41) {
    return primary;
  }
  // Keep printed module count <= 41 on longer URLs so ink modules remain wide enough to scan
  const compact = QRCode.create(payload, { errorCorrectionLevel: "L" });
  return compact.modules.size < primary.modules.size ? compact : primary;
}

function drawCrispQrMatrix(
  ctx: CanvasRenderingContext2D,
  payload: string,
  boxX: number,
  boxY: number,
  boxSize: number,
  minPadding: number
) {
  const qr = createAdaptiveQrMatrix(payload);
  const moduleCount = qr.modules.size;
  const usableArea = Math.max(moduleCount, boxSize - minPadding * 2);
  const cellPx = Math.max(1, Math.floor(usableArea / moduleCount));
  const totalDrawSize = cellPx * moduleCount;
  const offsetX = Math.floor(boxX + (boxSize - totalDrawSize) / 2);
  const offsetY = Math.floor(boxY + (boxSize - totalDrawSize) / 2);
  const quietMargin = Math.min(minPadding, cellPx * 4);

  // Pure white quiet zone prevents background textures or border strokes from merging with finder patterns
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(
    Math.max(boxX + 2, offsetX - quietMargin),
    Math.max(boxY + 2, offsetY - quietMargin),
    Math.min(boxSize - 4, totalDrawSize + quietMargin * 2),
    Math.min(boxSize - 4, totalDrawSize + quietMargin * 2)
  );

  ctx.fillStyle = "#000000";
  for (let r = 0; r < moduleCount; r++) {
    for (let c = 0; c < moduleCount; c++) {
      if (qr.modules.get(r, c)) {
        ctx.fillRect(offsetX + c * cellPx, offsetY + r * cellPx, cellPx, cellPx);
      }
    }
  }
}

function drawMiniSignerTteQr(
  ctx: CanvasRenderingContext2D,
  signerVerifyUrl: string,
  centerX: number,
  topY: number,
  boxSize: number,
  borderColor: string,
  labelColor: string,
  captionText: string,
  bodyFont: string
) {
  const x = Math.round(centerX - boxSize / 2);
  const y = Math.round(topY);
  ctx.save();
  drawRoundedRect(ctx, x, y, boxSize, boxSize, 12);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  try {
    drawCrispQrMatrix(ctx, signerVerifyUrl, x, y, boxSize, 12);
  } catch {
    ctx.fillStyle = "#0F172A";
    ctx.font = "bold 16px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("TTE", centerX, y + boxSize / 2);
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = labelColor;
  ctx.font = `bold 12px ${bodyFont}`;
  ctx.fillText(captionText, centerX, y + boxSize + 15);
  ctx.restore();
}

function drawQrCodeOnCanvas(
  ctx: CanvasRenderingContext2D,
  verifyUrl: string,
  codeText: string,
  x: number,
  y: number,
  cardSize: number,
  borderColor: string,
  codeColor: string,
  captionText: string
) {
  ctx.save();
  drawRoundedRect(ctx, x, y, cardSize, cardSize + 54, 18);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  try {
    drawCrispQrMatrix(
      ctx,
      compactCertificateQrUrl(verifyUrl),
      x,
      y,
      cardSize,
      16
    );
  } catch {
    ctx.fillStyle = "#0F172A";
    ctx.font = "bold 20px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("QR", x + cardSize / 2, y + cardSize / 2);
  }

  ctx.textAlign = "center";
  ctx.fillStyle = "#64748B";
  const captionSize = fitTextFontSize(
    ctx,
    captionText,
    cardSize - 24,
    (s) => `bold ${s}px sans-serif`,
    14,
    10
  );
  ctx.font = `bold ${captionSize}px sans-serif`;
  ctx.fillText(captionText, x + cardSize / 2, y + cardSize + 14, cardSize - 24);

  ctx.fillStyle = codeColor;
  const codeFontSize = fitTextFontSize(
    ctx,
    codeText,
    cardSize - 24,
    (s) => `bold ${s}px monospace`,
    17,
    11
  );
  ctx.font = `bold ${codeFontSize}px monospace`;
  ctx.fillText(codeText, x + cardSize / 2, y + cardSize + 40, cardSize - 24);
  ctx.restore();
}

function drawCornerOrnament(
  ctx: CanvasRenderingContext2D,
  cornerX: number,
  cornerY: number,
  dirX: number,
  dirY: number,
  primary: string,
  accent: string
) {
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(cornerX, cornerY + dirY * 115);
  ctx.lineTo(cornerX, cornerY);
  ctx.lineTo(cornerX + dirX * 115, cornerY);
  ctx.stroke();

  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.moveTo(cornerX + dirX * 18, cornerY + dirY * 18);
  ctx.lineTo(cornerX + dirX * 52, cornerY + dirY * 18);
  ctx.lineTo(cornerX + dirX * 18, cornerY + dirY * 52);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export async function renderCertificateToCanvas(
  data: CertificateRenderData,
  options?: {
    scale?: number;
    targetCanvas?: HTMLCanvasElement | null;
    verificationWatermark?: string;
    onLayoutBoxes?: (boxes: CertificateCanvasBlockBox[]) => void;
  }
): Promise<HTMLCanvasElement> {
  const scale = options?.scale ?? 1;
  const width = Math.round(CERTIFICATE_CANVAS_WIDTH * scale);
  const height = Math.round(CERTIFICATE_CANVAS_HEIGHT * scale);

  const canvas = options?.targetCanvas || document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Browser canvas 2D tidak tersedia.");
  }

  const preset = data.design_preset || "classic-navy";
  const cfg = data.layout_config || {};
  const showLogo = cfg.showLogo !== false;
  const showBorder = cfg.showBorder !== false;
  const showQr = cfg.showQr !== false;
  const showHeader = cfg.showHeader !== false;
  const showNumber = cfg.showNumber !== false;
  const showIntro = cfg.showIntro !== false;
  const showRole = cfg.showRole !== false;
  const showActivityInfo = cfg.showActivityInfo !== false;
  const showActivityTitle = cfg.showActivityTitle !== false;
  const showActivityMeta = cfg.showActivityMeta !== false;
  const showSigners = cfg.showSigners !== false;
  const qrPosition = cfg.qrPosition || "bottom-left";
  const isEnglish = cfg.certificateLanguage === "en";
  const fonts = resolveCertificateFonts(
    cfg.fontFamily,
    preset,
    Boolean(cfg.recipientItalic)
  );
  const offsetX = Math.max(-550, Math.min(550, Number(cfg.contentOffsetX ?? 0) || 0));
  const offsetY = Math.max(-220, Math.min(220, Number(cfg.contentOffsetY ?? 0) || 0));
  const positions = cfg.positions || {};
  const layoutBoxes: CertificateCanvasBlockBox[] = [];

  const institutionText =
    cfg.institutionLabel !== undefined
      ? cfg.institutionLabel.trim()
      : isEnglish
        ? "STUDENT EXECUTIVE BOARD • STMIK TAZKIA"
        : "BADAN EKSEKUTIF MAHASISWA • STMIK TAZKIA";
  const numberPrefixText =
    cfg.numberLabelPrefix !== undefined
      ? cfg.numberLabelPrefix.trim()
      : isEnglish
        ? "No:"
        : "Nomor:";
  const recipientIntro =
    cfg.recipientIntroText !== undefined
      ? cfg.recipientIntroText.trim()
      : isEnglish
        ? "THIS CERTIFICATE IS PROUDLY PRESENTED TO:"
        : "Dengan bangga diberikan kepada:";
  const roleIntro =
    cfg.roleIntroText !== undefined
      ? cfg.roleIntroText.trim()
      : isEnglish
        ? "In recognition of active participation and contribution as:"
        : "Atas partisipasi dan kontribusinya sebagai:";

  const qrCaptionText = isEnglish ? "VERIFY AUTHENTICITY" : "VERIFIKASI KEASLIAN";
  const tteCaptionText = isEnglish
    ? "E-SIGNED • DIGITALLY VERIFIED"
    : "TTE • SAH SECARA ELEKTRONIK";
  const imageStampPrefix = isEnglish ? "VALID" : "SAH";

  const getScale = (id: CertificateDraggableBlockId) =>
    Math.max(0.4, Math.min(2.5, Number(positions[id]?.scale ?? 1) || 1));

  const teamHeaderScale = Math.max(
    0.5,
    Math.min(1.8, Number(cfg.teamHeaderScale ?? 1) || 1)
  );

  const getCustomWidth = (id: CertificateDraggableBlockId, fallbackW: number) => {
    const w = positions[id]?.width;
    return w ? Math.max(220, Math.min(1920, w)) : fallbackW;
  };

  const pushBlockBox = (
    id: CertificateDraggableBlockId,
    label: string,
    anchorX: number,
    anchorY: number,
    rawW: number,
    rawH: number,
    blockScale: number
  ) => {
    const w = rawW * blockScale;
    const h = rawH * blockScale;
    layoutBoxes.push({
      id,
      label,
      x: anchorX - w / 2,
      y: anchorY - h / 2,
      width: w,
      height: h,
      rawWidth: Math.round(rawW),
      anchorX,
      anchorY,
      scale: blockScale,
    });
  };

  const palette =
    preset === "emerald-gold"
      ? {
          bgTop: "#F8FBF8",
          bgBottom: "#EFF7F2",
          primary: cfg.accentColor || "#064E3B",
          accent: "#D4AF37",
          text: cfg.textColor || "#0F2922",
          muted: "#47665B",
          pillBg: "#064E3B",
          pillText: "#FFFFFF",
        }
      : preset === "modern-royal"
        ? {
            bgTop: "#FFFFFF",
            bgBottom: "#F1F5FB",
            primary: cfg.accentColor || "#1E3A8A",
            accent: "#EA580C",
            text: cfg.textColor || "#0F172A",
            muted: "#475569",
            pillBg: "#1E3A8A",
            pillText: "#FFFFFF",
          }
        : {
            bgTop: "#FEFDF9",
            bgBottom: "#F6F1E5",
            primary: cfg.accentColor || "#143470",
            accent: "#C89D3C",
            text: cfg.textColor || "#102147",
            muted: "#4A5A7B",
            pillBg: "#143470",
            pillText: "#FFFFFF",
          };

  const [, logoImg, bgImg, ...signerImages] = await Promise.all([
    ensureCertificateFontsLoaded(cfg.fontFamily),
    showLogo || preset !== "custom-bg" ? loadCanvasImage("/images/logo2.webp") : Promise.resolve(null),
    preset === "custom-bg" && data.background_image_url
      ? loadCanvasImage(data.background_image_url)
      : Promise.resolve(null),
    ...(data.signers || []).slice(0, 3).map((s) => loadCanvasImage(s.signature_url)),
  ]);

  ctx.save();
  ctx.scale(scale, scale);

  const W = CERTIFICATE_CANVAS_WIDTH;
  const H = CERTIFICATE_CANVAS_HEIGHT;

  const baseCenterX = preset === "modern-royal" && !bgImg ? W / 2 + 24 : W / 2;
  const centerX = Math.max(460, Math.min(W - 460, baseCenterX + offsetX));
  const maxContentWidth = Math.max(
    920,
    Math.min(1820, (Math.min(centerX, W - centerX) - 90) * 2)
  );

  // 1. Background fill (always opaque white base so transparent PNGs never turn black in JPEG/PDF export)
  if (bgImg) {
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, W, H);
    const imgRatio = bgImg.width / bgImg.height;
    const canvasRatio = W / H;
    let drawW = W;
    let drawH = H;
    let drawX = 0;
    let drawY = 0;

    if (imgRatio > canvasRatio) {
      drawW = H * imgRatio;
      drawX = (W - drawW) / 2;
    } else {
      drawH = W / imgRatio;
      drawY = (H - drawH) / 2;
    }
    ctx.drawImage(bgImg, drawX, drawY, drawW, drawH);

    const overlayAlpha = Number(cfg.overlayOpacity ?? 0);
    if (overlayAlpha > 0) {
      ctx.save();
      const panelLeft =
        offsetX > 120 ? Math.max(130, centerX - maxContentWidth / 2 - 40) : 130;
      const panelRight =
        offsetX < -120 ? Math.min(W - 130, centerX + maxContentWidth / 2 + 40) : W - 130;
      drawRoundedRect(ctx, panelLeft, 110, Math.max(400, panelRight - panelLeft), H - 220, 32);
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.92, Math.max(0, overlayAlpha))})`;
      ctx.fill();
      ctx.restore();
    }
  } else {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, palette.bgTop);
    grad.addColorStop(1, palette.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle geometric accent ribbon for modern-royal
    if (preset === "modern-royal") {
      ctx.fillStyle = palette.primary;
      ctx.fillRect(0, 0, 74, H);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(74, 0, 18, H);
      ctx.fillStyle = "rgba(30, 58, 138, 0.04)";
      ctx.beginPath();
      ctx.arc(W - 140, 140, 360, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Watermark on built-in presets
  if (logoImg && !bgImg) {
    ctx.save();
    ctx.globalAlpha = 0.045;
    const wmSize = 620;
    ctx.drawImage(logoImg, (W - wmSize) / 2, (H - wmSize) / 2 - 20, wmSize, wmSize);
    ctx.restore();
  }

  // 2. Decorative Borders
  if (showBorder && (preset !== "custom-bg" || Boolean(cfg.showBorder))) {
    if (preset === "modern-royal" && !bgImg) {
      ctx.strokeStyle = "rgba(30, 58, 138, 0.2)";
      ctx.lineWidth = 4;
      ctx.strokeRect(130, 62, W - 196, H - 124);
    } else {
      ctx.strokeStyle = palette.primary;
      ctx.lineWidth = 10;
      ctx.strokeRect(64, 64, W - 128, H - 128);

      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3.5;
      ctx.strokeRect(86, 86, W - 172, H - 172);

      drawCornerOrnament(ctx, 108, 108, 1, 1, palette.primary, palette.accent);
      drawCornerOrnament(ctx, W - 108, 108, -1, 1, palette.primary, palette.accent);
      drawCornerOrnament(ctx, 108, H - 108, 1, -1, palette.primary, palette.accent);
      drawCornerOrnament(ctx, W - 108, H - 108, -1, -1, palette.primary, palette.accent);
    }
  }

  // 3. Header Block (Logo + Institution + Heading)
  let curY = showHeader ? 148 + offsetY : (showLogo && logoImg ? 200 : 480) + offsetY;
  curY = Math.max(110, Math.min(H - 520, curY));

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (showHeader || (showLogo && logoImg)) {
    const headerScale = getScale("header");
    const hasLogo = Boolean(showLogo && logoImg);
    const hasInst = Boolean(showHeader && institutionText);
    const defaultHeaderW = showHeader
      ? Math.max(640, Math.min(maxContentWidth, 1460))
      : 160;
    const headerRawW = getCustomWidth("header", defaultHeaderW);
    const headingText = (
      data.subtitle || (isEnglish ? "CERTIFICATE OF APPRECIATION" : "SERTIFIKAT PENGHARGAAN")
    )
      .trim()
      .toUpperCase();
    const headingSize = showHeader
      ? fitTextFontSize(
          ctx,
          headingText,
          Math.max(300, headerRawW - 40),
          (s) => `bold ${s}px ${fonts.heading}`,
          76,
          38
        )
      : 44;

    const headerRawH =
      (hasLogo ? 120 : 0) +
      (hasInst ? 68 : 0) +
      (showHeader ? 72 : 0) +
      (showHeader ? 24 : 0);

    const pinnedHeader = positions.header;
    const headerAnchorX = pinnedHeader?.x ?? centerX;
    const headerAnchorY =
      pinnedHeader?.y ?? curY + Math.max(80, headerRawH) / 2 - 20;

    ctx.save();
    ctx.translate(headerAnchorX, headerAnchorY);
    ctx.scale(headerScale, headerScale);
    ctx.translate(-headerAnchorX, -headerAnchorY);

    let yPtr = headerAnchorY - headerRawH / 2 + (hasLogo ? 0 : 28);
    if (hasLogo && logoImg) {
      const logoSize = 96;
      ctx.drawImage(logoImg, headerAnchorX - logoSize / 2, yPtr, logoSize, logoSize);
      yPtr += logoSize + 28;
    }
    if (hasInst) {
      const instSize = fitTextFontSize(
        ctx,
        institutionText,
        Math.max(280, headerRawW - 40),
        (s) => `bold ${s}px ${fonts.body}`,
        26,
        16
      );
      ctx.fillStyle = palette.primary;
      ctx.font = `bold ${instSize}px ${fonts.body}`;
      ctx.fillText(institutionText, headerAnchorX, yPtr);
      yPtr += 64;
    }
    if (showHeader) {
      ctx.fillStyle = palette.text;
      ctx.font = `bold ${headingSize}px ${fonts.heading}`;
      ctx.fillText(headingText, headerAnchorX, yPtr);
      yPtr += 50;

      const divHalf = Math.min(180, headerRawW * 0.32);
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(headerAnchorX - divHalf, yPtr);
      ctx.lineTo(headerAnchorX + divHalf, yPtr);
      ctx.stroke();
    }
    ctx.restore();

    pushBlockBox(
      "header",
      "Header & Judul",
      headerAnchorX,
      headerAnchorY,
      headerRawW,
      Math.max(110, headerRawH),
      headerScale
    );

    if (pinnedHeader?.y === undefined) {
      curY += Math.max(100, headerRawH) + 18;
    }
  }

  // 4. Certificate Number Block
  if (showNumber) {
    const numScale = getScale("number");
    const numText = numberPrefixText
      ? `${numberPrefixText} ${data.certificate_number || "-"}`
      : data.certificate_number || "-";
    ctx.font = `bold 27px ${fonts.body}`;
    const defaultNumW = Math.max(320, Math.min(maxContentWidth, ctx.measureText(numText).width + 80));
    const numW = getCustomWidth("number", defaultNumW);
    const numFontSize = fitTextFontSize(
      ctx,
      numText,
      Math.max(240, numW - 40),
      (s) => `bold ${s}px ${fonts.body}`,
      27,
      16
    );
    const numH = 54;
    const pinnedNum = positions.number;
    const numAnchorX = pinnedNum?.x ?? centerX;
    const numAnchorY = pinnedNum?.y ?? curY + 12;

    ctx.save();
    ctx.translate(numAnchorX, numAnchorY);
    ctx.scale(numScale, numScale);
    ctx.translate(-numAnchorX, -numAnchorY);
    ctx.fillStyle = palette.muted;
    ctx.font = `bold ${numFontSize}px ${fonts.body}`;
    ctx.fillText(numText, numAnchorX, numAnchorY);
    ctx.restore();

    pushBlockBox("number", "Nomor Sertifikat", numAnchorX, numAnchorY, numW, numH, numScale);
    if (pinnedNum?.y === undefined) {
      curY += 62;
    }
  } else if (showHeader) {
    curY += 20;
  }

  // 5A. Recipient Intro Block (Dipisah dari Nama Penerima agar bebas diatur posisinya)
  const rawNameLines = (data.recipient_name || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 16);
  const nameLines = rawNameLines.length > 0 ? rawNameLines : ["Nama Penerima"];
  const pinnedRecZero = positions.recipient;

  if (showIntro && recipientIntro) {
    const introScale = getScale("intro");
    const introW = getCustomWidth("intro", Math.min(maxContentWidth, 1280));
    const introFontSize = fitTextFontSize(
      ctx,
      recipientIntro,
      Math.max(260, introW - 40),
      (s) => `${s}px ${fonts.intro}`,
      28,
      16
    );
    const introH = 46;
    const pinnedIntro = positions.intro;
    const introAnchorX = pinnedIntro?.x ?? centerX;
    const introAnchorY = pinnedIntro?.y ?? curY + 20;

    ctx.save();
    ctx.translate(introAnchorX, introAnchorY);
    ctx.scale(introScale, introScale);
    ctx.translate(-introAnchorX, -introAnchorY);
    ctx.fillStyle = palette.muted;
    ctx.font = `${introFontSize}px ${fonts.intro}`;
    ctx.fillText(recipientIntro, introAnchorX, introAnchorY, Math.max(240, introW - 32));
    ctx.restore();

    pushBlockBox(
      "intro",
      "Pengantar Penerima",
      introAnchorX,
      introAnchorY,
      introW,
      introH,
      introScale
    );
    if (pinnedIntro?.y === undefined) {
      curY += introH + 14;
    }
  }

  // 5B. Recipient Name Block(s) (1 blok untuk nama tunggal, atau dipisah per baris saat > 1 nama)
  if (nameLines.length === 1) {
    const singleName = nameLines[0];
    const recScale = getScale("recipient");
    const recBoxW = getCustomWidth("recipient", maxContentWidth);
    const availableNameW = Math.max(260, recBoxW - 60);
    const maxSingleSize = fonts.isCalligraphy ? 120 : 98;
    const minSingleSize = fonts.isCalligraphy ? 56 : 42;
    const nameSize = fitTextFontSize(
      ctx,
      singleName,
      availableNameW,
      (s) => `${fonts.nameWeight} ${s}px ${fonts.name}`,
      maxSingleSize,
      minSingleSize
    );

    ctx.font = `${fonts.nameWeight} ${nameSize}px ${fonts.name}`;
    const measuredW = Math.min(availableNameW, ctx.measureText(singleName).width);
    const recW = positions.recipient?.width
      ? recBoxW
      : Math.max(460, Math.min(maxContentWidth, measuredW + 100));
    const recH = Math.max(64, Math.round(nameSize * 0.85) + 34);

    const recAnchorX = pinnedRecZero?.x ?? centerX;
    const recAnchorY = pinnedRecZero?.y ?? curY + recH / 2;

    ctx.save();
    ctx.translate(recAnchorX, recAnchorY);
    ctx.scale(recScale, recScale);
    ctx.translate(-recAnchorX, -recAnchorY);
    ctx.fillStyle = palette.primary;
    ctx.font = `${fonts.nameWeight} ${nameSize}px ${fonts.name}`;
    ctx.fillText(singleName, recAnchorX, recAnchorY, Math.max(220, recW - 44));
    ctx.restore();

    pushBlockBox("recipient", "Nama Penerima", recAnchorX, recAnchorY, recW, recH, recScale);
    if (pinnedRecZero?.y === undefined) {
      curY += Math.round(recH * recScale) + 22;
    }
  } else {
    const { teamHeaderLine, memberLines } = splitRecipientTeamLines(
      nameLines.join("\n"),
      {
        treatFirstLineAsTeam: Boolean(cfg.treatFirstLineAsTeam),
        maxLines: 16,
      }
    );

    const allMultiSlotsPinned = nameLines.every((_, idx) => {
      const slotPos = positions[getRecipientSlotBlockId(idx)];
      return slotPos?.x !== undefined && slotPos?.y !== undefined;
    });

    const fallbackMemberScale = Math.max(
      0.4,
      Math.min(
        2.5,
        Number(
          (teamHeaderLine
            ? positions.recipient_1?.scale ?? positions.recipient?.scale
            : positions.recipient?.scale) ?? 1
        ) || 1
      )
    );
    const getEffectiveSlotScale = (slotId: CertificateDraggableBlockId, isTeamSlot: boolean) => {
      if (isTeamSlot) return teamHeaderScale;
      if (positions[slotId]?.scale !== undefined) return getScale(slotId);
      return fallbackMemberScale;
    };

    const gridCenterX = pinnedRecZero?.x ?? centerX;
    const halfMarginW = Math.min(gridCenterX - 100, W - gridCenterX - 100);
    const safeAreaW = Math.min(
      maxContentWidth,
      Math.max(680, halfMarginW * 2)
    );
    const availableNameW = Math.max(300, safeAreaW - 60);
    const memberCount = Math.max(1, memberLines.length);
    const colCount = memberCount <= 2 ? 1 : memberCount <= 8 ? 2 : 3;
    const colGap = colCount === 1 ? 0 : colCount === 2 ? 48 : 34;
    const defaultColW = Math.max(180, (availableNameW - colGap * (colCount - 1)) / colCount);
    const rowCount = Math.ceil(memberCount / colCount);

    const maxNameSize =
      colCount === 1
        ? memberCount === 1
          ? fonts.isCalligraphy
            ? 104
            : 84
          : memberCount === 2
            ? fonts.isCalligraphy
              ? 78
              : 66
            : fonts.isCalligraphy
              ? 62
              : 52
        : colCount === 2
          ? rowCount <= 2
            ? fonts.isCalligraphy
              ? 64
              : 54
            : rowCount === 3
              ? fonts.isCalligraphy
                ? 54
                : 46
              : fonts.isCalligraphy
                ? 48
                : 42
          : rowCount <= 4
            ? fonts.isCalligraphy
              ? 40
              : 35
            : fonts.isCalligraphy
              ? 35
              : 30;

    const minNameSize =
      colCount === 1 ? 24 : colCount === 2 ? 18 : 14;

    const firstMemberScale = getEffectiveSlotScale(
      getRecipientSlotBlockId(teamHeaderLine ? 1 : 0),
      false
    );
    const widthDivisor = allMultiSlotsPinned ? 1 : Math.max(1, firstMemberScale);
    const fitColW =
      colCount === 1
        ? Math.max(220, availableNameW / widthDivisor)
        : Math.max(170, defaultColW / widthDivisor);

    let baseMemberFontSize = maxNameSize;
    for (const line of memberLines) {
      const fitted = fitTextFontSize(
        ctx,
        line,
        fitColW,
        (s) => `${fonts.nameWeight} ${s}px ${fonts.name}`,
        baseMemberFontSize,
        minNameSize
      );
      if (fitted < baseMemberFontSize) baseMemberFontSize = fitted;
    }

    let baseTeamHeaderSize = 0;
    if (teamHeaderLine) {
      // Nama tim selalu dibuat lebih kecil & ringkas dibanding nama anggota
      const maxTeamHeader = Math.min(
        34,
        Math.max(19, Math.min(Math.round(baseMemberFontSize * 0.56), baseMemberFontSize - 6))
      );
      baseTeamHeaderSize = fitTextFontSize(
        ctx,
        teamHeaderLine,
        Math.max(220, availableNameW / Math.max(1, teamHeaderScale)),
        (s) => `bold ${s}px ${fonts.body}`,
        maxTeamHeader,
        16
      );
    }

    const signersTopY = !showSigners
      ? H - 70
      : positions.signers?.y !== undefined
        ? positions.signers.y - (data.issued_date_label?.trim() ? 192 : 162) * getScale("signers")
        : data.issued_date_label?.trim()
          ? 1245
          : 1275;
    const estRoleH =
      showRole && positions.role?.y === undefined
        ? ((Boolean(showIntro && roleIntro) ? 54 : 0) + 84) * getScale("role") + 18
        : 0;
    const estActH =
      showActivityInfo && positions.activity?.y === undefined
        ? ((showActivityTitle ? 56 : 0) +
            (showActivityMeta && (data.activity_date_label || data.location) ? 42 : 0) +
            (data.description ? 84 : 0) +
            24) *
          getScale("activity")
        : 0;
    const availableNameVerticalBudget = Math.max(
      150,
      signersTopY - curY - estRoleH - estActH - 28
    );

    const effectiveGridScale = allMultiSlotsPinned ? 1 : fallbackMemberScale;
    let baseTeamRowH = teamHeaderLine
      ? Math.max(36, Math.round(baseTeamHeaderSize * 1.15) + 18)
      : 0;
    let scaledTeamRowH = Math.round(baseTeamRowH * teamHeaderScale);
    let baseMemberSlotH = Math.max(42, Math.round(baseMemberFontSize * 0.92) + 22);
    let rowAdvance = Math.max(
      Math.round((baseMemberSlotH + 10) * Math.max(0.85, effectiveGridScale)),
      Math.round(baseMemberFontSize * Math.max(0.85, effectiveGridScale) * (colCount >= 2 ? 1.38 : 1.32))
    );

    const rawGridSpanH =
      (teamHeaderLine ? scaledTeamRowH + 14 : 0) + Math.max(1, rowCount) * rowAdvance;
    if (!allMultiSlotsPinned && rawGridSpanH > availableNameVerticalBudget) {
      const vCompress = Math.max(0.55, availableNameVerticalBudget / rawGridSpanH);
      baseMemberFontSize = Math.max(minNameSize, Math.floor(baseMemberFontSize * vCompress));
      if (teamHeaderLine) {
        baseTeamHeaderSize = Math.max(
          16,
          Math.floor(baseTeamHeaderSize * Math.min(1, vCompress * 1.05))
        );
      }
      baseTeamRowH = teamHeaderLine
        ? Math.max(32, Math.round(baseTeamHeaderSize * 1.12) + 14)
        : 0;
      scaledTeamRowH = Math.round(baseTeamRowH * teamHeaderScale);
      baseMemberSlotH = Math.max(36, Math.round(baseMemberFontSize * 0.9) + 18);
      rowAdvance = Math.max(
        Math.round((baseMemberSlotH + 8) * Math.max(0.85, effectiveGridScale)),
        Math.round(baseMemberFontSize * Math.max(0.85, effectiveGridScale) * (colCount >= 2 ? 1.32 : 1.26))
      );
    }

    const gridBaseY = curY;
    const gridStartY =
      gridBaseY +
      (teamHeaderLine ? scaledTeamRowH + 14 : 0) +
      Math.round((baseMemberSlotH * effectiveGridScale) / 2) +
      2;

    let hasUnpinnedSlot = false;
    let maxUnpinnedBottomY = curY;

    for (let lineIndex = 0; lineIndex < nameLines.length; lineIndex++) {
      const lineText = nameLines[lineIndex];
      const slotId = getRecipientSlotBlockId(lineIndex);
      const isTeamHeaderSlot = Boolean(teamHeaderLine) && lineIndex === 0;
      const slotLabel = isTeamHeaderSlot
        ? "Nama Tim"
        : `Nama ${teamHeaderLine ? lineIndex : lineIndex + 1}`;

      let defaultX = gridCenterX;
      let defaultY = gridBaseY + Math.round(scaledTeamRowH / 2) + 2;
      let defaultMaxW = availableNameW;
      let defaultFontSize = baseTeamHeaderSize;

      if (!isTeamHeaderSlot) {
        const memberIdx = teamHeaderLine ? lineIndex - 1 : lineIndex;
        const r = Math.floor(memberIdx / colCount);
        const rowSliceLen = Math.min(colCount, memberCount - r * colCount);
        const cIdx = memberIdx % colCount;
        const rowSpanW =
          rowSliceLen * defaultColW + Math.max(0, rowSliceLen - 1) * colGap;
        defaultX =
          rowSliceLen === 1
            ? gridCenterX
            : gridCenterX - rowSpanW / 2 + defaultColW / 2 + cIdx * (defaultColW + colGap);
        defaultY = gridStartY + r * rowAdvance;
        defaultMaxW = colCount === 1 ? availableNameW : defaultColW;
        defaultFontSize = baseMemberFontSize;
      }

      const pinnedSlot = positions[slotId];
      const slotScale = getEffectiveSlotScale(slotId, isTeamHeaderSlot);
      const getFontSpec = (s: number) =>
        isTeamHeaderSlot ? `bold ${s}px ${fonts.body}` : `${fonts.nameWeight} ${s}px ${fonts.name}`;

      let slotFontSize = defaultFontSize;
      let slotW: number;
      if (allMultiSlotsPinned && pinnedSlot?.width) {
        slotW = getCustomWidth(slotId, defaultMaxW);
        slotFontSize = fitTextFontSize(
          ctx,
          lineText,
          Math.max(150, (slotW - 36) / Math.max(1, slotScale)),
          getFontSpec,
          defaultFontSize,
          12
        );
      } else {
        ctx.font = getFontSpec(slotFontSize);
        const measuredW = Math.min(defaultMaxW, ctx.measureText(lineText).width);
        slotW = Math.max(220, Math.min(defaultMaxW, measuredW + 76));
      }

      const slotH = Math.max(40, Math.round(slotFontSize * 0.92) + 22);
      const slotAnchorX = allMultiSlotsPinned && pinnedSlot?.x !== undefined ? pinnedSlot.x : defaultX;
      const slotAnchorY = allMultiSlotsPinned && pinnedSlot?.y !== undefined ? pinnedSlot.y : defaultY;

      ctx.save();
      ctx.translate(slotAnchorX, slotAnchorY);
      ctx.scale(slotScale, slotScale);
      ctx.translate(-slotAnchorX, -slotAnchorY);
      ctx.fillStyle = isTeamHeaderSlot ? palette.muted : palette.primary;
      ctx.font = getFontSpec(slotFontSize);
      ctx.fillText(lineText, slotAnchorX, slotAnchorY, Math.max(180, slotW - 32));
      ctx.restore();

      pushBlockBox(slotId, slotLabel, slotAnchorX, slotAnchorY, slotW, slotH, slotScale);

      if (!(allMultiSlotsPinned && pinnedSlot?.y !== undefined)) {
        hasUnpinnedSlot = true;
        maxUnpinnedBottomY = Math.max(
          maxUnpinnedBottomY,
          slotAnchorY + (slotH * slotScale) / 2
        );
      }
    }

    if (hasUnpinnedSlot) {
      curY = maxUnpinnedBottomY + 26;
    }
  }

  // 6. Role Block (Intro + Role Pill)
  if (showRole) {
    const roleScale = getScale("role");
    const hasRoleIntro = Boolean(showIntro && roleIntro);
    const roleText = (data.role_title || "Peserta").trim();
    const roleBoxW = getCustomWidth("role", maxContentWidth);
    const roleMaxTextW = Math.min(1360, Math.max(240, roleBoxW - 140));
    const roleFontSize = fitTextFontSize(
      ctx,
      roleText,
      roleMaxTextW,
      (s) => `bold ${s}px ${fonts.body}`,
      36,
      15
    );
    ctx.font = `bold ${roleFontSize}px ${fonts.body}`;
    const roleMeasuredWidth = ctx.measureText(roleText).width;
    const pillW = Math.min(roleBoxW - 20, Math.max(300, roleMeasuredWidth + 110));
    const pillH = 64;
    const roleW = positions.role?.width
      ? roleBoxW
      : Math.max(pillW + 40, hasRoleIntro ? 640 : pillW + 40);
    const roleH = (hasRoleIntro ? 54 : 0) + pillH + 20;

    const pinnedRole = positions.role;
    const roleAnchorX = pinnedRole?.x ?? centerX;
    const roleAnchorY = pinnedRole?.y ?? curY + Math.round((roleH * roleScale) / 2) - 8;

    ctx.save();
    ctx.translate(roleAnchorX, roleAnchorY);
    ctx.scale(roleScale, roleScale);
    ctx.translate(-roleAnchorX, -roleAnchorY);

    let yPtr = roleAnchorY - roleH / 2 + 18;
    if (hasRoleIntro) {
      const rIntroSize = fitTextFontSize(
        ctx,
        roleIntro,
        Math.max(260, roleW - 40),
        (s) => `${s}px ${fonts.body}`,
        27,
        16
      );
      ctx.fillStyle = palette.muted;
      ctx.font = `${rIntroSize}px ${fonts.body}`;
      ctx.fillText(roleIntro, roleAnchorX, yPtr);
      yPtr += 54;
    } else {
      yPtr += pillH / 2 - 8;
    }

    drawRoundedRect(ctx, roleAnchorX - pillW / 2, yPtr - pillH / 2, pillW, pillH, 32);
    ctx.fillStyle = palette.pillBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = palette.accent;
    ctx.stroke();

    ctx.fillStyle = palette.pillText;
    ctx.font = `bold ${roleFontSize}px ${fonts.body}`;
    ctx.fillText(roleText, roleAnchorX, yPtr + 2, Math.max(200, pillW - 44));
    ctx.restore();

    pushBlockBox("role", "Peran / Predikat", roleAnchorX, roleAnchorY, roleW, roleH, roleScale);
    if (pinnedRole?.y === undefined) {
      curY += Math.round(roleH * roleScale) + 18;
    }
  }

  // 7. Activity Info & Custom Paragraph Block
  if (showActivityInfo) {
    const actScale = getScale("activity");
    const actW = getCustomWidth("activity", Math.min(maxContentWidth, 1280));
    const resolvedDesc = resolveCertificateDescription(data.description, {
      activity_title: data.activity_title,
      activity_date_label: data.activity_date_label,
      location: data.location,
      role_title: data.role_title,
      recipient_name: data.recipient_name,
    });

    ctx.font = `bold 42px ${fonts.body}`;
    const activityLines = showActivityTitle
      ? wrapLines(
          ctx,
          data.activity_title || "Kegiatan BEM STMIK Tazkia",
          Math.max(280, actW - 32),
          3
        )
      : [];
    const metaParts = showActivityMeta
      ? [data.activity_date_label?.trim(), data.location?.trim()].filter(Boolean)
      : [];
    const metaLine = metaParts.join("  •  ");
    ctx.font = `24px ${fonts.body}`;
    const descLines = resolvedDesc
      ? wrapLines(ctx, resolvedDesc, Math.max(280, actW - 32), 8)
      : [];

    const actH = Math.max(
      64,
      activityLines.length * 50 + (metaLine ? 42 : 0) + descLines.length * 36 + 24
    );
    const pinnedAct = positions.activity;
    const actAnchorX = pinnedAct?.x ?? centerX;
    const actAnchorY = pinnedAct?.y ?? curY + Math.round((actH * actScale) / 2);

    if (activityLines.length > 0 || metaLine || descLines.length > 0) {
      ctx.save();
      ctx.translate(actAnchorX, actAnchorY);
      ctx.scale(actScale, actScale);
      ctx.translate(-actAnchorX, -actAnchorY);

      let yPtr = actAnchorY - actH / 2 + 28;
      if (activityLines.length > 0) {
        ctx.fillStyle = palette.text;
        ctx.font = `bold 42px ${fonts.body}`;
        for (const line of activityLines) {
          ctx.fillText(line, actAnchorX, yPtr);
          yPtr += 50;
        }
      }
      if (metaLine) {
        const metaSize = fitTextFontSize(
          ctx,
          metaLine,
          Math.max(260, actW - 32),
          (s) => `${s}px ${fonts.body}`,
          25,
          16
        );
        ctx.fillStyle = palette.muted;
        ctx.font = `${metaSize}px ${fonts.body}`;
        ctx.fillText(metaLine, actAnchorX, yPtr + 2);
        yPtr += 42;
      }
      if (descLines.length > 0) {
        ctx.fillStyle = palette.muted;
        ctx.font = `24px ${fonts.body}`;
        for (const line of descLines) {
          ctx.fillText(line, actAnchorX, yPtr + 4);
          yPtr += 36;
        }
      }
      ctx.restore();

      const blockLabel =
        activityLines.length === 0 && !metaLine
          ? "Paragraf Keterangan"
          : "Info Acara & Keterangan";
      pushBlockBox("activity", blockLabel, actAnchorX, actAnchorY, actW, actH, actScale);
    }
  }

  // 8. QR Verification Block
  const qrCardSize = 196;
  const qrCardFullH = qrCardSize + 54;
  let defaultQrX = preset === "modern-royal" && !bgImg ? 170 : 148;
  let defaultQrY = 1368;
  if (qrPosition === "bottom-right") {
    defaultQrX = W - 148 - qrCardSize;
    defaultQrY = 1368;
  } else if (qrPosition === "top-right") {
    defaultQrX = W - 148 - qrCardSize;
    defaultQrY = 126;
  }

  const pinnedQr = positions.qr;
  const qrScale = getScale("qr");
  const qrAnchorX = pinnedQr?.x ?? defaultQrX + qrCardSize / 2;
  const qrAnchorY = pinnedQr?.y ?? defaultQrY + qrCardFullH / 2;

  if (showQr) {
    ctx.save();
    ctx.translate(qrAnchorX, qrAnchorY);
    ctx.scale(qrScale, qrScale);
    ctx.translate(-qrAnchorX, -qrAnchorY);
    drawQrCodeOnCanvas(
      ctx,
      data.verifyUrl,
      data.certificate_code,
      qrAnchorX - qrCardSize / 2,
      qrAnchorY - qrCardFullH / 2,
      qrCardSize,
      palette.accent,
      palette.primary,
      qrCaptionText
    );
    ctx.restore();

    pushBlockBox("qr", "QR Verifikasi", qrAnchorX, qrAnchorY, qrCardSize + 16, qrCardFullH + 16, qrScale);
  }

  // 9. City/Date + Signers Block
  if (showSigners) {
    const sigScale = getScale("signers");
    const signers = (data.signers || []).filter((s) => s.name?.trim() || s.role?.trim()).slice(0, 3);
    let sigAreaLeft = showQr && qrPosition === "bottom-left" && !pinnedQr ? defaultQrX + qrCardSize + 75 : 180;
    const sigAreaRight =
      showQr && qrPosition === "bottom-right" && !pinnedQr ? defaultQrX - 75 : W - 150;
    if (offsetX > 120 && (qrPosition !== "bottom-left" || Boolean(pinnedQr))) {
      sigAreaLeft = Math.max(sigAreaLeft, centerX - maxContentWidth / 2);
    }
    const defaultSigCenterX = (sigAreaLeft + sigAreaRight) / 2;
    const defaultSigCenterY = 1445;

    const pinnedSig = positions.signers;
    const sigAnchorX = pinnedSig?.x ?? defaultSigCenterX;
    const sigAnchorY = pinnedSig?.y ?? defaultSigCenterY;
    const defaultSigSpanW = Math.max(460, Math.min(1820, sigAreaRight - sigAreaLeft));
    const sigSpanW = getCustomWidth("signers", defaultSigSpanW);
    const sigTotalH = 350;

    ctx.save();
    ctx.translate(sigAnchorX, sigAnchorY);
    ctx.scale(sigScale, sigScale);
    ctx.translate(-sigAnchorX, -sigAnchorY);

    const localLeft = sigAnchorX - sigSpanW / 2;
    const city = data.issued_city?.trim() || "Bogor";
    const issuedDate = data.issued_date_label?.trim() || "";
    if (issuedDate) {
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "center";
      ctx.font = `bold 25px ${fonts.body}`;
      ctx.fillText(`${city}, ${issuedDate}`, sigAnchorX, sigAnchorY - 182);
    }

    if (signers.length > 0) {
      const colWidth = sigSpanW / signers.length;
      signers.forEach((signer, idx) => {
        const colCenter = localLeft + colWidth * (idx + 0.5);
        const sigImg = signerImages[idx];
        const effectiveMode =
          signer.signature_mode || (signer.signature_url ? "image" : "none");

        if (effectiveMode === "qr-tte") {
          const miniQrSize = Math.min(148, Math.max(112, Math.floor(colWidth - 20)));
          drawMiniSignerTteQr(
            ctx,
            compactCertificateQrUrl(data.verifyUrl, idx),
            colCenter,
            sigAnchorY - 8 - miniQrSize,
            miniQrSize,
            palette.accent,
            palette.primary,
            tteCaptionText,
            fonts.body
          );
        } else if (effectiveMode === "image" && sigImg) {
          const maxSigW = 240;
          const maxSigH = 104;
          const ratio = Math.min(maxSigW / sigImg.width, maxSigH / sigImg.height);
          const w = sigImg.width * ratio;
          const h = sigImg.height * ratio;
          const drawY = sigAnchorY - 101 + (maxSigH - h) / 2;
          const sigSource = getTransparentSignatureSource(sigImg);
          ctx.drawImage(sigSource, colCenter - w / 2, drawY, w, h);

          drawSignedImageSecurityOverlay(
            ctx,
            colCenter,
            drawY,
            w,
            h,
            data,
            palette.accent,
            imageStampPrefix,
            sigAnchorY
          );
        }

        // Signature baseline
        const baseLineY = sigAnchorY + 23;
        const sigLineHalf = Math.min(150, colWidth * 0.42);
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(colCenter - sigLineHalf, baseLineY);
        ctx.lineTo(colCenter + sigLineHalf, baseLineY);
        ctx.stroke();

        ctx.textAlign = "center";
        ctx.fillStyle = palette.text;
        const signerName = signer.name?.trim() || "-";
        const signerFontSize = fitTextFontSize(
          ctx,
          signerName,
          Math.max(200, colWidth - 36),
          (s) => `bold ${s}px ${fonts.body}`,
          27,
          18
        );
        ctx.font = `bold ${signerFontSize}px ${fonts.body}`;
        ctx.fillText(signerName, colCenter, sigAnchorY + 59);

        if (signer.role?.trim()) {
          ctx.fillStyle = palette.muted;
          ctx.font = `21px ${fonts.body}`;
          const roleLines = wrapLines(ctx, signer.role.trim(), Math.max(200, colWidth - 32), 2);
          roleLines.forEach((line, lIdx) => {
            ctx.fillText(line, colCenter, sigAnchorY + 93 + lIdx * 28);
          });
        }
      });
    }
    ctx.restore();

    pushBlockBox("signers", "Tanggal & TTD", sigAnchorX, sigAnchorY, sigSpanW, sigTotalH, sigScale);
  }

  if (data.digital_seal) {
    ctx.save();
    const sealText = `Digital Seal (HMAC-SHA256): ${data.digital_seal}  •  ${data.certificate_code}`;
    ctx.font = "bold 15px monospace";
    const textW = ctx.measureText(sealText).width;
    const badgeW = textW + 34;
    const badgeH = 28;
    const badgeX = W / 2 - badgeW / 2;
    const badgeY = H - 46;
    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 14);
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(100, 116, 139, 0.35)";
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#334155";
    ctx.fillText(sealText, W / 2, badgeY + badgeH / 2 + 1);
    ctx.restore();
  }

  if (data.status === "revoked") {
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 8);

    const stampW = 1080;
    const stampH = 190;
    drawRoundedRect(ctx, -stampW / 2, -stampH / 2, stampW, stampH, 24);
    ctx.fillStyle = "rgba(225, 29, 72, 0.14)";
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = "rgba(190, 18, 60, 0.72)";
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(190, 18, 60, 0.78)";
    ctx.font = "900 84px 'Segoe UI', Arial, sans-serif";
    ctx.fillText("DICABUT • REVOKED", 0, 2);
    ctx.restore();
  }

  const verificationWm = options?.verificationWatermark?.trim();
  if (verificationWm) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 7);
    ctx.font = "700 28px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const isRevokedWm = data.status === "revoked";
    const stepY = 260;
    const stepX = 880;

    for (let y = -H; y <= H; y += stepY) {
      const rowShift = Math.round(y / stepY) % 2 === 0 ? 0 : stepX / 2;
      for (let x = -W; x <= W; x += stepX) {
        const px = x + rowShift;
        ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
        ctx.fillText(verificationWm, px + 1.5, y + 1.5);
        ctx.fillStyle = isRevokedWm
          ? "rgba(190, 18, 60, 0.22)"
          : "rgba(15, 23, 42, 0.11)";
        ctx.fillText(verificationWm, px, y);
      }
    }
    ctx.restore();
  }

  ctx.restore();
  options?.onLayoutBoxes?.(layoutBoxes);
  return canvas;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.style.display = "none";
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(anchor);
}

export async function downloadCertificatePng(
  data: CertificateRenderData,
  baseFilename?: string
) {
  if (data.status === "revoked") {
    throw new Error("Sertifikat yang telah dicabut tidak dapat diunduh.");
  }
  const canvas = await renderCertificateToCanvas(data, { scale: 1 });
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error("Gagal membuat file PNG."))),
      "image/png"
    );
  });

  const recipientFilenamePart =
    formatRecipientInlineSummary(data.recipient_name, { maxNames: 1 }) || "Penerima";
  const safeName = sanitizeCertificateFilename(
    baseFilename || `E-Sertifikat_${recipientFilenamePart}_${data.certificate_code}`
  );
  triggerBlobDownload(blob, `${safeName}.png`);
}

export async function downloadCertificatePdf(
  data: CertificateRenderData,
  baseFilename?: string
) {
  if (data.status === "revoked") {
    throw new Error("Sertifikat yang telah dicabut tidak dapat diunduh.");
  }
  const canvas = await renderCertificateToCanvas(data, { scale: 1 });
  const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.98);
  const jpegBytes = dataUrlToUint8Array(jpegDataUrl);
  const pdfRecipientSummary =
    formatRecipientInlineSummary(data.recipient_name, { maxNames: 3 }) || "Penerima";
  const pdfBytes = buildA4LandscapePdfFromJpeg(
    jpegBytes,
    canvas.width,
    canvas.height,
    {
      title: `E-Sertifikat - ${pdfRecipientSummary}`,
      author: "BEM STMIK Tazkia",
      subject: `${data.activity_title} (${data.certificate_number})`,
      keywords: [
        data.certificate_code,
        data.digital_seal ? `SEAL:${data.digital_seal}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
      creator: "Portal E-Sertifikat BEM STMIK Tazkia",
    }
  );

  const pdfBuffer = new Uint8Array(pdfBytes).buffer;
  const blob = new Blob([pdfBuffer], { type: "application/pdf" });

  const recipientFilenamePart =
    formatRecipientInlineSummary(data.recipient_name, { maxNames: 1 }) || "Penerima";
  const safeName = sanitizeCertificateFilename(
    baseFilename || `E-Sertifikat_${recipientFilenamePart}_${data.certificate_code}`
  );
  triggerBlobDownload(blob, `${safeName}.pdf`);
}
