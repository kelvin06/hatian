import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, isSessionEnded, type User } from './api';
import { Page } from './components/chrome';
import { ConfirmDialog, type PendingConfirm } from './components/ConfirmDialog';
import { LoadError, Loading, NotFound } from './components/ui';
import { AppContext, type AppState, type Conflict, type Draft } from './context';
import { MSG } from './messages';
import { useOnline } from './online';
import { announceReturn, reloadRestoredPages } from './page';
import { navigate, openedPage, screenOf, useHash, usePath } from './router';
import { Account } from './screens/Account';
import { Admin } from './screens/Admin';
import { Install } from './screens/Install';
import { Register, ResetPassword, tokenFrom } from './screens/Links';
import { Login } from './screens/Login';
import { NewRide } from './screens/NewRide';
import { RideRoute, type RideView } from './screens/RideRoute';
import { Rides } from './screens/Rides';
import { Recover, Setup } from './screens/Setup';
import { ClosedWhileSaving, SessionExpired } from './screens/Status';

const PUBLIC = new Set(['/login', '/register', '/reset', '/setup', '/recover', '/session-expired', '/install']);

const isId = (text: string | undefined): text is string => !!text && /^[1-9]\d{0,14}$/.test(text);

function rideView(section: string | undefined, id: string | undefined, extra: boolean): RideView | null {
  if (extra) return null;
  if (section === 'edit') return isId(id) ? { name: 'expense', expenseId: Number(id) } : null;
  if (section === 'member') return isId(id) ? { name: 'member', userId: Number(id) } : null;
  if (id !== undefined) return null;
  if (section === undefined) return { name: 'detail', tab: 'expenses' };
  if (section === 'shares') return { name: 'detail', tab: 'shares' };
  if (section === 'add') return { name: 'expense', expenseId: null };
  if (section === 'members') return { name: 'members' };
  if (section === 'settings') return { name: 'settings' };
  return null;
}

function privateScreen(path: string, user: User): ReactNode {
  if (path === '/rides') return <Rides />;
  if (path === '/new') return <NewRide />;
  if (path === '/account') return <Account />;
  if (path === '/admin') return user.isAdmin ? <Admin /> : <NotFound />;
  if (path === '/closed-while-saving') return <ClosedWhileSaving />;
  const [root, rideId, section, id, ...rest] = path.slice(1).split('/');
  const view = root === 'ride' && isId(rideId) ? rideView(section, id, rest.length > 0) : null;
  if (!view) return <NotFound />;
  // A new key loads fresh data; the two tabs share one.
  return <RideRoute key={screenOf(path)} rideId={Number(rideId)} view={view} />;
}

function publicScreen(path: string, token: string): ReactNode {
  if (path === '/register') return <Register key={token} token={token} />;
  if (path === '/reset') return <ResetPassword key={token} token={token} />;
  if (path === '/setup') return <Setup />;
  if (path === '/recover') return <Recover />;
  if (path === '/session-expired') return <SessionExpired />;
  if (path === '/install') return <Install />;
  return <Login />;
}

