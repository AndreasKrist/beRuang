import { readTrace, TRACE_KINDS, type TraceData, type TracedColor, type TraceKind } from './model/trace';

/** Reads the colors of a picture as shapes. The library is only loaded when somebody traces something. */
export async function tracePicture(picture: Blob, kind: TraceKind, colors: number): Promise<{ colors: TracedColor[]; width: number; height: number }> {
  const { default: tracer } = await import('imagetracerjs');
  const { options, most } = TRACE_KINDS[kind];
  const bitmap = await createImageBitmap(picture);
  const scale = Math.min(1, most / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Let the button show that it is working before the browser gets busy.
  await new Promise((r) => setTimeout(r, 30));
  const data = tracer.imagedataToTracedata(c.getImageData(0, 0, canvas.width, canvas.height), { ...options, numberofcolors: colors, colorsampling: 2, mincolorratio: 0, layering: 0, linefilter: true }) as TraceData;
  return { colors: readTrace(data), width: canvas.width, height: canvas.height };
}
