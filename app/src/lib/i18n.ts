"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { PaymentEvent, PaymentStatus } from "./types";

export type Lang = "es" | "en";

const es = {
  common: {
    language: "Idioma",
    skip: "Ir al contenido",
    mock: "Modo de muestra: los datos viven solo en este navegador y los enlaces a la red son de ejemplo.",
    testnet: "Red de prueba de Stellar. No se mueve dinero real.",
    loading: "Cargando…",
    retry: "Reintentar",
    cancel: "Cancelar",
    copy: "Copiar",
    copied: "Copiado",
    notFound: "No encontramos este pago.",
    failed: "No pudimos cargar los datos. Revisa tu conexión.",
    back: "Volver al inicio",
  },
  status: {
    created: "Esperando el depósito",
    funded: "Depositado",
    waiting: "En espera",
    frozen: "Congelado",
    paid: "Pagado",
    settled: "Sueldos devueltos",
    refunded: "Devuelto",
  } satisfies Record<PaymentStatus, string>,
  statusLong: {
    created: "La empresa todavía no deposita el pago del mes.",
    funded: "El pago está guardado. El contratista aún no declara que pagó los sueldos.",
    waiting: "El contratista declaró que pagó los sueldos. Si no avisan suficientes trabajadores antes de que termine la espera, cobra.",
    frozen: "Suficientes trabajadores avisaron que no les pagaron. El pago queda retenido.",
    paid: "Nadie frenó el pago durante la espera. El contratista recibió el pago completo.",
    settled: "La parte de los sueldos volvió a la empresa para pagar directo a los trabajadores. El contratista recibió el resto.",
    refunded: "Venció el plazo sin declaración. Todo volvió a la empresa.",
  } satisfies Record<PaymentStatus, string>,
  event: {
    created: "Pago creado",
    funded: "Depósito recibido",
    declared: "El contratista declaró que pagó",
    hand_raised: "Una mano levantada",
    frozen: "Pago congelado",
    paid: "Pago liberado al contratista",
    settled: "Sueldos devueltos a la empresa",
    refunded: "Pago devuelto a la empresa",
  } satisfies Record<PaymentEvent["kind"], string>,
  nav: {
    viewAs: "Ver como",
    public: "Público",
    company: "Empresa",
    contractor: "Contratista",
    worker: "Trabajador",
  },
  home: {
    lead: "El contratista cobra solo si sus trabajadores no avisan que les deben el sueldo. El aviso es anónimo y congela el pago.",
    forPayer: "Para quien paga: no pagues dos veces los mismos sueldos.",
    forWorker: "Para quien trabaja: avisa sin arriesgar tu trabajo.",
    try: "Probar la demo",
    creating: "Creando la demo…",
    tryNote: "Crea un pago de prueba para un grupo de 22 personas. Tú eres una de ellas; las demás son simuladas.",
    howTitle: "Cómo funciona",
    steps: [
      { title: "La empresa deposita", body: "Guarda el pago del mes e indica qué parte son sueldos." },
      { title: "El contratista declara", body: "Dice “ya pagué los sueldos” y empieza una espera." },
      { title: "Quien no recibió su sueldo avisa", body: "Toca “no me pagaron”. Se comprueba que es del grupo, pero no quién es." },
      { title: "Con suficientes avisos, se congela", body: "Sin avisos, el contratista cobra. Con avisos, la parte de los sueldos no sale hasta que se resuelva." },
    ],
    exampleTitle: "Dos platas distintas",
    example: [
      "Ejemplo: el servicio del mes cuesta 10.000 y 7.000 son sueldos. El contratista paga los sueldos de su caja y después cobra.",
      "Si pagó y nadie avisa, recibe los 10.000.",
      "Si no pagó y avisan, puede pagar y volver a declarar. Si no, los 7.000 vuelven a la empresa para pagar directo a los trabajadores, y él recibe 3.000.",
    ],
    limitsTitle: "Lo que no hace",
    limits: [
      "No decide quién tiene razón. Solo retiene el pago.",
      "El trabajador no necesita cripto ni billetera. Sigue cobrando su sueldo como siempre.",
      "No muestra quién avisó, ni en la app ni en la red.",
    ],
    sample: "Así se ve un pago congelado",
  },
  payment: {
    from: (company: string, contractor: string) => `${company} paga a ${contractor}`,
    total: "Pago del mes",
    wages: "Parte de sueldos",
    remaining: "Tiempo restante",
    waitOver: "La espera terminó",
    noWait: "Sin espera abierta",
    hands: "Manos levantadas",
    handsOf: (n: number, t: number) => `${n} de ${t} necesarias para congelar`,
    handsHelp: "Cada mano es una persona del grupo. No se sabe quién.",
    round: (r: number) => `Declaración ${r} de 3`,
    noRound: "Sin declaración todavía",
    deadline: "Plazo final",
    history: "Historia",
    viewTx: "Ver en la red",
    contract: "Ver el contrato en la red",
    simulated: "Depósito simulado: en esta demo, el dinero de prueba no salió de un retiro real de la empresa.",
    demoWait: (d: string) => `Demo: la espera dura ${d}. En uso real serían 48 horas.`,
    announce: (status: string, n: number, t: number) => `Estado: ${status}. ${n} de ${t} manos levantadas.`,
  },
  company: {
    title: "Vista de la empresa",
    deposit: "Depósito",
    depositWaiting: "Todavía no llega el depósito. Puede tardar unos segundos.",
    depositDone: "Depósito recibido y guardado en el contrato.",
    mailbox: "Dirección para depositar este pago",
    mailboxHelp: "Sirve una sola vez, solo para este pago. Lo que llegue tarde o de más vuelve a la empresa.",
    people: "Personas registradas",
    peopleOf: (n: number, m: number) => `${n} de ${m}`,
    freezesWith: (t: number) => `El pago se congela con ${t} avisos.`,
    invitations: "Invitaciones para trabajadores",
    invitationsHelp: "Cada trabajador escanea su código con el teléfono. Cada código sirve una sola vez.",
    yourInvitation: "Tu invitación de demo",
    simulatedMembers: (n: number) => `Las otras ${n} personas de esta demo son simuladas.`,
    noInvitation: "La invitación de demo solo se ve en el navegador que creó la demo.",
    openLink: "Abrir la invitación",
  },
  contractor: {
    title: "Vista del contratista",
    question: "¿Ya pagaste los sueldos de este mes?",
    declare: "Ya pagué los sueldos",
    confirmTitle: "Confirma tu declaración",
    confirmBody: (members: number, wait: string, t: number) =>
      `Declaras que pagaste el sueldo a las ${members} personas del servicio. Empieza una espera de ${wait}. Si ${t} personas avisan que no les pagaste, el pago se congela.`,
    confirm: "Sí, declarar",
    sending: "Enviando…",
    sent: "Declaración enviada. Empezó la espera.",
    notYet: "Podrás declarar cuando llegue el depósito.",
    waiting: "Ya declaraste. Si no avisan suficientes personas antes de que termine la espera, cobras.",
    finished: "Este pago ya terminó.",
    roundsLeft: (n: number) => (n === 1 ? "Te queda 1 declaración." : `Te quedan ${n} declaraciones.`),
    noRounds: "Ya usaste las 3 declaraciones.",
    frozenTitle: "El pago está congelado. Tienes dos salidas.",
    wayPayTitle: "Pagar lo que falta y volver a declarar",
    wayPay: "Paga los sueldos pendientes y declara de nuevo. Empieza otra espera. Si no avisan suficientes personas, cobras el pago completo.",
    wayAcceptTitle: "Aceptar que no se pagó",
    wayAccept: (wages: string, rest: string) =>
      `Los ${wages} de sueldos vuelven a la empresa para que pague directo a los trabajadores. Tú recibes ${rest}.`,
    accept: "Aceptar",
    acceptConfirm: "Esto no se puede deshacer. ¿Aceptas que no se pagaron los sueldos?",
    acceptYes: "Sí, aceptar",
    accepted: "Listo. Los sueldos vuelven a la empresa.",
    deadlineNote: (date: string) => `Si no haces nada antes del ${date}, pasa lo de la segunda salida.`,
    demoSigner: "Demo: el servidor firma por el contratista con una llave de prueba.",
    error: "No se pudo enviar. Inténtalo de nuevo.",
  },
  join: {
    title: "Invitación",
    intro: "Te invitaron a un grupo de trabajadores. Si un mes no te pagan el sueldo, podrás avisarlo sin dar tu nombre.",
    threshold: (t: number, m: number) => `Se necesitan ${t} avisos, en un grupo de ${m} personas, para frenar el pago.`,
    thresholdUnknown: "El pago se frena solo si avisan varias personas, no una sola.",
    protectsTitle: "Lo que la app cuida",
    protects: [
      "Nadie puede saber quién avisó: ni la empresa, ni el contratista, ni esta app.",
      "No te pedimos nombre, teléfono ni número de documento.",
      "Tu clave queda solo en este teléfono.",
    ],
    limitsTitle: "Lo que no puede cuidar",
    limits: [
      "Si alguien mira tu pantalla, puede ver lo que haces.",
      "Si eres la única persona sin sueldo, quizás adivinen que fuiste tú.",
      "Un solo aviso no frena el pago: hacen falta varios.",
      "Si borras los datos del navegador o cambias de teléfono, pierdes tu lugar. Pide otra invitación.",
    ],
    join: "Unirme",
    creatingKey: "Creando tu clave…",
    registering: "Registrando…",
    downloading: (pct: number) => `Preparando el teléfono… ${pct}%`,
    done: "Listo. Ya eres parte del grupo.",
    go: "Ir a mi página",
    saveHint: "Guarda esa página en tus favoritos para volver.",
    already: "Este teléfono ya está en el grupo.",
    errors: {
      invitation_used: "Esta invitación ya se usó. Pide otra.",
      not_found: "Esta invitación no existe.",
      network: "Sin conexión. Inténtalo de nuevo.",
      other: "Algo falló. Inténtalo de nuevo.",
    },
  },
  worker: {
    title: "Consulta de pago",
    question: "¿Te pagaron el sueldo de este mes?",
    ifPaid: "Si te pagaron, no tienes que hacer nada.",
    notPaid: "No me pagaron",
    timeLeft: (d: string) => `Quedan ${d} para responder.`,
    confirmTitle: "¿Enviar tu respuesta?",
    confirmBody: "Se envía sin tu nombre. Nadie sabrá que fuiste tú. Puedes enviarla una vez en cada espera.",
    confirm: "Sí, enviar",
    back: "Volver",
    preparing: "Preparando tu respuesta…",
    preparingHelp: "Puede tardar unos segundos. No cierres esta página.",
    sending: "Enviando…",
    sent: "Listo. Tu respuesta llegó.",
    sentHelp: "No tienes que hacer nada más.",
    already: "Ya respondiste en esta espera.",
    alreadyHelp: "Si se abre otra espera, podrás responder de nuevo.",
    notOpen: "Todavía no hay nada que responder.",
    notOpenHelp: "Vuelve más tarde.",
    closed: "La consulta terminó.",
    closedHelp: "Ya no se reciben respuestas en esta espera.",
    notMember: "Este teléfono no está en el grupo.",
    notMemberHelp: "Necesitas una invitación. Si cambiaste de teléfono o borraste los datos, pide otra.",
    offline: "Sin conexión.",
    offlineHelp: "Revisa tu señal e inténtalo de nuevo. Nada se envió todavía.",
    failed: "No se pudo enviar.",
    failedHelp: "Nada se envió. Inténtalo de nuevo.",
  },
};

