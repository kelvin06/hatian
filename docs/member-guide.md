# Hatian member guide

Hatian keeps the expenses of your group's rides and shows each person's share. It does not handle
payments. For the arithmetic, see [how costs are split](how-costs-are-split.md).

## Join by invite link

You need an invite link from the admin. A link works once and expires after 7 days.

1. Open the link. You see **Join Hatian**.
2. Enter a **Username**: 3 to 30 letters, numbers, `_` or `.` (no spaces). Upper and lower case
   count as the same name.
3. Enter a **Display name**: the name others see, up to 40 characters.
4. Enter a **Password**: 8 to 128 characters. Tick **Show password** to check what you typed.
5. Choose **Create account**. You are now logged in.

To keep Hatian on your phone's home screen, see [Install on your phone](#install-on-your-phone).

If you see "Hindi na valid ang link na ito. Humingi ng bago sa admin.", ask the admin for a new
link.

## Log in and log out

On **Log in**, enter your username and password and choose **Log in**. To leave, choose **Account**
on the bottom bar, then **Log out**. You stay logged in for up to 30 days.

### Wrong password and lockout

A wrong username or password shows "Mali ang username o password." After 5 wrong tries in a row, that
username is locked for 15 minutes, even for the right password. Further tries show "Masyadong
maraming tries. Try ulit after 15 minutes."

### Forgot your password

Ask the admin for a reset link. Then:

1. Open the link. You see **Reset password** and your username.
2. Enter a **New password** (8 to 128 characters) and choose **Save new password**.
3. Log in with the new password.

A reset link works once and expires after 7 days. If the admin makes a newer one, the older one
stops working. Resetting logs you out everywhere and ends a lockout.

There is no screen for changing your password, username or display name yourself. A password
changes through a reset link. Usernames and display names cannot be changed.

## Getting around

The bar at the bottom of the screen has three buttons:

- **Rides**: your list of rides.
- **New ride**: create a ride.
- **Account**: your name and @username, **Install app** (not shown in the installed app),
  **Log out** and, for the admin, **Invites and resets**.

Inside an open ride, **Add expense** takes the place of this bar, and the screens for adding or
editing an expense show only their save button there. To go back, use the button at the
top of the screen. It is named after the screen it goes to, for example **Rides** or the ride's
name. On a very short screen, for example with very large text, the bars scroll with the page, so scroll to reach
them.

## Rides

The **Rides** screen lists the rides you are a member of, newest ride date first. You do not see
rides you are not in.

At the top is **Total share mo sa lahat ng rides**, with the note "Hindi ito balance. Hatian does
not track bayad."

Each ride shows its name, date, whether it is **Open** or **Closed**, and the **Ride total**, then:

- If someone else is the payer: **Share mo** (your share) and **Payer:** with that person's name and
  @username.
- If you are the payer: **Ikaw ang payer.** and **Share ng iba** (the ride total minus your own
  share). Your own **Share mo** is shown beside the ride total.

None of these amounts says whether anyone has paid.

### Create a ride

Anyone who is logged in can do this.

1. Choose **New ride** on the bottom bar.
2. Enter a **Ride name** (up to 60 characters) and a **Date**.
3. Choose the **Payer**, the person who covers the costs. It starts as you. After the ride is
   created, only the payer can hand this to someone else.
4. Under **Sino ang sumama?**, tick the people who are on the ride. You and the payer are always
   included. A ride can have up to 50 members.
5. Choose **Create ride**.

### Who can do what

"Creator" is the person who created the ride. "Payer" is the person covering the costs. They can be
the same person.

| Action (on an open ride) | Any member | Creator | Payer |
|---|---|---|---|
| See the ride, expenses and everyone's shares | Yes | Yes | Yes |
| Add an expense | Yes | Yes | Yes |
| Edit or delete an expense you added | Yes | Yes | Yes |
| Edit or delete someone else's expense | No | No | Yes |
| Add or remove members | No | Yes | Yes |
| Change the ride name or date | No | Yes | Yes |
| Change the payer | No | No | Yes |
| Close or reopen the ride | No | Yes | Yes |
| Delete a ride that has no expenses | No | Yes | Yes |

On a closed ride, members can only look. The creator or payer can reopen it.

## Expenses

### Add an expense

1. Open the ride and choose **Add expense** at the bottom of the screen.
2. Enter the **Amount** in pesos, from ₱0.01 to ₱1,000,000.00, with up to 2 decimals. Commas for
   thousands are fine, for example `1,500.00`.
3. Choose a **Category**: Transient, Food, Liquor, Transport or Other. It starts as Other.
4. Optionally add a **Description** (up to 80 characters).
5. Under **Sino ang kasama sa hati?**, everyone is ticked. Untick anyone who should not pay for it.
   At least one member must stay ticked. The payer may be unticked.
6. Check each person's share, which updates as you type, and choose **Save expense**, which stays
   at the bottom of the screen.

### Edit or delete an expense

