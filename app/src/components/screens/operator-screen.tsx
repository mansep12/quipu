"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useState, type FormEvent } from "react";
import { api, ApiFailure } from "@/lib/api";
import { useStored } from "@/lib/hooks";
import { useT, useTitle } from "@/lib/i18n";
import { saveInvitations } from "@/lib/identity";
import type { PaymentCreated } from "@/lib/types";
import { Icon } from "../icons";
import { Shell } from "../shell";

type Step = { k: "token"; wrong?: boolean } | { k: "form" } | { k: "done"; created: PaymentCreated };

function TokenForm({ wrong, onDone }: { wrong?: boolean; onDone: () => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(wrong ?? false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const token = String(new FormData(e.currentTarget).get("token") ?? "");
    setBusy(true);
    try {
      await api.operatorLogin(token);
      onDone();
    } catch {
      setError(true);
      setBusy(false);
    }
  };
  return (
    <form className="panel form" onSubmit={submit}>
      <label className="field">
        <span>{t.operator.token}</span>
        <input name="token" type="password" autoComplete="off" required aria-invalid={error || undefined} aria-describedby={error ? "token-error" : undefined} />
      </label>
      {error && (
        <p id="token-error" className="error-line" role="alert">
          {t.operator.wrongToken}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {t.operator.enter}
      </button>
    </form>
  );
}

function PaymentForm({ onCreated, onUnauthorized }: { onCreated: (c: PaymentCreated) => void; onUnauthorized: () => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"invalid" | "failed" | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const total = String(f.get("total"));
    const wages = String(f.get("wages"));
    const waitSeconds = Math.round(Number(f.get("wait")) * 60);
    const realPeople = Number(f.get("people"));
    if (!(Number(wages) > 0 && Number(wages) <= Number(total) && waitSeconds >= 60 && waitSeconds <= 30 * 86400)) {
      setError("invalid");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createPayment({ total, wages, waitSeconds, realPeople });
      saveInvitations(created.paymentId, created.invitations);
      onCreated(created);
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiFailure && err.code === "unauthorized") onUnauthorized();
      else setError(err instanceof ApiFailure && err.code === "invalid_input" ? "invalid" : "failed");
    }
  };
  return (
    <form className="panel form" onSubmit={submit}>
      <h2>{t.operator.formTitle}</h2>
      <div className="field-row">
        <label className="field">
          <span>{t.operator.total}</span>
          <input name="total" type="number" min="0.0000001" step="any" defaultValue="100" required inputMode="decimal" />
        </label>
        <label className="field">
          <span>{t.operator.wages}</span>
          <input name="wages" type="number" min="0.0000001" step="any" defaultValue="70" required inputMode="decimal" />
        </label>
        <label className="field">
          <span>{t.operator.wait}</span>
          <input name="wait" type="number" min="1" max="43200" step="1" defaultValue="2" required inputMode="numeric" />
        </label>
        <label className="field">
          <span>{t.operator.people}</span>
          <input name="people" type="number" min="1" max="1024" step="1" defaultValue="3" required inputMode="numeric" />
        </label>
      </div>
      {error && (
        <p className="error-line" role="alert">
          <Icon name="info" /> {error === "invalid" ? t.operator.invalid : t.operator.failed}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? t.operator.creating : t.operator.create}
      </button>
    </form>
  );
}

export function OperatorScreen() {
  const { t } = useT();
  useTitle(t.operator.title);
  const [step, setStep] = useState<Step>({ k: "token" });
  const origin = useStored(() => window.location.origin);

  return (
    <Shell>
      <h1 className="operator-title">{t.operator.title}</h1>
      <div aria-live="polite">
        {step.k === "token" && <TokenForm wrong={step.wrong} onDone={() => setStep({ k: "form" })} />}
        {step.k === "form" && (
          <PaymentForm onCreated={(created) => setStep({ k: "done", created })} onUnauthorized={() => setStep({ k: "token", wrong: true })} />
        )}
        {step.k === "done" && (
          <section className="panel" aria-labelledby="inv-title">
            <h2 id="inv-title">{t.company.invitations}</h2>
            <p className="help">{t.operator.invitationsHelp}</p>
            <ul className="invite-grid">
              {step.created.invitations.map((code, i) => (
                <li key={code} className="qr">
                  {origin && (
                    <QRCodeSVG value={`${origin}/join/${code}`} size={176} bgColor="#fffdf7" fgColor="#1b2530" marginSize={2} title={t.company.invitationN(i + 1)} />
                  )}
                  <span className="qr-name">{t.company.invitationN(i + 1)}</span>
                </li>
              ))}
            </ul>
            <Link href={`/p/${step.created.paymentId}/company`} className="btn btn-quiet">
              {t.operator.openCompany} <Icon name="arrow" />
            </Link>
          </section>
        )}
      </div>
    </Shell>
  );
}
