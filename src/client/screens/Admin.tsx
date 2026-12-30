/** Invite and reset links. Only the admin gets here. */
import { type FormEvent, useState } from 'react';
import { api, ApiError, type Link, type Person } from '../api';
import { Page, TabBar } from '../components/chrome';
import { ErrorText, focusField, LinkBox, LoadError, Loading, PageHeading, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { useDraft, useSave, useUsers } from '../hooks';
import { saveMessage } from '../messages';
import { fullName } from './ride-common';

export function Admin() {
  const users = useUsers();
  return (
    <Page back={{ to: '/account', label: 'Account' }} dock={<TabBar section="account" />}>
      {users.error ? (
        <LoadError heading="Page" what="page na ito" onRetry={users.retry} />
      ) : users.data ? (
        <Links users={users.data} onPickUser={users.refresh} />
      ) : (
        <Loading heading="Loading" />
      )}
    </Page>
  );
}

function Links({ users, onPickUser }: { users: Person[]; onPickUser: () => void }) {
  const { announce } = useApp();
  const draft = useDraft<{ userId: string }>();
  // Both links live only while this screen does.
  const [invite, setInvite] = useState<Link | null>(null);
  const [reset, setReset] = useState<{ link: Link; user: Person } | null>(null);
  const [userId, setUserId] = useState(draft?.userId ?? '');
  const [errors, setErrors] = useState<{ invite?: string; who?: string; reset?: string }>({});
  const { busy, run } = useSave();

  const createInvite = () => {
    setErrors({});
    void run({
      key: 'invite',
      action: api.createInvite,
      done: (link) => {
        setInvite(link);
        announce('Ready na ang invite link.');
      },
      fail: (error) => setErrors({ invite: saveMessage(error) }),
      lines: ['Create invite link'],
    });
  };

  const createReset = (event: FormEvent) => {
    event.preventDefault();
    const user = users.find((entry) => String(entry.id) === userId);
    setErrors({ who: user ? '' : 'Piliin kung kanino ang reset link.' });
    if (!user) return focusField('who');
    void run({
      key: 'reset',
      action: () => api.createReset(user.id),
      done: (link) => {
        setReset({ link, user });
        announce('Ready na ang reset link.');
      },
      fail: (error) => {
        // Here a 404 means the account, not the page.
        const missing = error instanceof ApiError && error.status === 404;
        setErrors({ reset: missing ? (error as ApiError).message : saveMessage(error) });
      },
      lines: [`Reset link for ${fullName(user)}`],
      draft: { userId },
    });
  };

  return (
    <>
      <PageHeading title="Invites and resets" />
      <section className="section">
        <h2>Invite a new member</h2>
        <p>I-send ang link sa isang tao lang. Siya ang pipili ng username at password niya.</p>
        <ErrorText>{errors.invite}</ErrorText>
        <div>
          <SaveButton type="button" className="btn primary" busy={busy === 'invite'} disabled={busy !== null} onClick={createInvite}>
            Create invite link
          </SaveButton>
        </div>
        {invite && <LinkBox id="inv-url" label="Invite link" link={invite} />}
      </section>
      <section className="section">
        <h2>Reset a password</h2>
        <form className="tight" noValidate onSubmit={createReset}>
          <label htmlFor="who">Member</label>
          <select
            id="who"
            aria-describedby="who-err"
            aria-invalid={errors.who ? true : undefined}
            value={userId}
            onChange={(event) => setUserId(event.target.value)}
            onFocus={onPickUser}
          >
            <option value="">Pumili ng member</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.displayName} (@{user.username})
              </option>
            ))}
          </select>
          <ErrorText id="who-err">{errors.who}</ErrorText>
          <ErrorText>{errors.reset}</ErrorText>
          <div>
            <SaveButton busy={busy === 'reset'} disabled={busy !== null}>
              Create reset link
            </SaveButton>
          </div>
        </form>
        {reset && (
          <LinkBox
            id="res-url"
            label={`Reset link for ${fullName(reset.user)}`}
            note="Hindi na gagana ang mga lumang unused reset link niya."
            link={reset.link}
          />
        )}
      </section>
    </>
  );
}
