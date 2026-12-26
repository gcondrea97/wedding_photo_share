import { Upload } from 'tus-js-client';

export type SelectedFile = { id: string; file: File };
export type Batch = { id: string; files: SelectedFile[]; guestName: string; message: string };

export async function registerSubmission(batch: Batch, signal: AbortSignal) {
  const response = await fetch('/api/submissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...batch,
      files: batch.files.map(({ id, file }) => ({ id, name: file.name, size: file.size, type: file.type })),
    }),
    signal,
  });
  if (response.status === 507) throw new Error('Nu mai este suficient spațiu. Păstrează fișierele și anunță mirii.');
  if (response.status === 503) throw new Error('Nu putem verifica spațiul disponibil. Încearcă din nou în câteva minute.');
  if (response.status === 429) throw new Error('Ai trimis multe cereri. Încearcă din nou peste un minut.');
  if (response.status === 403) throw new Error('Încărcările sunt momentan oprite.');
  if (response.status === 401 || response.status === 410) throw new Error('Accesul prin invitație nu mai este disponibil.');
  if (response.status === 422) throw new Error('Un fișier nu respectă formatul sau limita de dimensiune.');
  if (response.status === 400) throw new Error('Verifică numele, mesajul și fișierele selectate.');
  if (!response.ok) throw new Error('Nu am putut salva trimiterea. Încearcă din nou.');
}

function sendFile(item: SelectedFile, progress: (percent: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const finish = (error?: unknown) => {
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    const upload = new Upload(item.file, {
      endpoint: '/api/uploads',
      uploadUrl: `/api/uploads/${item.id}`,
      headers: { 'X-Upload-Id': item.id },
      chunkSize: 4 * 1024 * 1024,
      retryDelays: [0, 1000, 3000],
      storeFingerprintForResuming: false,
      onProgress: (sent, total) => progress(Math.min(99, Math.floor(100 * sent / total))),
      onError: (error) => finish(error),
      onSuccess: () => finish(),
    });
    function abort() {
      void upload.abort().catch(() => undefined);
      finish(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
    upload.start();
  });
}

export async function uploadFile(batchId: string, item: SelectedFile, progress: (percent: number) => void, signal: AbortSignal) {
  // A response can be lost after the server saves the last chunk.
  try {
    await sendFile(item, progress, signal);
  } catch (error) {
    if (signal.aborted) throw error;
  }
  const response = await fetch(`/api/submissions/${batchId}/status`, { signal });
  if (response.ok) {
    const payload: { files: { id: string; status: string }[] } = await response.json();
    const status = payload.files.find(({ id }) => id === item.id)?.status;
    if (status === 'received' || status === 'rejected' || status === 'expired') return status;
  }
  throw new Error('Transferul nu s-a încheiat. Reîncearcă pentru a-l relua.');
}
