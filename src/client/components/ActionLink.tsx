import { ArrowUpRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

export function ActionLink({ to, label, icon: Icon, primary = false }: {
  to: string;
  label: string;
  icon: LucideIcon;
  primary?: boolean;
}) {
  return (
    <Link to={to} className={primary ? 'action-link action-link-primary' : 'action-link'}>
      <Icon aria-hidden="true" size={23} strokeWidth={1.5} />
      <span>{label}</span>
      <ArrowUpRight aria-hidden="true" size={18} />
    </Link>
  );
}
