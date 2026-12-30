/** A stand-in server holding one small group, and helpers to open the app on an address. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from '../../src/client/App';
import type { Expense, Member, Ride, RideDetail, User } from '../../src/client/api';
import { splitAmount } from '../../src/worker/split';

export const PEOPLE = [
  { id: 1, username: 'Andoy', displayName: 'Andoy Reyes' },
  { id: 2, username: 'bea_s', displayName: 'Bea Santos' },
  { id: 3, username: 'carlo.d', displayName: 'Carlo Dizon' },
  { id: 4, username: 'dina', displayName: 'Dina Lopez' },
  { id: 5, username: 'eli', displayName: 'Eli Cruz' },
];

export const userOf = (id: number): User => ({ ...PEOPLE.find((p) => p.id === id)!, isAdmin: id === 1 });

export interface Call {
  method: string;
  path: string;
  body: any;
}

/** Return `undefined` to leave a request to the normal behaviour. */
export type Override = (call: Call) => Response | Promise<Response> | undefined;

export const reply = (body: unknown, status = 200) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const refuse = (status: number, code: string, message = code, fields?: Record<string, string>) =>
  reply({ error: { code, message, fields } }, status);

interface StoredExpense extends Omit<Expense, 'canEdit' | 'createdByName'> {
  clientId: string;
}

export class FakeApi {
  calls: Call[] = [];
  override: Override = () => undefined;
  me: number | null = 1;
  ride: Ride = { id: 1, name: 'Baler overnight', date: '2026-12-19', status: 'open', createdBy: 1, payerId: 1 };
  memberIds = [1, 2, 3, 4];
  expenses: StoredExpense[] = [];
  gone = false;
  /** The `clientId` the current ride was created with. */
  rideKey = '';
  private nextId = 10;

  sent(method: string, path: string) {
    return this.calls.filter((c) => c.method === method && c.path === path);
  }

  addExpense(amountCentavos: number, memberIds: number[], extra: Partial<StoredExpense> = {}) {
    const stored: StoredExpense = {
      id: ++this.nextId,
      clientId: `seed-${this.nextId}`,
      category: 'other',
      description: '',
      amountCentavos,
      createdBy: 1,
      shares: splitAmount(amountCentavos, this.memberIds.filter((id) => memberIds.includes(id))),
      ...extra,
    };
    this.expenses.push(stored);
    return stored;
  }

  private show(e: StoredExpense): Expense {
    const { clientId: _clientId, ...rest } = e;
    const canEdit = this.ride.status === 'open' && (this.ride.payerId === this.me || e.createdBy === this.me);
    return { ...rest, createdByName: userOf(e.createdBy).displayName, canEdit };
  }

  private members(): Member[] {
    return this.memberIds.map((id, index) => {
      const { username, displayName } = userOf(id);
      const totalCentavos = this.expenses.flatMap((e) => e.shares).filter((s) => s.userId === id).reduce((t, s) => t + s.shareCentavos, 0);
      return { userId: id, username, displayName, position: index + 1, totalCentavos };
    });
  }

  detail(): RideDetail {
    const manage = this.me === this.ride.createdBy || this.me === this.ride.payerId;
    return {
      ride: { ...this.ride },
      members: this.members(),
      expenses: this.expenses.map((e) => this.show(e)),
      can: { manage, changePayer: this.me === this.ride.payerId && this.ride.status === 'open' },
    };
  }

