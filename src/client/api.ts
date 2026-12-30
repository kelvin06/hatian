/** The only place the app talks to the server. Shapes follow the v1 API contract. */

export type Category = 'transient' | 'food' | 'liquor' | 'transport' | 'other';
export type RideStatus = 'open' | 'closed';

export interface User {
  id: number;
  username: string;
  displayName: string;
  isAdmin: boolean;
}

export type Person = Pick<User, 'id' | 'username' | 'displayName'>;

export interface RideSummary {
  id: number;
  name: string;
  date: string;
  status: RideStatus;
  totalCentavos: number;
  myShareCentavos: number;
  payerId: number;
  payerName: string;
  payerUsername: string;
}

export interface Ride {
  id: number;
  name: string;
  date: string;
  status: RideStatus;
  createdBy: number;
  payerId: number;
}

export interface Member {
  userId: number;
  username: string;
  displayName: string;
  position: number;
  totalCentavos: number;
}

export interface Expense {
  id: number;
  category: Category;
  description: string;
  amountCentavos: number;
  createdBy: number;
  createdByName: string;
  shares: { userId: number; shareCentavos: number }[];
  canEdit: boolean;
}

export interface RideDetail {
  ride: Ride;
  members: Member[];
  expenses: Expense[];
  can: { manage: boolean; changePayer: boolean };
}

export interface RideInput {
  name: string;
  date: string;
  payerId: number;
  memberIds: number[];
}

export interface ExpenseInput {
  category: Category;
  description: string;
  amountCentavos: number;
  memberIds: number[];
}

export interface Link {
  url: string;
  expiresAt: string;
}

export interface Account {
  username: string;
  displayName: string;
  password: string;
}

/** `status` 0 means the request never got an answer. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const isSessionEnded = (error: unknown) =>
  error instanceof ApiError && error.status === 401 && error.code === 'unauthorized';

const TIMEOUT_MILLISECONDS = 30_000;

interface ErrorBody {
  error?: { code?: string; message?: string; fields?: Record<string, string> };
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      // A request that never answers must end in an error the person can retry.
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(TIMEOUT_MILLISECONDS) : undefined,
    });
    if (response.status === 204) return undefined as T;
    data = await response.json().catch(() => null);
  } catch {
    throw new ApiError(0, 'network', 'No answer from the server.');
  }
  if (!response.ok) {
    const error = (data as ErrorBody | null)?.error;
    throw new ApiError(response.status, error?.code ?? 'server_error', error?.message ?? 'Something went wrong.', error?.fields);
  }
  if (data === null) throw new ApiError(500, 'server_error', 'Something went wrong.');
  return data as T;
}

export const api = {
  status: () => request<{ setupAvailable: boolean }>('GET', '/status'),
  me: () => request<User>('GET', '/me'),
  users: () => request<Person[]>('GET', '/users'),
  login: (username: string, password: string) => request<User>('POST', '/login', { username, password }),
  logout: () => request<void>('POST', '/logout'),
  setup: (setupToken: string, account: Account) => request<User>('POST', '/setup', { setupToken, ...account }),
  recover: (setupToken: string) => request<Link>('POST', '/admin/recover', { setupToken }),
  checkLink: (token: string) => request<{ kind: 'invite' | 'reset'; username?: string }>('POST', '/links/check', { token }),
  register: (token: string, account: Account) => request<User>('POST', '/register', { token, ...account }),
  reset: (token: string, password: string) => request<void>('POST', '/reset', { token, password }),
  createInvite: () => request<Link>('POST', '/admin/invites', { kind: 'invite' }),
  createReset: (userId: number) => request<Link>('POST', '/admin/invites', { kind: 'reset', userId }),

  rides: () => request<{ rides: RideSummary[]; myTotalCentavos: number }>('GET', '/rides'),
  ride: (id: number) => request<RideDetail>('GET', `/rides/${id}`),
  createRide: (clientId: string, ride: RideInput) => request<Ride>('POST', '/rides', { clientId, ...ride }),
  updateRide: (id: number, changes: Partial<Pick<Ride, 'name' | 'date' | 'payerId' | 'status'>>) =>
    request<Ride>('PATCH', `/rides/${id}`, changes),
  deleteRide: (id: number) => request<void>('DELETE', `/rides/${id}`),
  setMembers: (id: number, memberIds: number[]) => request<Member[]>('PUT', `/rides/${id}/members`, { memberIds }),
  addExpense: (rideId: number, clientId: string, expense: ExpenseInput) =>
    request<Expense>('POST', `/rides/${rideId}/expenses`, { clientId, ...expense }),
  updateExpense: (id: number, changes: Partial<ExpenseInput>) => request<Expense>('PATCH', `/expenses/${id}`, changes),
  deleteExpense: (id: number) => request<void>('DELETE', `/expenses/${id}`),
};
