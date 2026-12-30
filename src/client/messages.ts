import { ApiError, type Category } from './api';

export const MSG = {
  rideName: 'Enter a ride name.',
  date: 'Pick a date.',
  amount: 'Enter an amount between ₱0.01 and ₱1,000,000.00.',
  members: 'Pick at least one member.',
  tooMany: 'A ride can have at most 50 members.',
  username: 'Username: 3-30 letters, numbers, _ or .',
  name: 'Enter your name.',
  password: 'Password must be at least 8 characters.',
  link: 'This link is no longer valid. Ask the admin for a new one.',
  closed: 'This ride is closed.',
  remove: "Can't remove: this member has expenses in this ride.",
  key: 'That setup key is not correct.',
  save: "Couldn't save. Check your connection and try again.",
  logIn: "Couldn't log in. Check your connection and try again.",
  logOut: "Couldn't log out. Check your connection and try again.",
  gone: 'This is no longer available, so your change was not saved.',
  notAllowed: "You're not allowed to do that any more, so your change was not saved.",
} as const;

export const CATEGORIES: Record<Category, string> = {
  transient: 'Transient',
  food: 'Food',
  liquor: 'Liquor',
  transport: 'Transport',
  other: 'Other',
};

/** What to show under a form when a write fails. */
export function saveMessage(error: unknown, offline: string = MSG.save): string {
  if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) return offline;
  if (error.status === 403) return MSG.notAllowed;
  if (error.status === 404) return MSG.gone;
  return error.message;
}
