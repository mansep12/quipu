"use client";

import { useT } from "@/lib/i18n";
import type { PaymentView } from "@/lib/types";
import { Icon } from "./icons";
import { HandsMeter, statusIcon } from "./payment-parts";

/** The large state of a payment, readable from across a room. */
export function StatusBoard({
  payment,
  announce = true,
}: {
  payment: Pick<PaymentView, "status" | "reports" | "threshold">;
  announce?: boolean;
}) {
  const { t } = useT();
  const { status, reports, threshold } = payment;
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
          {t.payment.announce(t.status[status], reports, threshold)}
        </p>
      )}
    </section>
  );
}
