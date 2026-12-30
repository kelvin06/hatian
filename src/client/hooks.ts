import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, isSessionEnded } from './api';
import { useApp } from './context';
import { onReturn } from './page';
import { navigate, usePath } from './router';

export interface Resource<T> {
  data?: T;
  error?: ApiError;
  /**
   * Loads again while the old data stays on screen. With `keepIfOffline` an unanswered request
   * leaves that data (and what the person typed) in place; otherwise it becomes a load error, so
   * old figures are never shown as current. A `quiet` reload was not asked for by the person, so
   * any failure changes nothing: their next action reports it, with what they typed.
   */
  reload: (options?: { keepIfOffline?: boolean; quiet?: boolean }) => Promise<void>;
  retry: () => void;
  /**
   * Newer data for figures already on screen. Any failure changes nothing, and it never takes the
   * place of a load or reload that is still out.
   */
  refresh: () => Promise<void>;
}

/** One GET. Late answers for an older key or an older request are ignored. */
export function useResource<T>(key: string, load: () => Promise<T>): Resource<T> {
  const { endSession } = useApp();
  const [state, setState] = useState<{ key: string; data?: T; error?: ApiError }>({ key });
  const latest = useRef(0);
  const loader = useRef(load);
  loader.current = load;

  const reload = useCallback(
    async ({ keepIfOffline = false, quiet = false } = {}) => {
      const request = ++latest.current;
      try {
        const data = await loader.current();
        if (request === latest.current) setState({ key, data });
      } catch (caught) {
        if (request !== latest.current || quiet) return;
        if (isSessionEnded(caught)) return endSession();
        const error = caught instanceof ApiError ? caught : new ApiError(500, 'server_error', 'Something went wrong.');
        if (keepIfOffline && (error.status === 0 || error.status >= 500)) return;
        setState({ key, error });
      }
    },
    [key, endSession],
  );

  useEffect(() => {
    void reload();
    return () => {
      latest.current++;
    };
  }, [reload]);

  const retry = useCallback(() => {
    setState({ key });
    void reload();
  }, [key, reload]);

  const current = state.key === key ? state : undefined;
  const shown = current?.data !== undefined;

  const refreshes = useRef(0);
  const refresh = useCallback(async () => {
    if (!shown) return;
    const since = latest.current;
    const mine = ++refreshes.current;
    try {
      const data = await loader.current();
      // A reload asked for since this started has newer news.
      if (since === latest.current && mine === refreshes.current) setState({ key, data });
    } catch {
      // Their next action reports it.
    }
  }, [key, shown]);

  return { data: current?.data, error: current?.error, reload, retry, refresh };
}

/** Reads the figures again when the app is reopened or comes back into view. */
export function useRefreshOnReturn(refresh: (() => Promise<void>) | undefined) {
  useEffect(() => (refresh ? onReturn(() => void refresh()) : undefined), [refresh]);
}

/**
 * Everyone in the group. People join from their own phones while this screen is open, so the list
 * is read again when the window comes back into use.
 */
export function useUsers() {
  const users = useResource('users', api.users);
  const { reload } = users;
  const refresh = useCallback(() => void reload({ quiet: true }), [reload]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  return { ...users, refresh };
}

/** One per "create" action, sent again on every retry so the server cannot make a second copy. */
export const newClientId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((id) => b.includes(id));

export interface SaveOptions<T> {
  /** Which control shows "Saving..." when a screen has several. */
  key?: string;
  action: () => Promise<T>;
  done: (result: T) => void | Promise<void>;
  fail: (error: unknown) => void;
  /**
   * For writes inside a ride: a 409 "closed" then opens the closed-while-saving screen. A function
   * when the action itself finds out which ride it is writing to.
   */
  rideId?: number | (() => number | undefined);
  /** The ride itself was saved by an earlier, unconfirmed "create". */
  createdRide?: boolean;
  /** What was not saved, in words, for the session-ended and ride-closed screens. */
  lines?: string[];
  /** The expense an earlier, unconfirmed save may have left on the server. */
  savedExpenseId?: () => number | undefined;
  /** What the person typed, to bring back after logging in again. */
  draft?: unknown;
}

/**
 * The one path for every write. Only one runs at a time per screen, so a double click or a second
 * Enter cannot send a request twice.
 */
export function useSave() {
  const { endSession, announce, conflict, sameAccount } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  const trigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Disabling a button drops focus to the page; give it back when the button is usable again.
  useEffect(() => {
    if (busy !== null) return;
    const element = trigger.current;
    trigger.current = null;
    if (element?.isConnected && document.activeElement === document.body) element.focus();
  }, [busy]);

  const run = useCallback(
    async <T,>({ key = 'save', action, done, fail, rideId, createdRide, lines = [], savedExpenseId, draft }: SaveOptions<T>) => {
      if (locked.current) return;
      locked.current = true;
      trigger.current = document.activeElement as HTMLElement | null;
      setBusy(key);
      announce('Saving');
      try {
        let result: T;
        try {
          // Nothing is written under an account the person is not looking at.
          if (!(await sameAccount())) return;
          result = await action();
        } catch (error) {
          const ride = typeof rideId === 'function' ? rideId() : rideId;
          if (isSessionEnded(error)) endSession({ data: draft, lines });
          else if (!mounted.current) return;
          else if (ride !== undefined && error instanceof ApiError && error.code === 'ride_closed') {
            conflict.current = { rideId: ride, lines, createdRide, savedExpenseId: savedExpenseId?.() };
            navigate('/closed-while-saving');
          } else fail(error);
          return;
        }
        if (mounted.current) await done(result);
      } finally {
        locked.current = false;
        if (mounted.current) setBusy(null);
      }
    },
    [announce, conflict, endSession, sameAccount],
  );

  return { busy, run };
}

/**
 * Input brought back after logging in again: only on the screen it was typed on, and only for the
 * same person. It is used up by the screen that reads it.
 */
export function useDraft<T>(): T | null {
  const { draft, user } = useApp();
  const path = usePath();
  const [restored] = useState(() => {
    const kept = draft.current;
    return kept && kept.userId === user?.id && kept.path === path && kept.data !== undefined ? (kept.data as T) : null;
  });
  useEffect(() => {
    if (restored !== null) draft.current = null;
  }, [restored, draft]);
  return restored;
}

/** Refusals that mean the screen is out of date: not allowed any more, or gone. */
export const isRefusal = (error: unknown) => error instanceof ApiError && (error.status === 403 || error.status === 404);
