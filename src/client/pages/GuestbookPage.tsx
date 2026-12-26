import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { GuestNoteFields } from '../components/GuestNoteFields.tsx';
import { registerSubmission } from '../services/upload.ts';
import type { Batch } from '../services/upload.ts';

export function GuestbookPage() {
  const navigate = useNavigate();
  const active = useRef<AbortController | null>(null);
  const draft = useRef<Batch | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const fields = new FormData(event.currentTarget);
    const guestName = String(fields.get('guestName') ?? '').trim();
    const message = String(fields.get('message') ?? '').trim();
    if (!message) {
      setError('Scrie un mesaj înainte de a-l trimite.');
      return;
    }

    // Retry an unchanged message under the same ID if confirmation was lost.
    if (draft.current?.guestName !== guestName || draft.current.message !== message) {
      draft.current = { id: crypto.randomUUID(), guestName, message, files: [] };
    }
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setBusy(true);
    try {
      await registerSubmission(draft.current, controller.signal);
      if (!controller.signal.aborted) {
        navigate('/success', { replace: true, state: { kind: 'message' } });
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error && failure.name !== 'TypeError'
        ? failure.message : 'Conexiunea s-a întrerupt. Încearcă din nou.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="upload-page" aria-labelledby="guestbook-heading">
      <Link to="/" className="back-link"><ArrowLeft size={18} aria-hidden="true" /> Înapoi</Link>
      <h1 id="guestbook-heading">Lasă-ne un mesaj</h1>
      <p className="upload-notice">Doar mirii vor putea citi mesajul. Poți să-l trimiți fără nume.</p>
      <form className="upload-form" onSubmit={(event) => void submit(event)}>
        <GuestNoteFields readOnly={busy} messageRequired />
        {error && <p className="upload-errors" role="alert">{error}</p>}
        <div>
          <button type="submit" className="button picker-primary" disabled={busy}>
            {busy ? 'Se trimite…' : 'Trimite mesajul'}
          </button>
        </div>
      </form>
    </section>
  );
}
