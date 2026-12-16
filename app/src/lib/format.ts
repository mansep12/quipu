import type { Lang } from "./i18n";

const locale = (lang: Lang) => (lang === "es" ? "es-CL" : "en-US");

export const money = (amount: string | number, lang: Lang) =>
  `${Number(amount).toLocaleString(locale(lang), { maximumFractionDigits: 7 })} USDC`;

/** "1 min 05 s", "47 h 12 min" */
export function duration(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min ${String(sec).padStart(2, "0")} s`;
  return `${sec} s`;
}

/** Short countdown for big displays: "1:42" or "47:12:05" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export const dateTime = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(locale(lang), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

