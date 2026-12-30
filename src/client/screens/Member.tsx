/** One member's items, including the ones they are not part of. */
import { Page, RideDock } from '../components/chrome';
import { NotFound, PageHeading } from '../components/ui';
import { useUser } from '../context';
import { CATEGORIES } from '../messages';
import { peso } from '../money';
import { expenseTitle, fullName, Handle, LeadAmount, memberById, type RideProps } from './ride-common';

export function MemberScreen({ data, userId }: RideProps & { userId: number }) {
  const me = useUser();
  const { ride, members, expenses } = data;
  const member = memberById(members, userId);
  if (!member) return <NotFound />;
  const total = expenses.reduce((sum, expense) => sum + expense.amountCentavos, 0);
  const share = member.totalCentavos;
  const payer = memberById(members, ride.payerId);

  return (
    <Page back={{ to: `/ride/${ride.id}/shares`, label: ride.name }} dock={<RideDock ride={ride} />}>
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
            <div className="lead get">
              <dt>Payer. Makukuha pabalik</dt>
              <LeadAmount centavos={total - share} />
            </div>
            <div>
              <dt>Share sa ride na ito</dt>
              <dd>{peso(share)}</dd>
            </div>
          </>
        ) : (
          <div className="lead">
            <dt>
              Owes <b>{payer && fullName(payer)}</b>
            </dt>
            <LeadAmount centavos={share} />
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
                <tr key={expense.id} className={own ? undefined : 'out'}>
                  <th scope="row">
                    <b>{expenseTitle(expense)}</b>
                    <br />
                    <span className="small muted">
                      {CATEGORIES[expense.category]}, <span className="num">{peso(expense.amountCentavos)}</span> hati sa {count}
                    </span>
                  </th>
                  <td className="num">{own ? peso(own.shareCentavos) : <span className="muted">Hindi kasama</span>}</td>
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
        <p>Wala pang expenses sa ride na ito.</p>
      )}
    </Page>
  );
}
