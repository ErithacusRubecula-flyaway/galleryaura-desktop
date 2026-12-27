export type Lang = 'de' | 'en';

class I18n {
  lang = $state<Lang>(navigator.language.startsWith('de') ? 'de' : 'en');
}
export const i18n = new I18n();

/** Both texts stand next to each other in the code, so none can go missing. */
export const tr = (de: string, en: string): string => (i18n.lang === 'de' ? de : en);

/** The core reports lists of errors in German. This turns the phrases it uses into English. */
const PHRASES: [RegExp, string][] = [
  [/Ursprungspfad ist belegt/g, 'The original place is taken'], [/Nicht mehr vorhanden/g, 'No longer there'], [/Ziel existiert bereits/g, 'Already exists at the target'],
  [/Quelldatei fehlt\.?/g, 'The source file is missing.'], [/Im Ziel liegt keine gleichnamige Datei mehr, die Quelle bleibt erhalten\./g, 'The target no longer has a file of that name, the source was kept.'],
  [/Im Ziel liegt ein Ordner mit diesem Namen\./g, 'The target has a folder of that name.'], [/Laufwerk nicht erreichbar\./g, 'The drive cannot be reached.'],
  [/Die Kopie ist unvollständig, die Quelle bleibt erhalten\./g, 'The copy is incomplete, the source was kept.'],
  [/Port (\d+) auf (\S+) konnte nicht gebunden werden\./g, 'Port $1 on $2 is not available.']
];
export const foreign = (text: string): string => (i18n.lang === 'de' ? text : PHRASES.reduce((t, [de, en]) => t.replace(de, en), text));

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
