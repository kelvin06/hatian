import { api, type RideSummary } from '../api';
import { Page, TabBar } from '../components/chrome';
import { AppLink, Flash, LoadError, Loading, PageHeading, StatusLabel } from '../components/ui';
import { useUser } from '../context';
import { useRefreshOnReturn, useResource } from '../hooks';
import { formatDate, peso } from '../money';

/** One ride: who pays and what that means for you. It says nothing about what has been paid. */
function RideRow({ ride }: { ride: RideSummary }) {
  const me = useUser();
  const iPay = ride.payerId === me.id;
  return (
    <AppLink to={`/ride/${ride.id}`} className="ride">
      <span className="ride-title">{ride.name}</span>{' '}
      <span className="meta-line">
        <span>{formatDate(ride.date)}</span> <StatusLabel status={ride.status} />{' '}
        <span>
          Ride total <span className="num">{peso(ride.totalCentavos)}</span>
        </span>
        {iPay && (
          <>
            {' '}
            <span>
              Share mo <span className="num">{peso(ride.myShareCentavos)}</span>
            </span>
          </>
        )}
      </span>{' '}
      <span className="ride-money">
        {iPay ? (
          <>
            <span className="line">Ikaw ang payer.</span>{' '}
            <span className="line">
              Share ng iba <b className="amt num">{peso(ride.totalCentavos - ride.myShareCentavos)}</b>
            </span>
          </>
        ) : (
          <>
            <span className="line">
              Share mo <b className="amt num">{peso(ride.myShareCentavos)}</b>.
            </span>{' '}
            <span className="line">
              Payer: {ride.payerName} <span className="handle">(@{ride.payerUsername})</span>
            </span>
          </>
        )}
      </span>
    </AppLink>
  );
}

export function Rides() {
  const { data, error, retry, refresh } = useResource('rides', api.rides);
  useRefreshOnReturn(refresh);
  return (
    <Page brand dock={<TabBar section="rides" here />}>
      {error ? (
        <LoadError heading="Rides" what="rides mo" onRetry={retry} />
      ) : data ? (
        <RideList {...data} />
      ) : (
        <Loading heading="Rides" />
      )}
    </Page>
  );
}

function RideList({ rides, myTotalCentavos }: { rides: RideSummary[]; myTotalCentavos: number }) {
  return (
    <>
      <PageHeading title="Rides" />
      <Flash />
      {rides.length ? (
        <>
          <div className="total-band">
            <p className="muted small">Total share mo sa lahat ng rides</p>
            <p className="sum num">{peso(myTotalCentavos)}</p>
            <p className="note muted small">Hindi ito balance. Hatian does not track bayad.</p>
          </div>
          <ul className="rides">
            {rides.map((ride) => (
              <li key={ride.id}>
                <RideRow ride={ride} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="section">
          <h2>Wala ka pang rides</h2>
          <p>Kung may sinamahan kang ride, magpa-add sa payer o creator. Puwede ka ring gumawa ng ride, piliin ang mga sumama, at i-add ang gastos. Si Hatian ang magko-compute ng shares.</p>
          <div>
            <AppLink to="/new" className="btn primary wide fit">
              Gumawa ng ride
            </AppLink>
          </div>
        </div>
      )}
    </>
  );
}
