/** Phone-first layout: what a rider sees first, which row is theirs, and what starts folded. */
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeApi, heading, openApp } from './fake-api';

/** Andoy (1) pays for a ride of four; `me` is who has the app open. */
function ride(me = 2) {
  const api = new FakeApi();
  api.me = me;
  api.addExpense(400_000, [1, 2, 3, 4], { description: 'Transient' });
  api.addExpense(100_000, [1, 2, 3], { description: 'Drinks' });
  return api;
}

const panel = (id: 'expenses' | 'shares') => document.getElementById(`panel-${id}`)!;
const names = () => screen.queryByText('Payer:', { exact: false });

describe('a ride on a phone', () => {
  it('names the payer once, in the amount line, to a rider who owes them', async () => {
    openApp('/ride/1', ride());
    await heading('Baler overnight');
    expect(document.querySelector('.figures .lead dt')!.textContent).toBe('You owe Andoy Reyes (@Andoy)');
    expect(names()).toBeNull();
  });

  it('still says who the payer is to the payer', async () => {
    openApp('/ride/1', ride(1));
    await heading('Baler overnight');
    expect(names()!.textContent).toBe('Payer: Andoy Reyes @Andoy (you)');
  });

  it('marks your own row in both share tables, and says the app records no payments', async () => {
    openApp('/ride/1/shares', ride());
    await heading('Baler overnight');
    const marked = [...panel('shares').querySelectorAll('tr.me')];
    expect(marked).toHaveLength(3);
    for (const row of marked) expect(row.querySelector('th')!.textContent).toContain('Bea Santos @bea_s (you)');
    expect(screen.getByText('Bayaran ang payer outside the app. Hatian does not record payments.')).toBeTruthy();
  });

  it('opens the first expense under Kada expense and folds the rest', async () => {
    const { user } = openApp('/ride/1/shares', ride());
    await heading('Baler overnight');
    const folds = [...panel('shares').querySelectorAll('details')];
    expect(folds.map((fold) => fold.open)).toEqual([true, false]);
    await user.click(folds[1]!.querySelector('summary')!);
    expect(folds[1]!.open).toBe(true);
    expect(within(folds[1]!).getByRole('table', { name: /Drinks/ })).toBeTruthy();
  });

  it('can focus a tab panel only when nothing inside it takes focus', async () => {
    const api = ride();
    api.ride.status = 'closed';
    openApp('/ride/1', api);
    await heading('Baler overnight');
    expect(panel('expenses').getAttribute('tabindex')).toBe('0');
    expect(panel('shares').getAttribute('tabindex')).toBeNull();
  });
});

describe('the ride list', () => {
  it('says under the all-time total that it is not a balance', async () => {
    const api = ride();
    api.override = (call) =>
      call.path === '/rides'
        ? new Response(
            JSON.stringify({
              rides: [{ id: 1, name: 'Baler overnight', date: '2026-12-19', status: 'open', totalCentavos: 500_000, myShareCentavos: 133_333, payerId: 1, payerName: 'Andoy Reyes', payerUsername: 'Andoy' }],
              myTotalCentavos: 133_333,
            }),
            { headers: { 'Content-Type': 'application/json' } },
          )
        : undefined;
    openApp('/rides', api);
    expect(await screen.findByText('Hindi ito balance. Hatian does not track bayad.')).toBeTruthy();
  });
});
