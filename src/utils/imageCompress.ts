export interface CompressedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  sizeKb: number;
}

/**
 * Compresses any uploaded image in the browser to crisp WebP (~80–160 KB)
 * so 1 GB of free Convex storage can hold thousands of moodboard photos.
 */
export async function compressImageToWebP(
  file: File,
  maxDimension = 1280,
  quality = 0.82
): Promise<CompressedImageResult> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`“${file.name}” can’t be opened here. Try a JPG or PNG.`);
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

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Image compression failed.'))),
      'image/webp',
      quality
    );
  });

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read compressed image.'));
    reader.readAsDataURL(blob);
  });

  return {
    blob,
    dataUrl,
    width,
    height,
    sizeKb: Math.max(1, Math.round(blob.size / 1024)),
  };
}
