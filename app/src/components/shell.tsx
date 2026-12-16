"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { isMock } from "@/lib/api";
import { APP_NAME } from "@/lib/brand";
import { useT } from "@/lib/i18n";
import { Icon } from "./icons";
import { LangSwitch } from "./lang-switch";
import { RoleNav } from "./role-nav";

export function MockBanner() {
  const { t } = useT();
  if (!isMock) return null;
  return (
    <p className="mock-banner">
      <Icon name="info" /> {t.common.mock}
    </p>
  );
}

export function BrandMark() {
  const { lang } = useT();
  return (
    <Link href="/" className="brand">
      <span className="brand-mark" aria-hidden="true">
        <Icon name="hand" />
      </span>
      <span>{APP_NAME[lang]}</span>
    </Link>
  );
}

/** Frame for the public, company and contractor screens. */
export function Shell({ children, paymentId }: { children: ReactNode; paymentId?: number }) {
  const { t } = useT();
  return (
    <>
      <a href="#main" className="skip-link">
        {t.common.skip}
      </a>
      <MockBanner />
      <header className="site-header">
        <div className="wrap header-row">
          <BrandMark />
          {paymentId !== undefined && <RoleNav paymentId={paymentId} />}
          <LangSwitch />
        </div>
      </header>
      <main id="main" className="wrap main">
        {children}
      </main>
      <footer className="wrap site-footer">
        <p>{t.common.testnet}</p>
      </footer>
    </>
  );
}

/** Plain frame for the worker's phone: no product name in large type, nothing alarming. */
export function QuietShell({ children }: { children: ReactNode }) {
  return (
    <>
      <MockBanner />
      <div className="quiet-top">
        <LangSwitch />
      </div>
      <main id="main" className="quiet-main">
        {children}
      </main>
    </>
  );
}