type Dict = typeof es;

const en: Dict = {
  common: {
    language: "Language",
    skip: "Skip to content",
    mock: "Sample mode: data lives only in this browser and network links are examples.",
    testnet: "Stellar test network. No real money moves.",
    loading: "Loading…",
    retry: "Try again",
    cancel: "Cancel",
    copy: "Copy",
    copied: "Copied",
    notFound: "We could not find this payment.",
    failed: "We could not load the data. Check your connection.",
    back: "Back to home",
  },
  status: {
    created: "Waiting for the deposit",
    funded: "Deposited",
    waiting: "Waiting",
    frozen: "Frozen",
    paid: "Paid",
    settled: "Wages returned",
    refunded: "Returned",
  },
  statusLong: {
    created: "The company has not deposited this month's payment yet.",
    funded: "The payment is held. The contractor has not said the wages were paid yet.",
    waiting: "The contractor said the wages were paid. If not enough workers report before the wait ends, the contractor collects.",
    frozen: "Enough workers reported that they were not paid. The payment is on hold.",
    paid: "Nobody stopped the payment during the wait. The contractor received the full payment.",
    settled: "The wages part went back to the company to pay the workers directly. The contractor received the rest.",
    refunded: "The time limit passed without a declaration. Everything went back to the company.",
  },
  event: {
    created: "Payment created",
    funded: "Deposit received",
    declared: "The contractor said the wages were paid",
    hand_raised: "A hand went up",
    frozen: "Payment frozen",
    paid: "Payment released to the contractor",
    settled: "Wages returned to the company",
    refunded: "Payment returned to the company",
  },
  nav: {
    viewAs: "View as",
    public: "Public",
    company: "Company",
    contractor: "Contractor",
    worker: "Worker",
  },
  home: {
    lead: "The contractor gets paid only if the workers do not report unpaid wages. Reports are anonymous and freeze the payment.",
    forPayer: "For the one who pays: do not pay the same wages twice.",
    forWorker: "For the one who works: speak up without risking your job.",
    try: "Try the demo",
    creating: "Creating the demo…",
    tryNote: "Creates a test payment for a group of 22 people. You are one of them; the others are simulated.",
    howTitle: "How it works",
    steps: [
      { title: "The company deposits", body: "It holds the month's payment and says which part is wages." },
      { title: "The contractor declares", body: "Says “I paid the wages” and a waiting period starts." },
      { title: "Anyone who was not paid reports it", body: "Taps “I was not paid”. The app checks they are in the group, but not who they are." },
      { title: "With enough reports, it freezes", body: "With no reports, the contractor collects. With reports, the wages part stays until it is resolved." },
    ],
    exampleTitle: "Two different sums of money",
    example: [
      "Example: the month's service costs 10,000 and 7,000 of it is wages. The contractor pays the wages from their own funds and collects afterwards.",
      "If they paid and nobody reports, they receive the 10,000.",
      "If they did not pay and workers report, they can pay and declare again. If not, the 7,000 goes back to the company to pay the workers directly, and they receive 3,000.",
    ],
    limitsTitle: "What it does not do",
    limits: [
      "It does not decide who is right. It only holds the payment.",
      "Workers need no crypto and no wallet. They keep getting their wages as always.",
      "It does not show who reported, in the app or on the network.",
    ],
    sample: "This is what a frozen payment looks like",
  },
  payment: {
    from: (company, contractor) => `${company} pays ${contractor}`,
    total: "Monthly payment",
    wages: "Wages part",
    remaining: "Time left",
    waitOver: "The wait is over",
    noWait: "No wait open",
    hands: "Hands raised",
    handsOf: (n, t) => `${n} of ${t} needed to freeze`,
    handsHelp: "Each hand is one person in the group. Nobody knows who.",
    round: (r) => `Declaration ${r} of 3`,
    noRound: "No declaration yet",
    deadline: "Final deadline",
    history: "History",
    viewTx: "View on the network",
    contract: "View the contract on the network",
    simulated: "Simulated deposit: in this demo, the test money did not come from a real withdrawal by the company.",
    demoWait: (d) => `Demo: the wait lasts ${d}. In real use it would be 48 hours.`,
    announce: (status, n, t) => `Status: ${status}. ${n} of ${t} hands raised.`,
  },
  company: {
    title: "Company view",
    deposit: "Deposit",
    depositWaiting: "The deposit has not arrived yet. It can take a few seconds.",
    depositDone: "Deposit received and held by the contract.",
    mailbox: "Address to deposit this payment",
    mailboxHelp: "It works once, only for this payment. Anything late or extra goes back to the company.",
    people: "Registered people",
    peopleOf: (n, m) => `${n} of ${m}`,
    freezesWith: (t) => `The payment freezes with ${t} reports.`,
    invitations: "Worker invitations",
    invitationsHelp: "Each worker scans their code with their phone. Each code works once.",
    yourInvitation: "Your demo invitation",
    simulatedMembers: (n) => `The other ${n} people in this demo are simulated.`,
    noInvitation: "The demo invitation only shows in the browser that created the demo.",
    openLink: "Open the invitation",
  },
  contractor: {
    title: "Contractor view",
    question: "Did you pay this month's wages?",
    declare: "I already paid the wages",
    confirmTitle: "Confirm your declaration",
    confirmBody: (members, wait, t) =>
      `You declare that you paid the wages of the ${members} people in the service. A wait of ${wait} starts. If ${t} people report that you did not pay them, the payment freezes.`,
    confirm: "Yes, declare",
    sending: "Sending…",
    sent: "Declaration sent. The wait has started.",
    notYet: "You can declare once the deposit arrives.",
    waiting: "You declared. If not enough people report before the wait ends, you collect.",
    finished: "This payment is finished.",
    roundsLeft: (n) => (n === 1 ? "You have 1 declaration left." : `You have ${n} declarations left.`),
    noRounds: "You used all 3 declarations.",
    frozenTitle: "The payment is frozen. You have two ways out.",
    wayPayTitle: "Pay what is missing and declare again",
    wayPay: "Pay the missing wages and declare again. Another wait starts. If not enough people report, you collect the full payment.",
    wayAcceptTitle: "Accept that the wages were not paid",
    wayAccept: (wages, rest) =>
      `The ${wages} of wages go back to the company so it can pay the workers directly. You receive ${rest}.`,
    accept: "Accept",
    acceptConfirm: "This cannot be undone. Do you accept that the wages were not paid?",
    acceptYes: "Yes, accept",
    accepted: "Done. The wages go back to the company.",
    deadlineNote: (date) => `If you do nothing before ${date}, the second way out happens.`,
    demoSigner: "Demo: the server signs for the contractor with a test key.",
    error: "It could not be sent. Try again.",
  },
  join: {
    title: "Invitation",
    intro: "You were invited to a group of workers. If one month your wages are not paid, you can report it without giving your name.",
    threshold: (t, m) => `It takes ${t} reports, in a group of ${m} people, to stop the payment.`,
    thresholdUnknown: "The payment stops only if several people report, not just one.",
    protectsTitle: "What the app protects",
    protects: [
      "Nobody can tell who reported: not the company, not the contractor, not this app.",
      "We do not ask for your name, phone or ID number.",
      "Your key stays only on this phone.",
    ],
    limitsTitle: "What it cannot protect",
    limits: [
      "If someone looks at your screen, they can see what you do.",
      "If you are the only one without wages, they may guess it was you.",
      "One report alone does not stop the payment: it takes several.",
      "If you clear the browser data or change phones, you lose your place. Ask for another invitation.",
    ],
    join: "Join",
    creatingKey: "Creating your key…",
    registering: "Registering…",
    downloading: (pct) => `Getting the phone ready… ${pct}%`,
    done: "Done. You are part of the group.",
    go: "Go to my page",
    saveHint: "Bookmark that page to come back.",
    already: "This phone is already in the group.",
    errors: {
      invitation_used: "This invitation was already used. Ask for another one.",
      not_found: "This invitation does not exist.",
      network: "No connection. Try again.",
      other: "Something went wrong. Try again.",
    },
  },
  worker: {
    title: "Payment check",
    question: "Were you paid this month's wages?",
    ifPaid: "If you were paid, you do not need to do anything.",
    notPaid: "I was not paid",
    timeLeft: (d) => `${d} left to answer.`,
    confirmTitle: "Send your answer?",
    confirmBody: "It is sent without your name. Nobody will know it was you. You can send it once per wait.",
    confirm: "Yes, send",
    back: "Go back",
    preparing: "Preparing your answer…",
    preparingHelp: "It can take a few seconds. Do not close this page.",
    sending: "Sending…",
    sent: "Done. Your answer arrived.",
    sentHelp: "You do not need to do anything else.",
    already: "You already answered in this wait.",
    alreadyHelp: "If another wait opens, you can answer again.",
    notOpen: "There is nothing to answer yet.",
    notOpenHelp: "Come back later.",
    closed: "This check is closed.",
    closedHelp: "Answers are no longer taken for this wait.",
    notMember: "This phone is not in the group.",
    notMemberHelp: "You need an invitation. If you changed phones or cleared your data, ask for another one.",
    offline: "No connection.",
    offlineHelp: "Check your signal and try again. Nothing was sent yet.",
    failed: "It could not be sent.",
    failedHelp: "Nothing was sent. Try again.",
  },
};

const dictionaries: Record<Lang, Dict> = { es, en };

const STORAGE_KEY = "levanta.lang";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function currentLang(): Lang {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "es" || saved === "en") return saved;
  return navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
}

export function setLang(lang: Lang) {
  localStorage.setItem(STORAGE_KEY, lang);
  listeners.forEach((l) => l());
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, currentLang, () => "es");
}

export function useT() {
  const lang = useLang();
  return { t: dictionaries[lang], lang };
}

/** Keeps <html lang> in step with the chosen language. */
export function HtmlLang() {
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return null;
}
