"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { saveInvitations } from "@/lib/identity";
import { Icon } from "../icons";
import { Shell } from "../shell";
import { StatusBoard } from "../status-board";

export function HomeScreen() {
  const { t } = useT();
  const router = useRouter();
  const [state, setState] = useState<"idle" | "creating" | "error">("idle");

  const start = async (people: number) => {
    setState("creating");
    try {
      const demo = await api.createDemo({ people });
      saveInvitations(demo.paymentId, demo.invitations);
      router.push(`/p/${demo.paymentId}`);
    } catch {
      setState("error");
    }
  };

  return (
    <Shell>
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title">{t.home.lead}</h1>
          <ul className="hero-for">
            <li>{t.home.forPayer}</li>
            <li>{t.home.forWorker}</li>
          </ul>
          <div className="hero-action" aria-live="polite">
            <button type="button" className="btn btn-primary btn-big" onClick={() => start(1)} disabled={state === "creating"}>
              {state === "creating" ? t.home.creating : t.home.try}
              {state !== "creating" && <Icon name="arrow" />}
            </button>
            {state === "error" && (
              <p className="error-line" role="alert">
                <Icon name="info" /> {t.common.failed}
              </p>
            )}
            <p className="help">{t.home.tryNote}</p>
            <button type="button" className="btn btn-quiet" onClick={() => start(3)} disabled={state === "creating"}>
              {t.home.tryPhones}
            </button>
            <p className="help">{t.home.tryPhonesNote}</p>
          </div>
        </div>
        <figure className="hero-sample">
          <StatusBoard payment={{ status: "frozen", reports: 3, threshold: 3, enrolled: 22, members: 22 }} announce={false} />
          <figcaption>{t.home.sample}</figcaption>
        </figure>
      </section>

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title">{t.home.howTitle}</h2>
        <ol className="how-steps">
          {t.home.steps.map((s, i) => (
            <li key={s.title} className={i === 3 ? "how-step how-step-last" : "how-step"}>
              <span className="how-n num" aria-hidden="true">
                {i + 1}
              </span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <div className="home-pair">
        <section aria-labelledby="example-title">
          <h2 id="example-title">{t.home.exampleTitle}</h2>
          {t.home.example.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </section>
        <section aria-labelledby="limits-title">
          <h2 id="limits-title">{t.home.limitsTitle}</h2>
          <ul className="plain-list">
            {t.home.limits.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      </div>
    </Shell>
  );
}
