import jsQR from "jsqr";

function extractLumaWithContrastStretch(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const luma = new Float32Array(total);
  let minVal = 255;
  let maxVal = 0;

  for (let i = 0; i < total; i++) {
    const px = i * 4;
    const v = 0.299 * rgba[px] + 0.587 * rgba[px + 1] + 0.114 * rgba[px + 2];
    luma[i] = v;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const range = maxVal - minVal;
  if (range >= 24 && range < 235) {
    const inv = 255 / range;
    for (let i = 0; i < total; i++) {
      luma[i] = Math.min(255, Math.max(0, (luma[i] - minVal) * inv));
    }
  }
  return luma;
}

/**
 * Applies contrast-normalized unsharp masking and bilinear upscaling so small,
 * slightly blurred printed QR codes remain decodable by jsQR.
 */
export function sharpenAndUpscaleRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  scaleFactor = 3,
  amount = 2.8
): { data: Uint8ClampedArray; width: number; height: number } {
  const luma = extractLumaWithContrastStretch(rgba, width, height);
  const sharpened = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y + 1 < height ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x + 1 < width ? x + 1 : width - 1;

      const avg =
        (luma[yPrev * width + xPrev] +
          luma[yPrev * width + x] +
          luma[yPrev * width + xNext] +
          luma[y * width + xPrev] +
          luma[y * width + x] +
          luma[y * width + xNext] +
          luma[yNext * width + xPrev] +
          luma[yNext * width + x] +
          luma[yNext * width + xNext]) /
        9;

      const center = luma[y * width + x];
      sharpened[y * width + x] = Math.min(
        255,
        Math.max(0, center + amount * (center - avg))
      );
    }
  }

  const dstW = Math.max(1, Math.round(width * scaleFactor));
  const dstH = Math.max(1, Math.round(height * scaleFactor));
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  for (let y = 0; y < dstH; y++) {
    const sy = y / scaleFactor;
    const y0 = Math.min(height - 1, Math.floor(sy));
    const y1 = Math.min(height - 1, y0 + 1);
    const ty = sy - y0;

    for (let x = 0; x < dstW; x++) {
      const sx = x / scaleFactor;
      const x0 = Math.min(width - 1, Math.floor(sx));
      const x1 = Math.min(width - 1, x0 + 1);
      const tx = sx - x0;

      const v =
        sharpened[y0 * width + x0] * (1 - tx) * (1 - ty) +
        sharpened[y0 * width + x1] * tx * (1 - ty) +
        sharpened[y1 * width + x0] * (1 - tx) * ty +
        sharpened[y1 * width + x1] * tx * ty;

      const idx = (y * dstW + x) * 4;
      out[idx] = v;
      out[idx + 1] = v;
      out[idx + 2] = v;
      out[idx + 3] = 255;
    }
  }

  return { data: out, width: dstW, height: dstH };
}

/**
 * Decodes QR payloads from RGBA pixels, automatically falling back to unsharp-masked
 * upscaling on compact regions when standard jsQR fails on blurred or tiny printed badges.
 */
export function decodeQrWithEnhancements(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { allowSharpenFallback?: boolean }
): string | null {
  if (width <= 0 || height <= 0) return null;

  const direct = jsQR(rgba, width, height, { inversionAttempts: "attemptBoth" });
  if (direct?.data) {
    return direct.data;
  }

  if (options?.allowSharpenFallback === false) {
    return null;
  }

  const maxSide = Math.max(width, height);
  if (maxSide > 520) {
    return null;
  }

  const factor = maxSide <= 280 ? 3 : 2;
  const enhanced = sharpenAndUpscaleRgba(rgba, width, height, factor, 2.8);
  const retried = jsQR(enhanced.data, enhanced.width, enhanced.height, {
    inversionAttempts: "attemptBoth",
  });
  return retried?.data || null;
}
