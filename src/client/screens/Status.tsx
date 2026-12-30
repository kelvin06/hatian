/** Where a write lands when it could not happen: the session ended, or the ride was closed. */
import { useEffect } from 'react';
import { api } from '../api';
import { Icon } from '../components/Icon';
import { AppLink, AuthShell, LoadError, Loading, NotFound, PageHeading } from '../components/ui';
import { type Conflict, useApp } from '../context';
import { useResource } from '../hooks';
import { CATEGORIES, MSG } from '../messages';
import { peso } from '../money';
import { navigate } from '../router';
import { namesOf } from './ride-common';

export function SessionExpired() {
  const { draft } = useApp();
  const unsaved = draft.current;
  return (
    <AuthShell>
      <PageHeading title="Session ended">Your session has ended</PageHeading>
      <p>Log in again to continue.</p>
      {unsaved && unsaved.lines.length > 0 && (
        <div className="notice">
          <Icon name="alert" />
          <div>
            <p>
              <b>Not saved yet</b>
            </p>
            {unsaved.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {unsaved.data !== undefined && <p className="small">What you typed comes back after you log in.</p>}
          </div>
        </div>
      )}
      <AppLink to="/login" className="btn primary">
        Log in again
      </AppLink>
    </AuthShell>
  );
}

export function ClosedWhileSaving() {
  const { conflict } = useApp();
  const found = conflict.current;
  useEffect(() => {
    if (!found) navigate('/rides', { redirect: true });
  }, [found]);
  return found ? <ClosedRide conflict={found} /> : null;
}

function ClosedRide({ conflict }: { conflict: Conflict }) {
  const { data, error, retry } = useResource(`closed:${conflict.rideId}`, () => api.ride(conflict.rideId));
  if (error?.status === 404) return <NotFound />;
  if (error) return <LoadError heading="Ride" what="this ride" onRetry={retry} />;
  if (!data) return <Loading heading="Ride" />;
  // Read from the fresh ride, so the amount shown is the one that is really saved.
  const saved = data.expenses.find((expense) => expense.id === conflict.savedExpenseId);
  const reopen = data.can.manage ? 'Reopen the ride' : 'Ask the payer or the creator to reopen the ride';
  return (
    <div className="stack">
      <PageHeading title={MSG.closed} />
      <p>{data.ride.name} was closed while you were saving, so your change was not saved.</p>
      <div className="notice bad">
        <Icon name="alert" />
        <div>
          <p>
            <b>Not saved</b>
          </p>
          {conflict.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </div>
      {saved && (
        <div className="notice">
          <Icon name="check" />
          <div>
            <p>
              <b>An earlier version is saved</b>
            </p>
            <p>
              {saved.description || CATEGORIES[saved.category]}: {peso(saved.amountCentavos)}
            </p>
            <p>Shared by {namesOf(data.members, saved.shares.map((share) => share.userId))}</p>
          </div>
        </div>
      )}
      <p>
        {conflict.createdRide
          ? `The ride was already created, so don't create it again. ${reopen}, then change it from the ride page.`
          : saved
            ? `Don't add it again. ${reopen}, then edit this expense.`
            : `${reopen}, then try again.`}
      </p>
      <div>
        <AppLink to={`/ride/${conflict.rideId}`} className="btn primary">
          Back to the ride
        </AppLink>
      </div>
    </div>
  );
}
