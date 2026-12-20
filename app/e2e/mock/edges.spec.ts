import { expect, test } from "@playwright/test";
import { button, checkScreen, expectNoConsoleErrors, fastForward, openSession, press, type Device, type Lang } from "../support";
import { declare, toFunded } from "./story";

const cases: { device: Device; lang: Lang }[] = [
  { device: "phone", lang: "es" },
  { device: "phone", lang: "en" },
  { device: "desktop", lang: "en" },
];

for (const { device, lang } of cases) {
  test(`a used invitation: ${device} ${lang}`, async ({ browser, baseURL }) => {
    const s = await openSession(browser, baseURL, device, lang);
    const id = await toFunded(s);
    const code = await s.page.evaluate((i) => (JSON.parse(localStorage.getItem(`levanta.invitations.${i}`)!) as string[])[0], id);

    // Same browser: the link now opens the worker page.
    await s.page.goto(`/join/${code}`);
    await expect(s.page).toHaveURL(new RegExp(`/w/${id}$`));
    await expect(s.page.getByText(s.t.inGroup)).toBeVisible();

    // Another phone: the code is spent. Copy the mock data over, as the server would know it.
    const state = await s.page.evaluate(() => localStorage.getItem("levanta.mock.v2")!);
    const other = await openSession(browser, baseURL, device, lang);
    await other.page.goto("/");
    await other.page.evaluate((v) => localStorage.setItem("levanta.mock.v2", v), state);
    await other.page.goto(`/join/${code}`);
    await expect(other.page.getByText(other.t.used)).toBeVisible();
    await expect(button(other, other.t.join)).toHaveCount(0);
    await checkScreen(other, "join, used");
    expectNoConsoleErrors(s, other);
    await s.context.close();
    await other.context.close();
  });

  test(`a worker page opened by someone who is not a member: ${device} ${lang}`, async ({ browser, baseURL }) => {
    const s = await openSession(browser, baseURL, device, lang);
    const id = await toFunded(s);
    await declare(s, id);
    // Same payment, but this phone never joined: only the shared mock data is copied.
    const state = await s.page.evaluate(() => localStorage.getItem("levanta.mock.v2")!);
    const other = await openSession(browser, baseURL, device, lang);
    await other.page.goto("/");
    await other.page.evaluate((v) => localStorage.setItem("levanta.mock.v2", v), state);
    await other.page.goto(`/w/${id}`);
    await expect(other.page.getByText(other.t.notMember)).toBeVisible();
    await expect(button(other, other.t.notPaid)).toHaveCount(0);
    await checkScreen(other, "worker, not a member");
    expectNoConsoleErrors(s, other);
    await s.context.close();
    await other.context.close();
  });

  test(`offline while sending: ${device} ${lang}`, async ({ browser, baseURL }) => {
    const s = await openSession(browser, baseURL, device, lang);
    const id = await toFunded(s);
    await declare(s, id);
    await s.page.goto(`/w/${id}`);
    await press(s, button(s, s.t.notPaid));
    // The signal drops while the answer is being built, so the send is what fails.
    await expect(button(s, s.t.confirmSend)).toBeEnabled();
    await press(s, button(s, s.t.confirmSend));
    await s.page.evaluate(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
    await expect(s.page.getByText(s.t.offline)).toBeVisible();
    await expect(s.page.getByText(s.t.sent)).toHaveCount(0);
    expect(await s.page.evaluate((i) => (JSON.parse(localStorage.getItem("levanta.mock.v2")!) as { payments: Record<number, { codes: string[] }> }).payments[i]?.codes.length, id)).toBe(0);
    await checkScreen(s, "worker, offline");
    await s.page.evaluate(() => {
      delete (navigator as { onLine?: boolean }).onLine;
      window.dispatchEvent(new Event("online"));
    });
    await press(s, button(s, s.t.retry));
    await press(s, button(s, s.t.notPaid));
    await press(s, button(s, s.t.confirmSend));
    await expect(s.page.getByText(s.t.sent)).toBeVisible();
    // The page works again after a reload and remembers the answer was sent.
    await s.page.reload();
    await expect(s.page.getByText(s.t.already)).toBeVisible();
    expect(s.consoleErrors.filter((e) => !/Failed to load resource|net::ERR/.test(e))).toEqual([]);
    await s.context.close();
  });
}

test("the operator flow with the Fystack deposit states", async ({ browser, baseURL }) => {
  const s = await openSession(browser, baseURL, "desktop", "es");
  const { page, t } = s;
  await page.goto("/operator");
  await checkScreen(s, "operator, key");
  await page.getByLabel(t.operatorKey).fill("any key");
  await press(s, button(s, t.enter));
  await checkScreen(s, "operator, form");
  await press(s, button(s, t.createPayment));
  await expect(page.locator(".invite-grid .qr")).toHaveCount(3);
  await checkScreen(s, "operator, invitations");
  await press(s, page.getByRole("link", { name: t.openCompany }));
  await expect(page.getByText(t.mailboxPending)).toBeVisible();
  const id = Number(/\/p\/(\d+)\//.exec(page.url())?.[1]);

  // Three real workers join, each from their own invitation.
  const codes = await page.evaluate((i) => JSON.parse(localStorage.getItem(`levanta.invitations.${i}`)!) as string[], id);
  expect(codes).toHaveLength(3);
  const state = () => page.evaluate(() => localStorage.getItem("levanta.mock.v2")!);
  for (const code of codes) {
    const w = await openSession(browser, baseURL, "phone", "es");
    await w.page.goto("/");
    await w.page.evaluate((v) => localStorage.setItem("levanta.mock.v2", v), await state());
    await w.page.goto(`/join/${code}`);
    await press(w, button(w, w.t.join));
    await expect(w.page.getByText(w.t.joined)).toBeVisible();
    // Hand the updated list back to the operator's browser.
    const updated = await w.page.evaluate(() => localStorage.getItem("levanta.mock.v2")!);
    await page.evaluate((v) => localStorage.setItem("levanta.mock.v2", v), updated);
    expectNoConsoleErrors(w);
    await w.context.close();
  }
  await expect(page.getByText(t.status.preparing).first()).toBeVisible();
  await checkScreen(s, "company, preparing");
  await fastForward(page, 15_000);
  await expect(button(s, t.depositFystack)).toBeVisible();
  await checkScreen(s, "company, created");

  // A real payment cannot be declared before the deposit.
  const contractor = await page.context().newPage();
  await contractor.goto(`/p/${id}/contractor`);
  await expect(contractor.getByText(t.cannotDeclareYet)).toBeVisible();
  await contractor.close();

  await press(s, button(s, t.depositFystack));
  await expect(page.getByText(t.waitingApproval)).toBeVisible();
  await checkScreen(s, "company, waiting for approval");
  await fastForward(page, 8_000);
  await expect(page.getByText(t.sending)).toBeVisible();
  await checkScreen(s, "company, sending");
  await fastForward(page, 5_000);
  await expect(page.getByText(t.withdrawalDone)).toBeVisible();
  await page.goto(`/p/${id}`);
  await expect(page.locator(".board-word:visible")).toHaveText(t.status.funded);
  await checkScreen(s, "public, funded after the withdrawal");
  expectNoConsoleErrors(s);
  await s.context.close();
});

test("the steps the cord follows stay in place when the language changes", async ({ page }) => {
  await page.goto("/");
  const step = (await page.locator("[data-step]").first().elementHandle())!;
  const before = await page.locator("[data-step] h3").first().textContent();
  await page.getByRole("button", { name: "Español" }).click();
  await expect(page.locator("[data-step] h3").first()).not.toHaveText(before!);
  expect(await step.evaluate((el) => el.isConnected)).toBe(true);
});
