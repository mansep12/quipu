// Browser-only fake of the API, turned on with NEXT_PUBLIC_MOCK=1. It keeps the
// whole story in localStorage and plays time forward on every read, the way
// /api/jobs/advance would, so every screen and state can be seen without a server.
import type { Api } from "./api";
import { ApiFailure } from "./errors";
import type { PaymentEvent, PaymentStatus, PaymentView } from "./types";

const KEY = "levanta.mock.v1";
const WAIT_MS = 120_000;
const DEADLINE_MS = 30 * 60_000;
const FUNDING_DELAY_MS = 5_000;
/** Simulated coworkers who raise their hand in round 1, in ms after the declaration */
const SIMULATED_HANDS_MS = [7_000, 13_000];
const MEMBERS = 22;
const THRESHOLD = 3;

interface MockEvent { kind: PaymentEvent["kind"]; at: number; round: number }
interface MockPayment {
  id: number;
  createdAt: number;
  events: MockEvent[];
  codes: string[];
  invitation: string;
  visitorCommitment: string | null;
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
export function fakeHex(seed: string, length = 64): string {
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

export const mockTopic = (paymentId: number, round: number) => (round ? fakeHex(`topic-${paymentId}-${round}`) : "");

const fakeCommitments = (id: number) =>
  Array.from({ length: MEMBERS - 1 }, (_, i) => fakeHex(`member-${id}-${i}`));

function view(p: MockPayment, now: number): PaymentView {
  const deadline = p.createdAt + DEADLINE_MS;
  let status: PaymentStatus = "created";
  let round = 0;
  let reports = 0;
  let waitEnds: number | null = null;
  const history: PaymentEvent[] = [];
  const push = (kind: PaymentEvent["kind"], at: number) =>
    history.push({ kind, at: new Date(at).toISOString(), round, txUrl: txUrl(p.id, { kind, at }) });

  const advanceTo = (t: number) => {
    if (status === "waiting" && waitEnds !== null && t > waitEnds) {
      status = "paid";
      push("paid", waitEnds);
    } else if (status === "frozen" && t > deadline) {
      status = "settled";
      push("settled", deadline);
    } else if (status === "funded" && t > deadline) {
      status = "refunded";
      push("refunded", deadline);
    }
  };

  for (const e of [...p.events].sort((a, b) => a.at - b.at)) {
    if (e.at > now) break;
    advanceTo(e.at);
    if (e.kind === "created") push("created", e.at);
    else if (e.kind === "funded" && status === "created") {
      status = "funded";
      push("funded", e.at);
    } else if (e.kind === "declared" && (status === "funded" || status === "frozen")) {
      status = "waiting";
      round = e.round;
      reports = 0;
      waitEnds = e.at + WAIT_MS;
      push("declared", e.at);
    } else if (e.kind === "hand_raised" && status === "waiting" && e.round === round) {
      reports++;
      push("hand_raised", e.at);
      if (reports >= THRESHOLD) {
        status = "frozen";
        push("frozen", e.at);
      }
    } else if (e.kind === "settled" && status === "frozen") {
      status = "settled";
      push("settled", e.at);
    }
  }
  advanceTo(now);

  return {
    id: p.id,
    groupId: p.id,
    serviceName: "Aseo · diciembre 2026",
    companyName: "Hospital Los Aromos",
    contractorName: "Limpiezas del Sur",
    total: "10000",
    wages: "7000",
    status,
    round,
    reports,
    threshold: THRESHOLD,
    members: MEMBERS,
    waitSeconds: WAIT_MS / 1000,
    topic: mockTopic(p.id, round),
    waitEndsAt: waitEnds === null ? null : new Date(waitEnds).toISOString(),
    deadline: new Date(deadline).toISOString(),
    mailbox: fakeStrkey("G", `mailbox-${p.id}`),
    contractUrl: `https://stellar.expert/explorer/testnet/contract/${fakeStrkey("C", "contract")}`,
    simulatedDeposit: true,
    history: history.reverse(),
  };
}

async function latency() {
  if (!navigator.onLine) throw new ApiFailure("network");
  await new Promise((r) => setTimeout(r, 250 + Math.random() * 400));
}

function demoPayment(db: MockDb, id: number, now: number): MockPayment {
  const p: MockPayment = {
    id,
    createdAt: now,
    events: [
      { kind: "created", at: now, round: 0 },
      { kind: "funded", at: now + FUNDING_DELAY_MS, round: 0 },
    ],
    codes: [],
    invitation: fakeHex(`invite-${id}-${now}`, 12),
    visitorCommitment: null,
  };
  db.payments[id] = p;
  db.nextId = Math.max(db.nextId, id + 1);
  return p;
}

function getOrSeed(db: MockDb, id: number): MockPayment {
  return db.payments[id] ?? demoPayment(db, id, Date.now());
}

export const mockApi: Api = {
  async createDemo() {
    await latency();
    const db = load();
    const p = demoPayment(db, db.nextId, Date.now());
    save(db);
    return { paymentId: p.id, invitation: p.invitation };
  },

  async getPayment(id) {
    await latency();
    if (!Number.isInteger(id) || id < 1) throw new ApiFailure("not_found");
    const db = load();
    const p = getOrSeed(db, id);
    save(db);
    return view(p, Date.now());
  },

  async getMembers(groupId) {
    await latency();
    const p = load().payments[groupId];
    if (!p) throw new ApiFailure("not_found");
    const commitments = fakeCommitments(p.id);
    if (p.visitorCommitment) commitments.push(p.visitorCommitment);
    return { commitments };
  },

  async useInvitation({ code, commitment }) {
    await latency();
    const db = load();
    const p = Object.values(db.payments).find((x) => x.invitation === code);
    if (!p) throw new ApiFailure("not_found");
    if (p.visitorCommitment) throw new ApiFailure("invitation_used");
    p.visitorCommitment = commitment;
    save(db);
    return { groupId: p.id, paymentId: p.id, threshold: THRESHOLD, members: MEMBERS };
  },

  async declare(paymentId) {
    await latency();
    const db = load();
    const p = db.payments[paymentId];
    if (!p) throw new ApiFailure("not_found");
    const now = Date.now();
    const v = view(p, now);
    if (v.status !== "funded" && v.status !== "frozen") throw new ApiFailure("wrong_status");
    if (v.round >= 3) throw new ApiFailure("wrong_status");
    const round = v.round + 1;
    p.events.push({ kind: "declared", at: now, round });
    if (round === 1) {
      for (const ms of SIMULATED_HANDS_MS) p.events.push({ kind: "hand_raised", at: now + ms, round });
    }
    save(db);
    return { txUrl: txUrl(p.id, { kind: "declared", at: now }) };
  },

  async settle(paymentId) {
    await latency();
    const db = load();
    const p = db.payments[paymentId];
    if (!p) throw new ApiFailure("not_found");
    const now = Date.now();
    if (view(p, now).status !== "frozen") throw new ApiFailure("wrong_status");
    p.events.push({ kind: "settled", at: now, round: 0 });
    save(db);
    return { txUrl: txUrl(p.id, { kind: "settled", at: now }) };
  },

  async sendReport({ paymentId, code }) {
    await latency();
    const db = load();
    const p = db.payments[paymentId];
    if (!p) throw new ApiFailure("not_found");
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
