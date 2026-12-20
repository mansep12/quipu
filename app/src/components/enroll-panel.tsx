"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useStored, useUsed } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { hasJoined, invitationsFor } from "@/lib/identity";
import type { PaymentView } from "@/lib/types";
import { Icon } from "./icons";

const Code = ({ value, title }: { value: string; title: string }) => <QRCodeSVG value={value} size={168} bgColor="#ffffff" fgColor="#28171f" marginSize={2} title={title} />;

/** The one next step of a fresh demo: the missing workers join the list. */
export function EnrollPanel({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  const codesJson = useStored(() => JSON.stringify(invitationsFor(payment.id)));
  const codes: string[] = codesJson ? (JSON.parse(codesJson) as string[]) : [];
  const joined = useStored(() => (hasJoined(payment.id) ? "yes" : null));
  const origin = useStored(() => window.location.origin);
  const enrolling = payment.status === "enrolling" && payment.simulatedDeposit;
  const used = useUsed(codes.length > 1 && enrolling ? codes : [], enrolling);
  if (!enrolling || !codes.length || !origin) return null;

  if (codes.length === 1) {
    if (joined) return null;
    const href = `/join/${codes[0]}`;
    return (
      <section className="enroll" aria-labelledby="enroll-title">
        <div className="enroll-copy">
          <h2 id="enroll-title">{t.enroll.title}</h2>
          <p>{t.enroll.body(payment.members, payment.simulatedMembers)}</p>
          <Link href={href} className="btn btn-primary btn-big">
            {t.enroll.here} <Icon name="arrow" />
          </Link>
          <p className="help">{t.enroll.phoneHint}</p>
        </div>
        <figure className="qr">
          <Code value={origin + href} title={t.enroll.scan} />
          <figcaption>{t.enroll.scan}</figcaption>
        </figure>
      </section>
    );
  }

  return (
    <section className="panel" aria-labelledby="enroll-title">
      <h2 id="enroll-title">{t.enroll.titleMany}</h2>
      <p>{t.enroll.bodyMany(payment.members, payment.simulatedMembers)}</p>
      <ul className="invite-grid">
        {codes.map((code, i) => (
          <li key={code} className="qr">
            <Code value={`${origin}/join/${code}`} title={t.company.invitationN(i + 1)} />
            <span className="qr-name">{t.company.invitationN(i + 1)}</span>
            {code in used && (
              <span className="qr-state">
                <Icon name={used[code] ? "check" : "dot"} /> {used[code] ? t.company.used : t.company.unused}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
