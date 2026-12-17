// Browser-only fake of the API, turned on with NEXT_PUBLIC_MOCK=1. It keeps the
// whole story in localStorage and plays time forward on every read, the way
// advance() does on the server, so every screen and state can be seen without one.
// Demo rules follow docs/INTERFACES.md section 4.
import type { Api } from "./api";
import { ApiFailure } from "./errors";
import type { PaymentEvent, PaymentStatus, PaymentView } from "./types";

const KEY = "levanta.mock.v2";
const OPERATOR_KEY = "levanta.mock.operator";
const DEMO = { members: 22, threshold: 3, total: "100", wages: "70", waitSeconds: 120 };
const DEADLINE_MS = 30 * 60_000;
/** The real network takes about a minute; shorter here so the story moves. */
const PREPARE_MS = 15_000;
const DEMO_FUNDING_MS = 5_000;
const APPROVAL_MS = 8_000;
const SENDING_MS = 5_000;
/** Simulated members who raise their hand in round 1 only, in ms after the declaration */
const SIMULATED_HANDS_MS = [7_000, 13_000];

interface MockEvent { kind: PaymentEvent["kind"] | "closed" | "deposit_requested"; at: number; round: number }
interface MockPayment {
  id: number;
  real: boolean;
  total: string;
  wages: string;
  waitSeconds: number;
  members: number;
  threshold: number;
  simulated: number;
  invitations: { code: string; commitment: string | null }[];
  events: MockEvent[];
  codes: string[];
}
interface MockDb { nextId: number; payments: Record<number, MockPayment> }

function load(): MockDb {
  const raw = localStorage.getItem(KEY);
  return raw ? (JSON.parse(raw) as MockDb) : { nextId: 1, payments: {} };
}
function save(db: MockDb) {
  localStorage.setItem(KEY, JSON.stringify(db));
}

/** Deterministic fake hex, good enough for links and placeholder keys. */
function fakeHex(seed: string, length = 64): string {
  let out = "";
  let h = 2166136261;
  for (let i = 0; out.length < length; i++) {
    for (const ch of seed + i) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += h.toString(16).padStart(8, "0");
  }
  return out.slice(0, length);
}

function fakeStrkey(prefix: string, seed: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const hex = fakeHex(seed, 110);
  let s = prefix;
  for (let i = 0; s.length < 56; i += 2) s += alphabet[parseInt(hex.slice(i, i + 2), 16) % 32];
  return s;
}

const txUrl = (id: number, e: { kind: string; at: number }) =>
  `https://stellar.expert/explorer/testnet/tx/${fakeHex(`${id}-${e.kind}-${e.at}`)}`;

