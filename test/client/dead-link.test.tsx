/**
 * Its own file on purpose: an opened link is the first screen of a fresh app, with no earlier
 * navigation to carry focus over.
 */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { button, FakeApi, field, openApp, refuse, reply } from './fake-api';

describe('a link that dies on submit', () => {
  it.each([
    ['/register#token=abc', 'invite', '/register', 'Join Hatian', 'Create account'],
    ['/reset#token=abc', 'reset', '/reset', 'Reset password', 'Save new password'],
  ])('moves focus to the heading when the link at %s dies on submit', async (address, kind, path, title, submit) => {
    const api = new FakeApi();
    api.me = null;
    api.override = (call) => {
      if (call.path === '/links/check') return reply({ kind, username: 'bea_s' });
      if (call.path === path) return refuse(410, 'link_invalid');
      return undefined;
    };
    const { user } = openApp(address, api);
    if (kind === 'invite') {
      await user.type(await screen.findByLabelText('Username'), 'eli');
      await user.type(field('Display name'), 'Eli Cruz');
      await user.type(field('Password'), 'long-enough');
    } else {
      await user.type(await screen.findByLabelText('New password'), 'long-enough');
    }
    await user.click(button(submit));
    await screen.findByText('This link is no longer valid. Ask the admin for a new one.');
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: title })));
  });
});
