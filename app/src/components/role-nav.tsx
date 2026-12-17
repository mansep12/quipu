"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStored } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { hasJoined, invitationsFor } from "@/lib/identity";

/** Lets a visitor of the demo switch between the four points of view of one payment. */
export function RoleNav({ paymentId }: { paymentId: number }) {
  const { t } = useT();
  const pathname = usePathname();
  const workerHref = useStored(() => {
    if (hasJoined(paymentId)) return `/w/${paymentId}`;
    // With several invitations each one belongs to another phone.
    const [code, ...others] = invitationsFor(paymentId);
    return code && others.length === 0 ? `/join/${code}` : null;
  });
  const links = [
    { href: `/p/${paymentId}`, label: t.nav.public },
    { href: `/p/${paymentId}/company`, label: t.nav.company },
    { href: `/p/${paymentId}/contractor`, label: t.nav.contractor },
    ...(workerHref ? [{ href: workerHref, label: t.nav.worker }] : []),
  ];
  return (
    <nav aria-label={t.nav.viewAs} className="role-nav">
      <span className="role-nav-label">{t.nav.viewAs}</span>
      <ul>
        {links.map((l) => {
          const current = l.href === pathname;
          return (
            <li key={l.label}>
              <Link href={l.href} aria-current={current ? "page" : undefined}>
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
