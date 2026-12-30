/** Loads one ride and hands it to the screen the address names. */
import { useCallback, useState } from 'react';
import { api } from '../api';
import { Page, PageNotice, TabBar } from '../components/chrome';
import { LoadError, Loading, NotFound, Problem } from '../components/ui';
import { useRefreshOnReturn, useResource } from '../hooks';
import { saveMessage } from '../messages';
import { ExpenseScreen } from './ExpenseForm';
import { MemberScreen } from './Member';
import { MembersScreen } from './Members';
import { RideDetailScreen, type Tab } from './RideDetail';
import { SettingsScreen } from './Settings';

export type RideView =
  | { name: 'detail'; tab: Tab }
  | { name: 'expense'; expenseId: number | null }
  | { name: 'member'; userId: number }
  | { name: 'members' }
  | { name: 'settings' };

export function RideRoute({ rideId, view }: { rideId: number; view: RideView }) {
  const { data, error, reload, retry, refresh } = useResource(`ride:${rideId}`, () => api.ride(rideId));
  // Only the screens that show figures. A form keeps what it opened with while it is being typed in.
  useRefreshOnReturn(view.name === 'detail' || view.name === 'member' ? refresh : undefined);
  const [problem, setProblem] = useState('');
  const start = useCallback(() => setProblem(''), []);
  const refuse = useCallback(
    (refusal: unknown) => {
      setProblem(saveMessage(refusal));
      void reload({ keepIfOffline: true });
    },
    [reload],
  );

  if (error?.status === 404) return <NotFound problem={problem} />;
  if (error || !data) {
    return (
      <Page back={{ to: '/rides', label: 'Rides' }} dock={<TabBar section="rides" />}>
        {error ? <LoadError heading="Ride" what="ride na ito" onRetry={retry} /> : <Loading heading="Ride" />}
      </Page>
    );
  }

  const props = { data, reload, refuse, start };
  return (
    <PageNotice.Provider value={<Problem text={problem} />}>
      {view.name === 'detail' && <RideDetailScreen {...props} tab={view.tab} />}
      {view.name === 'expense' && <ExpenseScreen {...props} expenseId={view.expenseId} />}
      {view.name === 'member' && <MemberScreen {...props} userId={view.userId} />}
      {view.name === 'members' && <MembersScreen {...props} />}
      {view.name === 'settings' && <SettingsScreen {...props} />}
    </PageNotice.Provider>
  );
}
