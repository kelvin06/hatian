import { useEffect, useRef } from 'react';
import type { ConfirmRequest } from '../context';

function close(dialog: HTMLDialogElement, opener: HTMLElement | null) {
  if (!dialog.open) return;
  dialog.close();
  if (opener?.isConnected) opener.focus();
}

export interface PendingConfirm extends ConfirmRequest {
  answer: (yes: boolean) => void;
}

/** A native modal dialog for actions that remove or lock something. */
export function ConfirmDialog({ pending }: { pending: PendingConfirm | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!pending || !dialog.current) return;
    const element = dialog.current;
    opener.current = document.activeElement as HTMLElement | null;
    element.showModal();
    cancel.current?.focus();
    return () => close(element, opener.current);
  }, [pending]);

  /**
   * Answers, then closes at once: the waiting action resumes only after this returns, so it finds
   * focus back on the control that asked.
   */
  const finish = (yes: boolean) => {
    pending?.answer(yes);
    if (dialog.current) close(dialog.current, opener.current);
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="dlg-title"
      aria-describedby="dlg-body"
      onCancel={(event) => {
        event.preventDefault();
        finish(false);
      }}
      // The browser can close a modal on its own (a second Escape); that is a "no".
      onClose={() => {
        if (dialog.current && !dialog.current.open) pending?.answer(false);
      }}
    >
      {pending && (
        <>
          <h2 id="dlg-title">{pending.title}</h2>
          <p id="dlg-body">{pending.body}</p>
          <div className="row">
            <button type="button" className="btn" ref={cancel} onClick={() => finish(false)}>
              Cancel
            </button>
            <button type="button" className="btn danger solid" onClick={() => finish(true)}>
              {pending.ok}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
