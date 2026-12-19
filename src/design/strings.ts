import { useLanguage } from '../i18n/translations';
import { tables, type StringKey } from './words';

export type { StringKey };
export type Say = (key: StringKey, vars?: Record<string, string | number>) => string;

export function useSay(): Say {
  const [lang] = useLanguage();
  const table = tables[lang];
  return (key, vars) => table[key].replace(/\{(\w+)\}/g, (all, name: string) => String(vars?.[name] ?? all));
}
