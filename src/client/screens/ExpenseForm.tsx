/** Add or edit one expense, with each person's share worked out while typing. */
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { splitAmount } from '../../worker/split';
import { api, ApiError, type Category, type Expense, type ExpenseInput } from '../api';
import { Page } from '../components/chrome';
import { Icon } from '../components/Icon';
import { ErrorText, focusField, NotFound, PageHeading, SaveButton } from '../components/ui';
import { useApp } from '../context';
import { isRefusal, newClientId, sameIds, useDraft, useSave } from '../hooks';
import { CATEGORIES, MSG, saveMessage } from '../messages';
import { parseAmount, peso } from '../money';
import { navigate } from '../router';
import { Blocked, Handle, memberById, namesOf, type RideProps } from './ride-common';

export function ExpenseScreen({ expenseId, ...props }: RideProps & { expenseId: number | null }) {
  const { ride, expenses } = props.data;
  const expense = expenseId === null ? undefined : expenses.find((entry) => entry.id === expenseId);
  if (expenseId !== null && !expense) return <NotFound />;
  const heading = expense ? 'Edit expense' : 'Add expense';
  if (ride.status === 'closed') return <Blocked {...props} heading={heading} reason="" />;
  if (expense && !expense.canEdit) {
    return <Blocked {...props} heading={heading} reason="Ang mga in-add mo lang ang puwede mong baguhin. Ang payer, puwedeng baguhin lahat." />;
  }
  return <ExpenseForm {...props} expense={expense} />;
}

interface Values {
  amount: string;
  category: Category;
  description: string;
  ticked: number[];
}

interface ExpenseDraft extends Values {
  /** Kept with the input, so sending it again cannot create a second expense. */
  clientId: string;
  baseline: Values;
  uncertain: boolean;
}

const matches = (saved: Expense, sent: ExpenseInput) =>
  saved.category === sent.category &&
  saved.description === sent.description &&
  saved.amountCentavos === sent.amountCentavos &&
  sameIds(saved.shares.map((share) => share.userId), sent.memberIds);

/** Only what the person changed, so an untouched field never overwrites someone else's edit. */
function changesFrom(before: Values, sent: ExpenseInput): Partial<ExpenseInput> {
  return {
    ...(sent.category !== before.category && { category: sent.category }),
    ...(sent.description !== before.description.trim() && { description: sent.description }),
    ...(sent.amountCentavos !== parseAmount(before.amount) && { amountCentavos: sent.amountCentavos }),
    ...(!sameIds(sent.memberIds, before.ticked) && { memberIds: sent.memberIds }),
  };
}

