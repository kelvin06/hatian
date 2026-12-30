/** Who is logged in, the admin's links screen, install help and log out. */
import { AppLink, Mark, Page, TabBar } from '../components/chrome';
import { Icon } from '../components/Icon';
import { ErrorText, Flash, PageHeading, SaveButton } from '../components/ui';
import { useApp, useUser } from '../context';
import { useInstalled } from '../install';

export function Account() {
  const me = useUser();
  const { logOut, loggingOut, logOutError } = useApp();
  const installed = useInstalled();
  return (
    <Page dock={<TabBar section="account" here />}>
      <PageHeading title="Account" />
      <Flash />
      <div className="profile">
        <Mark />
        <p>
          <b>{me.displayName}</b>
          <br />
          <span className="handle">@{me.username}</span>
        </p>
      </div>
      <div className="tight">
        <ul className="menu">
          {me.isAdmin && (
            <li>
              <AppLink to="/admin">
                <Icon name="account" />
                <span>Invites and resets</span>
              </AppLink>
            </li>
          )}
          {!installed && (
            <li>
              <AppLink to="/install">
                <Icon name="install" />
                <span>Install app</span>
              </AppLink>
            </li>
          )}
          <li>
            <SaveButton type="button" className="menu-item" busy={loggingOut} busyLabel="Logging out…" onClick={logOut}>
              <Icon name="lock" />
              <span>Log out</span>
            </SaveButton>
          </li>
        </ul>
        <ErrorText>{logOutError}</ErrorText>
      </div>
    </Page>
  );
}
