import { X } from 'lucide-react';

export type FileStatus =
  | { kind: 'ready' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'failed'; message: string; retry?: () => void }
  | { kind: 'uploaded' };

export function UploadFileRow({ name, bytes, status, remove, retryDisabled }: {
  name: string;
  bytes: number;
  status: FileStatus;
  remove?: () => void;
  retryDisabled: boolean;
}) {
  const [divisor, unit] = bytes >= 1_000_000 ? [1_000_000, 'MB'] : bytes >= 1_000 ? [1_000, 'kB'] : [1, 'B'];
  const size = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 }).format(bytes / divisor);
  return (
    <li className="upload-file">
      <div className="upload-file-detail">
        <strong>{name}</strong>
        <span>{size} {unit}</span>
        {status.kind === 'ready' && <span>Pregătit pentru trimitere</span>}
        {status.kind === 'uploading' && (
          <progress aria-label={`Progres pentru ${name}`} value={status.percent} max={100} />
        )}
        {status.kind === 'failed' && <span role="alert">{status.message}</span>}
        {status.kind === 'uploaded' && <span>Trimis</span>}
      </div>
      {status.kind === 'failed' && status.retry && (
        <button type="button" className="button" disabled={retryDisabled} onClick={status.retry}>Reîncearcă</button>
      )}
      {remove && (
        <button type="button" className="remove-file" aria-label={`Elimină ${name}`} onClick={remove}>
          <X size={18} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
