"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { clock, dateTime, duration, money } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import type { PaymentStatus, PaymentView } from "@/lib/types";
import { Icon, type IconName } from "./icons";

export const statusIcon: Record<PaymentStatus, IconName> = {
  enrolling: "hand",
  preparing: "clock",
  created: "dot",
  funded: "coins",
  waiting: "clock",
  frozen: "lock",
  paid: "check",
  settled: "check",
  refunded: "check",
};

/** Status shown as an icon plus a word, never by color alone. */
export function StatusTag({ status }: { status: PaymentStatus }) {
  const { t } = useT();
  return (
    <span className={`status-tag status-${status}`}>
      <Icon name={statusIcon[status]} />
      {t.status[status]}
    </span>
  );
}

/** One slot per report needed; filled slots carry a hand. */
export function HandsMeter({ reports, threshold, size = "lg" }: { reports: number; threshold: number; size?: "lg" | "sm" }) {
  const { t } = useT();
  return (
    <div className={`hands hands-${size}`}>
      <ol className="hand-slots" aria-hidden="true">
        {Array.from({ length: threshold }, (_, i) => (
          <li key={i} className={i < reports ? "slot slot-filled" : "slot"}>
            {i < reports && <Icon name="hand" />}
          </li>
        ))}
      </ol>
      <p className="hands-count">
        <span className="hands-number">
          {reports}
          <span className="hands-of">/{threshold}</span>
        </span>
        <span>{t.payment.handsOf(reports, threshold)}</span>
      </p>
    </div>
  );
}

export function Countdown({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  const now = useNow();
  if (!payment.waitEndsAt) return <p className="countdown countdown-idle">{t.payment.noWait}</p>;
  const left = new Date(payment.waitEndsAt).getTime() - now;
  if (payment.status !== "waiting" || left <= 0) return <p className="countdown countdown-idle">{t.payment.waitOver}</p>;
  return (
    <p className="countdown">
      <span className="countdown-clock" aria-hidden="true">
        {clock(left)}
      </span>
      <span className="sr-only">{duration(left)}</span>
    </p>
  );
}

export function Rounds({ used }: { used: number }) {
  return (
    <span className="rounds" aria-hidden="true">
      {[1, 2, 3].map((r) => (
        <span key={r} className={r <= used ? "round round-used" : "round"} />
      ))}
    </span>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Amounts({ payment }: { payment: PaymentView }) {
  const { t, lang } = useT();
  return (
    <>
      <Fact label={t.payment.total}>
        <span className="num">{money(payment.total, lang)}</span>
      </Fact>
      <Fact label={t.payment.wages}>
        <span className="num">{money(payment.wages, lang)}</span>
      </Fact>
    </>
  );
}

export function History({ payment }: { payment: PaymentView }) {
  const { t, lang } = useT();
  if (payment.history.length === 0) return null;
  return (
    <section aria-labelledby="history-title" className="history">
      <h2 id="history-title">{t.payment.history}</h2>
      <ol className="punch-list">
        {payment.history.map((e) => (
          <li key={`${e.kind}-${e.at}`} className={`punch punch-${e.kind}`}>
            <time dateTime={e.at} className="punch-time num">
              {dateTime(e.at, lang)}
            </time>
            <span className="punch-what">
              <Icon name={e.kind === "hand_raised" ? "hand" : e.kind === "frozen" ? "lock" : "dot"} />
              {t.event[e.kind]}
              {e.round > 0 && <span className="punch-round"> · {t.payment.round(e.round)}</span>}
            </span>
            <a href={e.txUrl} target="_blank" rel="noreferrer" className="punch-link">
              {t.payment.viewTx}
              <Icon name="external" />
              <span className="sr-only"> ({t.event[e.kind]})</span>
            </a>
          </li>
        ))}
      </ol>
      <p>
        <a href={payment.contractUrl} target="_blank" rel="noreferrer" className="text-link">
          {t.payment.contract} <Icon name="external" />
        </a>
      </p>
    </section>
  );
}

/** Shown once somebody reported: what can be found out about them. */
export function WhoLink({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  if (!payment.history.some((e) => e.kind === "hand_raised")) return null;
  return (
    <Link href={`/p/${payment.id}/who`} className="btn btn-quiet">
      {t.who.link} <Icon name="arrow" />
    </Link>
  );
}

export function Notes({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  return (
    <ul className="notes">
      {payment.simulatedDeposit && (
        <>
          <li>
            <Icon name="info" /> {t.payment.simulated}
          </li>
          <li>
            <Icon name="clock" /> {t.payment.demoWait(duration(payment.waitSeconds * 1000))}
          </li>
        </>
      )}
    </ul>
  );
}

/** Calm, endless progress for steps whose length we cannot know. */
export function Progress({ label }: { label?: string }) {
  return (
    <div className="progress progress-indeterminate" role={label ? "progressbar" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span />
    </div>
  );
}

export function LoadState({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  const { t } = useT();
  if (!error)
    return (
      <p className="load-state" role="status">
        {t.common.loading}
      </p>
    );
  if (error === "not_found")
    return (
      <div role="alert">
        <h1 className="missing-title">{t.common.notFound}</h1>
        <p className="btn-row">
          <Link href="/" className="btn btn-primary">
            {t.common.back}
          </Link>
        </p>
      </div>
    );
  return (
    <div className="load-state" role="alert">
      <p>{t.common.failed}</p>
      <button type="button" className="btn btn-quiet" onClick={onRetry}>
        {t.common.retry}
      </button>
    </div>
  );
}

/** The demo's payment gets its name from the server, in Spanish: it is shown in the reader's language. */
export function useServiceName(payment: PaymentView | null): string {
  const { t } = useT();
  return payment?.simulatedDeposit ? t.payment.demoService : (payment?.serviceName ?? "");
}

export function PaymentHeading({ payment }: { payment: PaymentView }) {
  const { t } = useT();
  const service = useServiceName(payment);
  return (
    <div className="page-heading">
      <h1>{service}</h1>
      <p className="lede">{t.payment.from(payment.companyName, payment.contractorName)}</p>
    </div>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const { t } = useT();
  return (
    <div className="copy-field">
      <span className="copy-label">{label}</span>
      <div className="copy-row">
        <code className="num">{value}</code>
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={(e) => {
            void navigator.clipboard?.writeText(value);
            const b = e.currentTarget;
            b.dataset.copied = "true";
            setTimeout(() => delete b.dataset.copied, 1500);
          }}
        >
          <Icon name="copy" />
          <span className="copy-idle">{t.common.copy}</span>
          <span className="copy-done" aria-live="polite">
            {t.common.copied}
          </span>
        </button>
      </div>
    </div>
  );
}
