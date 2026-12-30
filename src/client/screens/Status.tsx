/** Where a write lands when it could not happen: the session ended, or the ride was closed. */
import { useEffect } from 'react';
import { api } from '../api';
import { Page, TabBar } from '../components/chrome';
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
      <PageHeading title="Naka-log out">Na-log out ka na</PageHeading>
      <p>Mag-log in ulit para tumuloy.</p>
      {unsaved && unsaved.lines.length > 0 && (
        <div className="notice">
          <Icon name="alert" />
          <div>
            <p>
              <b>Hindi pa na-save</b>
            </p>
            {unsaved.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {unsaved.data !== undefined && <p className="small">Babalik ang na-type mo pagka-log in.</p>}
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
  const dock = <TabBar section="rides" />;
  if (error?.status === 404) return <NotFound />;
  if (error || !data) {
    return (
      <Page back={{ to: '/rides', label: 'Rides' }} dock={dock}>
        {error ? <LoadError heading="Ride" what="ride na ito" onRetry={retry} /> : <Loading heading="Ride" />}
      </Page>
    );
  }
  // Read from the fresh ride, so the amount shown is the one that is really saved.
  const saved = data.expenses.find((expense) => expense.id === conflict.savedExpenseId);
  const reopen = data.can.manage ? 'I-reopen ang ride' : 'Ipa-reopen ang ride sa payer o creator';
  return (
    <Page dock={dock}>
      <PageHeading title={MSG.closed} />
      <p>Na-close ang {data.ride.name} habang nagse-save ka, kaya hindi na-save ang change mo.</p>
      <div className="notice bad">
        <Icon name="alert" />
        <div>
          <p>
            <b>Hindi na-save</b>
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
              <b>May naunang version na naka-save</b>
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
          ? `Na-create na ang ride, kaya huwag nang gumawa ulit. ${reopen}, tapos baguhin sa ride page.`
          : saved
            ? `Huwag nang i-add ulit. ${reopen}, tapos i-edit ang expense.`
            : `${reopen}, tapos try ulit.`}
      </p>
      <div>
        <AppLink to={`/ride/${conflict.rideId}`} className="btn primary">
          Balik sa ride
        </AppLink>
      </div>
    </Page>
  );
}
