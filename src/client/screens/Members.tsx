import { type FormEvent, useState } from 'react';
import { api, ApiError, type Member, type Person } from '../api';
import { BackLink, ErrorText, Flash, LoadError, Loading, PageHeading, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { isRefusal, useDraft, useSave, useUsers } from '../hooks';
import { MSG, saveMessage } from '../messages';
import { focusHeading } from '../router';
import { Blocked, fullName, Handle, type RideProps } from './ride-common';

const MAX_MEMBERS = 50;

export function MembersScreen(props: RideProps) {
  const { ride, can } = props.data;
  if (!can.manage || ride.status === 'closed') {
    return <Blocked {...props} heading="Members" reason="Only the payer or the creator can change members." />;
  }
  return <MembersEditor {...props} />;
}

function MembersEditor(props: RideProps) {
  const users = useUsers();
  if (users.error) return <LoadError heading="Ride" what="this ride" onRetry={users.retry} />;
  if (!users.data) return <Loading heading="Ride" />;
  return <MembersList {...props} users={users.data} />;
}

function MembersList({ data, reload, refuse, start, users }: RideProps & { users: Person[] }) {
  const { setFlash, announce, confirm } = useApp();
  const { ride, members, expenses } = data;
  const draft = useDraft<{ chosen: number[] }>();
  const [chosen, setChosen] = useState(() => new Set(draft?.chosen));
  const [rowError, setRowError] = useState<{ id: number; text: string } | null>(null);
  const [addError, setAddError] = useState('');
  const { busy, run } = useSave();

  const others = users.filter((user) => !members.some((member) => member.userId === user.id));
  const adding = others.filter((user) => chosen.has(user.id));

  /**
   * The list is read again first and the change applied to that, so someone added from another
   * phone since this screen loaded is not silently removed.
   */
  const putMembers = async (change: (ids: number[]) => number[]) => {
    const fresh = await api.ride(ride.id);
    return api.setMembers(ride.id, change(fresh.members.map((member) => member.userId)));
  };

  const saved = async (message: string, spoken: string) => {
    await reload();
    setFlash(message);
    announce(spoken);
    focusHeading();
  };

  const remove = async (member: Member) => {
    const id = member.userId;
    setRowError(null);
    if (expenses.some((expense) => expense.createdBy === id || expense.shares.some((share) => share.userId === id))) {
      setRowError({ id, text: MSG.remove });
      // Those expenses may have been deleted since this screen loaded.
      void reload({ keepIfOffline: true });
      return;
    }
    const yes = await confirm({
      title: `Remove ${fullName(member)}?`,
      body: `They will no longer see ${ride.name}.`,
      ok: 'Remove member',
    });
    if (!yes) return;
    start();
    void run({
      key: String(id),
      rideId: ride.id,
      action: () => putMembers((ids) => ids.filter((other) => other !== id)),
      done: () => saved(`${fullName(member)} removed.`, 'Member removed.'),
      fail: (error) => {
        if (isRefusal(error)) return refuse(error);
        setRowError({ id, text: saveMessage(error) });
        if (error instanceof ApiError && error.status === 409) void reload({ keepIfOffline: true });
      },
      lines: [`Remove ${fullName(member)}`],
    });
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    setAddError('');
    if (!adding.length) return setAddError(MSG.members);
    const ids = adding.map((user) => user.id);
    start();
    void run({
      key: 'add',
      rideId: ride.id,
      action: () => putMembers((current) => [...new Set([...current, ...ids])]),
      done: async () => {
        setChosen(new Set());
        await saved('Members added.', 'Members added.');
      },
      fail: (error) => {
        if (isRefusal(error)) return refuse(error);
        const fields = error instanceof ApiError ? error.fields : {};
        setAddError(fields.memberIds ?? saveMessage(error));
      },
      lines: [`Add ${adding.map(fullName).join(', ')}`],
      draft: { chosen: ids },
    });
  };

  return (
    <div className="stack">
      <BackLink to={`/ride/${ride.id}`}>{ride.name}</BackLink>
      <PageHeading title="Members" />
      <Flash />
      <div className="tight">
        <p className="muted small">
          {members.length} of {MAX_MEMBERS}, in join order. Leftover centavos follow this order.
        </p>
        <ul className="people">
          {members.map((member) => {
            const creator = member.userId === ride.createdBy;
            const payer = member.userId === ride.payerId;
            return (
              <li key={member.userId}>
                <span className="who">
                  {member.displayName}
                  <br />
                  <Handle username={member.username} />
                </span>
                {creator && <span className="tag">Creator</span>}
                {payer && <span className="tag">Payer</span>}
                {!creator && !payer && (
                  <SaveButton type="button" className="btn danger" busy={busy === String(member.userId)} onClick={() => void remove(member)}>
                    Remove<span className="sr"> {fullName(member)}</span>
                  </SaveButton>
                )}
                <ErrorText>{rowError?.id === member.userId ? rowError.text : ''}</ErrorText>
              </li>
            );
          })}
        </ul>
      </div>
      <section className="section">
        <h2>Add members</h2>
        <p className="small muted">
          Expenses already saved stay as they are. New members join later expenses, or you can edit an expense to add them.
        </p>
        {others.length ? (
          <form className="tight" onSubmit={add}>
            <ul className="checks">
              {others.map((user) => (
                <li key={user.id}>
                  <label>
                    <input
                      type="checkbox"
                      name="add"
                      value={user.id}
                      checked={chosen.has(user.id)}
                      onChange={(event) => {
                        const on = event.target.checked;
                        setChosen((old) => {
                          const next = new Set(old);
                          if (on) next.add(user.id);
                          else next.delete(user.id);
                          return next;
                        });
                      }}
                    />
                    <span className="who">
                      {user.displayName}
                      <br />
                      <span className="muted small">@{user.username}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <ErrorText>{addError}</ErrorText>
            <div>
              <SaveButton busy={busy === 'add'} className="btn primary">
                Add to ride
              </SaveButton>
            </div>
          </form>
        ) : (
          <p>Everyone in the group is already in this ride.</p>
        )}
      </section>
    </div>
  );
}