function view(p: MockPayment, now: number): PaymentView {
  let status = "enrolling" as PaymentStatus;
  let round = 0;
  let reports = 0;
  let closedAt: number | null = null;
  let createdAt: number | null = null;
  let depositAt: number | null = null;
  let waitEnds: number | null = null;
  const history: PaymentEvent[] = [];
  const push = (kind: PaymentEvent["kind"], at: number) =>
    history.push({ kind, at: new Date(at).toISOString(), round, txUrl: txUrl(p.id, { kind, at }) });

  // Moves through every transition that only needs time to pass.
  const advanceTo = (t: number) => {
    for (;;) {
      const deadline = createdAt === null ? Infinity : createdAt + DEADLINE_MS;
      if (status === "preparing" && closedAt !== null && t >= closedAt + PREPARE_MS) {
        status = "created";
        createdAt = closedAt + PREPARE_MS;
        push("created", createdAt);
      } else if (status === "created" && !p.real && createdAt !== null && t >= createdAt + DEMO_FUNDING_MS) {
        status = "funded";
        push("funded", createdAt + DEMO_FUNDING_MS);
      } else if (status === "created" && depositAt !== null && t >= depositAt + APPROVAL_MS + SENDING_MS) {
        status = "funded";
        push("funded", depositAt + APPROVAL_MS + SENDING_MS);
      } else if (status === "waiting" && waitEnds !== null && t > waitEnds) {
        status = "paid";
        push("paid", waitEnds);
      } else if (status === "frozen" && t > deadline) {
        status = "settled";
        push("settled", deadline);
      } else if (status === "funded" && t > deadline) {
        status = "refunded";
        push("refunded", deadline);
      } else return;
    }
  };

  for (const e of [...p.events].sort((a, b) => a.at - b.at)) {
    if (e.at > now) break;
    advanceTo(e.at);
    if (e.kind === "closed" && status === "enrolling") {
      status = "preparing";
      closedAt = e.at;
    } else if (e.kind === "deposit_requested" && status === "created") {
      depositAt = e.at;
    } else if (e.kind === "declared" && (status === "funded" || status === "frozen")) {
      status = "waiting";
      round = e.round;
      reports = 0;
      waitEnds = e.at + p.waitSeconds * 1000;
      push("declared", e.at);
    } else if (e.kind === "hand_raised" && status === "waiting" && e.round === round) {
      reports++;
      push("hand_raised", e.at);
      if (reports >= p.threshold) {
        status = "frozen";
        push("frozen", e.at);
      }
    } else if (e.kind === "settled" && status === "frozen") {
      status = "settled";
      push("settled", e.at);
    }
  }
  advanceTo(now);

  let withdrawal: PaymentView["withdrawal"] = "none";
  if (depositAt !== null) {
    const since = now - depositAt;
    withdrawal = since < APPROVAL_MS ? "waiting_approval" : since < APPROVAL_MS + SENDING_MS ? "sending" : "done";
  }

  return {
    id: p.id,
    groupId: p.id,
    serviceName: "Aseo · diciembre 2026",
    companyName: "Hospital Los Aromos",
    contractorName: "Limpiezas del Sur",
    total: p.total,
    wages: p.wages,
    status,
    round,
    reports,
    threshold: p.threshold,
    members: p.members,
    simulatedMembers: p.simulated,
    enrolled: p.simulated + p.invitations.filter((i) => i.commitment).length,
    waitSeconds: p.waitSeconds,
    topic: round ? fakeHex(`topic-${p.id}-${round}`) : "",
    waitEndsAt: waitEnds === null ? null : new Date(waitEnds).toISOString(),
    deadline: createdAt === null ? null : new Date(createdAt + DEADLINE_MS).toISOString(),
    mailbox: createdAt === null ? null : fakeStrkey("G", `mailbox-${p.id}`),
    contractUrl: `https://stellar.expert/explorer/testnet/contract/${fakeStrkey("C", "contract")}`,
    simulatedDeposit: !p.real,
    withdrawal,
    history: history.reverse(),
  };
}

async function latency() {
  if (!navigator.onLine) throw new ApiFailure("network");
  await new Promise((r) => setTimeout(r, 250 + Math.random() * 400));
}

const isOperator = () => sessionStorage.getItem(OPERATOR_KEY) === "1";

function find(db: MockDb, id: number): MockPayment {
  const p = db.payments[id];
  if (!p) throw new ApiFailure("not_found");
  return p;
}

function addPayment(db: MockDb, fields: Omit<MockPayment, "id" | "events" | "codes" | "invitations">, invitations: number) {
  const id = db.nextId++;
  const p: MockPayment = {
    ...fields,
    id,
    events: [],
    codes: [],
    invitations: Array.from({ length: invitations }, (_, i) => ({ code: fakeHex(`invite-${id}-${i}-${Date.now()}`, 12), commitment: null })),
  };
  db.payments[id] = p;
  return p;
}

/** Contractor actions are open to the visitor in a demo; real payments need the operator. */
function contractorGuard(p: MockPayment) {
  if (p.real && !isOperator()) throw new ApiFailure("unauthorized");
}

