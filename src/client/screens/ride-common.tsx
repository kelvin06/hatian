/** Pieces every screen inside one ride shares. */
import { useState } from 'react';
import { api, type Expense, type Member, type RideDetail } from '../api';
import { Page, RideDock } from '../components/chrome';
import { Icon } from '../components/Icon';
import { ErrorText, PageHeading, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { isRefusal, type Resource, useSave } from '../hooks';
import { CATEGORIES, saveMessage } from '../messages';
import { peso } from '../money';
import { focusHeading } from '../router';

export interface RideProps {
  data: RideDetail;
  reload: Resource<RideDetail>['reload'];
  /** A write was refused as not allowed or gone: say so and load the ride again. */
  refuse: (error: unknown) => void;
  /** A new write is starting. */
  start: () => void;
}

export const expenseTitle = (expense: Expense) => expense.description || CATEGORIES[expense.category];

export const memberById = (members: Member[], id: number) => members.find((member) => member.userId === id);

export const Handle = ({ username }: { username: string }) => <span className="muted small">@{username}</span>;

/** A person in running text. Two people can share a display name, so the username always goes with it. */
export const fullName = ({ displayName, username }: { displayName: string; username: string }) => `${displayName} (@${username})`;

export const namesOf = (members: Member[], ids: number[]) =>
  ids
    .map((id) => memberById(members, id))
    .filter((member) => member !== undefined)
    .map(fullName)
    .join(', ');

/** The amount on the sign. From six figures of pesos it is set smaller, to stay on one line. */
export function LeadAmount({ centavos }: { centavos: number }) {
  const text = peso(centavos);
  return <dd className={text.length > 10 ? 'long' : undefined}>{text}</dd>;
}

export function ClosedNotice({ data, reload, refuse, start }: RideProps) {
  const { setFlash, announce } = useApp();
  const [error, setError] = useState('');
  const { busy, run } = useSave();
  if (data.ride.status !== 'closed') return null;

  const reopen = () => {
    setError('');
    start();
    void run({
      action: () => api.updateRide(data.ride.id, { status: 'open' }),
      done: async () => {
        await reload();
        setFlash('Na-reopen na ang ride.');
        announce('Na-reopen na ang ride.');
        focusHeading();
      },
      fail: (caught) => (isRefusal(caught) ? refuse(caught) : setError(saveMessage(caught))),
      lines: ['Reopen ride'],
    });
  };

  return (
    <div className="notice">
      <Icon name="lock" />
      <div>
        <p>
          <b>Closed na ang ride na ito.</b> Walang puwedeng i-add o baguhin hanggang i-reopen.
        </p>
        {data.can.manage ? (
          <>
            <SaveButton type="button" busy={busy !== null} onClick={reopen}>
              Reopen ride
            </SaveButton>
            <ErrorText>{error}</ErrorText>
          </>
        ) : (
          <p className="small">Puwede itong i-reopen ng payer o creator.</p>
        )}
      </div>
    </div>
  );
}

/** In place of a form the person may not use, or cannot use while the ride is closed. */
export function Blocked({ heading, reason, ...props }: RideProps & { heading: string; reason: string }) {
  const { ride } = props.data;
  return (
    <Page back={{ to: `/ride/${ride.id}`, label: ride.name }} dock={<RideDock ride={ride} />}>
      <PageHeading title={heading} />
      {ride.status === 'closed' ? <ClosedNotice {...props} /> : <p>{reason}</p>}
    </Page>
  );
}
