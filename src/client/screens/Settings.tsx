import { type FormEvent, useRef, useState } from 'react';
import { api, ApiError, type Ride } from '../api';
import { Page, RideDock } from '../components/chrome';
import { Icon } from '../components/Icon';
import { ErrorText, Field, Flash, focusField, PageHeading, SaveButton } from '../components/ui';
import { useApp, useUser } from '../context';
import { isRefusal, useDraft, useSave } from '../hooks';
import { MSG, saveMessage } from '../messages';
import { formatDate } from '../money';
import { focusHeading, navigate } from '../router';
import { Blocked, fullName, Handle, memberById, type RideProps } from './ride-common';

export function SettingsScreen(props: RideProps) {
  const { ride, can } = props.data;
  const reason = 'Payer o creator lang ang puwedeng mag-change ng ride na ito.';
  if (!can.manage) return <Blocked {...props} heading="Ride settings" reason={reason} />;
  if (ride.status === 'closed') return <Blocked {...props} heading="Ride settings" reason="" />;
  return <Settings {...props} />;
}

interface SettingsDraft {
  name: string;
  date: string;
  payerId: number;
}

interface Errors {
  name?: string;
  date?: string;
  form?: string;
  payer?: string;
  close?: string;
  remove?: string;
}

function Settings({ data, reload, refuse, start }: RideProps) {
  const me = useUser();
  const { setFlash, announce, confirm } = useApp();
  const { ride, members, expenses, can } = data;
  const draft = useDraft<SettingsDraft>();
  /** What the fields were filled with: only fields changed from this are sent. */
  const baseline = useRef<Pick<Ride, 'name' | 'date'>>({ name: ride.name, date: ride.date });
  const uncertain = useRef(false);
  const [name, setName] = useState(draft?.name ?? ride.name);
  const [date, setDate] = useState(draft?.date ?? ride.date);
  const [payerId, setPayerId] = useState(draft?.payerId ?? ride.payerId);
  const [errors, setErrors] = useState<Errors>({});
  const { busy, run } = useSave();

  const typed: SettingsDraft = { name, date, payerId };

  const begin = () => {
    setErrors({});
    start();
  };

  const stay = async (message: string) => {
    await reload();
    setFlash(message);
    announce(message);
    focusHeading();
  };

  const rename = (event: FormEvent) => {
    event.preventDefault();
    const next = name.trim();
    setErrors({ name: next ? '' : MSG.rideName, date: date ? '' : MSG.date });
    if (!next || !date) return focusField(next ? 'rdate' : 'rname');
    begin();
    const all = uncertain.current;
    void run({
      key: 'rename',
      rideId: ride.id,
      action: () =>
        api.updateRide(ride.id, {
          ...((all || next !== baseline.current.name) && { name: next }),
          ...((all || date !== baseline.current.date) && { date }),
        }),
      done: async (saved) => {
        baseline.current = { name: saved.name, date: saved.date };
        uncertain.current = false;
        setName(saved.name);
        setDate(saved.date);
        await stay('Na-save na ang ride.');
      },
      fail: (error) => {
        if (isRefusal(error)) return refuse(error);
        const status = error instanceof ApiError ? error.status : 0;
        if (status === 0 || status >= 500) uncertain.current = true;
        const fields = error instanceof ApiError ? error.fields : {};
        if (fields.name || fields.date) setErrors({ name: fields.name, date: fields.date });
        else setErrors({ form: saveMessage(error) });
      },
      lines: [`Name: ${next}`, `Date: ${formatDate(date)}`],
      draft: typed,
    });
  };

  const changePayer = async (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    const next = memberById(members, payerId);
    if (!next || payerId === ride.payerId) return setErrors({ payer: 'Siya na ang payer.' });
    const keeps = ride.createdBy === me.id;
    const yes = await confirm({
      title: `Make ${fullName(next)} the payer?`,
      body: `Sa kanya na ibabayad ang lahat ng shares sa ${ride.name}. Hindi mo na mapapalitan ang payer o mae-edit ang expenses ng iba${keeps ? '' : ', at hindi mo na ma-manage ang ride'}.`,
      ok: 'Change payer',
    });
    if (!yes) return;
    begin();
    void run({
      key: 'payer',
      rideId: ride.id,
      action: () => api.updateRide(ride.id, { payerId }),
      done: async () => {
        const message = `Si ${fullName(next)} na ang payer.`;
        if (keeps) return stay(message);
        navigate(`/ride/${ride.id}`);
        setFlash(message, `/ride/${ride.id}`);
        announce(message);
      },
      fail: (error) => {
        if (isRefusal(error)) return refuse(error);
        const fields = error instanceof ApiError ? error.fields : {};
        setErrors({ payer: fields.payerId ?? saveMessage(error) });
      },
      lines: [`Payer: ${fullName(next)}`],
      draft: typed,
    });
  };

  const close = async () => {
    setErrors({});
    const yes = await confirm({
      title: `Close ${ride.name}?`,
      body: 'Walang makaka-add, edit o delete hanggang i-reopen ng payer o creator.',
      ok: 'Close ride',
    });
    if (!yes) return;
    begin();
    void run({
      key: 'close',
      rideId: ride.id,
      action: () => api.updateRide(ride.id, { status: 'closed' }),
      done: () => {
        navigate(`/ride/${ride.id}`);
        setFlash('Na-close na ang ride.', `/ride/${ride.id}`);
        announce('Na-close na ang ride.');
      },
      fail: (error) => (isRefusal(error) ? refuse(error) : setErrors({ close: saveMessage(error) })),
      lines: ['Close ride'],
    });
  };

  const remove = async () => {
    setErrors({});
    const yes = await confirm({
      title: `Delete ${ride.name}?`,
      body: 'Aalisin ang ride at ang member list nito. Hindi na ito maa-undo.',
      ok: 'Delete ride',
    });
    if (!yes) return;
    begin();
    void run({
      key: 'delete',
      rideId: ride.id,
      action: () => api.deleteRide(ride.id),
      done: () => {
        navigate('/rides');
        announce('Na-delete na ang ride.');
      },
      fail: (error) => {
        if (isRefusal(error)) return refuse(error);
        setErrors({ remove: saveMessage(error) });
        // Someone added an expense meanwhile: show the current state of the button.
        if (error instanceof ApiError && error.status === 409) void reload({ keepIfOffline: true });
      },
      lines: ['Delete ride'],
    });
  };

  const payer = memberById(members, ride.payerId);
  const removable = expenses.length === 0;

  return (
    <Page back={{ to: `/ride/${ride.id}`, label: ride.name }} dock={<RideDock ride={ride} />}>
      <PageHeading title="Ride settings" />
      <Flash />
      <form className="form" noValidate onSubmit={rename}>
        <Field
          id="rname"
          label="Ride name"
          type="text"
          maxLength={60}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={errors.name}
        />
        <Field id="rdate" label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} error={errors.date} />
        <ErrorText>{errors.form}</ErrorText>
        <div>
          <SaveButton busy={busy === 'rename'} disabled={busy !== null} className="btn primary">
            Save name and date
          </SaveButton>
        </div>
      </form>
      <section className="section">
        <h2>Payer</h2>
        {can.changePayer ? (
          <form className="tight" onSubmit={(event) => void changePayer(event)}>
            <label htmlFor="payer">Sino ang mag-aabono?</label>
            <select id="payer" aria-describedby="pf-err" value={payerId} onChange={(event) => setPayerId(Number(event.target.value))}>
              {members.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.displayName} (@{member.username})
                </option>
              ))}
            </select>
            <ErrorText id="pf-err">{errors.payer}</ErrorText>
            <div>
              <SaveButton busy={busy === 'payer'} disabled={busy !== null}>
                Change payer
              </SaveButton>
            </div>
          </form>
        ) : (
          <>
            <p>
              {payer?.displayName} {payer && <Handle username={payer.username} />}
            </p>
            <p className="small muted">Current payer lang ang puwedeng magpalit ng payer.</p>
          </>
        )}
      </section>
      <section className="section">
        <h2>Close ride</h2>
        <p>I-close ang ride kapag na-add na lahat. Walang mababago hanggang i-reopen. Closing does not mean may nagbayad na.</p>
        <ErrorText>{errors.close}</ErrorText>
        <div>
          <SaveButton type="button" busy={busy === 'close'} disabled={busy !== null} onClick={() => void close()}>
            <Icon name="lock" />
            Close ride
          </SaveButton>
        </div>
      </section>
      <section className="section">
        <h2>Delete ride</h2>
        {removable ? (
          <p>Walang expenses ang ride na ito, kaya puwede itong i-delete.</p>
        ) : (
          <p id="del-why">Hindi puwedeng i-delete ang ride na may expenses. I-delete muna ang expenses.</p>
        )}
        <ErrorText>{errors.remove}</ErrorText>
        <div>
          <SaveButton
            type="button"
            className="btn danger"
            busy={busy === 'delete'}
            disabled={!removable || busy !== null}
            describedBy={removable ? undefined : 'del-why'}
            onClick={() => void remove()}
          >
            <Icon name="trash" />
            Delete ride
          </SaveButton>
        </div>
      </section>
    </Page>
  );
}
