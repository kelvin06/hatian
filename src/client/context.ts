/** What every screen shares. Everything here lives in memory only: nothing is written to storage. */
import { createContext, useContext } from 'react';
import type { User } from './api';

/** Typed input kept across a session that ended, for the same user only. Never holds a password. */
export interface Draft {
  userId: number;
  username: string;
  path: string;
  data: unknown;
  lines: string[];
}

export interface Conflict {
  rideId: number;
  lines: string[];
  /** An expense the server may hold with values from an earlier save. */
  savedExpenseId?: number;
  /** The ride is there, from an earlier save of "New ride". */
  createdRide?: boolean;
}

export interface ConfirmRequest {
  title: string;
  body: string;
  ok: string;
}

export interface AppState {
  user: User | null;
  /** A login, registration or setup succeeded. */
  signIn: (user: User, message?: string) => void;
  /** Drops the account from this app, e.g. after log out or a password reset. */
  signOut: (to: string, message: string) => void;
  /** The server no longer knows the session. */
  endSession: (unsaved?: { data?: unknown; lines?: string[] }) => void;
  flash: { text: string; path: string; tone?: 'alert' } | null;
  /** Show a message on the screen at `path`: a confirmation, or with 'alert' something that went wrong. Call after navigating there. */
  setFlash: (text: string, path?: string, tone?: 'alert') => void;
  announce: (text: string) => void;
  /** Log out, from the Account screen. It only counts once the server agrees. */
  logOut: () => void;
  loggingOut: boolean;
  logOutError: string;
  confirm: (request: ConfirmRequest) => Promise<boolean>;
  /** False once a running account check found that another tab logged in as someone else. */
  sameAccount: () => Promise<boolean>;
  draft: { current: Draft | null };
  conflict: { current: Conflict | null };
  loginName: { current: string };
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error('AppContext is missing.');
  return state;
}

/** Inside screens that only exist for a logged-in person. */
export function useUser(): User {
  const { user } = useApp();
  if (!user) throw new Error('This screen needs a user.');
  return user;
}
