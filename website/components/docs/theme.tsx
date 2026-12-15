'use client';

import { Monitor, Moon, Sun } from 'lucide-react';

const themes = [
  ['light', 'Light', Sun],
  ['system', 'Use system theme', Monitor],
  ['dark', 'Dark', Moon],
] as const;

export function SiteTheme() {
  return (
    <fieldset className="docs-theme" aria-label="Color theme">
      {themes.map(([value, label, Icon]) => (
        <label key={value} title={label}>
          <input
            type="radio"
            name="docs-theme"
            value={value}
            aria-label={label}
            defaultChecked={value === 'system'}
            onChange={() => {
              try {
                localStorage.setItem('supacms.docs.theme', value);
              } catch {
                // CSS still follows the checked radio when storage is blocked.
              }
            }}
          />
          <Icon size={16} aria-hidden="true" />
        </label>
      ))}
      {/* Restore the selection before the reading area paints. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `try {
        const theme = localStorage.getItem('supacms.docs.theme');
        for (const input of document.getElementsByName('docs-theme')) {
          if (input.value === theme) input.checked = true;
        }
      } catch {}`,
        }}
      />
    </fieldset>
  );
}
