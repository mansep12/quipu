"use client";

import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usePayment, useStored } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { demoInvitation } from "@/lib/identity";
import { Icon } from "../icons";
import { Amounts, CopyField, LoadState, Notes, PaymentHeading, StatusTag } from "../payment-parts";
import { Shell } from "../shell";

function useRegistered(groupId: number | undefined): number | null {
  const [count, setCount] = useState<{ groupId: number; n: number } | null>(null);
  useEffect(() => {
    if (groupId === undefined) return;
    let alive = true;
    const load = () =>
      api.getMembers(groupId).then(
        (m) => alive && setCount({ groupId, n: m.commitments.length }),
        () => undefined,
      );
    void load();
    const timer = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [groupId]);
  return count && count.groupId === groupId ? count.n : null;
}

export function CompanyScreen() {
  const { id } = useParams<{ id: string }>();
  const paymentId = Number(id);
  const { payment, error, refresh } = usePayment(paymentId);
  const registered = useRegistered(payment?.groupId);
  const invitation = useStored(() => demoInvitation(paymentId));
  const origin = useStored(() => window.location.origin);
  const { t } = useT();

  if (!payment)
    return (
      <Shell paymentId={paymentId}>
        <LoadState error={error} onRetry={refresh} />
      </Shell>
    );

  const deposited = payment.status !== "created";
  const inviteUrl = invitation && origin ? `${origin}/join/${invitation}?p=${paymentId}` : null;

  return (
    <Shell paymentId={paymentId}>
      <PaymentHeading payment={payment} />
      <p className="view-title">
        <StatusTag status={payment.status} />
        <span>{t.company.title}</span>
      </p>
      <div className="panels">
        <section className="panel" aria-labelledby="deposit-title">
          <h2 id="deposit-title">{t.company.deposit}</h2>
          <dl className="facts-row">
            <Amounts payment={payment} />
          </dl>
          <p className="state-line" role="status">
            <Icon name={deposited ? "check" : "clock"} />
            {deposited ? t.company.depositDone : t.company.depositWaiting}
          </p>
          <CopyField label={t.company.mailbox} value={payment.mailbox} />
          <p className="help">{t.company.mailboxHelp}</p>
          <Notes payment={payment} />
        </section>

        <section className="panel" aria-labelledby="people-title">
          <h2 id="people-title">{t.company.people}</h2>
          <p className="big-num" aria-live="polite">
            {registered === null ? "…" : t.company.peopleOf(registered, payment.members)}
          </p>
          <p className="state-line">
            <Icon name="hand" />
            {t.company.freezesWith(payment.threshold)}
          </p>
        </section>

        <section className="panel panel-wide" aria-labelledby="invite-title">
          <h2 id="invite-title">{t.company.invitations}</h2>
          <p className="help">{t.company.invitationsHelp}</p>
          {inviteUrl ? (
            <div className="invite">
              <figure className="qr">
                <QRCodeSVG value={inviteUrl} size={176} bgColor="#fffdf7" fgColor="#1b2530" marginSize={2} title={t.company.yourInvitation} />
                <figcaption>{t.company.yourInvitation}</figcaption>
              </figure>
              <div className="invite-side">
                <a href={inviteUrl} className="btn btn-quiet">
                  {t.company.openLink} <Icon name="arrow" />
                </a>
                <p className="help">{t.company.simulatedMembers(payment.members - 1)}</p>
              </div>
            </div>
          ) : (
            <p className="help">{t.company.noInvitation}</p>
          )}
        </section>
      </div>
    </Shell>
  );
}
