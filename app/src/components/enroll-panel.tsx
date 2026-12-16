"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useStored } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { hasJoined, invitationsFor } from "@/lib/identity";
import type { PaymentView } from "@/lib/types";
import { Icon } from "./icons";

/** The one next step of a fresh demo: join the list as the missing worker. */
export function EnrollPanel({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  const code = useStored(() => (hasJoined(payment.id) ? null : (invitationsFor(payment.id)[0] ?? null)));
  const origin = useStored(() => window.location.origin);
  if (payment.status !== "enrolling" || !payment.simulatedDeposit || !code || !origin) return null;
  const href = `/join/${code}`;
  return (
    <section className="enroll" aria-labelledby="enroll-title">
      <div className="enroll-copy">
        <h2 id="enroll-title">{t.enroll.title}</h2>
        <p>{t.enroll.body(payment.members, payment.members - 1)}</p>
        <Link href={href} className="btn btn-primary btn-big">
          {t.enroll.here} <Icon name="arrow" />
        </Link>
        <p className="help">{t.enroll.phoneHint}</p>
      </div>
      <figure className="qr">
        <QRCodeSVG value={origin + href} size={168} bgColor="#fffdf7" fgColor="#1b2530" marginSize={2} title={t.enroll.scan} />
        <figcaption>{t.enroll.scan}</figcaption>
      </figure>
    </section>
  );
}
