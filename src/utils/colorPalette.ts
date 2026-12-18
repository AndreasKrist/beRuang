function toHex(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function colorDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Pure on-device dominant color extractor (no AI, zero dependencies).
 * Quantizes RGBA pixels into 5-bit buckets, weights vibrant colors slightly higher,
 * and selects `count` distinct representative hex colors.
 */
export function extractColorsFromPixels(
  data: Uint8ClampedArray | number[],
  count = 5
): string[] {
  const buckets = new Map<number, { r: number; g: number; b: number; weight: number }>();

  for (let i = 0; i < data.length - 3; i += 4) {
    const a = data[i + 3];
    if (a < 140) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    // Quantize to 16 levels per channel (4096 buckets max)
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
    // Gently boost non-muddy colors while still allowing neutrals when dominant
    const weight = 1 + sat * 1.4;

    const cur = buckets.get(key);
    if (cur) {
      cur.r += r * weight;
      cur.g += g * weight;
      cur.b += b * weight;
      cur.weight += weight;
    } else {
      buckets.set(key, { r: r * weight, g: g * weight, b: b * weight, weight });
    }
  }

  const ranked = Array.from(buckets.values())
    .sort((a, b) => b.weight - a.weight)
    .map((entry): [number, number, number] => [
      entry.r / entry.weight,
      entry.g / entry.weight,
      entry.b / entry.weight,
    ]);

  const picked: [number, number, number][] = [];
  for (const minDistance of [58, 34, 16, 0]) {
    for (const rgb of ranked) {
      if (picked.length >= count) break;
      if (picked.every((p) => colorDist(p, rgb) >= minDistance)) {
        picked.push(rgb);
      }
    }
    if (picked.length >= count) break;
  }

  return picked.slice(0, count).map(([r, g, b]) => rgbToHex(r, g, b));
}

/** Extracts ~5 dominant hex colors from an image File on-device. */
export async function extractPaletteFromFile(file: File, count = 5): Promise<string[]> {
  try {
    const bmp = await createImageBitmap(file);
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bmp.close();
      return [];
    }
    ctx.drawImage(bmp, 0, 0, size, size);
    bmp.close();
    const imgData = ctx.getImageData(0, 0, size, size);
    return extractColorsFromPixels(imgData.data, count);
  } catch {
    return [];
  }
}

/** Extracts ~5 dominant hex colors from an already-loaded image URL on-device. */
export async function extractPaletteFromUrl(url: string, count = 5): Promise<string[]> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('load failed'));
      img.src = url;
    });
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, size, size);
    const imgData = ctx.getImageData(0, 0, size, size);
    return extractColorsFromPixels(imgData.data, count);
  } catch {
    return [];
  }
}
