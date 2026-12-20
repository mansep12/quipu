"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import { dateTime, duration, money } from "@/lib/format";
import { usePayment } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import type { PaymentView } from "@/lib/types";
import { Icon } from "../icons";
import { Countdown, Fact, HandsMeter, LoadState, PaymentHeading, Rounds, StatusTag, WhoLink } from "../payment-parts";
import { Shell } from "../shell";

type Step = "idle" | "confirm" | "sending" | "done" | "error" | "unauthorized";

/** A button that asks once before calling the server. */
function ConfirmAction({
  label,
  question,
  confirmLabel,
  doneText,
  run,
  onDone,
  tone = "primary",
}: {
  label: string;
  question: React.ReactNode;
  confirmLabel: string;
  doneText: string;
  run: () => Promise<unknown>;
  onDone: () => void;
  tone?: "primary" | "quiet";
}) {
  const { t } = useT();
  const [step, setStep] = useState<Step>("idle");
  const go = async () => {
    setStep("sending");
    try {
      await run();
      setStep("done");
      onDone();
    } catch (e) {
      setStep(e instanceof ApiFailure && e.code === "unauthorized" ? "unauthorized" : "error");
    }
  };
  return (
    <div className="confirm-action" aria-live="polite">
      {step === "idle" && (
        <button type="button" className={`btn btn-${tone} btn-big`} onClick={() => setStep("confirm")}>
          {label}
        </button>
      )}
      {(step === "confirm" || step === "sending" || step === "error" || step === "unauthorized") && (
        <div className="confirm-box" role="group" aria-label={label}>
          <div className="confirm-question">{question}</div>
          {(step === "error" || step === "unauthorized") && (
            <p className="error-line" role="alert">
              <Icon name="info" /> {step === "error" ? t.contractor.error : t.contractor.operatorOnly}
            </p>
          )}
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={go} disabled={step === "sending"} autoFocus>
              {step === "sending" ? t.contractor.sending : confirmLabel}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setStep("idle")} disabled={step === "sending"}>
              {t.common.cancel}
            </button>
          </div>
        </div>
      )}
      {step === "done" && (
        <p className="state-line" role="status">
          <Icon name="check" /> {doneText}
        </p>
      )}
    </div>
  );
}

function Actions({ payment, refresh }: { payment: PaymentView; refresh: () => void }) {
  const { t, lang } = useT();
  const roundsLeft = 3 - payment.round;
  const declare = (
    <ConfirmAction
      label={t.contractor.declare}
      question={
        <>
          <h3>{t.contractor.confirmTitle}</h3>
          <p>{t.contractor.confirmBody(payment.members, duration(payment.waitSeconds * 1000), payment.threshold)}</p>
        </>
      }
      confirmLabel={t.contractor.confirm}
      doneText={t.contractor.sent}
      run={() => api.declare(payment.id)}
      onDone={refresh}
    />
  );

  switch (payment.status) {
    case "enrolling":
    case "preparing":
    case "created":
      return (
        <p className="state-line">
          <Icon name="clock" /> {t.statusLong[payment.status]} {t.contractor.notYet}
        </p>
      );
    case "funded":
      return (
        <div className="action-block">
          <h2>{t.contractor.question}</h2>
          {declare}
          <p className="help">{t.contractor.roundsLeft(roundsLeft)}</p>
        </div>
      );
    case "waiting":
      return (
        <p className="state-line">
          <Icon name="clock" /> {t.contractor.waiting}
        </p>
      );
    case "frozen": {
      const rest = money(Number(payment.total) - Number(payment.wages), lang);
      return (
        <div className="action-block">
          <h2>{t.contractor.frozenTitle}</h2>
          <ol className="ways">
            <li className="way">
              <h3>{t.contractor.wayPayTitle}</h3>
              <p>{t.contractor.wayPay}</p>
              {roundsLeft > 0 ? (
                <>
                  {declare}
                  <p className="help">{t.contractor.roundsLeft(roundsLeft)}</p>
                </>
              ) : (
                <p className="help">{t.contractor.noRounds}</p>
              )}
            </li>
            <li className="way">
              <h3>{t.contractor.wayAcceptTitle}</h3>
              <p>{t.contractor.wayAccept(money(payment.wages, lang), rest)}</p>
              <ConfirmAction
                label={t.contractor.accept}
                question={<p>{t.contractor.acceptConfirm}</p>}
                confirmLabel={t.contractor.acceptYes}
                doneText={t.contractor.accepted}
                run={() => api.settle(payment.id)}
                onDone={refresh}
                tone="quiet"
              />
            </li>
          </ol>
          <p className="help">
            <Icon name="clock" /> {payment.deadline && t.contractor.deadlineNote(dateTime(payment.deadline, lang))}
          </p>
        </div>
      );
    }
    default:
      return (
        <p className="state-line">
          <Icon name="check" /> {t.contractor.finished} {t.statusLong[payment.status]}
        </p>
      );
  }
}

export function ContractorScreen() {
  const { id } = useParams<{ id: string }>();
  const paymentId = Number(id);
  const { payment, error, refresh } = usePayment(paymentId);
  const { t } = useT();

  return (
    <Shell paymentId={paymentId} payment={payment}>
      {!payment ? (
        <LoadState error={error} onRetry={refresh} />
      ) : (
        <>
          <PaymentHeading payment={payment} />
          <p className="view-title">
            <StatusTag status={payment.status} />
            <span>{t.contractor.title}</span>
          </p>
          <div className="contractor-grid">
            <section className={`panel panel-action panel-${payment.status}`}>
              <Actions payment={payment} refresh={refresh} />
            </section>
            <aside className="ledger">
              <dl>
                <Fact label={t.payment.remaining}>
                  <Countdown payment={payment} />
                </Fact>
                <Fact label={t.payment.hands}>
                  <HandsMeter reports={payment.reports} threshold={payment.threshold} size="sm" />
                </Fact>
                <Fact label={payment.round ? t.payment.round(payment.round) : t.payment.noRound}>
                  <Rounds used={payment.round} />
                </Fact>
              </dl>
              <WhoLink payment={payment} />
              <p className="help">
                <Icon name="info" /> {t.contractor.demoSigner}
              </p>
            </aside>
          </div>
        </>
      )}
    </Shell>
  );
}
