import { Heart } from 'lucide-react';
import type { PropsWithChildren } from 'react';
import { Link } from 'react-router-dom';

export function GuestLayout({ children }: PropsWithChildren) {
  return (
    <>
      <header className="site-header">
        <Link className="brand" to="/">
          <Heart aria-hidden="true" size={20} />
          <span>Amintiri de la nuntă</span>
        </Link>
      </header>
      <main className="site-main">{children}</main>
    </>
  );
}
