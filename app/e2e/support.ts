import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

export type Lang = "es" | "en";
export type Mode = "click" | "keyboard";
export const VIEWPORTS = {
  phone: { width: 375, height: 812 },
  desktop: { width: 1280, height: 800 },
} as const;
export type Device = keyof typeof VIEWPORTS;

/** Words the screens must never show. */
const FORBIDDEN = [/zero-?knowledge/i, /nullifier/i, /merkle/i, /blockchain/i];

/** What the screens say, in both languages. Anchored so a button is found by its whole name. */
export const T = {
  es: {
    tryDemo: /^Probar la demo/,
    tryPhones: /^Probar con 3 teléfonos$/,
    who: /^¿Quién avisó\?/,
    person: /^Persona 5/,
    anyOther: /cualquiera de las otras 21/,
    joinHere: /^Unirme en este navegador/,
    join: /^Unirme$/,
    go: /^Ir a mi página/,
    joined: "Listo. Ya eres parte del grupo.",
    inGroup: "Ya estás en el grupo.",
    used: "Esta invitación ya se usó. Pide otra.",
    notMember: "Este teléfono no está en el grupo.",
    notPaid: /^No me pagaron$/,
    confirmSend: /^Sí, enviar$/,
    sent: "Listo. Tu respuesta llegó.",
    already: "Ya respondiste en esta espera.",
    offline: "Sin conexión.",
    retry: /^Reintentar$/,
    declare: /^Ya pagué los sueldos$/,
    confirmDeclare: /^Sí, declarar$/,
    declared: "Ya declaraste. Si no avisan suficientes personas antes de que termine la espera, cobras.",
    accept: /^Aceptar$/,
    confirmAccept: /^Sí, aceptar$/,
    status: { enrolling: "Inscribiendo", preparing: "Preparando", created: "Esperando el depósito", funded: "Depositado", waiting: "En espera", frozen: "Congelado", paid: "Pagado", settled: "Sueldos devueltos" },
    operatorKey: "Clave de operador",
    enter: /^Entrar$/,
    createPayment: /^Crear pago$/,
    openCompany: /^Ir a la vista de la empresa/,
    depositFystack: /^Depositar con Fystack$/,
    waitingApproval: "Esperando que una persona apruebe el retiro en Fystack.",
    sending: "Fystack está enviando el dinero…",
    withdrawalDone: "Retiro enviado. El contrato recoge el depósito.",
    cannotDeclareYet: "Podrás declarar cuando llegue el depósito.",
    mailboxPending: "La dirección estará lista cuando se cierre la lista y se cree el pago.",
  },
  en: {
    tryDemo: /^Try the demo/,
    tryPhones: /^Try it with 3 phones$/,
    who: /^Who reported\?/,
    person: /^Person 5/,
    anyOther: /any of the other 21/,
    joinHere: /^Join in this browser/,
    join: /^Join$/,
    go: /^Go to my page/,
    joined: "Done. You are part of the group.",
    inGroup: "You are in the group.",
    used: "This invitation was already used. Ask for another one.",
    notMember: "This phone is not in the group.",
    notPaid: /^I was not paid$/,
    confirmSend: /^Yes, send$/,
    sent: "Done. Your answer arrived.",
    already: "You already answered in this wait.",
    offline: "No connection.",
    retry: /^Try again$/,
    declare: /^I already paid the wages$/,
    confirmDeclare: /^Yes, declare$/,
    declared: "You declared. If not enough people report before the wait ends, you collect.",
    accept: /^Accept$/,
    confirmAccept: /^Yes, accept$/,
    status: { enrolling: "Enrolling", preparing: "Preparing", created: "Waiting for the deposit", funded: "Deposited", waiting: "Waiting", frozen: "Frozen", paid: "Paid", settled: "Wages returned" },
    operatorKey: "Operator key",
    enter: /^Enter$/,
    createPayment: /^Create payment$/,
    openCompany: /^Go to the company view/,
    depositFystack: /^Deposit with Fystack$/,
    waitingApproval: "Waiting for a person to approve the withdrawal in Fystack.",
    sending: "Fystack is sending the money…",
    withdrawalDone: "Withdrawal sent. The contract collects the deposit.",
    cannotDeclareYet: "You can declare once the deposit arrives.",
    mailboxPending: "The address will be ready once the list closes and the payment is created.",
  },
} as const;

