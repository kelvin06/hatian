# How costs are split

Hatian works out each person's share of a ride, so you can see what you owe the payer. It only
records and divides costs. It does not handle money and does not track who has paid.

## The rule

- One person, the **payer**, covers the costs of the ride.
- Each expense is divided **equally** among the people ticked for that expense.
- Someone who is not ticked pays nothing for that expense.
- Your share of the ride is the sum of your shares of all its expenses.
- If you are not the payer, your share is what you owe the payer.
- The payer's "makukuha pabalik" is the ride total minus the payer's own share.

## Worked example

Four riders join a ride: Ana, Ben, Carlo and Dina (made-up names). Ana created the ride and is the
payer. Dina does not drink, so she is not ticked for the liquor.

| Expense | Amount | Ana | Ben | Carlo | Dina |
|---|---|---|---|---|---|
| Transient | ₱4,000.00 | ₱1,000.00 | ₱1,000.00 | ₱1,000.00 | ₱1,000.00 |
| Food | ₱1,500.00 | ₱375.00 | ₱375.00 | ₱375.00 | ₱375.00 |
| Liquor | ₱1,000.00 | ₱333.34 | ₱333.33 | ₱333.33 | Hindi kasama |
| **Total** | **₱6,500.00** | **₱1,708.34** | **₱1,708.33** | **₱1,708.33** | **₱1,375.00** |

Result:

- Ben owes Ana ₱1,708.33.
- Carlo owes Ana ₱1,708.33.
- Dina owes Ana ₱1,375.00.
- Ana gets back ₱4,791.66.

## Leftover centavos

Some amounts cannot be divided exactly. ₱1,000.00 split three ways is ₱333.33 each, with one
centavo left over. Hatian gives leftover centavos out **one each** to the ticked members who come
first in the ride's member order. That is why Ana pays ₱333.34 above. The shares of an expense
always add up to its exact amount.

The member order is:

1. The person who created the ride.
2. The payer chosen when the ride was created, if that is someone else.
3. Everyone else picked at that time, in the order the list shows them.
4. Members added later, after all of the above.

Changing the payer later does not change this order. Someone who is removed and added again goes to
the end. The **Shares** tab lists members in this order, and the expense form tells you who gets
the leftover centavos before you save.

A tiny example: ₱0.02 split among three people gives ₱0.01, ₱0.01 and ₱0.00.

## When things change

| Change | Effect on shares |
|---|---|
| A member is added to the ride | Expenses already saved stay as they are. The new member is ticked by default on expenses added afterwards. To include them in an old expense, edit that expense. |
| A member is removed from the ride | Only possible if they have no share in any expense and added none, so nobody's share changes. |
| An expense's amount or ticked members are edited | That expense is divided again. |
| Only an expense's category or description is edited | Shares stay the same. |
| An expense is deleted | It is removed from everyone's share. This cannot be undone. |
| The payer is changed | Shares stay the same. They are now owed to the new payer. |
| The ride is closed | Nothing can be changed until it is reopened. |

## No payment tracking

Hatian has no "paid" or "unpaid" mark, no partial payments and no deposits. Closing a ride does not
mean that anyone has paid. Settle up with the payer outside the app.

See also the [member guide](member-guide.md).
