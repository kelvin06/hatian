/** A ride: its figures, then the Expenses and Shares tabs. */
import { type KeyboardEvent, useState } from 'react';
import { api, type Expense } from '../api';
import { Icon } from '../components/Icon';
import { AppLink, BackLink, ErrorText, Flash, PageHeading, SaveButton, StatusLabel } from '../components/ui';
import { useApp, useUser } from '../context';
import { isRefusal, useSave } from '../hooks';
import { CATEGORIES, saveMessage } from '../messages';
import { formatDate, peso } from '../money';
import { focusHeading, navigate } from '../router';
import { ClosedNotice, expenseTitle, fullName, Handle, memberById, namesOf, type RideProps } from './ride-common';

const TABS = [
  { id: 'expenses', label: 'Expenses' },
  { id: 'shares', label: 'Shares' },
] as const;

export type Tab = (typeof TABS)[number]['id'];

const totalOf = (expenses: Expense[]) => expenses.reduce((sum, expense) => sum + expense.amountCentavos, 0);

export function RideDetailScreen({ tab, ...props }: RideProps & { tab: Tab }) {
  const me = useUser();
  const { ride, members, expenses, can } = props.data;
  const open = ride.status === 'open';
  const total = totalOf(expenses);
  const mine = memberById(members, me.id)?.totalCentavos ?? 0;
  const payer = memberById(members, ride.payerId);
  const iPay = ride.payerId === me.id;

  const pick = (next: Tab) =>
    navigate(`/ride/${ride.id}${next === 'shares' ? '/shares' : ''}`, { replace: true, keepFocus: true });

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const moves: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: TABS.length - 1 };
    const to = moves[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length]!;
    document.getElementById(`tab-${next.id}`)?.focus();
    pick(next.id);
  };

  return (
    <div className="stack">
      <BackLink to="/rides">Rides</BackLink>
      <div className="head">
        <PageHeading title={ride.name} />
        <p className="muted">
          {formatDate(ride.date)} · <StatusLabel status={ride.status} />
        </p>
        {iPay && (
          <p>
            Payer: <b>{payer?.displayName}</b> {payer && <Handle username={payer.username} />} (you)
          </p>
        )}
      </div>
      <Flash />
      <div className="tight">
        <dl className="figures">
          {iPay ? (
            <>
              <div className="lead">
                <dt>Makukuha mo pabalik</dt>
                <dd>{peso(total - mine)}</dd>
              </div>
              <div>
                <dt>Share mo</dt>
                <dd>{peso(mine)}</dd>
              </div>
            </>
          ) : (
            <div className="lead">
              <dt>
                You owe <b>{payer && fullName(payer)}</b>
              </dt>
              <dd>{peso(mine)}</dd>
            </div>
          )}
          <div>
            <dt>Ride total</dt>
            <dd>{peso(total)}</dd>
          </div>
        </dl>
        <div>
          <AppLink to={`/ride/${ride.id}/member/${me.id}`} className="btn items">
            Tingnan ang breakdown mo
          </AppLink>
        </div>
      </div>
      <ClosedNotice {...props} />
      {can.manage && open && (
        <div className="row">
          <AppLink to={`/ride/${ride.id}/members`} className="btn">
            Members ({members.length})
          </AppLink>
          <AppLink to={`/ride/${ride.id}/settings`} className="btn">
            Ride settings
          </AppLink>
        </div>
      )}
      <div>
        <div className="tabs" role="tablist" aria-label="Ride details">
          {TABS.map(({ id, label }, index) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-controls={`panel-${id}`}
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => pick(id)}
              onKeyDown={(event) => onTabKey(event, index)}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="panel-expenses"
          aria-labelledby="tab-expenses"
          tabIndex={expenses.some((expense) => expense.canEdit) ? undefined : 0}
          hidden={tab !== 'expenses'}
        >
          <ExpensesPanel {...props} />
        </div>
        <div
          role="tabpanel"
          id="panel-shares"
          aria-labelledby="tab-shares"
          className="panel-shares"
          tabIndex={expenses.length ? undefined : 0}
          hidden={tab !== 'shares'}
        >
          <SharesPanel {...props} />
        </div>
      </div>
      {open && (
        <div className="actionbar">
          <AppLink to={`/ride/${ride.id}/add`} className="btn primary wide">
            <Icon name="plus" />
            Add expense
          </AppLink>
        </div>
      )}
    </div>
  );
}

