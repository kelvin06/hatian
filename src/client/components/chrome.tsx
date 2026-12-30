/** The frame around a screen: the top bar, the page itself and the bar at the bottom. */
import { type AriaAttributes, createContext, type MouseEvent, type ReactNode, useContext } from 'react';
import type { Ride } from '../api';
import { useOnline } from '../online';
import { navigate } from '../router';
import { Icon, type IconName } from './Icon';

/** An in-app link: a real anchor, so it can also be opened in a new tab. */
export function AppLink({
  to,
  className,
  current,
  children,
}: {
  to: string;
  className?: string;
  current?: AriaAttributes['aria-current'];
  children: ReactNode;
}) {
  const follow = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} className={className} aria-current={current} onClick={follow}>
      {children}
    </a>
  );
}

/** A placeholder app mark, not a final logo. Coloured by classes: the CSP allows no inline style. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect className="plate" width="32" height="32" rx="7" />
      <rect className="rim" x="3" y="3" width="26" height="26" rx="4" />
      <path className="letter" d="M11 9v14M21 9v14M11 16h10" />
    </svg>
  );
}

export type Section = 'rides' | 'new' | 'account';

const TABS: { id: Section; to: string; icon: IconName; label: string }[] = [
  { id: 'rides', to: '/rides', icon: 'rides', label: 'Rides' },
  { id: 'new', to: '/new', icon: 'plus', label: 'New ride' },
  { id: 'account', to: '/account', icon: 'account', label: 'Account' },
];

/**
 * `here` says this screen is the tab's own page. On a screen under a tab, the tab is only marked as
 * the current section, so that "current page" is never said of a page that is not open.
 */
export function TabBar({ section, here = false }: { section?: Section; here?: boolean }) {
  return (
    <div className="dock">
      <nav className="tabbar" aria-label="Main">
        {TABS.map((tab) => (
          <AppLink key={tab.id} to={tab.to} current={tab.id !== section ? undefined : here ? 'page' : 'true'}>
            <span className="ic">
              <Icon name={tab.icon} />
            </span>
            {tab.label}
          </AppLink>
        ))}
      </nav>
    </div>
  );
}

/** Inside a ride, Add expense takes the place of the tab bar. A closed ride has nothing to add. */
export function RideDock({ ride }: { ride: Pick<Ride, 'id' | 'status'> }) {
  if (ride.status !== 'open') return <TabBar section="rides" />;
  return (
    <div className="dock">
      <div className="actions">
        <AppLink to={`/ride/${ride.id}/add`} className="btn primary wide">
          <Icon name="plus" />
          Add expense
        </AppLink>
      </div>
    </div>
  );
}

/** Part of the top bar while the phone has no signal. */
export function OfflineBar() {
  return (
    <p className="offline-bar">
      <Icon name="offline" />
      Wala kang signal
    </p>
  );
}

/** A message that belongs at the top of whichever screen is showing. */
export const PageNotice = createContext<ReactNode>(null);

export interface Chrome {
  /** The Back control, named after where it goes. */
  back?: { to: string; label: string };
  /** The Hatian mark in place of Back. */
  brand?: boolean;
  dock?: ReactNode;
  /** A form whose save bar stays at the bottom of the window. */
  fill?: boolean;
}

export function Page({ back, brand, dock, fill, children }: Chrome & { children: ReactNode }) {
  const notice = useContext(PageNotice);
  const online = useOnline();
  const bar = back || brand;
  return (
    <>
      {(bar || !online) && (
        <header className={bar ? 'topbar' : 'topbar bare'}>
          {!online && <OfflineBar />}
          {bar && (
            <div className="col">
              {back ? (
                <AppLink to={back.to} className="back">
                  <Icon name="back" />
                  <span>{back.label}</span>
                </AppLink>
              ) : (
                <AppLink to="/rides" className="brand">
                  <Mark />
                  Hatian
                </AppLink>
              )}
            </div>
          )}
        </header>
      )}
      <main className={fill ? 'fill' : undefined}>
        <div className="stack">
          {notice}
          {children}
        </div>
      </main>
      {dock}
    </>
  );
}
