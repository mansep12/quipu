"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect } from "react";
import { useT } from "@/lib/i18n";
import khipu from "../landing/photos/khipu.jpg";
import "../landing/why.css";
import { LangSwitch } from "../lang-switch";
import { Logo } from "../logo";

/** How a number is read on one cord: 243, as two knots, four knots and one long knot of three turns. */
function ReadingFigure({ labels }: { labels: string[] }) {
  const knots = [70, 96, 170, 196, 222, 248];
  return (
    <svg viewBox="0 0 300 400" role="img" aria-label={labels.join(", ")}>
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <path d="M6 22h170" strokeWidth="11" />
        <path d="M92 22v356" strokeWidth="8" />
        {knots.map((y) => (
          <path key={y} d={`M92 ${y - 3}v6`} strokeWidth="24" />
        ))}
        <path d="M92 312v38" strokeWidth="24" />
        <path d="M92 378l-7 14M92 378v16M92 378l7 14" strokeWidth="2.5" />
      </g>
      <path d="M82 318l20 7M82 329l20 7M82 340l20 7" stroke="var(--papel)" strokeWidth="2.5" />
      {[83, 209, 331].map((y, i) => (
        <text key={y} x="132" y={y + 6}>
          {labels[i]}
        </text>
      ))}
    </svg>
  );
}

export function WhyScreen() {
  const { t } = useT();
  const w = t.why;
  // the same page frame as the home page: dark behind it, and larger type on a large screen
  useEffect(() => {
    document.documentElement.dataset.landing = "";
    return () => {
      delete document.documentElement.dataset.landing;
    };
  }, []);
  return (
    <div className="why">
      <a href="#main" className="skip-link">
        {t.common.skip}
      </a>
      <header className="why-top">
        <Link href="/" aria-label={w.home}>
          <Logo />
        </Link>
        <LangSwitch />
      </header>
      <main id="main">
        <section className="why-hero">
          <h1>{w.title}</h1>
          <p>{w.lead}</p>
        </section>
        <figure className="why-photo">
          <Image src={khipu} alt={w.photoAlt} sizes="(max-width: 760px) 100vw, 57rem" placeholder="blur" priority />
          <figcaption>{w.photoCaption}</figcaption>
        </figure>
        <section className="why-part">
          <h2>{w.what.title}</h2>
          <div className="why-text">
            {w.what.body.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
          <figure className="why-reading">
            <ReadingFigure labels={w.what.reading} />
            <figcaption>{w.what.readingCaption}</figcaption>
          </figure>
        </section>
        <section className="why-part why-name">
          <h2>{w.name.title}</h2>
          <ol>
            {w.name.reasons.map((reason) => (
              <li key={reason.title}>
                <b>{reason.title}</b>
                {reason.body}
              </li>
            ))}
          </ol>
        </section>
        <section className="why-end">
          <div className="seam" />
          <p>{t.landing.tagline}</p>
          <Link href="/" className="why-back">
            {w.back}
          </Link>
        </section>
      </main>
    </div>
  );
}
