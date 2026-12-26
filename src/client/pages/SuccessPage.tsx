import { Link, Navigate, useLocation } from 'react-router-dom';

export function SuccessPage() {
  const kind: unknown = useLocation().state?.kind;
  if (kind !== 'message' && kind !== 'upload') return <Navigate to="/" replace />;

  return (
    <section className="status-panel" aria-labelledby="success-heading">
      <h1 id="success-heading">Mulțumim pentru amintiri!</h1>
      <p role="status">{kind === 'message' ? 'Mesajul tău a fost primit.' : 'Fișierele au fost primite.'}</p>
      <Link to="/" className="button picker-primary">Înapoi la pagina principală</Link>
    </section>
  );
}
