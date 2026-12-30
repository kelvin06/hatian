import { type FormEvent, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { AppLink, AuthShell, ErrorText, Field, Flash, focusField, PageHeading, PasswordField, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { useSave } from '../hooks';
import { useInstalled } from '../install';
import { MSG, saveMessage } from '../messages';

export function Login() {
  const { signIn, loginName } = useApp();
  const [username, setUsername] = useState(() => loginName.current);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ username?: string; password?: string; form?: string }>({});
  const [setupOpen, setSetupOpen] = useState(false);
  const { busy, run } = useSave();
  const installed = useInstalled();

  useEffect(() => {
    loginName.current = '';
  }, [loginName]);

  // Only decides whether to offer the setup link, so a failure just leaves it out.
  useEffect(() => {
    let current = true;
    api.status().then(
      (status) => current && setSetupOpen(status.setupAvailable),
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = username.trim();
    const found = { username: name ? '' : 'Ilagay ang username mo.', password: password ? '' : 'Ilagay ang password mo.' };
    setErrors(found);
    if (!name || !password) return focusField(name ? 'password' : 'username');
    void run({
      action: () => api.login(name, password),
      done: (user) => signIn(user),
      fail: (error) => {
        // Login refusals (wrong password, locked) carry the wording to show.
        const refused = error instanceof ApiError && (error.status === 401 || error.status === 429);
        setErrors({ form: refused ? error.message : saveMessage(error, MSG.logIn) });
      },
    });
  };

  return (
    <AuthShell>
      <div className="head">
        <PageHeading title="Log in" />
        <p className="muted">Tingnan ang share mo sa ride at kung kanino ito ibabayad.</p>
      </div>
      <Flash />
      <form className="form" noValidate onSubmit={submit}>
        <Field
          id="username"
          label="Username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={30}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          error={errors.username}
        />
        <PasswordField
          id="password"
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        <ErrorText>{errors.form}</ErrorText>
        <SaveButton busy={busy !== null} busyLabel="Logging in…" className="btn primary wide">
          Log in
        </SaveButton>
      </form>
      <div className="section">
        <p className="small muted">Kung nakalimutan mo ang password, humingi ng reset link sa admin. Kung bago ka, kailangan mo ng invite link galing sa admin.</p>
        <div className="row">
          <AppLink to="/recover" className="link">
            Password recovery (admin lang)
          </AppLink>
          {!installed && (
            <AppLink to="/install" className="link">
              I-install sa phone
            </AppLink>
          )}
          {setupOpen && (
            <AppLink to="/setup" className="link">
              I-setup ang unang account
            </AppLink>
          )}
        </div>
      </div>
    </AuthShell>
  );
}
