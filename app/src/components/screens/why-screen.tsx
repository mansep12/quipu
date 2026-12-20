"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import { runJumps } from "../landing/jump";
import khipu from "../landing/photos/khipu.jpg";
import "../landing/why.css";
import { LangSwitch } from "../lang-switch";
import { Logo } from "../logo";

/** How a number is read along one cord: 243, as two knots, four knots and one long knot of three turns. */
function ReadingFigure({ labels }: { labels: string[] }) {
  return (
    <svg viewBox="0 0 440 96" role="img" aria-label={labels.join(", ")}>
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <path d="M10 6v52" strokeWidth="11" />
        <path d="M10 32h410" strokeWidth="7" />
        {[70, 94, 170, 194, 218, 242].map((x) => (
          <path key={x} d={`M${x} 29v6`} strokeWidth="20" />
        ))}
        <path d="M318 32h40" strokeWidth="22" />
        <path d="M420 32l15-7M420 32h17M420 32l15 7" strokeWidth="2.5" />
      </g>
      <path className="turns" d="M323 24l8 16M334 24l8 16M345 24l8 16" />
      {[82, 206, 338].map((x, i) => (
        <text key={x} x={x} y="86" textAnchor="middle">
          {labels[i]}
        </text>
      ))}
    </svg>
  );
}

export function WhyScreen() {
  const { t } = useT();
  const w = t.why;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stop = new AbortController();
    // the same page frame as the home page: dark behind it, and larger type on a large screen
    document.documentElement.dataset.landing = "";
    runJumps(root.current!, matchMedia("(prefers-reduced-motion: reduce)").matches, stop.signal);
    return () => {
      delete document.documentElement.dataset.landing;
      stop.abort();
    };
  }, []);
  return (
    <div className="why" ref={root}>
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
        <section className="why-first">
          <div className="why-intro">
            <h1>{w.title}</h1>
            <p className="why-lead">{w.lead}</p>
            <figure className="why-reading">
              <ReadingFigure labels={w.reading} />
              <figcaption>{w.readingCaption}</figcaption>
            </figure>
          </div>
          <figure className="why-photo">
            <div className="why-plate">
              <Image src={khipu} alt={w.photoAlt} fill sizes="(max-width: 900px) 100vw, 67vw" placeholder="blur" priority />
            </div>
            <figcaption>{w.photoCaption}</figcaption>
          </figure>
        </section>
        <section className="why-second">
          <div className="melt" />
          <h2>{w.name.title}</h2>
          {/* the reasons hang from one cord, and each is numbered with its knots */}
          <ol className="why-cords">
            {w.name.reasons.map((reason, k) => (
              <li key={reason.title}>
                <span className="cord" aria-hidden="true">
                  {Array.from({ length: k + 1 }, (_, i) => (
                    <i key={i} />
                  ))}
                </span>
                <b>{reason.title}</b>
                {reason.body}
              </li>
            ))}
          </ol>
          <Link href="/" className="why-back">
            {w.back}
          </Link>
        </section>
      </main>
      <button className="next" type="button" aria-label={t.landing.next}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 4v15M5 12l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}
