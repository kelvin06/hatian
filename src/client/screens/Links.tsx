/** The two screens opened from a link the admin sends: join by invite, and reset a password. */
import { type FormEvent, useState } from 'react';
import { api, ApiError } from '../api';
import { AccountFields, useAccountForm } from '../components/account';
import { Icon } from '../components/Icon';
import { AppLink, AuthShell, ErrorText, focusField, PageHeading, PasswordField, RetryButton, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { useResource, useSave } from '../hooks';
import { MSG, saveMessage } from '../messages';
import { focusHeading } from '../router';

/** The token travels in the fragment, which the browser never sends to a server by itself. */
export const tokenFrom = (hash: string) => new URLSearchParams(hash.slice(1)).get('token') ?? '';

const isDead = (error: unknown) => error instanceof ApiError && error.status === 410;

function DeadLink({ heading }: { heading: string }) {
  return (
    <AuthShell>
      <div className="head">
        <PageHeading title={heading} />
      </div>
      <div className="notice bad" role="alert">
        <Icon name="alert" />
        <div>
          <p>{MSG.link}</p>
        </div>
      </div>
      <AppLink to="/login" className="btn">
        Balik sa log in
      </AppLink>
    </AuthShell>
  );
}

/** Asks the server about the link before showing a form that could not work. */
function useLink(token: string, kind: 'invite' | 'reset') {
  const link = useResource(`link:${kind}:${token}`, async () => {
    const found = token ? await api.checkLink(token) : null;
    if (!found || found.kind !== kind) throw new ApiError(410, 'link_invalid', MSG.link);
    return found;
  });
  const [used, setUsed] = useState(false);
  /** The link died on submit: the form goes, so the heading of what replaces it takes focus. */
  const markDead = () => {
    setUsed(true);
    focusHeading();
  };
  return { ...link, dead: used || isDead(link.error), markDead };
}

function LinkPending({ heading, failed, onRetry }: { heading: string; failed: boolean; onRetry: () => void }) {
  return (
    <AuthShell>
      <div className="head">
        <PageHeading title={heading} />
      </div>
      {failed ? (
        <div className="notice bad" role="alert">
          <Icon name="alert" />
          <div>
            <p>Hindi ma-check ang link. Check your connection, then try ulit.</p>
            <RetryButton onRetry={onRetry} />
          </div>
        </div>
      ) : (
        <p role="status">Loading…</p>
      )}
      {/* A home-screen app has no browser Back. */}
      <AppLink to="/login" className="link">
        Balik sa log in
      </AppLink>
    </AuthShell>
  );
}

export function Register({ token }: { token: string }) {
  const { signIn } = useApp();
  const link = useLink(token, 'invite');
  const form = useAccountForm();
  const { busy, run } = useSave();

  if (link.dead) return <DeadLink heading="Join Hatian" />;
  if (!link.data) return <LinkPending heading="Join Hatian" failed={!!link.error} onRetry={link.retry} />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const account = form.read();
    if (!account) return;
    void run({
      action: () => api.register(token, account),
      done: (user) => signIn(user, `Ready na ang account mo. Naka-log in ka as @${user.username}.`),
      fail: (error) => (isDead(error) ? link.markDead() : form.fail(error)),
    });
  };

  return (
    <AuthShell>
      <div className="head">
        <PageHeading title="Join Hatian" />
        <p className="muted">May invite ka. Gumawa na ng account.</p>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        <AccountFields form={form} />
        <ErrorText>{form.errors.form}</ErrorText>
        <SaveButton busy={busy !== null} className="btn primary wide">
          Create account
        </SaveButton>
      </form>
      <AppLink to="/login" className="link">
        May account na ako
      </AppLink>
    </AuthShell>
  );
}

export function ResetPassword({ token }: { token: string }) {
  const { signOut, draft, loginName } = useApp();
  const link = useLink(token, 'reset');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ password?: string; form?: string }>({});
  const { busy, run } = useSave();

  if (link.dead) return <DeadLink heading="Reset password" />;
  if (!link.data) return <LinkPending heading="Reset password" failed={!!link.error} onRetry={link.retry} />;
  const username = link.data.username ?? '';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const long = [...password].length >= 8;
    setErrors({ password: long ? '' : MSG.password });
    if (!long) return focusField('password');
    void run({
      action: async () => {
        await api.reset(token, password);
        // The reset ends this account's sessions. Someone else may be logged in here: end that too.
        await api.logout().catch(() => {});
      },
      done: () => {
        if (draft.current && draft.current.username.toLowerCase() !== username.toLowerCase()) draft.current = null;
        loginName.current = username;
        signOut('/login', `Napalitan na ang password. Mag-log in as @${username}.`);
      },
      fail: (error) => {
        if (isDead(error)) return link.markDead();
        const fields = error instanceof ApiError ? error.fields : {};
        setErrors(fields.password ? { password: fields.password } : { form: saveMessage(error) });
      },
    });
  };

  return (
    <AuthShell>
      <div className="head">
        <PageHeading title="Reset password" />
        <p className="muted">For @{username}</p>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        <PasswordField
          id="password"
          label="New password"
          hint="At least 8 characters."
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        <ErrorText>{errors.form}</ErrorText>
        <SaveButton busy={busy !== null} className="btn primary wide">
          Save new password
        </SaveButton>
      </form>
      <AppLink to="/login" className="link">
        Balik sa log in
      </AppLink>
    </AuthShell>
  );
}
