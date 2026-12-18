export type ImageQualityPreset = 'balanced' | 'smaller' | 'original';

export interface CompressedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  sizeKb: number;
  sizeBytes: number;
  originalSizeBytes: number;
  contentType: string;
  fileName: string;
}

export interface CompressionPolicy {
  skipCanvas: boolean;
  maxDimension: number;
  initialQuality: number;
  minQuality: number;
  targetBytes: number;
  preserveOriginalIfSmaller: boolean;
}

const IMAGE_QUALITY_STORAGE_KEY = 'beruang:image-quality';

export function getSavedImageQuality(): ImageQualityPreset {
  try {
    const raw = localStorage.getItem(IMAGE_QUALITY_STORAGE_KEY);
    if (raw === 'balanced' || raw === 'smaller' || raw === 'original') return raw;
  } catch {
    // Ignore storage access failures in private browsing.
  }
  return 'balanced';
}

export function setSavedImageQuality(preset: ImageQualityPreset): void {
  try {
    localStorage.setItem(IMAGE_QUALITY_STORAGE_KEY, preset);
  } catch {
    // Ignore storage access failures in private browsing.
  }
}

/**
 * Pure helper deciding how an image should be compressed based on preset, MIME type,
 * and whether it looks like a screenshot with crisp text.
 */
export function chooseCompressionPolicy(
  mimeType: string,
  fileName: string,
  preset: ImageQualityPreset = 'balanced',
  isAnimatedGif = false
): CompressionPolicy {
  const mime = (mimeType || '').toLowerCase();
  // Never flatten moving GIFs into a still frame.
  if (mime === 'image/gif' || isAnimatedGif) {
    return {
      skipCanvas: true,
      maxDimension: 2000,
      initialQuality: 1,
      minQuality: 1,
      targetBytes: Infinity,
      preserveOriginalIfSmaller: true,
    };
  }

  if (preset === 'original') {
    return {
      skipCanvas: true,
      maxDimension: 4096,
      initialQuality: 1,
      minQuality: 1,
      targetBytes: Infinity,
      preserveOriginalIfSmaller: true,
    };
  }

  const looksLikeScreenshot =
    mime === 'image/png' || /screenshot|screen.?shot|capture|snip/i.test(fileName);

  if (preset === 'smaller') {
    return {
      skipCanvas: false,
      maxDimension: 1400,
      initialQuality: looksLikeScreenshot ? 0.82 : 0.76,
      minQuality: looksLikeScreenshot ? 0.72 : 0.6,
      targetBytes: 220 * 1024,
      preserveOriginalIfSmaller: true,
    };
  }

  // Balanced (default): up to 2000px longest side, usually under ~300 KB,
  // keeping higher quality floor on screenshots so small text stays crisp.
  return {
    skipCanvas: false,
    maxDimension: 2000,
    initialQuality: looksLikeScreenshot ? 0.9 : 0.85,
    minQuality: looksLikeScreenshot ? 0.82 : 0.66,
    targetBytes: looksLikeScreenshot ? 520 * 1024 : 300 * 1024,
    preserveOriginalIfSmaller: true,
  };
}

/** Lightweight check for GIF87a/GIF89a multi-frame (animated) binaries. */
async function detectAnimatedGif(file: File): Promise<boolean> {
  if (file.type.toLowerCase() !== 'image/gif') return false;
  try {
    const buf = new Uint8Array(await file.slice(0, 262_144).arrayBuffer());
    // Count Graphic Control Extension blocks (0x21 0xF9 0x04) — >1 means animated
    let frames = 0;
    for (let i = 0; i < buf.length - 3; i++) {
      if (buf[i] === 0x21 && buf[i + 1] === 0xf9 && buf[i + 2] === 0x04) {
        frames++;
        if (frames > 1) return true;
      }
    }
    return true; // Preserve GIFs safely rather than risking flattening
  } catch {
    return true;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image.'));
    reader.readAsDataURL(blob);
  });
}

function encodeCanvas(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, quality);
  });
}

async function readDimensions(file: File): Promise<{ width: number; height: number }> {
  try {
    const bmp = await createImageBitmap(file);
    const dims = { width: bmp.width, height: bmp.height };
    bmp.close();
    return dims;
  } catch {
    return { width: 800, height: 600 };
  }
}

/**
 * Compresses an uploaded/pasted image on the device before saving.
 * - Balanced default: longest side 2000px, targeting ~300 KB (screenshots kept sharp).
 * - Uses WebP where supported, falls back to JPEG (e.g. older iPad Safari).
 * - Strips EXIF/GPS metadata by redrawing onto canvas.
 * - Preserves animated GIFs and keeps original if compressed comes out bigger.
 */
