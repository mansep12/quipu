import { expect, test } from "@playwright/test";
import { boardWord, button, checkScreen, expectNoConsoleErrors, fastForward, link, openSession, paymentIdOf, press, type Lang, type Session } from "../support";
import { declare } from "./story";

const KEY = "levanta.mock.v2";

for (const lang of ["es", "en"] as Lang[]) {
  test(`three phones freeze the payment and nobody can tell who: ${lang}`, async ({ browser, baseURL }) => {
    const desk = await openSession(browser, baseURL, "desktop", lang);
    desk.words = true;
    const { page, t } = desk;
    await page.goto("/");
    await press(desk, button(desk, t.tryPhones).first());
    await expect(boardWord(desk)).toHaveText(t.status.enrolling);
    await expect(page.locator(".invite-grid .qr")).toHaveCount(3);
    await checkScreen(desk, "public, three codes");
    const id = paymentIdOf(page);
    const codes = await page.evaluate((i) => JSON.parse(localStorage.getItem(`levanta.invitations.${i}`)!) as string[], id);

    // The mock lives in one browser: pass its state along, as the server would share it.
    const phones: Session[] = [];
    for (let i = 0; i < codes.length; i++) phones.push(await openSession(browser, baseURL, "phone", lang));
    const onPhone = async (phone: Session, act: () => Promise<void>) => {
      if (phone.page.url() === "about:blank") await phone.page.goto("/");
      await phone.page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, (await page.evaluate((k) => localStorage.getItem(k), KEY))!] as const);
      await act();
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, (await phone.page.evaluate((k) => localStorage.getItem(k), KEY))!] as const);
    };
    for (const [i, phone] of phones.entries())
      await onPhone(phone, async () => {
        await phone.page.goto(`/join/${codes[i]}`);
        await press(phone, button(phone, t.join));
        await expect(phone.page.getByText(t.joined)).toBeVisible();
      });
    await fastForward(page, 15_000);
    await fastForward(page, 5_000);
    await declare(desk, id);

    // The same link each phone joined with now opens the question.
    for (const [i, phone] of phones.entries())
      await onPhone(phone, async () => {
        await phone.page.goto(`/join/${codes[i]}`);
        await press(phone, button(phone, t.notPaid));
        await press(phone, button(phone, t.confirmSend));
        await expect(phone.page.getByText(t.sent)).toBeVisible();
      });

    await page.goto(`/p/${id}`);
    await expect(boardWord(desk)).toHaveText(t.status.frozen);
    await press(desk, link(desk, t.who));
    await expect(page.locator(".who-hands .panel")).toHaveCount(3);
    await press(desk, button(desk, t.person));
    await expect(page.getByText(t.anyOther)).toBeVisible();
    await checkScreen(desk, "who reported, desktop");
    await page.setViewportSize({ width: 375, height: 812 });
    await checkScreen(desk, "who reported, phone");
    expectNoConsoleErrors(desk, ...phones);
    for (const s of [desk, ...phones]) await s.context.close();
  });
}
