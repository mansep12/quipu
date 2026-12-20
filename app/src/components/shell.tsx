"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { isMock } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { PaymentView } from "@/lib/types";
import { Icon } from "./icons";
import { LangSwitch } from "./lang-switch";
import { Logo } from "./logo";
import { RoleNav } from "./role-nav";
import { Stages } from "./stages";

export function MockBanner() {
  const { t } = useT();
  if (!isMock) return null;
  return (
    <p className="mock-banner">
      <Icon name="info" /> {t.common.mock}
    </p>
  );
}

/** Frame shared by every screen. A screen about a payment hands it over, null while it loads, to show its stages. */
export function Shell({ children, paymentId, payment }: { children: ReactNode; paymentId?: number; payment?: PaymentView | null }) {
  const { t } = useT();
  return (
    <>
      <a href="#main" className="skip-link">
        {t.common.skip}
      </a>
      <MockBanner />
      <header className="site-header">
        <div className="wrap header-row">
          <Link href="/" className="brand">
            <Logo />
          </Link>
          {paymentId !== undefined && <RoleNav paymentId={paymentId} />}
          <LangSwitch />
        </div>
      </header>
      {payment !== undefined && <Stages payment={payment} />}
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
