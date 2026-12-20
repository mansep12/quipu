"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, ApiFailure } from "@/lib/api";
import { PROOF_TX_URL, REPO_URL, VIDEO_URL } from "@/lib/brand";
import { useT } from "@/lib/i18n";
import { saveInvitations } from "@/lib/identity";
import { Icon } from "../icons";
import { runLanding } from "../landing/run";
import "../landing/landing.css";
import { LangSwitch } from "../lang-switch";
import { Logo } from "../logo";
import { MockBanner } from "../shell";

/** Size of the group in the example the page tells. */
const PEOPLE = 22;

export function HomeScreen() {
  const { t } = useT();
  const l = t.landing;
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState<number | null>(null);
  const [error, setError] = useState<"failed" | "busy" | null>(null);
  const [picked, setPicked] = useState<number | null>(null);

  useEffect(() => {
    const stop = runLanding(root.current!);
    return () => {
      stop();
      // Next keeps this page alive after leaving it: coming back must not find the buttons still waiting.
      setCreating(null);
    };
  }, []);

  const start = async (people: number) => {
    setCreating(people);
    setError(null);
    try {
      const demo = await api.createDemo({ people });
      saveInvitations(demo.paymentId, demo.invitations);
      router.push(`/p/${demo.paymentId}`);
    } catch (e) {
      setCreating(null);
      setError(e instanceof ApiFailure && e.code === "busy" ? "busy" : "failed");
    }
  };
  const tryButton = (people: number, className: string) => (
    <button type="button" className={className} onClick={() => start(people)} disabled={creating !== null}>
      {creating === people ? l.creating : people === 1 ? l.try : l.tryPhones}
    </button>
  );
  const problem = error && (
    <p className="try-error" role="alert">
      {error === "busy" ? l.tryBusy : l.tryFailed}
    </p>
  );

  return (
    <div className="landing" ref={root}>
      <a href="#main" className="skip-link">
        {t.common.skip}
      </a>
      <MockBanner />
      <div className="page">
        <header className="top">
          <Logo />
          <nav>
            <Link href="/why">{t.why.link}</Link>
            <a href={REPO_URL}>GitHub</a>
            <LangSwitch />
          </nav>
        </header>

        <main id="main">
          <section className="hero ciruela">
            <canvas className="dither" data-photo="quipu" data-ink="#EFC4D8" data-px="2" />
            <canvas className="rope" data-rope="hero" />
            <div className="inner">
              <h1>{l.tagline}</h1>
              <p className="sub">{l.sub}</p>
              <div className="actions">
                {tryButton(1, "cta")}
                {tryButton(3, "cta-quiet")}
                {VIDEO_URL && <a href={VIDEO_URL}>{l.video}</a>}
              </div>
              {problem ?? <p className="try-hint">{l.tryHint}</p>}
            </div>
          </section>

          <section className="problem papel">
            <div className="melt" />
            <div className="band" aria-hidden="true">
              <canvas className="dither" data-photo="detail" data-ink="#E2B4CA" data-px="3" data-fade="0 0.3" />
            </div>
            <div className="inner">
              <div className="setup">
                <h2>{l.problem.title}</h2>
                <div className="chain">
                  <canvas className="rope" data-rope="chain" aria-hidden="true" />
                  <p className="flow">
                    <b>{l.problem.paid}</b>
                    {l.problem.paidState}
                  </p>
                  <p className="flow">
                    <b>{l.problem.wages}</b>
                    {l.problem.wagesState}
                  </p>
                  <ol>
                    {l.problem.parties.map((party) => (
                      <li key={party.name}>
                        <b>{party.name}</b>
                        {party.does}
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
              <div className="views" data-stop="">
                <figure>
                  <p className="view-name">{l.problem.payerView}</p>
                  <div className="paper">
                    <p className="paper-title">{l.problem.paper.title}</p>
                    <dl>
                      {l.problem.paper.rows.map((row) => (
                        <div key={row.label}>
                          <dt>{row.label}</dt>
                          <dd>{row.value}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="paper-state">
                      <Icon name="check" /> {l.problem.paper.state}
                    </p>
                  </div>
                  <figcaption>
                    <b>{l.problem.paper.caption}</b>
                    {l.problem.paper.body}
                  </figcaption>
                </figure>
                <figure>
                  <p className="view-name">{l.problem.workersView}</p>
                  <div className="chat">
                    <p className="chat-name">{l.problem.chat.group}</p>
                    {l.problem.chat.lines.map((line, i) => (
                      <p key={line} className={i === 1 ? "msg out" : "msg in"}>
                        {line}
                      </p>
                    ))}
                  </div>
                  <figcaption>
                    <b>{l.problem.chat.caption}</b>
                    {l.problem.chat.body}
                  </figcaption>
                </figure>
              </div>
              <p className="verdict">
                <b>{l.problem.verdict}</b>
                <span>{l.problem.verdictBody}</span>
              </p>
            </div>
          </section>

          <section className="how oscuro" aria-label={l.how.label}>
            <div className="melt" />
            <div className="stage" aria-hidden="true">
              <canvas className="dither" data-photo="detail" data-ink="#5E2646" data-px="3" data-max="0.62" />
              <canvas className="rope" data-rope="knot" />
            </div>
            <div className="steps">
              <div className="step">
                <div>
                  <h2>{l.how.title}</h2>
                </div>
              </div>
              {/* the cord follows these elements: a key from the text would make new ones when the language changes */}
              {l.how.steps.map((step, i) => (
                <div key={i} className="step" data-step="">
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                </div>
              ))}
              <div className="step" data-step="">
                <div>
                  <h3>{l.how.decide.title}</h3>
                  <p>{l.how.decide.body}</p>
                  <dl className="outcome">
                    <div>
                      <dt className="quiet">{l.how.decide.quiet}</dt>
                      <dd>{l.how.decide.quietBody}</dd>
                    </div>
                    <div>
                      <dt className="held">{l.how.decide.held}</dt>
                      <dd>{l.how.decide.heldBody}</dd>
                    </div>
                  </dl>
                </div>
              </div>
            </div>
          </section>

          <section className="ocre">
            <div className="melt" />
            <div className="inner">
              <h2>{l.promises.title}</h2>
              <div className="promises">
                {l.promises.items.map((item) => (
                  <div key={item.who} className="promise">
                    <p className="who">{item.who}</p>
                    <div>
                      <h3>{item.title}</h3>
                      <p>{item.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="private papel">
            <div className="melt" />
            <div className="band" aria-hidden="true">
              <canvas className="dither" data-photo="detail" data-ink="#7A2B56" data-px="2" data-fade="0.04 0.45" />
            </div>
            <div className="inner">
              <div className="private-grid">
                <div className="private-text">
                  <h2>{l.privacy.title}</h2>
                  <ul className="facts">
                    {l.privacy.facts.map((fact) => (
                      <li key={fact.title}>
                        <b>{fact.title}</b>
                        {fact.body}
                      </li>
                    ))}
                  </ul>
                </div>
                {/* The "Who reported?" page of a payment, in that page's own words, with made-up values. */}
                <div className="sheet">
                  <h3>{t.who.title}</h3>
                  <p className="sheet-lede">{t.who.lede}</p>
                  <p className="sheet-part">{t.who.hand(1)}</p>
                  <dl>
                    <div>
                      <dt>{t.who.sender}</dt>
                      <dd>
                        <code>GDQ4…K7VA</code> · {l.privacy.senderNote}
                      </dd>
                    </div>
                    <div>
                      <dt>{t.who.code}</dt>
                      <dd>
                        <code>1b07…e93c</code> · {l.privacy.codeNote}
                      </dd>
                    </div>
                    <div>
                      <dt>{t.who.proves}</dt>
                      <dd>{t.who.provesText(PEOPLE)}</dd>
                    </div>
                  </dl>
                  <p className="sheet-part">{t.who.listTitle(PEOPLE)}</p>
                  <p className="sheet-help">{l.privacy.pick}</p>
                  <ol className="people">
                    {Array.from({ length: PEOPLE }, (_, i) => (
                      <li key={i}>
                        <button type="button" aria-pressed={picked === i} aria-label={t.who.person(i + 1)} onClick={() => setPicked(i)}>
                          {i + 1}
                        </button>
                      </li>
                    ))}
                  </ol>
                  <p className="sheet-answer" role="status">
                    {picked !== null && t.who.answer(picked + 1, PEOPLE - 1)}
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className="oscuro">
            <div className="melt" />
            <div className="inner">
              <h2>{l.built.title}</h2>
              <div className="built-grid">
                <p className="built-lead">
                  <b>{l.built.lead.title}</b>
                  {l.built.lead.body}
                  <small>{l.built.lead.tech}</small>
                </p>
                <div className="built-list">
                  {l.built.items.map((item) => (
                    <p key={item.title}>
                      <b>{item.title}</b>
                      {item.body}
                      <small>{item.tech}</small>
                    </p>
                  ))}
                  <p>
                    <b>{l.built.tested}</b>
                    {l.built.testedBody}
                    <small>
                      <a href={PROOF_TX_URL}>{l.built.testedLink}</a>
                    </small>
                  </p>
                </div>
              </div>
              <p className="more">
                <a href={REPO_URL}>{l.built.code}</a>
              </p>
            </div>
          </section>

          <section className="end ciruela">
            <div className="melt" />
            <canvas className="dither" data-photo="fan" data-ink="#EFC4D8" data-px="2" />
            <div className="inner">
              <h2>{l.tagline}</h2>
              <div className="ways">
                <div>
                  {tryButton(1, "cta")}
                  <p>{l.tryNote}</p>
                </div>
                <div>
                  {tryButton(3, "cta cta-outline")}
                  <p>{l.tryPhonesNote}</p>
                </div>
              </div>
              {problem}
              <footer>
                <div>
                  <Link href="/why">{t.why.link}</Link>
                  <a href={REPO_URL}>{l.foot.code}</a>
                  {VIDEO_URL && <a href={VIDEO_URL}>{l.video}</a>}
                  <a href={`${REPO_URL}/blob/main/LICENSE`}>{l.foot.license}</a>
                  <span>Build Your Bridge · 2026</span>
                </div>
                <p className="foot-note">{l.foot.note}</p>
              </footer>
            </div>
          </section>
        </main>
      </div>

      <button className="next" type="button" aria-label={l.next}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 4v15M5 12l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}
