import { useId } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { Theme } from '../lib/theme';

const choices = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const;

/**
 * Segmented light, dark and system switch built on native radio inputs,
 * so arrow keys, focus and screen readers work without extra scripting.
 */
export function ThemeSelect({ theme, onChange, compact = false }: {
  theme: Theme;
  onChange: (theme: Theme) => void;
  compact?: boolean;
}) {
  const name = useId();
  const groupLabel = compact ? 'Quick appearance' : 'Appearance';

  return (
    <div role="radiogroup" aria-label={groupLabel} className={compact ? 'theme-switch theme-switch--compact' : 'theme-switch'}>
      {choices.map(({ value, label, Icon }) => (
        <label key={value} className="theme-option" title={compact ? `${label} theme` : undefined}>
          <input type="radio" name={name} value={value} checked={theme === value} onChange={() => onChange(value)} />
          <Icon size={compact ? 16 : 17} aria-hidden="true" />
          <span className={compact ? 'sr-only' : undefined}>{label}</span>
        </label>
      ))}
    </div>
  );
}
