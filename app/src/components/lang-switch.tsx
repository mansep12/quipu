"use client";

import { setLang, useT, type Lang } from "@/lib/i18n";

const options: { value: Lang; label: string }[] = [
  { value: "es", label: "ES" },
  { value: "en", label: "EN" },
];

export function LangSwitch() {
  const { t, lang } = useT();
  return (
    <div role="group" aria-label={t.common.language} className="lang-switch">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={lang === o.value}
          lang={o.value}
          onClick={() => setLang(o.value)}
        >
          <span aria-hidden="true">{o.label}</span>
          <span className="sr-only">{o.value === "es" ? "Español" : "English"}</span>
        </button>
      ))}
    </div>
  );
}
