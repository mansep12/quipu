"use client";

import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import type { PaymentStatus, PaymentView } from "@/lib/types";
import { runStages } from "./landing/run";

/** The stage each status is in. Past the last one, the payment is over. */
const STAGE: Record<PaymentStatus, number> = {
  enrolling: 0,
  preparing: 0,
  created: 1,
  funded: 2,
  waiting: 3,
  frozen: 3,
  paid: 5,
  settled: 5,
  refunded: 5,
};

/**
 * The payment as a quipu, under the header: a cord for each stage, and a knot for each thing the network recorded.
 * The canvas draws the cords from what the list says.
 */
export function Stages({ payment }: { payment: PaymentView | null }) {
  const { t } = useT();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => runStages(root.current!), []);
  const at = payment ? STAGE[payment.status] : -1;
  const knots = payment ? [at > 0 ? 1 : 0, at > 1 ? 1 : 0, payment.round, payment.reports, at > 4 ? 1 : 0] : [];
  return (
    <div className="stages" ref={root}>
      <canvas aria-hidden="true" />
      <ol className="wrap" aria-label={t.payment.stagesLabel}>
        {t.payment.stages.map((name, k) => (
          <li key={k} data-state={k < at ? "done" : k === at ? "now" : "next"} data-knots={knots[k] ?? 0} aria-current={k === at ? "step" : undefined}>
            {name}
          </li>
        ))}
      </ol>
      <p className="wrap stages-note">{t.payment.stagesNote}</p>
    </div>
  );
}
