/** First-admin setup and admin password recovery: both need the server's secret setup key. */
import { type FormEvent, useState } from 'react';
import { api, ApiError, type Link } from '../api';
import { AccountFields, useAccountForm } from '../components/account';
import { Icon } from '../components/Icon';
import { AppLink, AuthShell, ErrorText, Field, focusField, LinkBox, PageHeading, RetryButton, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { useResource, useSave } from '../hooks';
import { MSG, saveMessage } from '../messages';

const hasCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

export function Setup() {
  const { signIn } = useApp();
  const status = useResource('status', api.status);
  const [key, setKey] = useState('');
  const [keyError, setKeyError] = useState('');
  const [done, setDone] = useState(false);
  const form = useAccountForm();
  const { busy, run } = useSave();

  const head = (
    <div className="head">
      <PageHeading title="First-admin setup" />
      {status.data?.setupAvailable && !done && <p className="muted">Ang unang account na ito ang magiging admin na mag-i-invite sa iba.</p>}
    </div>
  );

  if (!status.data) {
    return (
      <AuthShell>
        {head}
        {status.error ? (
          <div className="notice bad" role="alert">
            <Icon name="alert" />
            <div>
              <p>Hindi ma-check ang setup. Check your connection, then try ulit.</p>
              <RetryButton onRetry={status.retry} />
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

  if (done || !status.data.setupAvailable) {
    return (
      <AuthShell>
        {head}
        <div className="notice">
          <Icon name="alert" />
          <div>
            <p>Tapos na ang setup. Mag-log in na lang.</p>
          </div>
        </div>
        <AppLink to="/login" className="btn primary">
          Pumunta sa log in
        </AppLink>
      </AuthShell>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setKeyError(key ? '' : MSG.key);
    const account = form.read();
    if (!key) return focusField('key');
    if (!account) return;
    void run({
      action: () => api.setup(key, account),
      done: (user) => signIn(user, `Ready na ang account mo. Naka-log in ka as @${user.username}.`),
      fail: (error) => {
        if (hasCode(error, 'setup_done')) return setDone(true);
        if (hasCode(error, 'bad_token')) {
          setKeyError(MSG.key);
          return focusField('key');
        }
        form.fail(error);
      },
    });
  };

  return (
    <AuthShell>
      {head}
      <form className="form" noValidate onSubmit={submit}>
        <Field
          id="key"
          label="Setup key"
          hint="Secret key na naka-set sa server."
          type="password"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          error={keyError}
        />
        <AccountFields form={form} />
        <ErrorText>{form.errors.form}</ErrorText>
        <SaveButton busy={busy !== null} className="btn primary wide">
          Create admin account
        </SaveButton>
      </form>
      <AppLink to="/login" className="link">
        Balik sa log in
      </AppLink>
    </AuthShell>
  );
}

export function Recover() {
  const [key, setKey] = useState('');
  const [errors, setErrors] = useState<{ key?: string; form?: string }>({});
  // Lives only in this screen: leaving it drops the link.
  const [link, setLink] = useState<Link | null>(null);
  const { busy, run } = useSave();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setLink(null);
    setErrors({ key: key ? '' : MSG.key });
    if (!key) return focusField('key');
    void run({
      action: () => api.recover(key),
      done: setLink,
      fail: (error) => {
        if (hasCode(error, 'bad_token')) {
          setErrors({ key: MSG.key });
          return focusField('key');
        }
        setErrors({ form: saveMessage(error) });
      },
    });
  };

  return (
    <AuthShell>
      <div className="head">
        <PageHeading title="Admin password recovery" />
        <p className="muted">Para sa admin lang. Members, humingi ng reset link sa admin.</p>
      </div>
      <form className="form" noValidate onSubmit={submit}>
        <Field
          id="key"
          label="Setup key"
          hint="Parehong secret key na ginamit sa first-admin setup."
          type="password"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          error={errors.key}
        />
        <ErrorText>{errors.form}</ErrorText>
        <SaveButton busy={busy !== null} className="btn primary wide">
          Get reset link
        </SaveButton>
      </form>
      <div aria-live="polite">{link && <LinkBox id="rec-url" label="Reset link for the admin account" link={link} />}</div>
      <AppLink to="/login" className="link">
        <Icon name="back" />
        Balik sa log in
      </AppLink>
    </AuthShell>
  );
}
