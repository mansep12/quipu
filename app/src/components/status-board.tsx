"use client";

import { useT } from "@/lib/i18n";
import type { PaymentView } from "@/lib/types";
import { Icon } from "./icons";
import { HandsMeter, Progress, statusIcon } from "./payment-parts";

/** The large state of a payment, readable from across a room. */
export function StatusBoard({
  payment,
  announce = true,
}: {
  payment: Pick<PaymentView, "status" | "reports" | "threshold" | "enrolled" | "members">;
  announce?: boolean;
}) {
  const { t } = useT();
  const { status, reports, threshold, enrolled, members } = payment;
  const showHands = status === "waiting" || status === "frozen" || reports > 0;
  return (
    <section className={`board board-${status}`} aria-label={t.status[status]}>
      <div className="board-body">
        <div className="board-head">
          <span className="board-icon" aria-hidden="true">
            <Icon name={statusIcon[status]} />
          </span>
          <p className="board-word">{t.status[status]}</p>
        </div>
        <p className="board-text">{t.statusLong[status]}</p>
        {status === "enrolling" && (
          <div className="board-hands">
            <h2 className="board-hands-title">{t.payment.enrolled}</h2>
            <p className="enrolled">
              <span className="hands-number">
                {enrolled}
                <span className="hands-of">/{members}</span>
              </span>
              <span className="enrolled-bar" aria-hidden="true">
                <span style={{ width: `${(enrolled / members) * 100}%` }} />
              </span>
            </p>
          </div>
        )}
        {status === "preparing" && (
          <div className="board-hands">
            <Progress label={t.status.preparing} />
            <p className="board-hands-help">{t.payment.preparingHelp}</p>
          </div>
        )}
        {showHands && (
          <div className="board-hands">
            <h2 className="board-hands-title">{t.payment.hands}</h2>
            <HandsMeter reports={reports} threshold={threshold} />
            <p className="board-hands-help">{t.payment.handsHelp}</p>
          </div>
        )}
      </div>
      {announce && (
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {status === "enrolling"
            ? `${t.status[status]}. ${t.payment.enrolled}: ${t.payment.enrolledOf(enrolled, members)}.`
            : t.payment.announce(t.status[status], reports, threshold)}
        </p>
      )}
    </section>
  );
}
