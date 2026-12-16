"use client";

import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import { usePayment, useStored } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { invitationsFor } from "@/lib/identity";
import type { PaymentView } from "@/lib/types";
import { Icon } from "../icons";
import { Amounts, CopyField, LoadState, Notes, PaymentHeading, Progress, StatusTag } from "../payment-parts";
import { Shell } from "../shell";

/** Whether each invitation was used, refreshed while people join. */
function useUsed(codes: string[], refreshing: boolean): Record<string, boolean> {
  const [used, setUsed] = useState<Record<string, boolean>>({});
  const key = codes.join(",");
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = () =>
      Promise.all(key.split(",").map((c) => api.getInvitation(c).then((p) => [c, p.used] as const))).then(
        (pairs) => alive && setUsed(Object.fromEntries(pairs)),
        () => undefined,
      );
    void load();
    const timer = refreshing ? setInterval(load, 4000) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key, refreshing]);
  return used;
}

/** Real payments only: the company asks Fystack to send the deposit, and a person approves it there. */
function FystackDeposit({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  const [state, setState] = useState<"idle" | "asking" | "error" | "unauthorized">("idle");
  const ask = async () => {
    setState("asking");
    try {
      await api.requestDeposit(payment.id);
      setState("idle");
    } catch (e) {
      setState(e instanceof ApiFailure && e.code === "unauthorized" ? "unauthorized" : "error");
    }
  };
  const w = payment.withdrawal;
  const button = (label: string) => (
    <button type="button" className="btn btn-primary btn-big" onClick={ask} disabled={state === "asking"}>
      {label}
    </button>
  );
  return (
    <div className="fystack" aria-live="polite">
      {w === "none" && button(t.company.depositFystack)}
      {(w === "waiting_approval" || w === "sending") && (
        <div className={`withdrawal withdrawal-${w}`} role="status">
          <p className="state-line">
            <Icon name={w === "sending" ? "arrow" : "clock"} /> {t.company.withdrawal[w]}
          </p>
          <Progress />
        </div>
      )}
      {w === "done" && (
        <p className="state-line" role="status">
          <Icon name="check" /> {t.company.withdrawal.done}
        </p>
      )}
      {w === "failed" && (
        <>
          <p className="state-line error-line" role="alert">
            <Icon name="info" /> {t.company.withdrawal.failed}
          </p>
          {button(t.company.depositRetry)}
        </>
      )}
      {state === "error" && (
        <p className="error-line" role="alert">
          {t.company.depositError}
        </p>
      )}
      {state === "unauthorized" && (
        <p className="error-line" role="alert">
          {t.company.operatorOnly}
        </p>
      )}
    </div>
  );
}

export function CompanyScreen() {
  const { id } = useParams<{ id: string }>();
  const paymentId = Number(id);
  const { payment, error, refresh } = usePayment(paymentId);
  const codesJson = useStored(() => JSON.stringify(invitationsFor(paymentId)));
  const codes: string[] = codesJson ? (JSON.parse(codesJson) as string[]) : [];
  const origin = useStored(() => window.location.origin);
  const used = useUsed(codes, payment?.status === "enrolling");
  const { t } = useT();

  if (!payment)
    return (
      <Shell paymentId={paymentId}>
        <LoadState error={error} onRetry={refresh} />
      </Shell>
    );

  const beforeDeposit = payment.status === "enrolling" || payment.status === "preparing" || payment.status === "created";
  const demo = payment.simulatedDeposit;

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
          {payment.mailbox ? (
            <>
              {(demo || !beforeDeposit) && (
                <p className="state-line" role="status">
                  <Icon name={beforeDeposit ? "clock" : "check"} />
                  {beforeDeposit ? t.company.depositWaiting : t.company.depositDone}
                </p>
              )}
              <CopyField label={t.company.mailbox} value={payment.mailbox} />
              <p className="help">{t.company.mailboxHelp}</p>
              {!demo && (payment.status === "created" || payment.withdrawal !== "none") && <FystackDeposit payment={payment} />}
            </>
          ) : (
            <p className="state-line">
              <Icon name="clock" /> {t.company.mailboxPending}
            </p>
          )}
          {payment.status === "preparing" && <Progress label={t.status.preparing} />}
          <Notes payment={payment} />
        </section>

        <section className="panel" aria-labelledby="people-title">
          <h2 id="people-title">{t.company.people}</h2>
          <p className="big-num" aria-live="polite">
            {t.company.peopleOf(payment.enrolled, payment.members)}
          </p>
          <p className="state-line">
            <Icon name="hand" />
            {t.company.freezesWith(payment.threshold)}
          </p>
        </section>

        <section className="panel panel-wide" aria-labelledby="invite-title">
          <h2 id="invite-title">{t.company.invitations}</h2>
          <p className="help">{t.company.invitationsHelp}</p>
          {codes.length > 0 && origin ? (
            <ul className="invite-grid">
              {codes.map((code, i) => {
                const href = `/join/${code}`;
                const name = demo ? t.company.yourInvitation : t.company.invitationN(i + 1);
                return (
                  <li key={code} className="qr">
                    <QRCodeSVG value={origin + href} size={152} bgColor="#fffdf7" fgColor="#1b2530" marginSize={2} title={name} />
                    <span className="qr-name">{name}</span>
                    {code in used && (
                      <span className="qr-state">
                        <Icon name={used[code] ? "check" : "dot"} /> {used[code] ? t.company.used : t.company.unused}
                      </span>
                    )}
                    {!used[code] && (
                      <a href={href} className="text-link">
                        {t.company.openLink} <Icon name="arrow" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="help">{t.company.noInvitation}</p>
          )}
          {demo && <p className="help">{t.company.simulatedMembers(payment.members - 1)}</p>}
        </section>
      </div>
    </Shell>
  );
}
