/** One member's items, including the ones they are not part of. */
import { BackLink, NotFound, PageHeading } from '../components/ui';
import { useUser } from '../context';
import { CATEGORIES } from '../messages';
import { peso } from '../money';
import { expenseTitle, fullName, Handle, memberById, type RideProps } from './ride-common';

export function MemberScreen({ data, userId }: RideProps & { userId: number }) {
  const me = useUser();
  const { ride, members, expenses } = data;
  const member = memberById(members, userId);
  if (!member) return <NotFound />;
  const total = expenses.reduce((sum, expense) => sum + expense.amountCentavos, 0);
  const share = member.totalCentavos;
  const payer = memberById(members, ride.payerId);

  return (
    <div className="stack">
      <BackLink to={`/ride/${ride.id}/shares`}>{ride.name}</BackLink>
      <div className="head">
        <PageHeading title={`${fullName(member)}: items`}>
          {member.displayName}
          {userId === me.id ? ' (you)' : ''}
        </PageHeading>
        <p>
          <Handle username={member.username} />
        </p>
      </div>
      <dl className="figures">
        {userId === ride.payerId ? (
          <>
            <div className="lead">
              <dt>Payer. Gets back</dt>
              <dd>{peso(total - share)}</dd>
            </div>
            <div>
              <dt>Share of this ride</dt>
              <dd>{peso(share)}</dd>
            </div>
          </>
        ) : (
          <div className="lead">
            <dt>Owes {payer && fullName(payer)}</dt>
            <dd>{peso(share)}</dd>
          </div>
        )}
      </dl>
      {expenses.length ? (
        <table>
          <caption className="sr">Item by item</caption>
          <thead>
            <tr>
              <th scope="col">Expense</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((expense) => {
              const count = expense.shares.length;
              const own = expense.shares.find((entry) => entry.userId === userId);
              return (
                <tr key={expense.id}>
                  <th scope="row">
                    <b>{expenseTitle(expense)}</b>
                    <br />
                    <span className="small muted">
                      {CATEGORIES[expense.category]}, <span className="num">{peso(expense.amountCentavos)}</span> split {count}{' '}
                      {count === 1 ? 'way' : 'ways'}
                    </span>
                  </th>
                  <td className="num">{own ? peso(own.shareCentavos) : <span className="muted">Not included</span>}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total share</th>
              <td className="num">{peso(share)}</td>
            </tr>
          </tfoot>
        </table>
      ) : (
        <p>No expenses in this ride yet.</p>
      )}
    </div>
  );
}
