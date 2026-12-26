import { ArrowLeft, Camera, Images } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { GuestNoteFields } from '../components/GuestNoteFields.tsx';
import { UploadFileRow } from '../components/UploadFileRow.tsx';
import type { GuestEvent } from './HomePage.tsx';

import { acceptedFiles, detectMediaKind } from '../../shared/media.ts';
import { registerSubmission, uploadFile } from '../services/upload.ts';
import type { Batch, SelectedFile } from '../services/upload.ts';
import type { FileStatus } from '../components/UploadFileRow.tsx';

type UploadLimits = GuestEvent['uploadLimits'];

function fileError(file: File, limits: UploadLimits) {
  const kind = detectMediaKind(file.type, file.name);
  if (!kind) return 'Formatul nu este acceptat.';
  if (file.size === 0) return 'Fișierul este gol.';
  const limit = kind === 'video' ? limits.videoBytes : limits.photoBytes;
  return file.size > limit ? `Fișierul depășește limita de ${limit / 1_000_000} MB.` : undefined;
}

export function UploadPage({ limits }: { limits: UploadLimits }) {
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const descriptionId = useId();
  const nextId = useRef(0);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [batch, setBatch] = useState<Batch>();
  const [statuses, setStatuses] = useState<Record<string, FileStatus>>({});
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [batchError, setBatchError] = useState('');
  const transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(), []);

  function updateStatus(id: string, status: FileStatus) {
    setStatuses((current) => ({ ...current, [id]: status }));
  }

  async function sendBatch(current: Batch, only?: SelectedFile) {
    if (transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setBusy(true);
    setBatchError('');

    async function send(item: SelectedFile) {
      updateStatus(item.id, { kind: 'uploading', percent: 0 });
      try {
        const status = await uploadFile(current.id, item, (percent) => {
          updateStatus(item.id, { kind: 'uploading', percent });
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (status === 'received') updateStatus(item.id, { kind: 'uploaded' });
        else updateStatus(item.id, {
          kind: 'failed',
          message: status === 'expired' ? 'Transferul a expirat. Începe o trimitere nouă.' : 'Conținutul fișierului nu este acceptat.',
        });
      } catch {
        if (!controller.signal.aborted) updateStatus(item.id, {
          kind: 'failed', message: 'Transferul s-a întrerupt.', retry: () => void sendBatch(current, item),
        });
      }
    }

    try {
      if (!only) {
        await registerSubmission(current, controller.signal);
        setRegistered(true);
      }
      const queue = (only ? [only] : current.files).values();
      async function worker() {
        for (const item of queue) {
          if (controller.signal.aborted) break;
          await send(item);
        }
      }
      await Promise.all([worker(), worker()]);
    } catch (error) {
      if (!controller.signal.aborted) {
        setBatchError(error instanceof Error && error.name !== 'TypeError'
          ? error.message : 'Conexiunea s-a întrerupt. Încearcă din nou.');
      }
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (files.length === 0 || busy || registered) return;
    const fields = new FormData(event.currentTarget);
    const current = batch ?? {
      id: crypto.randomUUID(), files,
      guestName: String(fields.get('guestName') ?? ''),
      message: String(fields.get('message') ?? ''),
    };
    setBatch(current);
    void sendBatch(current);
  }

  function reset(form: HTMLFormElement | null) {
    setFiles([]);
    setRejected([]);
    setStatuses({});
    setBatch(undefined);
    setRegistered(false);
    setBatchError('');
    form?.reset();
  }

  const [rejected, setRejected] = useState<{ id: number; name: string; error: string }[]>([]);

  function pickFiles(event: ChangeEvent<HTMLInputElement>) {
    const accepted: typeof files = [];
    const errors: typeof rejected = [];
    for (const file of Array.from(event.currentTarget.files ?? [])) {
      const id = nextId.current++;
      const error = fileError(file, limits);
      if (error) errors.push({ id, name: file.name, error });
      else if (files.length + accepted.length >= 100) errors.push({ id, name: file.name, error: 'Poți trimite maximum 100 de fișiere odată.' });
      else accepted.push({ id: crypto.randomUUID(), file });
    }
    setFiles((current) => [...current, ...accepted]);
    setRejected(errors);
    event.currentTarget.value = '';
  }

  if (files.length > 0 && files.every(({ id }) => statuses[id]?.kind === 'uploaded')) {
    return <Navigate to="/success" replace state={{ kind: 'upload' }} />;
  }

  return (
    <section className="upload-page" aria-labelledby="upload-heading">
      <Link to="/" className="back-link"><ArrowLeft size={18} aria-hidden="true" /> Înapoi</Link>
      <h1 id="upload-heading">Încarcă fotografii și videoclipuri</h1>
      <p className="upload-notice">
        Fotografiile și videoclipurile trimise vor fi vizibile în galerie pentru oricine are linkul nunții.
        Numele și mesajul rămân private.
      </p>
      <form className="upload-form" onSubmit={submit}>
        <div className="file-picker">
          <input ref={picker} type="file" accept={acceptedFiles} multiple hidden onChange={pickFiles} />
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={pickFiles} />
          <div className="picker-actions">
            <button type="button" className="button picker-primary" disabled={!!batch} aria-describedby={descriptionId}
              onClick={() => picker.current?.click()}>
              <Images size={19} aria-hidden="true" /> Alege fișiere
            </button>
            <button type="button" className="button" disabled={!!batch} onClick={() => camera.current?.click()}>
              <Camera size={19} aria-hidden="true" /> Fă o fotografie
            </button>
          </div>
          <p id={descriptionId}>
            Fotografii de până la {limits.photoBytes / 1_000_000} MB.
            Videoclipuri de până la {limits.videoBytes / 1_000_000} MB și {limits.videoSeconds} de secunde.
          </p>
        </div>

        {rejected.length > 0 && (
          <div className="upload-errors" role="alert">
            <ul>{rejected.map(({ id, name, error }) => <li key={id}><strong>{name}</strong> · {error}</li>)}</ul>
            <button type="button" className="button" disabled={!!batch} onClick={() => picker.current?.click()}>Alege din nou</button>
          </div>
        )}

        {files.length > 0 && (
          <ul className="file-list" aria-label="Fișiere selectate">
            {files.map(({ id, file }) => (
              <UploadFileRow key={id} name={file.name} bytes={file.size} status={statuses[id] ?? { kind: 'ready' }} retryDisabled={busy}
                remove={batch ? undefined : () => setFiles((current) => current.filter((entry) => entry.id !== id))} />
            ))}
          </ul>
        )}

        <GuestNoteFields readOnly={!!batch} />
        <div>
          {batchError && <p className="upload-errors" role="alert">{batchError}</p>}
          {busy && <p className="upload-hint" role="status">Se trimit fișierele…</p>}
          {!registered && <button type="submit" className="button picker-primary" disabled={busy || files.length === 0}>
            {batchError ? 'Reîncearcă trimiterea' : 'Trimite fișierele'}
          </button>}
          {batch && !busy && <button type="button" className="button" onClick={(event) => reset(event.currentTarget.form)}>
            Pregătește o trimitere nouă
          </button>}
        </div>
      </form>
    </section>
  );
}
