import { execFileSync } from "node:child_process";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { VIEWPORTS, boardWord, button, checkScreen, link, openSession, paymentIdOf, press, watch, type Session } from "../support";

const TX_URL = /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{64})$/;
const LONG = 4 * 60_000;
// Aborting the report request on purpose leaves this line in the console.
const expected = /Failed to load resource|net::ERR_FAILED/;

const chromiumScopes = () =>
  execFileSync("systemctl", ["--user", "list-units", "--plain", "--no-legend", "app-org.chromium.Chromium-*.scope"])
    .toString()
    .split("\n")
    .map((line) => line.split(" ")[0] ?? "")
    .filter(Boolean);

/**
 * A Chromium that gets only a fraction of one CPU core, through a systemd CPU quota on its own scope (160%/rate, which measures as about `rate` times slower than the unlimited one on this machine).
 * Chromium's CPU throttling (CDP Emulation.setCPUThrottlingRate) only slows the page, never the
 * worker that builds the proof, so it would measure nothing.
 */
async function slowBrowser(rate: number): Promise<Browser> {
  const before = chromiumScopes();
  const browser = await chromium.launch();
  if (rate === 1) return browser;
  await (await browser.newContext()).newPage();
  let fresh: string[] = [];
  for (let i = 0; i < 50 && fresh.length === 0; i++) {
    fresh = chromiumScopes().filter((unit) => !before.includes(unit));
    await new Promise((r) => setTimeout(r, 100));
  }
  expect(fresh, "the new browser's systemd scope").toHaveLength(1);
  execFileSync("systemctl", ["--user", "set-property", fresh[0]!, `CPUQuota=${Math.round(160 / rate)}%`]);
  return browser;
}

/** A fixed amount of plain computing in a worker, to tell how slow a browser really is. */
const benchmark = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const code = "const t=performance.now();let x=0;for(let i=0;i<1e8;i++)x+=i;postMessage(performance.now()-t)";
        const worker = new Worker(URL.createObjectURL(new Blob([code])));
        worker.onmessage = (e: MessageEvent<number>) => resolve(Math.round(e.data));
      }),
  );

/** Time from tapping "send" until the browser has built the proof and made the request, which is then dropped. */
async function proofTime(browser: Browser, baseURL: string | undefined, storageState: Awaited<ReturnType<Session["context"]["storageState"]>>, id: number) {
  try {
    const context = await browser.newContext({ baseURL, storageState, viewport: VIEWPORTS.phone, isMobile: true, hasTouch: true, locale: "es-CL" });
    const phone = watch(context, await context.newPage(), "es", "click");
    let requestAt = 0;
    await phone.page.route("**/api/reports", (route) => {
      requestAt = Date.now();
      return route.abort();
    });
    await phone.page.goto(`/w/${id}`);
    const benchmarkMs = await benchmark(phone.page);
    await press(phone, button(phone, phone.t.notPaid));
    await expect(button(phone, phone.t.confirmSend)).toBeEnabled({ timeout: 60_000 });
    const started = Date.now();
    await press(phone, button(phone, phone.t.confirmSend));
    await expect.poll(() => requestAt, { timeout: 3 * 60_000, intervals: [250] }).toBeGreaterThan(0);
    return { proofMs: requestAt - started, benchmarkMs };
  } finally {
    await browser.close();
  }
}

