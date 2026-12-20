import { expect, test } from "@playwright/test";
import { boardWord, button, checkScreen, link, openSession, paymentIdOf, press, type Session } from "../support";

/** The story of the video: three people on three phones freeze a payment, the contractor looks for them, pays and collects. */
test("three phones on Stellar testnet", async ({ browser, baseURL }) => {
  const desk = await openSession(browser, baseURL, "desktop", "es");
  const { page, t } = desk;
  const started = Date.now();
  const lap = (what: string) => console.log(`LIVE ${Math.round((Date.now() - started) / 1000)} s: ${what}`);

  await page.goto("/");
  await press(desk, button(desk, t.tryPhones).first());
  await expect(page.locator(".invite-grid .qr")).toHaveCount(3, { timeout: 60_000 });
  const id = paymentIdOf(page);
  const codes = await page.evaluate((i) => JSON.parse(localStorage.getItem(`levanta.invitations.${i}`)!) as string[], id);

  const phones: Session[] = [];
  for (const code of codes) {
    const phone = await openSession(browser, baseURL, "phone", "es");
    await phone.page.goto(`/join/${code}`);
    await press(phone, button(phone, t.join));
    await expect(phone.page.getByText(t.joined)).toBeVisible({ timeout: 120_000 });
    phones.push(phone);
  }
  lap(`payment ${id}, three phones joined`);
  await expect(boardWord(desk)).toHaveText(t.status.funded, { timeout: 4 * 60_000 });
  lap("funded");

  const declare = async () => {
    await page.goto(`/p/${id}/contractor`);
    await press(desk, button(desk, t.declare));
    await press(desk, button(desk, t.confirmDeclare));
    await expect(page.getByText(t.declared)).toBeVisible({ timeout: 120_000 });
  };
  await declare();
  lap("declared");

  // All at once, each from the link it joined with.
  await Promise.all(
    phones.map(async (phone, i) => {
      await phone.page.goto(`/join/${codes[i]}`);
      await press(phone, button(phone, t.notPaid));
      await press(phone, button(phone, t.confirmSend));
      await expect(phone.page.getByText(t.sent)).toBeVisible({ timeout: 100_000 });
    }),
  );
  lap("three reports accepted");
  await page.goto(`/p/${id}`);
  await expect(boardWord(desk)).toHaveText(t.status.frozen, { timeout: 60_000 });

  await press(desk, link(desk, t.who));
  await expect(page.locator(".who-hands .who-value")).toHaveCount(6, { timeout: 60_000 });
  const values = await page.locator(".who-hands .who-value").allInnerTexts();
  const own = new Set(values.filter((v) => /^[0-9a-f]{64}$/.test(v)));
  expect(own.size, "each report has its own code, read from the network").toBe(3);
  const list = await page.evaluate((i) => fetch(`/api/groups/${i}/members`).then((r) => r.json()) as Promise<{ commitments: string[] }>, id);
  expect(list.commitments.some((c) => own.has(c)), "no code appears in the list of people").toBe(false);
  await press(desk, button(desk, t.person));
  await expect(page.getByText(t.anyOther)).toBeVisible();
  await checkScreen(desk, "who reported");
  await page.screenshot({ path: "test-results/who.png", fullPage: true });
  lap("who reported, checked");

  await declare();
  await page.goto(`/p/${id}`);
  await expect(boardWord(desk)).toHaveText(t.status.paid, { timeout: 4 * 60_000 });
  lap("paid");
  for (const s of [desk, ...phones]) expect(s.consoleErrors).toEqual([]);
  for (const s of [desk, ...phones]) await s.context.close();
});