function ExpenseForm({ data, reload, refuse, start, expense }: RideProps & { expense?: Expense }) {
  const { setFlash, announce } = useApp();
  const { ride, members } = data;
  const draft = useDraft<ExpenseDraft>();

  const [baseline] = useState<Values>(
    () =>
      draft?.baseline ?? {
        amount: expense ? peso(expense.amountCentavos).slice(1) : '',
        category: expense?.category ?? 'other',
        description: expense?.description ?? '',
        ticked: expense ? expense.shares.map((share) => share.userId) : members.map((member) => member.userId),
      },
  );
  const [amount, setAmount] = useState(draft?.amount ?? baseline.amount);
  const [category, setCategory] = useState<Category>(draft?.category ?? baseline.category);
  const [description, setDescription] = useState(draft?.description ?? baseline.description);
  const [ticked, setTicked] = useState(() => new Set(draft?.ticked ?? baseline.ticked));
  const [clientId] = useState(() => draft?.clientId ?? newClientId());
  /** True once a save went unanswered: the server may or may not hold what was sent. */
  const uncertain = useRef(draft?.uncertain ?? false);
  const [errors, setErrors] = useState<{ amount?: string; description?: string; members?: string; form?: string }>({});
  const { busy, run } = useSave();

  const centavos = parseAmount(amount);
  // Join order, the same order and the same function the server splits with.
  const picked = members.filter((member) => ticked.has(member.userId)).map((member) => member.userId);
  const shares = new Map(
    centavos && picked.length ? splitAmount(centavos, picked).map((share) => [share.userId, share.shareCentavos]) : [],
  );

  let summary = '';
  if (picked.length && !centavos) summary = `Shared by ${picked.length}. Ilagay ang amount para makita ang share ng bawat isa.`;
  if (picked.length && centavos) {
    const rest = centavos % picked.length;
    summary = picked.length === 1 ? `${peso(centavos)}, sa 1 member lang.` : `${peso(centavos)}, hati sa ${picked.length}.`;
    if (rest) {
      const names = namesOf(members, picked.slice(0, rest));
      summary += rest === 1 ? ` May sobrang 1 centavo, mapupunta kay ${names}.` : ` May ${rest} sobrang centavos, tig-isa sina ${names}.`;
    }
  }

  // Read the summary out once typing pauses, not on every key.
  const [spoken, setSpoken] = useState('');
  const first = useRef(summary);
  useEffect(() => {
    if (summary === first.current) return;
    first.current = '';
    const timer = setTimeout(() => setSpoken(summary), 800);
    return () => clearTimeout(timer);
  }, [summary]);

  const tick = (id: number, on: boolean) => {
    setErrors((old) => ({ ...old, members: '' }));
    setTicked((old) => {
      const next = new Set(old);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setErrors({ amount: centavos ? '' : MSG.amount });
    if (!centavos) return focusField('amt');
    if (!picked.length) return focusField(`share-${members[0]!.userId}`);
    const input: ExpenseInput = { category, description: description.trim(), amountCentavos: centavos, memberIds: picked };
    const title = input.description || CATEGORIES[category];
    start();
    // What the server may already hold from a save that got no answer.
    let savedId = uncertain.current ? expense?.id : undefined;
    void run({
      rideId: ride.id,
      savedExpenseId: () => savedId,
      action: async () => {
        if (expense) return api.updateExpense(expense.id, uncertain.current ? input : changesFrom(baseline, input));
        const saved = await api.addExpense(ride.id, clientId, input);
        // A repeated clientId answers with the first save; bring it up to what is on screen.
        if (matches(saved, input)) return saved;
        savedId = saved.id;
        return api.updateExpense(saved.id, input);
      },
      done: () => {
        const message = expense ? 'Na-save ang changes.' : 'Na-add na ang expense.';
        navigate(`/ride/${ride.id}`);
        setFlash(message, `/ride/${ride.id}`);
        announce(message);
      },
      fail: (error) => {
        if (isRefusal(error)) return refuse(error);
        const status = error instanceof ApiError ? error.status : 0;
        if (status === 0 || status >= 500) uncertain.current = true;
        const fields = error instanceof ApiError ? error.fields : {};
        if (fields.amountCentavos || fields.description || fields.memberIds) {
          setErrors({ amount: fields.amountCentavos, description: fields.description, members: fields.memberIds });
          // The member list on screen may be out of date.
          if (fields.memberIds) void reload({ keepIfOffline: true });
        } else {
          setErrors({ form: fields.category ?? saveMessage(error) });
        }
      },
      lines: [`${title}: ${peso(centavos)}`, `Shared by ${namesOf(members, picked)}`],
      // Read after a failure too: an unanswered save followed by an ended session stays uncertain.
      draft: {
        amount,
        category,
        description,
        ticked: [...ticked],
        clientId,
        baseline,
        uncertain: uncertain.current,
      } satisfies ExpenseDraft,
    });
  };

  const membersError = picked.length ? errors.members : MSG.members;

  return (
    <Page back={{ to: `/ride/${ride.id}`, label: ride.name }} fill>
      <PageHeading title={expense ? 'Edit expense' : 'Add expense'} />
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="amt">Amount</label>
          <div className={errors.amount ? 'amount-wrap bad' : 'amount-wrap'}>
            <span aria-hidden="true">₱</span>
            <input
              type="text"
              id="amt"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              maxLength={14}
              aria-describedby="amt-err"
              aria-invalid={errors.amount ? true : undefined}
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setErrors((old) => ({ ...old, amount: '' }));
              }}
            />
          </div>
          <ErrorText id="amt-err">{errors.amount}</ErrorText>
        </div>
        <fieldset>
          <legend>Category</legend>
          <div className="seg">
            {(Object.keys(CATEGORIES) as Category[]).map((id) => (
              <label key={id}>
                <input type="radio" name="cat" value={id} checked={category === id} onChange={() => setCategory(id)} />
                <Icon name={id} />
                {CATEGORIES[id]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <label htmlFor="desc">
            Description <span className="hint">(optional)</span>
          </label>
          <input
            type="text"
            id="desc"
            maxLength={80}
            autoComplete="off"
            aria-describedby="desc-count desc-err"
            aria-invalid={errors.description ? true : undefined}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <span className="hint" id="desc-count">
            {description.length} of 80 characters
          </span>
          <ErrorText id="desc-err">{errors.description}</ErrorText>
        </div>
        <fieldset aria-describedby="members-err">
          <legend>Sino ang kasama sa hati?</legend>
          <div className="chips">
            {members.map((member) => {
              const included = ticked.has(member.userId);
              const share = shares.get(member.userId);
              return (
                <label className="chip" key={member.userId}>
                  <input
                    type="checkbox"
                    id={`share-${member.userId}`}
                    name="m"
                    value={member.userId}
                    checked={included}
                    onChange={(event) => tick(member.userId, event.target.checked)}
                  />
                  <span className="who">
                    {member.displayName}
                    <br />
                    <Handle username={member.username} />
                  </span>
                  <span className={included ? 'share num' : 'share num out'}>
                    {!included ? 'Hindi kasama' : share === undefined ? '–' : peso(share)}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <ErrorText id="members-err">{membersError}</ErrorText>
        <p>{summary}</p>
        <span className="sr" aria-live="polite">
          {spoken}
        </span>
        <div className="actionbar">
          <ErrorText>{errors.form}</ErrorText>
          <SaveButton busy={busy !== null} className="btn primary wide">
            {expense ? 'Save changes' : 'Save expense'}
          </SaveButton>
        </div>
      </form>
    </Page>
  );
}
