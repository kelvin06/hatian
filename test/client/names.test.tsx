/** Two people can share a display name, so every place that names one shows the username too. */
import { screen, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { button, FakeApi, field, heading, openApp, PEOPLE } from './fake-api';

const dina = PEOPLE[3]!;
const original = dina.displayName;
beforeAll(() => {
  dina.displayName = 'Bea Santos';
});
afterAll(() => {
  dina.displayName = original;
});

const BEA = 'Bea Santos (@bea_s)';
const OTHER = 'Bea Santos (@dina)';

function ride() {
  const api = new FakeApi();
  api.ride.payerId = 2;
  api.addExpense(1_001, [2, 4], { description: 'Ice', createdBy: 4 });
  return api;
}

const text = () => document.querySelector('main')!.textContent!;

describe('the same display name twice', () => {
  it('is told apart on the ride and in its shares', async () => {
    const { user } = openApp('/ride/1', ride());
    await heading('Baler overnight');
    expect(text()).toContain(`Added by ${OTHER}.`);
    expect(text()).toContain(`Shared by ${BEA}, ${OTHER}.`);
    expect(text()).toContain(`Your share, owed to ${BEA}`);

    await user.click(screen.getByRole('tab', { name: 'Shares' }));
    expect(screen.getAllByText(`Owes ${BEA}`)).toHaveLength(3);
    const byExpense = screen.getByRole('table', { name: /Ice/ });
    expect(within(byExpense).getByRole('rowheader', { name: 'Bea Santos @bea_s' })).toBeTruthy();
    expect(within(byExpense).getByRole('rowheader', { name: 'Bea Santos @dina' })).toBeTruthy();
  });

  it('is told apart on a member\'s items', async () => {
    openApp('/ride/1/member/4', ride());
    await heading('Bea Santos');
    expect(document.title).toBe(`${OTHER}: items - Hatian`);
    expect(text()).toContain('@dina');
    expect(text()).toContain(`Owes ${BEA}`);
  });

  it('is told apart in the leftover-centavo line and in what was not saved', async () => {
    const api = ride();
    const { user } = openApp('/ride/1/add', api);
    await heading('Add expense');
    await user.type(field('Amount'), '10.02');
    // 1002 centavos among four: the first two in join order get one each.
    expect(screen.getByText(new RegExp('2 leftover centavos go')).textContent).toContain(
      `to Andoy Reyes (@Andoy), ${BEA}.`,
    );
    api.me = null;
    await user.click(button('Save expense'));
    await heading('Your session has ended');
    expect(text()).toContain(`Shared by Andoy Reyes (@Andoy), ${BEA}, Carlo Dizon (@carlo.d), ${OTHER}`);
  });

  it('is told apart when removing a member and changing the payer', async () => {
    const api = new FakeApi();
    const { user } = openApp('/ride/1/members', api);
    await heading('Members');
    await user.click(button(/Remove\s*Bea Santos \(@dina\)/));
    expect(screen.getByRole('heading', { level: 2, name: `Remove ${OTHER}?` })).toBeTruthy();
    await user.click(button('Cancel'));

    await user.click(screen.getByRole('link', { name: 'Baler overnight' }));
    await user.click(await screen.findByRole('link', { name: 'Ride settings' }));
    await heading('Ride settings');
    await user.selectOptions(field('Who covers the costs'), '4');
    await user.click(button('Change payer'));
    expect(screen.getByRole('heading', { level: 2, name: `Make ${OTHER} the payer?` })).toBeTruthy();
  });
});