export const mockApi: Api = {
  async createDemo({ people }) {
    await latency();
    const db = load();
    const { members, threshold, total, wages, waitSeconds } = DEMO;
    const p = addPayment(db, { real: false, total, wages, waitSeconds, members, threshold, simulated: members - people }, people);
    save(db);
    return { paymentId: p.id, invitations: p.invitations.map((i) => i.code) };
  },

  async createPayment({ total, wages, waitSeconds, realPeople }) {
    await latency();
    if (!isOperator()) throw new ApiFailure("unauthorized");
    const t = Number(total);
    const w = Number(wages);
    if (!(w > 0 && w <= t) || waitSeconds < 60 || waitSeconds > 30 * 86400 || realPeople < 1 || realPeople > 1024)
      throw new ApiFailure("invalid_input");
    const members = Math.max(10, realPeople);
    const threshold = Math.max(2, Math.min(3, Math.floor(members / 5)));
    const db = load();
    const p = addPayment(db, { real: true, total, wages, waitSeconds, members, threshold, simulated: members - realPeople }, realPeople);
    save(db);
    return { paymentId: p.id, invitations: p.invitations.map((i) => i.code) };
  },

  async requestDeposit(paymentId) {
    await latency();
    if (!isOperator()) throw new ApiFailure("unauthorized");
    const db = load();
    const p = find(db, paymentId);
    const v = view(p, Date.now());
    if (!p.real || v.status !== "created" || v.withdrawal !== "none") throw new ApiFailure("wrong_status");
    p.events.push({ kind: "deposit_requested", at: Date.now(), round: 0 });
    save(db);
  },

  async operatorLogin(token) {
    await latency();
    if (!token.trim()) throw new ApiFailure("unauthorized");
    sessionStorage.setItem(OPERATOR_KEY, "1");
  },

  async getPayment(id) {
    await latency();
    return view(find(load(), id), Date.now());
  },

  async getMembers(groupId) {
    await latency();
    const p = find(load(), groupId);
    const commitments = Array.from({ length: p.simulated }, (_, i) => fakeHex(`member-${p.id}-${i}`));
    for (const i of p.invitations) if (i.commitment) commitments.push(i.commitment);
    return { commitments };
  },

  async getHands(paymentId) {
    await latency();
    const hands = view(find(load(), paymentId), Date.now()).history.filter((e) => e.kind === "hand_raised").reverse();
    return {
      hands: hands.map((e) => ({
        at: e.at,
        round: e.round,
        txUrl: e.txUrl,
        onNetwork: { sender: fakeStrkey("G", `sender-${e.at}`), feePayer: fakeStrkey("G", "fee"), code: fakeHex(`code-${e.at}`) },
      })),
    };
  },

  async getInvitation(code) {
    await latency();
    const p = Object.values(load().payments).find((x) => x.invitations.some((i) => i.code === code));
    if (!p) throw new ApiFailure("not_found");
    const used = p.invitations.some((i) => i.code === code && i.commitment !== null);
    return { paymentId: p.id, threshold: p.threshold, members: p.members, used };
  },

  async useInvitation({ code, commitment }) {
    await latency();
    const db = load();
    const p = Object.values(db.payments).find((x) => x.invitations.some((i) => i.code === code));
    if (!p) throw new ApiFailure("not_found");
    const invitation = p.invitations.find((i) => i.code === code)!;
    if (invitation.commitment) throw new ApiFailure("invitation_used");
    if (view(p, Date.now()).status !== "enrolling") throw new ApiFailure("list_closed");
    invitation.commitment = commitment;
    if (p.invitations.every((i) => i.commitment)) p.events.push({ kind: "closed", at: Date.now(), round: 0 });
    save(db);
    return { groupId: p.id, paymentId: p.id, threshold: p.threshold, members: p.members };
  },

  async declare(paymentId) {
    await latency();
    const db = load();
    const p = find(db, paymentId);
    contractorGuard(p);
    const now = Date.now();
    const v = view(p, now);
    if ((v.status !== "funded" && v.status !== "frozen") || v.round >= 3) throw new ApiFailure("wrong_status");
    const round = v.round + 1;
    p.events.push({ kind: "declared", at: now, round });
    if (round === 1 && !p.real) {
      for (const ms of SIMULATED_HANDS_MS.slice(0, p.threshold - (p.members - p.simulated))) p.events.push({ kind: "hand_raised", at: now + ms, round });
    }
    save(db);
    return { txUrl: txUrl(p.id, { kind: "declared", at: now }) };
  },

  async settle(paymentId) {
    await latency();
    const db = load();
    const p = find(db, paymentId);
    contractorGuard(p);
    const now = Date.now();
    if (view(p, now).status !== "frozen") throw new ApiFailure("wrong_status");
    p.events.push({ kind: "settled", at: now, round: 0 });
    save(db);
    return { txUrl: txUrl(p.id, { kind: "settled", at: now }) };
  },

  async sendReport({ paymentId, code }) {
    await latency();
    const db = load();
    const p = find(db, paymentId);
    const now = Date.now();
    const v = view(p, now);
    if (v.status !== "waiting") throw new ApiFailure(v.status === "frozen" ? "too_late" : "wrong_status");
    if (p.codes.includes(code)) throw new ApiFailure("already_reported");
    p.codes.push(code);
    p.events.push({ kind: "hand_raised", at: now, round: v.round });
    save(db);
    return { txUrl: txUrl(p.id, { kind: "hand_raised", at: now }) };
  },

  async fystackWebhook() {
    await latency();
  },

  async advanceJobs() {
    await latency();
  },
};
