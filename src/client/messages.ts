import { ApiError, type Category } from './api';

export const MSG = {
  rideName: 'Ilagay ang ride name.',
  date: 'Pumili ng date.',
  amount: 'Mag-enter ng amount mula ₱0.01 hanggang ₱1,000,000.00.',
  members: 'Pumili ng kahit isang member.',
  tooMany: 'Hanggang 50 members lang ang isang ride.',
  username: 'Username: 3-30 letters, numbers, _ or .',
  name: 'Ilagay ang display name mo.',
  password: 'Dapat at least 8 characters ang password.',
  link: 'Hindi na valid ang link na ito. Humingi ng bago sa admin.',
  closed: 'Closed na ang ride na ito.',
  remove: 'Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito.',
  key: 'Mali ang setup key.',
  save: 'Hindi na-save. Check your connection, then try ulit.',
  logIn: 'Hindi ka naka-log in. Check your connection, then try ulit.',
  logOut: 'Hindi ka pa naka-log out. Check your connection, then try ulit.',
  gone: 'Wala na ito, kaya hindi na-save ang change mo.',
  notAllowed: 'Hindi mo na ito puwedeng gawin, kaya hindi na-save ang change mo.',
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
