import { t } from '../i18n/translations.ts';
import type { ShowToast } from '../types/workspace';

export async function copyText(text: string, success: string, notify: ShowToast) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    notify(t('toast.copyFailed'));
    return;
  }
  notify(success);
}
