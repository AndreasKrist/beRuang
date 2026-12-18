import type { ShowToast } from '../types/workspace';

export async function copyText(text: string, success: string, notify: ShowToast) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    notify('Copy unavailable. Select the text and copy it manually.');
    return;
  }
  notify(success);
}
