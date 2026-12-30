/** How to put Hatian on the home screen. Open to everyone; the bars depend on who is looking. */
import { Page, TabBar } from '../components/chrome';
import { Icon } from '../components/Icon';
import { AppLink, AuthShell, PageHeading } from '../components/ui';
import { useApp } from '../context';
import { promptInstall, useInstalled, useInstallOffer } from '../install';
import { focusHeading } from '../router';

export function Install() {
  const { user } = useApp();
  if (user) {
    return (
      <Page back={{ to: '/account', label: 'Account' }} dock={<TabBar section="account" />}>
        <Guide loggedIn />
      </Page>
    );
  }
  return (
    <AuthShell>
      <Guide loggedIn={false} />
    </AuthShell>
  );
}

function Guide({ loggedIn }: { loggedIn: boolean }) {
  const installed = useInstalled();
  const offered = useInstallOffer();
  // A home-screen app has no browser Back, so the logged-out screen carries its own way out.
  const out = !loggedIn && (
    <AppLink to="/login" className="link">
      <Icon name="back" />
      Balik sa log in
    </AppLink>
  );

  if (installed) {
    return (
      <>
        <PageHeading title="Install app" />
        <div className="notice">
          <Icon name="check" />
          <div>
            <p>
              <b>Naka-install na ang Hatian.</b> Buksan ito mula sa home screen ng phone mo.
            </p>
          </div>
        </div>
        {out}
      </>
    );
  }

  const install = () => {
    // The button goes away once used, so focus moves to the heading first.
    focusHeading();
    void promptInstall();
  };

  return (
    <>
      <div className="head">
        <PageHeading title="Install app" />
        <p className="muted">Ilagay ang Hatian sa home screen para isang tap na lang pagbukas.</p>
      </div>
      {offered && (
        <div>
          <button type="button" className="btn primary wide fit" onClick={install}>
            <Icon name="install" />
            Install
          </button>
        </div>
      )}
      <div className="notice">
        <Icon name="alert" />
        <div>
          <p>
            <b>Galing sa Messenger o ibang app?</b> Buksan muna ang Hatian sa Chrome o Safari (sa menu, piliin ang "Open in
            browser"). Hindi makaka-install mula sa loob ng ibang app.
          </p>
        </div>
      </div>
      <section className="section">
        <h2>Android (Chrome)</h2>
        <ol className="steps">
          <li>Buksan ang Hatian sa Chrome.</li>
          <li>
            Tap ang menu <b>⋮</b> sa taas, sa kanan.
          </li>
          <li>
            Tap <b>Add to Home screen</b> o <b>Install app</b>.
          </li>
          <li>
            Tap <b>Install</b> para i-confirm.
          </li>
        </ol>
      </section>
      <section className="section">
        <h2>iPhone (Safari)</h2>
        <ol className="steps">
          <li>Buksan ang Hatian sa Safari.</li>
          <li>
            Tap <b>Share</b> (square na may arrow pataas). Kung wala, tap muna ang <b>...</b> button.
          </li>
          <li>
            Mag-scroll, tapos tap <b>Add to Home Screen</b>.
          </li>
          <li>
            Tap <b>Add</b>. Kung may <b>Open as Web App</b>, iwan itong naka-on.
          </li>
        </ol>
        <p className="small muted">Sa iPhone, baka kailangan mong mag-log in ulit sa installed app.</p>
      </section>
      {out}
    </>
  );
}
