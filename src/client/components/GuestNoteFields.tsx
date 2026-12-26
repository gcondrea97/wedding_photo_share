import { guestMessageLimit, guestNameLimit } from '../../shared/submission.ts';

export function GuestNoteFields({ readOnly = false, messageRequired = false }: {
  readOnly?: boolean;
  messageRequired?: boolean;
}) {
  return (
    <>
      <label className="upload-field">
        Numele tău (opțional)
        <input name="guestName" autoComplete="name" readOnly={readOnly} maxLength={guestNameLimit} />
      </label>
      <label className="upload-field">
        {messageRequired ? 'Mesajul tău' : 'Mesajul tău (opțional)'}
        <textarea name="message" rows={4} readOnly={readOnly} maxLength={guestMessageLimit} required={messageRequired} />
      </label>
    </>
  );
}
