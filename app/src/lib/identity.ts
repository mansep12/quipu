// Everything the worker's phone remembers. The secret never leaves this browser.
import { isMock } from "./api";
import { loadAlarm, randomHex, sha256Hex, type Identity } from "./alarm";

const idKey = (groupId: number) => `levanta.identity.${groupId}`;
const groupKey = (paymentId: number) => `levanta.group-of.${paymentId}`;
const reportedKey = (paymentId: number) => `levanta.reported.${paymentId}`;
const demoKey = (paymentId: number) => `levanta.demo-invitation.${paymentId}`;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

export async function newIdentity(): Promise<Identity> {
  if (isMock) {
    const secret = randomHex(32);
    return { secret, commitment: await sha256Hex(`commitment:${secret}`) };
  }
  return (await loadAlarm()).createIdentity();
}

export function saveMembership(groupId: number, paymentId: number, identity: Identity) {
  write(idKey(groupId), identity);
  write(groupKey(paymentId), groupId);
}

export const identityFor = (groupId: number) => read<Identity>(idKey(groupId));
export const hasJoined = (paymentId: number) => read<number>(groupKey(paymentId)) !== null;

export const reportedRounds = (paymentId: number) => read<number[]>(reportedKey(paymentId)) ?? [];
export function markReported(paymentId: number, round: number) {
  write(reportedKey(paymentId), [...new Set([...reportedRounds(paymentId), round])]);
}

/** The demo invitation the visitor received, so the company screen can show it as a QR code. */
export const saveDemoInvitation = (paymentId: number, code: string) => write(demoKey(paymentId), code);
export const demoInvitation = (paymentId: number) => read<string>(demoKey(paymentId));
