"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import { downloadArtifacts } from "@/lib/artifacts";
import { notifyStorage, useStored } from "@/lib/hooks";
import { useT, useTitle } from "@/lib/i18n";
import type { InvitationPreview } from "@/lib/types";
import { hasJoined, newIdentity, saveMembership } from "@/lib/identity";
import { Icon } from "../icons";
import { QuietShell } from "../shell";

type Phase =
  | { k: "intro" }
  | { k: "key" }
  | { k: "register" }
  | { k: "download"; pct: number }
  | { k: "done"; paymentId: number }
  | { k: "error"; code: JoinError };

type JoinError = "invitation_used" | "list_closed" | "not_found" | "network" | "other";
const joinError = (e: unknown): JoinError => {
  const c = e instanceof ApiFailure ? e.code : "other";
  return c === "invitation_used" || c === "list_closed" || c === "not_found" || c === "network" ? c : "other";
};

export function JoinScreen() {
  const { code } = useParams<{ code: string }>();
  const { t } = useT();
  useTitle(t.join.title);
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ k: "intro" });
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const paymentId = preview?.paymentId;
  const joinedBefore = useStored(() => (paymentId && hasJoined(paymentId) ? "yes" : null));

  useEffect(() => {
    let alive = true;
    api.getInvitation(code).then(
      (p) => {
        if (!alive) return;
        setPreview(p);
        if (p.used) setPhase((ph) => (ph.k === "intro" ? { k: "error", code: "invitation_used" } : ph));
      },
      (e: unknown) => alive && setPhase({ k: "error", code: joinError(e) }),
    );
    return () => {
      alive = false;
    };
  }, [code]);

  // The same link keeps working on this phone: after joining, it opens the question.
  const goToQuestion = joinedBefore !== null && (phase.k === "intro" || phase.k === "error");
  useEffect(() => {
    if (goToQuestion) router.replace(`/w/${paymentId}`);
  }, [goToQuestion, paymentId, router]);

  const join = async () => {
    try {
      setPhase({ k: "key" });
      const identity = await newIdentity();
      setPhase({ k: "register" });
      const result = await api.useInvitation({ code, commitment: identity.commitment });
      saveMembership(result.groupId, result.paymentId, identity);
      notifyStorage();

      setPhase({ k: "download", pct: 0 });
      // If this fails the report falls back to downloading the files later.
      await downloadArtifacts((f) => setPhase({ k: "download", pct: Math.round(f * 100) })).catch(() => undefined);
      setPhase({ k: "done", paymentId: result.paymentId });
    } catch (e) {
      setPhase({ k: "error", code: joinError(e) });
    }
  };

  const busy = phase.k === "key" || phase.k === "register" || phase.k === "download";
  const busyText =
    phase.k === "key"
      ? t.join.creatingKey
      : phase.k === "register"
        ? t.join.registering
        : phase.k === "download"
          ? t.join.downloading(phase.pct)
          : "";

  return (
    <QuietShell>
      <h1 className="quiet-title">{t.join.title}</h1>
      <p className="quiet-lede">{t.join.intro}</p>
      <p className="quiet-callout">
        <Icon name="hand" />
        {preview ? t.join.threshold(preview.threshold, preview.members) : t.join.thresholdUnknown}
      </p>

      <section className="quiet-list" aria-labelledby="protects">
        <h2 id="protects">{t.join.protectsTitle}</h2>
        <ul>
          {t.join.protects.map((line) => (
            <li key={line}>
              <Icon name="check" /> {line}
            </li>
          ))}
        </ul>
      </section>
      <section className="quiet-list quiet-list-limits" aria-labelledby="limits">
        <h2 id="limits">{t.join.limitsTitle}</h2>
        <ul>
          {t.join.limits.map((line) => (
            <li key={line}>
              <Icon name="info" /> {line}
            </li>
          ))}
        </ul>
      </section>

      <div className="quiet-action" aria-live="polite">
        {goToQuestion ? (
          <>
            <p className="state-line">
              <Icon name="check" /> {t.join.already}
            </p>
            <Link href={`/w/${paymentId}`} className="btn btn-primary btn-big">
              {t.join.go}
            </Link>
          </>
        ) : phase.k === "done" ? (
          <>
            <p className="state-line" role="status">
              <Icon name="check" /> {t.join.done}
            </p>
            <Link href={`/w/${phase.paymentId}`} className="btn btn-primary btn-big">
              {t.join.go} <Icon name="arrow" />
            </Link>
            <p className="help">{t.join.saveHint}</p>
          </>
        ) : busy ? (
          <div role="status">
            <p className="state-line">{busyText}</p>
            <div
              className={phase.k === "download" ? "progress" : "progress progress-indeterminate"}
              role="progressbar"
              aria-label={busyText}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={phase.k === "download" ? phase.pct : undefined}
            >
              <span style={phase.k === "download" ? { width: `${phase.pct}%` } : undefined} />
            </div>
          </div>
        ) : (
          <>
            {phase.k === "error" && (
              <p className="state-line" role="alert">
                <Icon name="info" /> {t.join.errors[phase.code]}
              </p>
            )}
            {!(phase.k === "error" && (phase.code === "invitation_used" || phase.code === "list_closed" || phase.code === "not_found")) && (
              <button type="button" className="btn btn-primary btn-big" onClick={join}>
                {phase.k === "error" ? t.common.retry : t.join.join}
              </button>
            )}
          </>
        )}
      </div>
    </QuietShell>
  );
}
