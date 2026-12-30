/** The username, display name and password fields shared by setup and registration. */
import { useState } from 'react';
import { type Account, ApiError } from '../api';
import { MSG, saveMessage } from '../messages';
import { Field, focusField, PasswordField } from './ui';

export interface AccountErrors {
  username?: string;
  display?: string;
  password?: string;
  form?: string;
}

const USERNAME = /^[A-Za-z0-9_.]{3,30}$/;

export function useAccountForm() {
  const [values, setValues] = useState({ username: '', display: '', password: '' });
  const [errors, setErrors] = useState<AccountErrors>({});

  const set = (name: keyof typeof values) => (value: string) => setValues((old) => ({ ...old, [name]: value }));

  const show = (found: AccountErrors) => {
    setErrors(found);
    const first = (['username', 'display', 'password'] as const).find((name) => found[name]);
    if (first) focusField(first);
    return !first;
  };

  /** The account to send, or null after showing what is wrong. The username keeps its case. */
  const read = (): Account | null => {
    const username = values.username.trim();
    const displayName = values.display.trim();
    const ok = show({
      username: USERNAME.test(username) ? '' : MSG.username,
      display: displayName ? '' : MSG.name,
      password: [...values.password].length >= 8 ? '' : MSG.password,
    });
    return ok ? { username, displayName, password: values.password } : null;
  };

  /** Puts a server refusal on the field it is about, else under the form. */
  const fail = (error: unknown) => {
    const fields = error instanceof ApiError ? error.fields : {};
    if (fields.username || fields.displayName || fields.password) {
      show({ username: fields.username, display: fields.displayName, password: fields.password });
    } else {
      setErrors({ form: saveMessage(error) });
    }
  };

  return { values, errors, set, read, fail };
}

export function AccountFields({ form }: { form: ReturnType<typeof useAccountForm> }) {
  const { values, errors, set } = form;
  return (
    <>
      <Field
        id="username"
        label="Username"
        hint="3-30 letters, numbers, _ or ."
        type="text"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        value={values.username}
        onChange={(event) => set('username')(event.target.value)}
        error={errors.username}
      />
      <Field
        id="display"
        label="Display name"
        hint="Ito ang pangalang makikita ng iba, up to 40 characters."
        type="text"
        autoComplete="name"
        maxLength={40}
        value={values.display}
        onChange={(event) => set('display')(event.target.value)}
        error={errors.display}
      />
      <PasswordField
        id="password"
        label="Password"
        hint="At least 8 characters."
        autoComplete="new-password"
        value={values.password}
        onChange={(event) => set('password')(event.target.value)}
        error={errors.password}
      />
    </>
  );
}
