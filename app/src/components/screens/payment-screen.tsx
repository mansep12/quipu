"use client";

import { useParams } from "next/navigation";
import { dateTime } from "@/lib/format";
import { usePayment } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { Amounts, Countdown, Fact, History, LoadState, Notes, PaymentHeading, Rounds, WhoLink } from "../payment-parts";
import { EnrollPanel, NextStep } from "../enroll-panel";
import { Shell } from "../shell";
import { StatusBoard } from "../status-board";

export function PaymentScreen() {
  const { id } = useParams<{ id: string }>();
  const paymentId = Number(id);
  const { payment, error, refresh } = usePayment(paymentId);
  const { t, lang } = useT();

  return (
    <Shell paymentId={paymentId} payment={payment}>
      {!payment ? (
        <LoadState error={error} onRetry={refresh} />
      ) : (
        <>
          <PaymentHeading payment={payment} />
          <div className="payment-grid">
            <div className="board-column">
              <StatusBoard payment={payment} />
              <EnrollPanel payment={payment} />
              <NextStep payment={payment} />
              <WhoLink payment={payment} />
            </div>
            <aside className="ledger">
              <dl>
                <Fact label={t.payment.remaining}>
                  <Countdown payment={payment} />
                </Fact>
                <Amounts payment={payment} />
                <Fact label={payment.round ? t.payment.round(payment.round) : t.payment.noRound}>
                  <Rounds used={payment.round} />
                </Fact>
                <Fact label={t.payment.deadline}>
                  {payment.deadline ? (
                    <span className="num">{dateTime(payment.deadline, lang)}</span>
                  ) : (
                    <span className="countdown-idle">{t.payment.deadlinePending}</span>
                  )}
                </Fact>
              </dl>
              <Notes payment={payment} />
            </aside>
          </div>
          <History payment={payment} />
        </>
      )}
    </Shell>
  );
}
