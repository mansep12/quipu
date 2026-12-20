import { expect } from "@playwright/test";
import { boardWord, button, checkScreen, fastForward, link, paymentIdOf, press, type Session } from "../support";

/** Home to a funded payment, with the visitor joined. Leaves the page on the contractor view. */
export async function toFunded(s: Session): Promise<number> {
  const { page, t } = s;
  await page.goto("/");
  await checkScreen(s, "home");
  await press(s, button(s, t.tryDemo).first());
  await expect(boardWord(s)).toHaveText(t.status.enrolling);
  await checkScreen(s, "public, enrolling");
  const id = paymentIdOf(page);

  await press(s, link(s, t.joinHere));
  await checkScreen(s, "join");
  await press(s, button(s, t.join));
  await expect(page.getByText(t.joined)).toBeVisible();
  await press(s, link(s, t.go));
  await expect(page.getByText(t.inGroup)).toBeVisible();
  await checkScreen(s, "worker, in group");

  await fastForward(page, 15_000);
  await fastForward(page, 5_000);
  await page.goto(`/p/${id}`);
  await expect(boardWord(s)).toHaveText(t.status.funded);
  await checkScreen(s, "public, funded");
  return id;
}

export async function declare(s: Session, id: number) {
  const { page, t } = s;
  await page.goto(`/p/${id}/contractor`);
  await checkScreen(s, "contractor");
  await press(s, button(s, t.declare));
  await checkScreen(s, "contractor, confirm");
  await press(s, button(s, t.confirmDeclare));
  await expect(page.getByText(t.declared)).toBeVisible();
}

/** Declares and reports as the visitor; the two simulated hands arrive by moving the clock. */
export async function toFrozen(s: Session, id: number) {
  const { page, t } = s;
  await declare(s, id);
  await page.goto(`/w/${id}`);
  await press(s, button(s, t.notPaid));
  await checkScreen(s, "worker, confirm");
  await press(s, button(s, t.confirmSend));
  await expect(page.getByText(t.sent)).toBeVisible();
  await checkScreen(s, "worker, sent");
  await fastForward(page, 14_000);
  await page.goto(`/p/${id}`);
  await expect(boardWord(s)).toHaveText(t.status.frozen);
  await checkScreen(s, "public, frozen");
}
