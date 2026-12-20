import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router';
import type { LinkProps } from 'react-router';
import type { LucideIcon } from 'lucide-react';
import { lkr } from '../lib/format';
import { AlertCircle, CircleHelp, LoaderCircle, Search } from 'lucide-react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'icon' | 'ghost';
  /** Colour cue for the action's effect; the text label always carries the meaning. */
  tone?: 'default' | 'success' | 'danger';
  size?: 'md' | 'sm';
  icon?: LucideIcon;
  busy?: boolean;
};

export function buttonClass({ variant = 'secondary', tone = 'default', size = 'md' }: Pick<ButtonProps, 'variant' | 'tone' | 'size'> = {}) {
  return ['button', `button--${variant}`, tone !== 'default' && `button--${tone}`, size === 'sm' && 'button--sm'].filter(Boolean).join(' ');
}

export function Button({ variant = 'secondary', tone, size, icon: Icon, busy = false, type = 'button', className = '', children, ...props }: ButtonProps) {
  const iconSize = size === 'sm' ? 15 : 17;
  return (
    <button type={type} aria-busy={busy || undefined} {...props} className={`${buttonClass({ variant, tone, size })} ${className}`}>
      {busy ? <LoaderCircle size={iconSize} aria-hidden="true" className="motion-safe:animate-spin" />
        : Icon && <Icon size={iconSize} aria-hidden="true" />}
      {children}
    </button>
  );
}

/** A navigation link styled as a compact action, for row and panel shortcuts. */
export function ActionLink({ icon: Icon, iconEnd = false, children, className = '', ...props }: LinkProps & { icon?: LucideIcon; iconEnd?: boolean }) {
  const glyph = Icon && <Icon size={15} aria-hidden="true" />;
  return (
    <Link {...props} className={`action-link ${className}`}>
      {!iconEnd && glyph}
      <span>{children}</span>
      {iconEnd && glyph}
    </Link>
  );
}

/** Groups row actions so they wrap tidily and keep a consistent gap. */
export function ActionGroup({ children }: { children: ReactNode }) {
  return <div className="action-group">{children}</div>;
}

/** Crew member with the earnings saved on a confirmed trip, or a dash before confirmation. */
export function CrewCell({ name, earnings }: { name?: string | null; earnings?: string | null }) {
  return (
    <span className="crew-cell">
      <span>{name ?? '—'}</span>
      <span className="crew-amount">{earnings ? lkr(earnings) : '—'}</span>
    </span>
  );
}

export function StatusBadge({ children, tone = 'neutral' }: {
  children: ReactNode;
  tone?: 'positive' | 'warning' | 'negative' | 'neutral';
}) {
  return <span className={`status-badge status-badge--${tone}`}>{children}</span>;
}

export function Feedback({ kind, title, description, action }: {
  kind: 'empty' | 'error' | 'loading';
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  const Icon = { empty: CircleHelp, error: AlertCircle, loading: LoaderCircle }[kind];
  return (
    <div className="feedback" role={kind === 'error' ? 'alert' : kind === 'loading' ? 'status' : undefined}>
      <Icon aria-hidden="true" size={22} className={kind === 'loading' ? 'motion-safe:animate-spin' : undefined} />
      <div>
        <p className="font-semibold">{title}</p>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function SearchField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="search-field">
      <Search size={17} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input type="search" placeholder={label} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}
