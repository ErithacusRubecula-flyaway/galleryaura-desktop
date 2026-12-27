export type Lang = 'de' | 'en';

class I18n {
  lang = $state<Lang>(navigator.language.startsWith('de') ? 'de' : 'en');
}
export const i18n = new I18n();

/** Both texts stand next to each other in the code, so none can go missing. */
export const tr = (de: string, en: string): string => (i18n.lang === 'de' ? de : en);

export const locale = (): string => (i18n.lang === 'de' ? 'de-DE' : 'en-GB');
export const num = (n: number): string => n.toLocaleString(locale());
export const photos = (n: number): string => `${num(n)} ${n === 1 ? tr('Bild', 'photo') : tr('Bilder', 'photos')}`;

export function bytes(n: number): string {
  if (n < 1024 * 1024) return `${num(Math.max(1, Math.round(n / 1024)))} KB`;
  return `${(n / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`;
}
/** Seconds since epoch or ISO text. */
export function date(value: number | string | null | undefined, time = false): string {
  if (value == null || value === '') return '–';
  const d = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(d.getTime()) ? '–' : d.toLocaleString(locale(), { dateStyle: 'medium', ...(time ? { timeStyle: 'short' } : {}) });
}
