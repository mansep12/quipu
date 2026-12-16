import { expect, test } from "@playwright/test";
import { boardWord, button, checkScreen, expectNoConsoleErrors, fastForward, openSession, press, type Device, type Lang, type Mode } from "../support";
import { declare, toFrozen, toFunded } from "./story";

const runs: { device: Device; lang: Lang; mode: Mode }[] = [
  { device: "phone", lang: "es", mode: "click" },
  { device: "phone", lang: "en", mode: "click" },
  { device: "desktop", lang: "es", mode: "click" },
  { device: "desktop", lang: "en", mode: "click" },
  { device: "phone", lang: "es", mode: "keyboard" },
  { device: "desktop", lang: "en", mode: "keyboard" },
];

for (const { device, lang, mode } of runs) {
  const name = `${device} ${lang} ${mode}`;

  test(`full story to paid: ${name}`, async ({ browser, baseURL }) => {
    const s = await openSession(browser, baseURL, device, lang, mode);
    const id = await toFunded(s);
    await toFrozen(s, id);
    // Frozen: the contractor pays what is missing and declares again, nobody reports, the wait ends.
    await declare(s, id);
    await s.page.goto(`/p/${id}`);
    await expect(boardWord(s)).toHaveText(s.t.status.waiting);
    await fastForward(s.page, 125_000);
    await expect(boardWord(s)).toHaveText(s.t.status.paid);
    await checkScreen(s, "public, paid");
    await s.page.goto(`/p/${id}/contractor`);
    await checkScreen(s, "contractor, finished");
    await s.page.goto(`/p/${id}/company`);
    await checkScreen(s, "company");
    expectNoConsoleErrors(s);
    await s.context.close();
  });
}

for (const { device, lang } of [
  { device: "phone", lang: "en" },
  { device: "desktop", lang: "es" },
] as const) {
  test(`frozen, then settled: ${device} ${lang}`, async ({ browser, baseURL }) => {
    const s = await openSession(browser, baseURL, device, lang);
    const id = await toFunded(s);
    await toFrozen(s, id);
    await s.page.goto(`/p/${id}/contractor`);
    await press(s, button(s, s.t.accept));
    await checkScreen(s, "contractor, accept confirm");
    await press(s, button(s, s.t.confirmAccept));
    await expect(s.page.locator(".view-title")).toContainText(s.t.status.settled);
    await s.page.goto(`/p/${id}`);
    await expect(boardWord(s)).toHaveText(s.t.status.settled);
    await checkScreen(s, "public, settled");
    expectNoConsoleErrors(s);
    await s.context.close();
  });
}

for (const lang of ["es", "en"] as const) {
  // Kept apart so a wording slip shows up on its own, with every screen that has it.
  test(`no screen shows the forbidden words: ${lang}`, async ({ browser, baseURL }) => {
    const s = await openSession(browser, baseURL, "desktop", lang);
    s.words = true;
    const id = await toFunded(s);
    await toFrozen(s, id);
    await s.page.goto(`/p/${id}/contractor`);
    await checkScreen(s, "contractor, frozen");
    await s.page.goto(`/p/${id}/company`);
    await checkScreen(s, "company");
    await s.context.close();
  });
}
