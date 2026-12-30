/**
 * Its own file on purpose: a page opened directly has had no navigation to carry focus over. The
 * ride case comes first for that reason.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { button, FakeApi, openApp, reply } from './fake-api';

describe('"Try again" on a page opened directly', () => {
  it.each([
    ['/ride/1', '/rides/1', 'Baler overnight'],
    ['/register#token=a', '/links/check', 'Join Hatian'],
    ['/setup', '/status', 'First-admin setup'],
  ])('moves focus to the heading at %s', async (address, failing, title) => {
    const api = new FakeApi();
    let fail = true;
    api.override = (call) => {
      if (call.path === failing && fail) return reply({}, 500);
      return call.path === '/links/check' ? reply({ kind: 'invite' }) : undefined;
    };
    const { user } = openApp(address, api);
    await screen.findByRole('button', { name: 'Try again' });
    fail = false;
    await user.click(button('Try again'));
    expect(document.activeElement).not.toBe(document.body);
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: title }));
      expect(screen.queryByText('Loading…')).toBeNull();
    });
  });
});
