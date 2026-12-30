import { type FormEvent, useRef, useState } from 'react';
import { api, ApiError, type Person, type Ride, type RideInput } from '../api';
import { Page, TabBar } from '../components/chrome';
import { ErrorText, Field, focusField, LoadError, Loading, PageHeading, SaveButton } from '../components/ui';
import { useApp, useUser } from '../context';
import { newClientId, sameIds, useDraft, useSave, useUsers } from '../hooks';
import { MSG, saveMessage } from '../messages';
import { navigate } from '../router';
import { fullName } from './ride-common';

const MAX_MEMBERS = 50;

export function NewRide() {
  const users = useUsers();
  return (
    <Page back={{ to: '/rides', label: 'Rides' }} dock={<TabBar section="new" here />}>
      {users.error ? (
        <LoadError heading="Page" what="page na ito" onRetry={users.retry} />
      ) : users.data ? (
        <NewRideForm users={users.data} />
      ) : (
        <Loading heading="Loading" />
      )}
    </Page>
  );
}

interface RideDraft {
  name: string;
  date: string;
  payerId: number;
  chosen: number[];
  /** Kept with the input, so sending it again cannot create a second ride. */
  clientId: string;
  /** What was sent in saves that may have reached the server, oldest first. */
  sends: RideInput[];
}

/**
 * A retried "create" answers with the ride as it is now: as first saved, or since changed by its
 * payer. Only what the creator changed on the form since the first send is written, through the
 * usual routes, so the payer's changes stay. Returns what could not be changed.
 */
async function bringUpToDate(saved: Ride, sent: RideInput, earlier: RideInput[], me: number, users: Person[]): Promise<string> {
  // The form moved off the first send, or the ride holds something we sent and have since taken back.
  const mine = <T,>(of: (input: RideInput) => T, now: T) =>
    now !== of(sent) && (of(sent) !== of(earlier[0]!) || earlier.some((input) => of(input) === now));

  const name = mine((input) => input.name, saved.name);
  const date = mine((input) => input.date, saved.date);
  if (name || date) await api.updateRide(saved.id, { ...(name && { name: sent.name }), ...(date && { date: sent.date }) });

  const current = (await api.ride(saved.id)).members.map((member) => member.userId);
  const wanted = [...new Set([...current, ...sent.memberIds])].filter((id) => {
    const joined = current.includes(id);
    return mine((input) => input.memberIds.includes(id), joined) ? !joined : joined;
  });
  const payer = mine((input) => input.payerId, saved.payerId);
  // Only the current payer may hand it on, and the new one has to be a member first.
  if (payer && saved.payerId === me && !wanted.includes(sent.payerId)) wanted.push(sent.payerId);

  let left = '';
  if (!sameIds(current, wanted)) {
    // The server keeps the current creator and payer whatever is sent, and they count to the limit.
    if (new Set([...wanted, saved.payerId]).size > MAX_MEMBERS) {
      left = `members, dahil hanggang ${MAX_MEMBERS} lang sa isang ride`;
    } else {
      try {
        await api.setMembers(saved.id, wanted);
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'member_has_expenses')) throw error;
        left = 'members, dahil may expenses na ang isa sa tatanggalin';
      }
    }
  }

  if (!payer) return left;
  if (saved.payerId !== me) {
    const stays = users.find((user) => user.id === saved.payerId);
    const refused = `payer, dahil ${stays ? `si ${fullName(stays)}` : 'ang current payer'} lang ang puwedeng magpalit nito ngayon`;
    return left ? `${left}; ${refused}` : refused;
  }
  // The new payer may be one of the members who could not be added.
  if (left) return `payer at ${left}`;
  await api.updateRide(saved.id, { payerId: sent.payerId });
  return '';
}