export async function compressImageToWebP(
  file: File,
  maxDimensionOverride?: number,
  qualityOverride?: number,
  presetOverride?: ImageQualityPreset
): Promise<CompressedImageResult> {
  const originalSizeBytes = file.size;
  const preset = presetOverride ?? getSavedImageQuality();
  const isAnimatedGif = await detectAnimatedGif(file);
  const policy = chooseCompressionPolicy(file.type, file.name, preset, isAnimatedGif);

  if (policy.skipCanvas) {
    const dims = await readDimensions(file);
    const dataUrl = await blobToDataUrl(file);
    return {
      blob: file,
      dataUrl,
      width: dims.width,
      height: dims.height,
      sizeKb: Math.max(1, Math.round(file.size / 1024)),
      sizeBytes: file.size,
      originalSizeBytes,
      contentType: file.type || 'image/jpeg',
      fileName: file.name,
    };
  }

  const maxDimension = maxDimensionOverride ?? policy.maxDimension;
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`“${file.name}” can’t be opened here. Try a JPG, PNG, or WebP.`);
  });

  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Could not initialize image compressor.');
  }

  // Redrawing on canvas strips hidden EXIF / GPS location metadata.
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // Detect WebP support; fall back to JPEG when browser silently returns PNG instead of WebP.
  let targetMime = 'image/webp';
  let quality = qualityOverride ?? policy.initialQuality;
  let blob = await encodeCanvas(canvas, targetMime, quality);
  if (!blob || blob.type !== 'image/webp') {
    targetMime = 'image/jpeg';
    blob = await encodeCanvas(canvas, targetMime, quality);
  }
  if (!blob) {
    throw new Error('Image compression failed.');
  }

  // Adaptive step-down toward targetBytes without dropping below minQuality (keeps screenshot text crisp).
  if (qualityOverride === undefined) {
    while (blob.size > policy.targetBytes && quality > policy.minQuality + 0.01) {
      quality = Math.max(policy.minQuality, Number((quality - 0.06).toFixed(2)));
      const next = await encodeCanvas(canvas, targetMime, quality);
      if (!next || next.size >= blob.size) break;
      blob = next;
    }
  }

  // Never store a compressed result that ended up bigger than the original file.
  // For PNG/WebP, keep the original whenever re-encoding grew the byte count.
  // For JPEG, step quality down slightly if needed before falling back to the original.
  let finalBlob: Blob = blob;
  const lowerMime = (file.type || '').toLowerCase();
  const isOriginalPngOrWebp =
    lowerMime === 'image/webp' ||
    lowerMime === 'image/png' ||
    lowerMime === 'image/x-png' ||
    /\.(?:png|webp)$/i.test(file.name);
  const isOriginalJpeg =
    lowerMime === 'image/jpeg' || lowerMime === 'image/jpg' || /\.jpe?g$/i.test(file.name);

  if (
    policy.preserveOriginalIfSmaller &&
    finalBlob.size >= file.size &&
    (isOriginalJpeg || isOriginalPngOrWebp) &&
    qualityOverride === undefined
  ) {
    // Try stepping quality down toward policy.minQuality (or 0.52 for JPEGs) so Balanced
    // actually compresses PNGs/WebPs when a slightly lower quality is smaller & still crisp.
    const floorQ = isOriginalJpeg ? 0.52 : Math.min(policy.minQuality, 0.78);
    let q = quality;
    while (finalBlob.size >= file.size && q > floorQ + 0.01) {
      q = Math.max(floorQ, Number((q - 0.06).toFixed(2)));
      const smaller = await encodeCanvas(canvas, targetMime, q);
      if (!smaller || smaller.size >= finalBlob.size) break;
      finalBlob = smaller;
    }
  }

  if (
    policy.preserveOriginalIfSmaller &&
    (isOriginalPngOrWebp || isOriginalJpeg) &&
    finalBlob.size >= file.size
  ) {
    finalBlob = file;
  }

  const fallbackMime = /\.png$/i.test(file.name)
    ? 'image/png'
    : /\.webp$/i.test(file.name)
      ? 'image/webp'
      : /\.jpe?g$/i.test(file.name)
        ? 'image/jpeg'
        : targetMime;
  const dataUrl = await blobToDataUrl(finalBlob);
  return {
    blob: finalBlob,
    dataUrl,
    width,
    height,
    sizeKb: Math.max(1, Math.round(finalBlob.size / 1024)),
    sizeBytes: finalBlob.size,
    originalSizeBytes,
    contentType: finalBlob.type || fallbackMime,
    fileName: file.name,
  };
}
