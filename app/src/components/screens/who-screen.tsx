"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useCommitments, usePayment } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import type { RaisedHand } from "@/lib/types";
import { Fact, LoadState } from "../payment-parts";
import { Icon } from "../icons";
import { Shell } from "../shell";

/** Read again only when there is a new report. */
function useHands(paymentId: number, reportCount: number) {
  const [hands, setHands] = useState<RaisedHand[] | null>(null);
  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api.getHands(paymentId).then(
        (r) => alive && setHands(r.hands),
        () => {
          if (alive) retry = setTimeout(load, 2000);
        },
      );
    void load();
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [paymentId, reportCount]);
  return hands;
}

/** Everything the network knows about the reports, so anyone can try to find out who sent them. */
export function WhoScreen() {
  const { id } = useParams<{ id: string }>();
  const paymentId = Number(id);
  const { payment, error, refresh } = usePayment(paymentId);
  const hands = useHands(paymentId, payment?.history.filter((e) => e.kind === "hand_raised").length ?? 0);
  const commitments = useCommitments(payment?.groupId, payment !== null && payment.status !== "enrolling");
  const [picked, setPicked] = useState<number | null>(null);
  const { t, lang } = useT();

  return (
    <Shell paymentId={paymentId} payment={payment}>
      {!payment || !hands ? (
        <LoadState error={payment ? null : error} onRetry={refresh} />
      ) : (
        <>
          <div className="page-heading">
            <h1>{t.who.title}</h1>
            <p className="lede">{hands.length ? t.who.lede : t.who.none}</p>
          </div>
          <div className="who-hands">
            {hands.map((h, i) => (
              <section key={h.txUrl + i} className="panel" aria-labelledby={`hand-${i}`}>
                <h2 id={`hand-${i}`}>
                  <Icon name="hand" /> {t.who.hand(i + 1)}
                </h2>
                <p className="help">
                  {t.payment.round(h.round)} · {dateTime(h.at, lang)}
                </p>
                {h.onNetwork ? (
                  <dl>
                    <Fact label={t.who.proves}>{t.who.provesText(payment.members)}</Fact>
                    <Fact label={t.who.sender}>
                      <code className="num who-value">{h.onNetwork.sender}</code>
                      <span className="help">{t.who.senderHelp}</span>
                    </Fact>
                    <Fact label={t.who.code}>
                      <code className="num who-value">{h.onNetwork.code}</code>
                      <span className="help">{t.who.codeHelp}</span>
                    </Fact>
                  </dl>
                ) : (
                  <p className="help">{t.who.unread}</p>
                )}
                <a href={h.txUrl} target="_blank" rel="noreferrer" className="text-link">
                  {t.payment.viewTx} <Icon name="external" />
                </a>
              </section>
            ))}
          </div>
          {hands.length > 0 && commitments && (
            <section className="panel" aria-labelledby="list-title">
              <h2 id="list-title">{t.who.listTitle(commitments.length)}</h2>
              <p className="help">{t.who.listHelp}</p>
              <ol className="who-people">
                {commitments.map((c, i) => (
                  <li key={c}>
                    <button type="button" className="btn btn-quiet btn-small" aria-pressed={picked === i} onClick={() => setPicked(i)}>
                      <span>{t.who.person(i + 1)}</span>
                      <code className="num">{c.slice(0, 8)}…</code>
                    </button>
                  </li>
                ))}
              </ol>
              <p className="state-line" role="status">
                {picked !== null && t.who.answer(picked + 1, commitments.length - 1)}
              </p>
              <p className="help">{t.who.limits}</p>
              {payment.simulatedMembers > 0 && <p className="help">{t.who.simulated(payment.simulatedMembers)}</p>}
            </section>
          )}
          <Link href={`/p/${paymentId}`} className="text-link">
            {t.who.back}
          </Link>
        </>
      )}
    </Shell>
  );
}
