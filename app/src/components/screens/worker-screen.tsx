"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import type { Identity } from "@/lib/alarm";
import { duration } from "@/lib/format";
import { useNow, useOnline, usePayment, useStored } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { identityFor, markReported, reportedRounds } from "@/lib/identity";
import { createReportInWorker } from "@/lib/report";
import { Icon, type IconName } from "../icons";
import { Progress } from "../payment-parts";
import { QuietShell } from "../shell";

type Flow = "idle" | "confirm" | "preparing" | "sending" | "sent" | "failed" | "offline" | "already";

function Message({ icon, title, help, children }: { icon: IconName; title: string; help?: string; children?: React.ReactNode }) {
  return (
    <div className="quiet-message">
      <span className="quiet-message-icon" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <p className="quiet-message-title">{title}</p>
      {help && <p className="help">{help}</p>}
      {children}
    </div>
  );
}

function useCommitments(groupId: number | undefined) {
  const [state, setState] = useState<{ groupId: number; list: string[] } | null>(null);
  useEffect(() => {
    if (groupId === undefined) return;
    let alive = true;
    api.getMembers(groupId).then(
      (m) => alive && setState({ groupId, list: m.commitments }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [groupId]);
  return state && state.groupId === groupId ? state.list : null;
}

export function WorkerScreen() {
  const { paymentId: idParam } = useParams<{ paymentId: string }>();
  const paymentId = Number(idParam);
  const { t } = useT();
  const { payment, error, refresh } = usePayment(paymentId);
  const online = useOnline();
  const now = useNow();
  const [flow, setFlow] = useState<Flow>("idle");
  const groupId = payment?.groupId;
  const identityJson = useStored(() => {
    if (groupId === undefined) return null;
    const id = identityFor(groupId);
    return id ? JSON.stringify(id) : null;
  });
  const identity = identityJson ? (JSON.parse(identityJson) as Identity) : null;
  const commitments = useCommitments(groupId);
  const reported = useStored(() => (payment ? String(reportedRounds(paymentId).includes(payment.round)) : null));

  const send = async () => {
    if (!payment || !identity || !commitments) return;
    const round = payment.round;
    setFlow("preparing");
    let report;
    try {
      report = await createReportInWorker({ secret: identity.secret, commitments, topic: payment.topic });
    } catch {
      setFlow("failed");
      return;
    }
    setFlow("sending");
    try {
      await api.sendReport({ paymentId, proof: report.proof, code: report.code });
      markReported(paymentId, round);
      setFlow("sent");
    } catch (e) {
      const code = e instanceof ApiFailure ? e.code : "network";
      if (code === "already_reported") {
        markReported(paymentId, round);
        setFlow("already");
      } else if (code === "network") setFlow("offline");
      else if (code === "too_late" || code === "wrong_status") {
        setFlow("idle");
        refresh();
      } else setFlow("failed");
    }
  };

  let body: React.ReactNode;
  const open =
    payment?.status === "waiting" && payment.waitEndsAt !== null && new Date(payment.waitEndsAt).getTime() > now;

  if (flow === "preparing" || flow === "sending") {
    body = (
      <div role="status" className="quiet-message">
        <p className="quiet-message-title">{flow === "preparing" ? t.worker.preparing : t.worker.sending}</p>
        <div className="progress progress-indeterminate" aria-hidden="true">
          <span />
        </div>
        {flow === "preparing" && <p className="help">{t.worker.preparingHelp}</p>}
      </div>
    );
  } else if (flow === "sent") {
    body = <Message icon="check" title={t.worker.sent} help={t.worker.sentHelp} />;
  } else if (flow === "offline" || !online || (!payment && error === "network")) {
    body = (
      <Message icon="offline" title={t.worker.offline} help={t.worker.offlineHelp}>
        <button
          type="button"
          className="btn btn-quiet btn-big"
          onClick={() => {
            setFlow("idle");
            refresh();
          }}
        >
          {t.common.retry}
        </button>
      </Message>
    );
  } else if (!payment) {
    body = error ? (
      <Message icon="info" title={t.common.notFound} />
    ) : (
      <p className="help" role="status">
        {t.common.loading}
      </p>
    );
  } else if (!identity || (commitments && !commitments.includes(identity.commitment))) {
    body = <Message icon="info" title={t.worker.notMember} help={t.worker.notMemberHelp} />;
  } else if (flow === "already" || (reported === "true" && payment.round > 0)) {
    body = <Message icon="check" title={t.worker.already} help={t.worker.alreadyHelp} />;
  } else if (["enrolling", "preparing", "created", "funded"].includes(payment.status)) {
    const preparing = payment.status === "enrolling" || payment.status === "preparing";
    body = (
      <Message icon="check" title={t.worker.inGroup} help={t.worker.inGroupHelp}>
        {preparing && (
          <div className="quiet-progress">
            <p className="help">{t.worker.preparingPayment}</p>
            <Progress />
          </div>
        )}
      </Message>
    );
  } else if (!open) {
    body = <Message icon="clock" title={t.worker.closed} help={t.worker.closedHelp} />;
  } else if (flow === "failed") {
    body = (
      <Message icon="info" title={t.worker.failed} help={t.worker.failedHelp}>
        <button type="button" className="btn btn-primary btn-big" onClick={send}>
          {t.common.retry}
        </button>
      </Message>
    );
  } else if (flow === "confirm") {
    body = (
      <div className="quiet-confirm" role="group" aria-labelledby="confirm-title">
        <p id="confirm-title" className="quiet-message-title">
          {t.worker.confirmTitle}
        </p>
        <p>{t.worker.confirmBody}</p>
        <div className="btn-stack">
          <button type="button" className="btn btn-primary btn-big" onClick={send} disabled={!commitments} autoFocus>
            {t.worker.confirm}
          </button>
          <button type="button" className="btn btn-quiet btn-big" onClick={() => setFlow("idle")}>
            {t.worker.back}
          </button>
        </div>
      </div>
    );
  } else {
    body = (
      <div className="quiet-question">
        <p className="quiet-ask">{t.worker.question}</p>
        <button type="button" className="btn btn-primary btn-big" onClick={() => setFlow("confirm")}>
          {t.worker.notPaid}
        </button>
        <p className="help">{t.worker.ifPaid}</p>
      </div>
    );
  }

  return (
    <QuietShell>
      <h1 className="quiet-title">{t.worker.title}</h1>
      {payment && <p className="quiet-service">{payment.serviceName}</p>}
      <div className="quiet-body" aria-live="polite">
        {body}
      </div>
      {open && payment?.waitEndsAt && (flow === "idle" || flow === "confirm") && (
        <p className="help quiet-time">
          <Icon name="clock" /> {t.worker.timeLeft(duration(new Date(payment.waitEndsAt).getTime() - now))}
        </p>
      )}
    </QuietShell>
  );
}
