// Everything the worker's phone remembers. The secret never leaves this browser.
import { isMock } from "./api";
import { loadAlarm, randomHex, sha256Hex, type Identity } from "./alarm";

const idKey = (groupId: number) => `levanta.identity.${groupId}`;
const groupKey = (paymentId: number) => `levanta.group-of.${paymentId}`;
const reportedKey = (paymentId: number) => `levanta.reported.${paymentId}`;
const invitationsKey = (paymentId: number) => `levanta.invitations.${paymentId}`;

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

/** Invitations this browser received (the demo's one, or the operator's), shown as QR codes. */
export const saveInvitations = (paymentId: number, codes: string[]) => write(invitationsKey(paymentId), codes);
export const invitationsFor = (paymentId: number) => read<string[]>(invitationsKey(paymentId)) ?? [];
