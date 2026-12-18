"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { api, ApiFailure } from "./api";
import type { ApiErrorCode, PaymentView } from "./types";

const POLL_MS = 2000;

/** Polls the public state of a payment. */
export function usePayment(id: number) {
  const [state, setState] = useState<{ id: number; data: PaymentView | null; error: ApiErrorCode | null }>({
    id,
    data: null,
    error: null,
  });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.getPayment(id).then(
        (data) => alive && setState({ id, data, error: null }),
        (e: unknown) =>
          alive && setState((s) => ({ ...s, id, error: e instanceof ApiFailure ? e.code : "network" })),
      );
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id, version]);

  const current = state.id === id ? state : { data: null, error: null };
  return { payment: current.data, error: current.error, refresh: () => setVersion((v) => v + 1) };
}

/**
 * The group's list, in order. The list changes once, when enrollment closes: `closed` reads it again then,
 * because a report built on the open list would not be accepted.
 */
export function useCommitments(groupId: number | undefined, closed: boolean) {
  const [state, setState] = useState<{ groupId: number; closed: boolean; list: string[] } | null>(null);
  useEffect(() => {
    if (groupId === undefined) return;
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api.getMembers(groupId).then(
        (m) => alive && setState({ groupId, closed, list: m.commitments }),
        () => {
          if (alive) retry = setTimeout(load, POLL_MS);
        },
      );
    void load();
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, [groupId, closed]);
  return state && state.groupId === groupId && state.closed === closed ? state.list : null;
}

/** Which of these invitations were already used. */
export function useUsed(codes: string[], refreshing: boolean): Record<string, boolean> {
  const [used, setUsed] = useState<Record<string, boolean>>({});
  const key = codes.join(",");
  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = () =>
      Promise.all(key.split(",").map((c) => api.getInvitation(c).then((p) => [c, p.used] as const))).then(
        (pairs) => alive && setUsed(Object.fromEntries(pairs)),
        () => undefined,
      );
    void load();
    const timer = refreshing ? setInterval(load, 4000) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [key, refreshing]);
  return used;
}

/** Current time, updated every second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function subscribeStorage(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("levanta-storage", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("levanta-storage", listener);
  };
}

/** Reads a string from this browser's storage; null on the server. */
export function useStored(read: () => string | null): string | null {
  return useSyncExternalStore(subscribeStorage, read, () => null);
}

export const notifyStorage = () => window.dispatchEvent(new Event("levanta-storage"));

export function useOnline(): boolean {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener("online", l);
      window.addEventListener("offline", l);
      return () => {
        window.removeEventListener("online", l);
        window.removeEventListener("offline", l);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}
