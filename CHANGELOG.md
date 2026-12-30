# Changelog

All notable changes to Hatian are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- A bottom bar with **Rides**, **New ride** and **Account**, and an **Account** screen with your name,
  **Install app**, **Log out** and, for the admin, **Invites and resets**.
- The Rides list shows who pays each ride. On rides you paid, it shows **Share ng iba**. The ride
  list API now returns the payer's id, name and username.
- Install to the home screen on phones, with an app icon and an **Install app** screen with steps for
  Android and iPhone.
- A **Wala kang signal** bar while the phone is offline, and a **Wala kang signal** page with **Try
  again** when Hatian cannot load. Rides and amounts are not stored for offline use.
- The ride list, ride page and member page are read again when you return to the app.
- A **Balik sa log in** link on the screens that check an invite or reset link and on the setup
  loading and error screens.
- [Removal steps](docs/service-worker-removal.md) for the service worker.

### Changed

- New look on every screen, with the Barlow fonts served by the app itself.
- **New ride** moved from beside the Rides heading to the bottom bar.
- **Log out** and **Invites and resets** moved from the top of the screen to **Account**.
- **Add expense** stays at the bottom of an open ride, and the save button stays at the bottom when
  adding or editing an expense.