function NewRideForm({ users }: { users: Person[] }) {
  const me = useUser();
  const { setFlash, announce } = useApp();
  const draft = useDraft<RideDraft>();
  const [name, setName] = useState(draft?.name ?? '');
  const [date, setDate] = useState(draft?.date ?? '');
  const [payerId, setPayerId] = useState(draft?.payerId ?? me.id);
  const [chosen, setChosen] = useState(() => new Set(draft?.chosen));
  const [clientId] = useState(() => draft?.clientId ?? newClientId());
  /** Not empty once a save went unanswered: the server may already hold this ride. */
  const sends = useRef(draft?.sends ?? []);
  const [errors, setErrors] = useState<{ name?: string; date?: string; payer?: string; form?: string }>({});
  const { busy, run } = useSave();

  const locked = (id: number) => id === me.id || id === payerId;
  const joined = users.filter((user) => locked(user.id) || chosen.has(user.id)).map((user) => user.id);

  const tick = (id: number, on: boolean) =>
    setChosen((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const rideName = name.trim();
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
    // Creator first, then the payer, then the list order: this is the join order.
    const memberIds = [...new Set([me.id, payerId, ...joined])];
    setErrors({
      name: rideName ? '' : MSG.rideName,
      date: validDate ? '' : MSG.date,
      form: memberIds.length > MAX_MEMBERS ? MSG.tooMany : '',
    });
    if (!rideName || !validDate) return focusField(rideName ? 'rdate' : 'rname');
    if (memberIds.length > MAX_MEMBERS) return;
    const input: RideInput = { name: rideName, date, payerId, memberIds };
    let savedId: number | undefined;
    void run({
      rideId: () => savedId,
      createdRide: true,
      action: async () => {
        const ride = await api.createRide(clientId, input);
        const earlier = [...sends.current];
        if (!earlier.length) return { ride, left: '' };
        savedId = ride.id;
        // From here these values may reach the ride even if a later request fails.
        sends.current.push(input);
        return { ride, left: await bringUpToDate(ride, input, earlier, me.id, users) };
      },
      done: ({ ride, left }) => {
        const message = left ? `Na-create ang ride, pero hindi nabago ang: ${left}.` : 'Na-create na ang ride.';
        navigate(`/ride/${ride.id}`);
        setFlash(message, `/ride/${ride.id}`, left ? 'alert' : undefined);
        announce(message);
      },
      fail: (error) => {
        const status = error instanceof ApiError ? error.status : 0;
        if (savedId === undefined && (status === 0 || status >= 500)) sends.current.push(input);
        const fields = error instanceof ApiError ? error.fields : {};
        if (fields.name || fields.date || fields.payerId) {
          setErrors({ name: fields.name, date: fields.date, payer: fields.payerId });
        } else {
          setErrors({ form: fields.memberIds ?? saveMessage(error) });
        }
      },
      lines: [`Ride: ${rideName}`],
      draft: { name, date, payerId, chosen: [...chosen], clientId, sends: sends.current } satisfies RideDraft,
    });
  };

  return (
    <>
      <PageHeading title="New ride" />
      <form className="form" noValidate onSubmit={submit}>
        <Field
          id="rname"
          label="Ride name"
          hint="Up to 60 characters."
          type="text"
          maxLength={60}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={errors.name}
        />
        <Field id="rdate" label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} error={errors.date} />
        <div className="field">
          <label htmlFor="payer">Payer</label>
          <span className="hint" id="payer-hint">
            Ang payer ang mag-aabono sa lahat ng gastos ng ride. Siya lang ang puwedeng magpasa nito sa iba later.
          </span>
          <select
            id="payer"
            aria-describedby="payer-hint payer-err"
            aria-invalid={errors.payer ? true : undefined}
            value={payerId}
            onChange={(event) => setPayerId(Number(event.target.value))}
          >
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.displayName} (@{user.username})
              </option>
            ))}
          </select>
          <ErrorText id="payer-err">{errors.payer}</ErrorText>
        </div>
        <fieldset>
          <legend>Sino ang sumama?</legend>
          <p className="hint" role="status">
            {joined.length} selected (up to {MAX_MEMBERS})
          </p>
          <ul className="checks">
            {users.map((user) => (
              <li key={user.id}>
                <label>
                  <input
                    type="checkbox"
                    name="m"
                    value={user.id}
                    checked={locked(user.id) || chosen.has(user.id)}
                    disabled={locked(user.id)}
                    onChange={(event) => tick(user.id, event.target.checked)}
                  />
                  <span className="who">
                    {user.displayName}
                    <br />
                    <span className="muted small">@{user.username}</span>
                  </span>
                  <span className="tags">
                    {user.id === me.id && <span className="tag">Creator</span>}{' '}
                    {user.id === payerId && <span className="tag">Payer</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <ErrorText>{errors.form}</ErrorText>
        <SaveButton busy={busy !== null} className="btn primary wide fit">
          Create ride
        </SaveButton>
      </form>
    </>
  );
}