async function horizonKnows(hash: string) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`);
    if (res.ok) return true;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

test("one complete story on the real server and Stellar testnet", async ({ baseURL }) => {
  const browser = await chromium.launch();
  const phone = await openSession(browser, baseURL, "phone", "es");
  const desk = await openSession(browser, baseURL, "desktop", "es");
  phone.words = desk.words = true;
  const publicPage = desk.page;
  const t = desk.t;

  // The public screen: create the demo and keep this page open, never reloaded.
  await publicPage.goto("/");
  await press(desk, button(desk, t.tryDemo).first());
  await expect(boardWord(desk)).toHaveText(t.status.enrolling, { timeout: 60_000 });
  const id = paymentIdOf(publicPage);
  await publicPage.evaluate(() => ((window as unknown as { kept: number }).kept = 1));
  const code = await publicPage.evaluate((i) => (JSON.parse(localStorage.getItem(`levanta.invitations.${i}`)!) as string[])[0], id);

  // The worker, on a phone.
  await phone.page.goto(`/join/${code}`);
  await checkScreen(phone, "join");
  await press(phone, button(phone, phone.t.join));
  await expect(phone.page.getByText(phone.t.joined)).toBeVisible({ timeout: 120_000 });
  await press(phone, link(phone, phone.t.go));
  await expect(phone.page.getByText(phone.t.inGroup)).toBeVisible();
  await checkScreen(phone, "worker, in group");

  // About 50 seconds of network work.
  const funding = Date.now();
  await expect(boardWord(desk)).toHaveText(t.status.funded, { timeout: LONG });
  console.log(`LIVE joined to funded: ${Math.round((Date.now() - funding) / 1000)} s`);
  await checkScreen(desk, "public, funded");

  // The contractor, on a second page of the desktop browser.
  const contractor: Page = await desk.context.newPage();
  const c: Session = { ...desk, page: contractor };
  await contractor.goto(`/p/${id}/contractor`);
  await press(c, button(c, t.declare));
  await press(c, button(c, t.confirmDeclare));
  await expect(contractor.getByText(t.declared)).toBeVisible({ timeout: 120_000 });
  await expect(boardWord(desk)).toHaveText(t.status.waiting, { timeout: 60_000 });

  // The worker answers. First, other copies of the same phone only build the proof, on a slowed-down CPU.
  await expect(button(phone, phone.t.notPaid)).toBeVisible({ timeout: 60_000 });
  const state = await phone.context.storageState();
  const rates = [1, 4, 6];
  const slowOnes: Browser[] = [];
  for (const rate of rates) slowOnes.push(await slowBrowser(rate));
  const runs = await Promise.all(slowOnes.map((slow) => proofTime(slow, baseURL, state, id)));
  runs.forEach((r, i) => console.log(`LIVE proof ${rates[i]}x: ${r.proofMs} ms (this browser computes ${(r.benchmarkMs / runs[0]!.benchmarkMs).toFixed(1)}x slower than the 1x one)`));
  await press(phone, button(phone, phone.t.notPaid));
  await press(phone, button(phone, phone.t.confirmSend));
  await expect(phone.page.getByText(phone.t.sent)).toBeVisible({ timeout: 120_000 });
  await checkScreen(phone, "worker, sent");

  // The public screen sees the freeze by itself.
  await expect(boardWord(desk)).toHaveText(t.status.frozen, { timeout: 120_000 });
  expect(await publicPage.evaluate(() => (window as unknown as { kept?: number }).kept)).toBe(1);
  await checkScreen(desk, "public, frozen");

  // The contractor accepts.
  await contractor.reload();
  await press(c, button(c, t.accept));
  await press(c, button(c, t.confirmAccept));
  await expect(contractor.locator(".view-title")).toContainText(t.status.settled, { timeout: 120_000 });
  await expect(boardWord(desk)).toHaveText(t.status.settled, { timeout: 60_000 });
  expect(await publicPage.evaluate(() => (window as unknown as { kept?: number }).kept)).toBe(1);
  await checkScreen(desk, "public, settled");

  // Every history link is a real transaction.
  const links = await publicPage.locator(".punch-link").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href));
  expect(links.length).toBeGreaterThanOrEqual(6);
  for (const href of links) {
    const hash = TX_URL.exec(href)?.[1];
    expect(hash, `a stellar.expert testnet transaction link: ${href}`).toBeTruthy();
    expect(await horizonKnows(hash!), `transaction ${hash} exists on testnet`).toBe(true);
  }
  // The report that freezes the payment and the freeze itself can share one transaction.
  expect(new Set(links).size).toBeGreaterThanOrEqual(links.length - 1);

  for (const s of [phone, desk]) expect(s.consoleErrors.filter((e) => !expected.test(e))).toEqual([]);
  await phone.context.close();
  await desk.context.close();
  await browser.close();
});
