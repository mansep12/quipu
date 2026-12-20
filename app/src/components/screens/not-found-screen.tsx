"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n";
import { Shell } from "../shell";

export function NotFoundScreen() {
  const { t } = useT();
  return (
    <Shell>
      <h1 className="missing-title">{t.common.noPage}</h1>
      <p className="lede">{t.common.noPageHelp}</p>
      <p className="btn-row">
        <Link href="/" className="btn btn-primary">
          {t.common.back}
        </Link>
      </p>
    </Shell>
  );
}
