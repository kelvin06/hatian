import { api } from '../api';
import { Icon } from '../components/Icon';
import { AppLink, Flash, LoadError, Loading, PageHeading, StatusLabel } from '../components/ui';
import { useResource } from '../hooks';
import { formatDate, peso } from '../money';

export function Rides() {
  const { data, error, retry } = useResource('rides', api.rides);
  if (error) return <LoadError heading="Rides" what="rides mo" onRetry={retry} back={false} />;
  if (!data) return <Loading heading="Rides" />;

  return (
    <div className="stack">
      <div className="row between">
        <PageHeading title="Rides" />
        <AppLink to="/new" className="btn">
          <Icon name="plus" />
          New ride
        </AppLink>
      </div>
      <Flash />
      {data.rides.length ? (
        <>
          <div className="total-band">
            <p className="muted small">Total share mo sa lahat ng rides</p>
            <p className="sum num">{peso(data.myTotalCentavos)}</p>
            <p className="note muted small">Hindi ito balance. Hatian does not track bayad.</p>
          </div>
          <ul className="rides">
            {data.rides.map((ride) => (
              <li key={ride.id}>
                <AppLink to={`/ride/${ride.id}`}>
                  <span className="title">{ride.name}</span>
                  <span className="mine">
                    <span className="muted small">Share mo</span>
                    <b className="num">{peso(ride.myShareCentavos)}</b>
                  </span>
                  <span className="small muted">
                    {formatDate(ride.date)}
                    <br />
                    <StatusLabel status={ride.status} /> · Ride total <span className="num">{peso(ride.totalCentavos)}</span>
                  </span>
                </AppLink>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="section">
          <h2>Wala ka pang rides</h2>
          <p>Kung may sinamahan kang ride, magpa-add sa payer o creator. Puwede ka ring gumawa ng ride, piliin ang mga sumama, at i-add ang gastos. Si Hatian ang magko-compute ng shares.</p>
          <div>
            <AppLink to="/new" className="btn primary">
              Gumawa ng ride
            </AppLink>
          </div>
        </div>
      )}
    </div>
  );
}