function ExpensesPanel({ data, reload, refuse, start }: RideProps) {
  const { setFlash, announce, confirm } = useApp();
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  const { busy, run } = useSave();
  const { ride, members, expenses } = data;

  if (!expenses.length) {
    return (
      <div className="section">
        <h2>Wala pang expenses</h2>
        <p>
          {ride.status === 'open'
            ? 'Mag-add ng una: transient, pagkain, gas o drinks.'
            : 'Na-close ang ride na ito nang walang expenses.'}
        </p>
      </div>
    );
  }

  const remove = async (expense: Expense) => {
    const title = expenseTitle(expense);
    const yes = await confirm({
      title: `Delete ${title}?`,
      body: `Aalisin ang ${peso(expense.amountCentavos)} sa ${ride.name} at sa share ng lahat. Hindi na ito maa-undo.`,
      ok: 'Delete expense',
    });
    if (!yes) return;
    setError(null);
    start();
    const gone = async (message: string) => {
      await reload();
      setFlash(message);
      announce(message);
      focusHeading();
    };
    void run({
      key: String(expense.id),
      rideId: ride.id,
      action: () => api.deleteExpense(expense.id),
      done: () => gone('Na-delete na ang expense.'),
      fail: (caught) => {
        // Someone else got there first: the wish is met, so say that and show the current list.
        if (isRefusal(caught) && (caught as { status: number }).status === 404) void gone('Na-delete na pala ang expense na iyon.');
        else if (isRefusal(caught)) refuse(caught);
        else setError({ id: expense.id, text: saveMessage(caught) });
      },
      lines: [`Delete ${title}, ${peso(expense.amountCentavos)}`],
    });
  };

  return (
    <>
      <h2 className="sr">Expenses</h2>
      <ul className="expenses">
        {expenses.map((expense) => {
          const title = expenseTitle(expense);
          const included = expense.shares.map((share) => share.userId);
          const who = included.length === members.length ? `all ${included.length}` : namesOf(members, included);
          const author = memberById(members, expense.createdBy);
          return (
            <li key={expense.id}>
              <span className="cat">
                <Icon name={expense.category} />
              </span>
              <h3>{title}</h3>
              <span className="amt num">{peso(expense.amountCentavos)}</span>
              <p className="meta">
                {CATEGORIES[expense.category]}. Added by {expense.createdByName}
                {author && ` (@${author.username})`}.
                <br />
                Shared by {who}.
              </p>
              {expense.canEdit && (
                <div className="acts">
                  <AppLink to={`/ride/${ride.id}/edit/${expense.id}`} className="btn plain">
                    <Icon name="edit" />
                    Edit<span className="sr"> {title}</span>
                  </AppLink>
                  <SaveButton type="button" className="btn plain danger" busy={busy === String(expense.id)} onClick={() => void remove(expense)}>
                    <Icon name="trash" />
                    Delete<span className="sr"> {title}</span>
                  </SaveButton>
                  <ErrorText>{error?.id === expense.id ? error.text : ''}</ErrorText>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function SharesPanel({ data }: RideProps) {
  const me = useUser();
  const { ride, members, expenses } = data;
  if (!expenses.length) {
    return (
      <div className="section">
        <h2>Wala pang shares</h2>
        <p>Lalabas ang shares kapag may na-add nang expense.</p>
      </div>
    );
  }
  const total = totalOf(expenses);
  const payer = memberById(members, ride.payerId);
  // Your own row is marked with words as well as colour.
  const mark = (userId: number) => (userId === me.id ? 'me' : undefined);
  const you = (userId: number) => (userId === me.id ? ' (you)' : '');

  return (
    <div className="stack">
      <table>
        <caption className="sr">Each member's share of {ride.name}</caption>
        <thead>
          <tr>
            <th scope="col">Member</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
        <tbody>
          {members.map((member) => (
            <tr key={member.userId} className={mark(member.userId)}>
              <th scope="row">
                <AppLink to={`/ride/${ride.id}/member/${member.userId}`} className="link">
                  {member.displayName}
                </AppLink>{' '}
                <Handle username={member.username} />
                {you(member.userId)}
                <br />
                <span className="small muted">
                  {member.userId === ride.payerId ? (
                    <>
                      Payer. Makukuha pabalik <span className="num">{peso(total - member.totalCentavos)}</span>
                    </>
                  ) : (
                    `Owes ${payer && fullName(payer)}`
                  )}
                </span>
              </th>
              <td className="num share-cell">
                <b>{peso(member.totalCentavos)}</b>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Ride total</th>
            <td className="num">{peso(total)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="small muted">Bayaran ang payer outside the app. Hatian does not record payments.</p>
      <div className="section">
        <h2>Kada expense</h2>
        <div className="xlist">
          {expenses.map((expense, index) => (
            <details className="xp" key={expense.id} open={index === 0}>
              <summary>
                <Icon name="back" />
                <span className="what">{expenseTitle(expense)}</span>
                <span className="num">{peso(expense.amountCentavos)}</span>
              </summary>
              <table>
                <caption className="sr">
                  {expenseTitle(expense)}, {peso(expense.amountCentavos)}
                </caption>
                <thead className="sr">
                  <tr>
                    <th scope="col">Member</th>
                    <th scope="col">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => {
                    const share = expense.shares.find((entry) => entry.userId === member.userId);
                    return (
                      <tr key={member.userId} className={mark(member.userId)}>
                        <th scope="row">
                          {member.displayName} <Handle username={member.username} />
                          {you(member.userId)}
                        </th>
                        <td className="num">{share ? peso(share.shareCentavos) : <span className="muted">Hindi kasama</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}
