import { type InputHTMLAttributes, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import type { Link as LinkData, RideStatus } from '../api';
import { useApp } from '../context';
import { formatMoment } from '../money';
import { useOnline } from '../online';
import { focusHeading, screenOf, takeHeadingFocus, usePath } from '../router';
import { AppLink, Mark, OfflineBar, Page, TabBar } from './chrome';
import { Icon } from './Icon';

export { AppLink };

/** The one h1 of a screen. It also names the document and takes focus after a navigation. */
export function PageHeading({ title, children }: { title: string; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} - Hatian`;
  }, [title]);
  useEffect(() => {
    if (ref.current) takeHeadingFocus(ref.current);
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children ?? title}
    </h1>
  );
}

/** Logged out: the mark, then the page. No bar at the bottom. */
export function AuthShell({ children }: { children: ReactNode }) {
  const online = useOnline();
  return (
    <>
      <div className="topbar">
        {!online && <OfflineBar />}
        <div className="col">
          <p className="brand">
            <Mark />
            Hatian
          </p>
        </div>
      </div>
      <main>
        <div className="auth stack">{children}</div>
      </main>
    </>
  );
}

/** Always rendered, so text that appears in it is announced. */
export function ErrorText({ id, children }: { id?: string; children?: ReactNode }) {
  return (
    <p className="err" id={id} role="alert">
      {children ? (
        <>
          <Icon name="alert" />
          <span>{children}</span>
        </>
      ) : null}
    </p>
  );
}

export function Flash() {
  const { flash } = useApp();
  const path = usePath();
  if (!flash || flash.path !== screenOf(path)) return null;
  return (
    <div className="notice">
      <Icon name={flash.tone ?? 'check'} />
      <div>
        <p>{flash.text}</p>
      </div>
    </div>
  );
}

/** A write the server refused: kept at the top, because the form it came from may be gone. */
export function Problem({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!text) return;
    ref.current?.focus();
  }, [text]);
  if (!text) return null;
  return (
    <div className="notice bad" role="alert" tabIndex={-1} ref={ref}>
      <Icon name="alert" />
      <div>
        <p>{text}</p>
      </div>
    </div>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export function Field({ id, label, hint, error, inputRef, ...input }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      <input
        {...input}
        id={id}
        ref={inputRef}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${hint ? `${id}-hint ` : ''}${id}-err`}
      />
      <ErrorText id={`${id}-err`}>{error}</ErrorText>
    </div>
  );
}

export function PasswordField(props: Omit<FieldProps, 'type'>) {
  const [shown, setShown] = useState(false);
  const { id, label, hint, error, inputRef, ...input } = props;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      <input
        {...input}
        id={id}
        ref={inputRef}
        type={shown ? 'text' : 'password'}
        maxLength={128}
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${hint ? `${id}-hint ` : ''}${id}-err`}
      />
      <label className="row small show">
        <input type="checkbox" checked={shown} onChange={(event) => setShown(event.target.checked)} /> Show password
      </label>
      <ErrorText id={`${id}-err`}>{error}</ErrorText>
    </div>
  );
}

/** Focuses the first field that has an error. */
export const focusField = (id: string) => document.getElementById(id)?.focus();

interface SaveButtonProps {
  busy: boolean;
  className?: string;
  type?: 'submit' | 'button';
  disabled?: boolean;
  busyLabel?: string;
  onClick?: () => void;
  describedBy?: string;
  children: ReactNode;
}

export function SaveButton({ busy, className = 'btn', type = 'submit', disabled, busyLabel = 'Saving…', onClick, describedBy, children }: SaveButtonProps) {
  return (
    <button
      type={type}
      className={className}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      onClick={onClick}
    >
      {busy ? busyLabel : children}
    </button>
  );
}

export function StatusLabel({ status }: { status: RideStatus }) {
  return (
    <span className="status">
      <Icon name={status === 'open' ? 'open' : 'lock'} />
      {status === 'open' ? 'Open' : 'Closed'}
    </span>
  );
}

/** Loading and LoadError are the inside of a page: the screen keeps its bars around them. */
export function Loading({ heading }: { heading: string }) {
  return (
    <>
      <PageHeading title="Loading">{heading}</PageHeading>
      <p role="status">Loading…</p>
      <div className="skel" aria-hidden="true">
        <div />
        <div />
        <div />
      </div>
    </>
  );
}

/** The button goes away on a retry, so focus moves to the heading first. */
export function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        focusHeading();
        onRetry();
      }}
    >
      Try again
    </button>
  );
}

export function LoadError({ heading, what, onRetry }: { heading: string; what: string; onRetry: () => void }) {
  return (
    <>
      <PageHeading title="Couldn't load">{heading}</PageHeading>
      <div className="notice bad" role="alert">
        <Icon name="alert" />
        <div>
          <p>Hindi ma-load ang {what}. Check your connection, then try ulit.</p>
          <RetryButton onRetry={onRetry} />
        </div>
      </div>
    </>
  );
}

export function NotFound({ problem = '' }: { problem?: string }) {
  return (
    <Page back={{ to: '/rides', label: 'Rides' }} dock={<TabBar />}>
      <PageHeading title="Not found" />
      <Problem text={problem} />
      <p>Hindi namin makita ang page na iyan. Baka na-delete na, o wala kang access.</p>
      <div>
        <AppLink to="/rides" className="btn primary">
          Pumunta sa rides
        </AppLink>
      </div>
    </Page>
  );
}

/** An invite or reset link, shown once to the person who made it. */
export function LinkBox({ id, label, note = '', link }: { id: string; label: string; note?: string; link: LinkData }) {
  const { announce } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
    input.current?.focus();
  }, [link.url]);

  const selectInstead = () => {
    input.current?.focus();
    input.current?.select();
    announce('Naka-select na ang link. I-copy gamit ang keyboard o menu.');
  };
  const copy = () => {
    if (!navigator.clipboard) return selectInstead();
    navigator.clipboard.writeText(link.url).then(() => {
      setCopied(true);
      announce('Link copied.');
    }, selectInstead);
  };

  return (
    <div className="linkbox">
      <label htmlFor={id}>{label}</label>
      <input type="text" id={id} ref={input} readOnly value={link.url} />
      <p className="small">
        Mag-e-expire sa {formatMoment(link.expiresAt)}. Isang beses lang magagamit. {note}
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={copy}>
          {copied ? 'Link copied' : 'Copy link'}
        </button>
      </div>
    </div>
  );
}
