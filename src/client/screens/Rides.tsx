import { api } from '../api';
import { Icon } from '../components/Icon';
import { AppLink, Flash, LoadError, Loading, PageHeading, StatusLabel } from '../components/ui';
import { useResource } from '../hooks';
import { formatDate, peso } from '../money';

export function Rides() {
  const { data, error, retry } = useResource('rides', api.rides);
  if (error) return <LoadError heading="Rides" what="your rides" onRetry={retry} back={false} />;
  if (!data) return <Loading heading="Rides" />;

  return (
    <div className="stack">
      <div className="row between">
        <PageHeading title="Rides" />
        <AppLink to="/new" className="btn primary">
          <Icon name="plus" />
          New ride
        </AppLink>
      </div>
      <Flash />
      {data.rides.length ? (
        <>
          <div className="total-band">
            <p className="muted small">Your share of all rides, all time</p>
            <p className="big">{peso(data.myTotalCentavos)}</p>
          </div>
          <ul className="rides">
            {data.rides.map((ride) => (
              <li key={ride.id}>
                <AppLink to={`/ride/${ride.id}`}>
                  <span className="title">{ride.name}</span>
                  <span className="mine">
                    <span className="muted small">Your share</span>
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
          <h2>No rides yet</h2>
          <p>Create a ride, pick who joined, then add what was spent. Each member's share is worked out for you.</p>
          <div>
            <AppLink to="/new" className="btn">
              Create the first ride
            </AppLink>
          </div>
        </div>
      )}
    </div>
  );
}
