"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useStored, useUsed } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { hasJoined, invitationsFor, reportedRounds } from "@/lib/identity";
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

/** What a visitor of the demo does next, once the payment exists. */
export function NextStep({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  const mine = useStored(() => (hasJoined(payment.id) && !reportedRounds(payment.id).includes(payment.round) ? "yes" : null));
  if (!payment.simulatedDeposit) return null;
  const contractor = `/p/${payment.id}/contractor`;
  const steps: Partial<Record<PaymentView["status"], { title: string; body: string; go?: string; href?: string }>> = {
    funded: { ...t.next.funded, href: contractor },
    waiting: mine ? { ...t.next.waiting, href: `/w/${payment.id}` } : { title: t.next.waitingOthers.title, body: t.next.waitingOthers.body(payment.threshold) },
    frozen: { ...t.next.frozen, href: contractor },
    paid: { ...t.next.over, href: "/" },
    settled: { ...t.next.over, href: "/" },
    refunded: { ...t.next.over, href: "/" },
  };
  const step = steps[payment.status];
  if (!step) return null;
  return (
    <section className="enroll" aria-labelledby="next-title">
      <div className="enroll-copy">
        <h2 id="next-title">{step.title}</h2>
        <p>{step.body}</p>
        {step.href && (
          <Link href={step.href} className="btn btn-primary btn-big">
            {step.go} <Icon name="arrow" />
          </Link>
        )}
      </div>
    </section>
  );
}