export function App() {
  const rawPath = usePath();
  const path = rawPath.replace(/\/+$/, '') || '/';
  const hash = useHash();
  const isPublic = PUBLIC.has(path);

  // undefined while the first "who am I" is still out.
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [userError, setUserError] = useState(false);
  const userRef = useRef(user);
  userRef.current = user;

  const [flash, setFlashState] = useState<AppState['flash']>(null);
  const [spoken, setSpoken] = useState('');
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [logOut, setLogOut] = useState({ busy: false, error: '' });
  const logOutBusy = useRef(false);
  const draft = useRef<Draft | null>(null);
  const conflict = useRef<Conflict | null>(null);
  const loginName = useRef('');
  // Asked for while logged out. Forgotten once anyone is logged in, so a log out never leads back.
  const [opened] = useState(openedPage);
  const returnTo = useRef(PUBLIC.has(screenOf(opened)) || opened === '/closed-while-saving' ? '' : opened);
  const accountCheck = useRef<Promise<boolean> | null>(null);
  const speak = useRef<ReturnType<typeof setTimeout>>(undefined);
  const online = useOnline();
  const wasOnline = useRef(true);

  const loadUser = useCallback(() => {
    setUserError(false);
    // A login or registration that finishes first wins over this older answer.
    api.me().then(
      (me) => {
        returnTo.current = '';
        setUser((old) => (old === undefined ? me : old));
      },
      (error) => {
        if (isSessionEnded(error)) setUser((old) => (old === undefined ? null : old));
        else setUserError(true);
      },
    );
  }, []);
  useEffect(loadUser, [loadUser]);
  useEffect(reloadRestoredPages, []);

  const announce = useCallback((text: string) => {
    clearTimeout(speak.current);
    // Emptied first, so the same words are read again.
    setSpoken('');
    speak.current = setTimeout(() => setSpoken(text), 60);
  }, []);

  // Said once, when the signal changes. The bar itself is silent, or every screen would repeat it.
  useEffect(() => {
    if (online === wasOnline.current) return;
    wasOnline.current = online;
    announce(online ? 'May signal na ulit.' : 'Wala kang signal.');
  }, [online, announce]);

  const setFlash = useCallback((text: string, at: string = window.location.pathname, tone?: 'alert') => {
    setFlashState({ text, tone, path: screenOf(at) });
  }, []);

  const signIn = useCallback(
    (next: User, message?: string) => {
      // Nothing typed or refused under one account is shown to another.
      if (draft.current?.userId !== next.id) draft.current = null;
      conflict.current = null;
      userRef.current = next;
      setUser(next);
      const to = draft.current?.path ?? (returnTo.current || '/rides');
      returnTo.current = '';
      navigate(to, { replace: true });
      if (message) {
        setFlash(message, to);
        announce(message);
      }
    },
    [announce, setFlash],
  );

  const signOut = useCallback(
    (to: string, message: string) => {
      userRef.current = null;
      conflict.current = null;
      returnTo.current = '';
      navigate(to, { replace: true });
      setUser(null);
      setFlash(message, to);
      announce(message);
    },
    [announce, setFlash],
  );

  const endSession = useCallback((unsaved?: { data?: unknown; lines?: string[] }) => {
    const current = userRef.current;
    // Several requests can fail together: only the first one counts.
    if (!current) return;
    userRef.current = null;
    conflict.current = null;
    draft.current = {
      userId: current.id,
      username: current.username,
      path: window.location.pathname,
      data: unsaved?.data,
      lines: unsaved?.lines ?? [],
    };
    navigate('/session-expired', { replace: true });
    setUser(null);
    setFlashState(null);
  }, []);

  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const confirm = useCallback<AppState['confirm']>(
    (request) =>
      new Promise((resolve) => {
        setPending({
          ...request,
          answer: (yes) => {
            setPending(null);
            resolve(yes);
          },
        });
      }),
    [],
  );

  const sameAccount = useCallback(() => accountCheck.current ?? Promise.resolve(true), []);

  // Another tab can log in as someone else. Ask again whenever this one comes back into use.
  useEffect(() => {
    const check = () => {
      const before = userRef.current;
      if (!before || accountCheck.current || document.visibilityState === 'hidden') return;
      accountCheck.current = api
        .me()
        .then(
          (me) => {
            // Still the same person: the figures on screen can be read again.
            if (userRef.current === before && me.id === before.id) announceReturn();
            if (userRef.current !== before || me.id === before.id) return true;
            draft.current = null;
            conflict.current = null;
            userRef.current = me;
            setUser(me);
            // A public screen shows nothing of an account and keeps what is typed there.
            if (PUBLIC.has(screenOf(window.location.pathname))) return true;
            pendingRef.current?.answer(false);
            const message = `May nag-log in as @${me.username} sa ibang tab. Nawala ang hindi pa naka-save dito.`;
            navigate('/rides', { replace: true });
            setFlash(message, '/rides', 'alert');
            announce(message);
            return false;
          },
          // No answer, or logged out: change nothing. The next action reports it, with what was typed.
          () => true,
        )
        .finally(() => {
          accountCheck.current = null;
        });
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [announce, setFlash]);

  const onLogOut = useCallback(() => {
    if (logOutBusy.current) return;
    logOutBusy.current = true;
    setLogOut({ busy: true, error: '' });
    const leave = () => {
      logOutBusy.current = false;
      draft.current = null;
      setLogOut({ busy: false, error: '' });
      signOut('/login', 'Naka-log out ka na.');
    };
    // Only say "logged out" once the server agrees: otherwise a reload would still be logged in.
    api.logout().then(leave, (error) => {
      if (error instanceof ApiError && error.status === 401) leave();
      else {
        logOutBusy.current = false;
        setLogOut({ busy: false, error: MSG.logOut });
      }
    });
  }, [signOut]);

  // "/" is the ride list; private addresses need a login.
  const redirect = path === '/' ? '/rides' : !isPublic && user === null ? '/login' : '';
  useEffect(() => {
    if (redirect) navigate(redirect, { redirect: true });
  }, [redirect]);

  // A message, a kept draft or an open question belongs to one screen; leaving it drops them.
  useEffect(() => {
    setFlashState((old) => (old && old.path !== screenOf(path) ? null : old));
    if (user && !isPublic && draft.current && draft.current.path !== path) draft.current = null;
    pendingRef.current?.answer(false);
    setLogOut((old) => (old.error ? { busy: false, error: '' } : old));
    // Only a change of address matters here, not a change of user.
  }, [path]);

  const state = useMemo<AppState>(
    () => ({
      user: user ?? null,
      signIn,
      signOut,
      endSession,
      flash,
      setFlash,
      announce,
      logOut: onLogOut,
      loggingOut: logOut.busy,
      logOutError: logOut.error,
      confirm,
      sameAccount,
      draft,
      conflict,
      loginName,
    }),
    [user, flash, logOut, signIn, signOut, endSession, setFlash, announce, onLogOut, confirm, sameAccount],
  );

  // A private address with nobody known yet: still asking, or about to be sent to log in.
  const booting = !isPublic && !user;

  // Each screen brings its own main and bars. The key replaces the whole of one with the next, so
  // the boot screen is never pushed down by the bars of the page that follows it.
  let screen: { key: string; body: ReactNode } | null = null;
  // Open to everyone, but drawn with the bars of whoever is logged in, so it waits to know.
  if (path === '/install' && user === undefined && !userError) {
    screen = { key: 'boot', body: <Page><Loading heading="Loading" /></Page> };
  } else if (isPublic) {
    screen = { key: path, body: publicScreen(path, tokenFrom(hash)) };
  } else if (booting) {
    // Nobody is known yet, so there are no bars.
    const failed = userError && user === undefined;
    const body = failed ? <LoadError heading="Page" what="page na ito" onRetry={loadUser} /> : <Loading heading="Loading" />;
    screen = { key: 'boot', body: <Page>{body}</Page> };
  } else if (user && !redirect) {
    screen = { key: `${user.id}:${screenOf(path)}`, body: privateScreen(path, user) };
  }

  return (
    <AppContext.Provider value={state}>
      <div className="shell">
        {screen && (
          <div className="screen" key={screen.key}>
            {screen.body}
          </div>
        )}
      </div>
      <ConfirmDialog pending={pending} />
      <div className="sr" role="status" id="live">
        {spoken}
      </div>
    </AppContext.Provider>
  );
}
