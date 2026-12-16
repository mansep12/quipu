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