export interface Session {
  context: BrowserContext;
  page: Page;
  lang: Lang;
  mode: Mode;
  t: (typeof T)[Lang];
  consoleErrors: string[];
  /** Also look for the words the screens must never show */
  words: boolean;
}

/** A fresh browser, like one phone or one computer, with its own storage. */
export async function openSession(browser: Browser, baseURL: string | undefined, device: Device, lang: Lang, mode: Mode = "click"): Promise<Session> {
  const context = await browser.newContext({
    viewport: VIEWPORTS[device],
    isMobile: device === "phone",
    hasTouch: device === "phone",
    locale: lang === "es" ? "es-CL" : "en-US",
    baseURL,
  });
  return watch(context, await context.newPage(), lang, mode);
}

export function watch(context: BrowserContext, page: Page, lang: Lang, mode: Mode): Session {
  const consoleErrors: string[] = [];
  const track = (p: Page) => {
    p.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
    p.on("pageerror", (e) => consoleErrors.push(String(e)));
  };
  track(page);
  context.on("page", track);
  return { context, page, lang, mode, t: T[lang], consoleErrors, words: false };
}

/** Presses a button the way this session does: a click, or Tab until it has focus and then Enter. */
export async function press(s: Session, target: Locator) {
  await expect(target).toBeVisible();
  if (s.mode === "click") return target.click();
  const focused = async () => target.evaluate((el) => el === document.activeElement);
  for (let i = 0; i < 80 && !(await focused()); i++) await s.page.keyboard.press("Tab");
  expect(await focused(), "reachable with Tab").toBe(true);
  await s.page.keyboard.press("Enter");
}

export const button = (s: Session, name: RegExp) => s.page.getByRole("button", { name });
export const link = (s: Session, name: RegExp) => s.page.getByRole("link", { name });

/** Checks the current screen: no horizontal overflow, no forbidden words. */
export async function checkScreen(s: Session, label: string) {
  const { page } = s;
  const problems = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const wide: string[] = [];
    if (document.documentElement.scrollWidth > width) wide.push("page scrolls sideways");
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).position === "fixed") continue;
      if (el.closest(".sr-only, svg")) continue;
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== "visible") clipped = true;
      if (clipped) continue;
      if (r.right > width + 1 || r.left < -1) wide.push(`${el.tagName.toLowerCase()}.${el.className} "${(el.textContent ?? "").trim().slice(0, 40)}"`);
      else if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "visible" && el.children.length === 0)
        wide.push(`${el.tagName.toLowerCase()}.${el.className} clips "${(el.textContent ?? "").trim().slice(0, 40)}"`);
    }
    return wide.slice(0, 5);
  });
  expect(problems, `${label}: horizontal overflow`).toEqual([]);
  if (!s.words) return;
  const text = await page.evaluate(() => `${document.body.innerText}\n${[...document.querySelectorAll("[aria-label],[title]")].map((e) => e.getAttribute("aria-label") + " " + e.getAttribute("title")).join("\n")}`);
  for (const word of FORBIDDEN) expect.soft(text, `${label}: forbidden word ${word}`).not.toMatch(word);
}

export const expectNoConsoleErrors = (...sessions: Session[]) => {
  for (const s of sessions) expect(s.consoleErrors, "console errors").toEqual([]);
};

/** The mock keeps its whole story in localStorage; moving every event back in time plays the clock forward. */
export async function fastForward(page: Page, ms: number) {
  await page.evaluate((delta) => {
    const raw = localStorage.getItem("levanta.mock.v2");
    if (!raw) throw new Error("no mock data in this browser");
    const db = JSON.parse(raw) as { payments: Record<string, { events: { at: number }[] }> };
    for (const p of Object.values(db.payments)) for (const e of p.events) e.at -= delta;
    localStorage.setItem("levanta.mock.v2", JSON.stringify(db));
  }, ms);
}

export const paymentIdOf = (page: Page) => Number(/\/(?:p|w)\/(\d+)/.exec(page.url())?.[1]);

export const boardWord = (s: Session) => s.page.locator(".board-word:visible");