  private route({ method, path, body }: Call): Response {
    const key = `${method} ${path.replace(/\d+/g, ':id')}`;
    if (key === 'GET /status') return reply({ setupAvailable: false });
    if (key === 'POST /login') {
      const person = PEOPLE.find((p) => p.username.toLowerCase() === body.username.toLowerCase());
      if (!person || body.password !== 'sample-pass') return refuse(401, 'bad_credentials', 'Mali ang username o password.');
      this.me = person.id;
      return reply(userOf(person.id));
    }
    if (this.me === null) return refuse(401, 'unauthorized', 'Please log in.');
    const closed = () => refuse(409, 'ride_closed', 'Closed na ang ride na ito.');
    switch (key) {
      case 'GET /me':
        return reply(userOf(this.me));
      case 'GET /users':
        return reply(PEOPLE);
      case 'POST /logout':
        this.me = null;
        return reply(null, 204);
      case 'GET /rides': {
        const mine = this.members().find((m) => m.userId === this.me);
        const total = this.expenses.reduce((t, e) => t + e.amountCentavos, 0);
        const { username: payerUsername, displayName: payerName } = userOf(this.ride.payerId);
        const list = mine
          ? [{ ...this.ride, totalCentavos: total, myShareCentavos: mine.totalCentavos, payerName, payerUsername }]
          : [];
        return reply({ rides: list, myTotalCentavos: mine?.totalCentavos ?? 0 });
      }
      case 'POST /rides': {
        // A repeat of the same key answers with that ride as it is now, whatever was sent.
        if (body.clientId === this.rideKey && !this.gone) return reply(this.ride);
        const { clientId, name, date, payerId, memberIds } = body;
        this.rideKey = clientId;
        this.gone = false;
        this.ride = { id: this.ride.id + 1, name, date, status: 'open', createdBy: this.me, payerId };
        this.memberIds = [...new Set([this.me, payerId, ...(memberIds as number[])])];
        this.expenses = [];
        return reply(this.ride);
      }
      case 'GET /rides/:id':
        if (this.gone || !this.memberIds.includes(this.me) || path !== `/rides/${this.ride.id}`) return refuse(404, 'not_found', 'Not found.');
        return reply(this.detail());
      case 'PATCH /rides/:id':
        if (this.ride.status === 'closed' && body.status !== 'open') return closed();
        if (body.payerId !== undefined && this.me !== this.ride.payerId) return refuse(403, 'forbidden', "Hindi mo ito puwedeng gawin.");
        Object.assign(this.ride, body);
        return reply(this.ride);
      case 'DELETE /rides/:id':
        this.gone = true;
        return reply(null, 204);
      case 'PUT /rides/:id/members': {
        if (this.ride.status === 'closed') return closed();
        const wanted: number[] = body.memberIds;
        const keep = [this.ride.createdBy, this.ride.payerId];
        if (new Set([...wanted, ...keep]).size > 50) return refuse(400, 'validation', 'Hanggang 50 members lang ang isang ride.');
        this.memberIds = [
          ...this.memberIds.filter((id) => wanted.includes(id) || keep.includes(id)),
          ...wanted.filter((id) => !this.memberIds.includes(id)),
        ];
        return reply(this.members());
      }
      case 'POST /rides/:id/expenses': {
        const existing = this.expenses.find((e) => e.clientId === body.clientId && e.createdBy === this.me);
        if (existing) return reply(this.show(existing));
        if (this.ride.status === 'closed') return closed();
        const { clientId, category, description, amountCentavos, memberIds } = body;
        return reply(this.show(this.addExpense(amountCentavos, memberIds, { clientId, category, description, createdBy: this.me })));
      }
      case 'PATCH /expenses/:id': {
        if (this.ride.status === 'closed') return closed();
        const found = this.expenses.find((e) => `/expenses/${e.id}` === path);
        if (!found) return refuse(404, 'not_found', 'Not found.');
        const { memberIds, ...rest } = body;
        Object.assign(found, rest);
        if (memberIds || body.amountCentavos) {
          const ids = memberIds ?? found.shares.map((s) => s.userId);
          found.shares = splitAmount(found.amountCentavos, this.memberIds.filter((id) => ids.includes(id)));
        }
        return reply(this.show(found));
      }
      case 'DELETE /expenses/:id': {
        if (this.ride.status === 'closed') return closed();
        const before = this.expenses.length;
        this.expenses = this.expenses.filter((e) => `/expenses/${e.id}` !== path);
        return before === this.expenses.length ? refuse(404, 'not_found', 'Not found.') : reply(null, 204);
      }
      default:
        return refuse(404, 'not_found', 'Not found.');
    }
  }

  install() {
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const call: Call = {
        method: init.method ?? 'GET',
        path: url.replace(/^\/api/, ''),
        body: init.body ? JSON.parse(init.body as string) : undefined,
      };
      this.calls.push(call);
      return (await this.override(call)) ?? this.route(call);
    });
  }
}

export function openApp(address: string, api = new FakeApi()) {
  history.replaceState(null, '', address);
  api.install();
  const user = userEvent.setup();
  render(<App />);
  return { api, user };
}

export const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
export const button = (name: string | RegExp) => screen.getByRole('button', { name });
export const field = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;
/** A link in the bottom bar. */
export const tab = (name: string) =>
  within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name });
/** The Back control in the top bar. */
export const back = (name: string) => within(document.querySelector('header')!).getByRole('link', { name });
