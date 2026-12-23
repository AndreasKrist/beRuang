import { lensBlur, type LensJob } from '../model/lens';

/* Runs next to the page, so a slider never has to wait for a blur. */
const here = self as unknown as { onmessage: ((e: MessageEvent<LensJob>) => void) | null; postMessage: (px: Uint8ClampedArray, move: Transferable[]) => void };
here.onmessage = ({ data }) => {
  const px = lensBlur(data);
  here.postMessage(px, [px.buffer as ArrayBuffer]);
};