On the ride's **Expenses** tab, choose **Edit** or **Delete** under the expense. These buttons
appear only for expenses you may change. After editing, choose **Save changes**. Deleting asks you
to confirm with **Delete expense** and cannot be undone.

## See your share

At the top of a ride:

- If you are not the payer, you see **You owe** the payer.
- If you are the payer, you see **Makukuha mo pabalik** and **Share mo**.

For the details:

- **Tingnan ang breakdown mo** lists every expense with your share, and marks the ones you are
  **Hindi kasama** in.
- The **Shares** tab shows each member's share and, under **Kada expense**, each member's share of
  each item. Choose a member's name to see their items.

Names are shown with the @username, so two people with the same display name can be told apart.

## Manage a ride (creator or payer)

### Members

Choose **Members** on an open ride.

- To add people, tick them under **Add members** and choose **Add to ride**. Expenses already saved
  do not change.
- To remove someone, choose **Remove** next to their name and confirm with **Remove member**. They
  will no longer see the ride.

The creator and the payer cannot be removed. Neither can a member who has a share in an expense or
who added one. You will see "Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na
ito." To remove them,
first untick them from those expenses and delete any expense they added (the payer can do both).

### Ride settings

Choose **Ride settings** on an open ride.

- **Save name and date** saves changes to the name or date.
- **Change payer** (current payer only): choose a member under **Sino ang mag-aabono?** and confirm.
  All shares are then owed to the new payer, and you can no longer change the payer or edit others'
  expenses. If you did not create the ride, you can also no longer manage it.
- **Close ride**: use this once everything is in. Nothing can be added, edited or deleted until the
  ride is reopened.
- **Delete ride**: only for a ride with no expenses. This cannot be undone.

To reopen a closed ride, open it and choose **Reopen ride**.

## Install on your phone

You can put Hatian on your home screen and open it like an app. It still needs signal. The same
steps are in the app: choose **I-install sa phone** on **Log in**, or **Account**, then **Install
app**. If your browser offers it, that screen also has an **Install** button.

Opened the link from Messenger or another app? Open Hatian in Chrome or Safari first (in that app's
menu, choose "Open in browser"). You cannot install from inside another app.

The menu and button names in this section have not been checked on a real phone, and they can differ between
versions.

### Android (Chrome)

1. Open Hatian in Chrome.
2. Tap the **⋮** menu at the top right.
3. Tap **Add to Home screen** or **Install app**.
4. Tap **Install** to confirm.

### iPhone (Safari)

1. Open Hatian in Safari.
2. Tap **Share** (the square with an arrow pointing up). If you do not see it, tap the **...** button
   first.
3. Scroll, then tap **Add to Home Screen**.
4. Tap **Add**. If you see **Open as Web App**, leave it on.

On iPhone, you may need to log in again in the installed app.

## Without signal

Hatian needs an internet connection to show or save your rides. No rides or amounts are kept on
your phone for offline use, and nothing is saved to be sent later.

- **The signal drops while Hatian is open:** a bar at the top says **Wala kang signal**. It goes
  away when your phone is connected again. Stay on the screen; do not reload. With very large text,
  the bar can scroll out of view.
- **A screen cannot load while Hatian is open:** you see a message such as "Hindi ma-load ang rides
  mo. Check your connection, then try ulit." Choose **Try again**.
- **You open or reload Hatian with no signal, or the page takes more than 8 seconds to start
  loading:** you see a **Wala kang signal** page. Choose **Try again** once you have signal. This page
  appears only if your browser has saved it during an earlier visit with signal. Otherwise you see the
  browser's own error.

When you come back to Hatian after using another app, the ride list, a ride and a member's items are
read again. Forms you are filling in are not reloaded.

## If something does not save

- "Hindi na-save. Check your connection, then try ulit.": your connection dropped. Stay on the screen
  and try again.
- **Na-log out ka na**: choose **Log in again**.
- **Closed na ang ride na ito**: someone closed it while you were working. Ask the creator or payer to
  reopen it.

## Admin tasks

The admin is the first account. The admin invites people and resets passwords, but cannot see a
ride without being a member of it. (An admin could get into an account by resetting its password, so
choose an admin the group trusts.)

Choose **Account** on the bottom bar, then **Invites and resets**.

### Invite a new member

1. Under **Invite a new member**, choose **Create invite link**.
2. Choose **Copy link** and send it to one person, privately.

The link works once and expires after 7 days. Create a separate link for each person.

### Reset a member's password

1. Under **Reset a password**, pick the person in **Member**.
2. Choose **Create reset link**, then **Copy link**, and send it only to that person.

Copy a link before you leave the screen, because it is not shown again. Anyone who has the link can
use it.

### If the admin forgets the password

You need the **setup key**, a secret kept by whoever runs the app.

1. On **Log in**, choose **Password recovery (admin lang)**.
2. Enter the **Setup key** and choose **Get reset link**.
3. Under **Reset link for the admin account**, choose **Copy link**, paste it into the address bar
   and set a new password.

After 5 wrong keys in a row, this and first-time setup are locked for 15 minutes.
