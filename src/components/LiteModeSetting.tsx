import { useEffect, useState } from 'react';
import { Feather } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  isLite,
  litePreference,
  onLiteChange,
  setLitePreference,
  weakDeviceReasons,
  type LitePreference,
} from '@/lib/liteMode';

const CHOICES: { value: LitePreference; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

/** Settings row for light mode (src/lib/liteMode.ts). The choice is kept on this device only. */
export function LiteModeSetting() {
  const [pref, setPref] = useState<LitePreference>(litePreference);
  const [on, setOn] = useState(isLite);

  useEffect(
    () =>
      onLiteChange(() => {
        setPref(litePreference());
        setOn(isLite());
      }),
    [],
  );

  const reasons = weakDeviceReasons();
  const status =
    pref === 'auto'
      ? on
        ? `On by itself for this device${reasons.length ? ` (${reasons.join(', ')})` : ''}.`
        : 'Off: this device runs the full version easily.'
      : on
        ? 'On for this device.'
        : 'Off for this device.';

  return (
    <div className="flex items-start gap-3 p-4 rounded-xl bg-muted/50">
      <div className={cn('p-2 rounded-full', on ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground')}>
        <Feather className="w-5 h-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">Light mode</p>
        <p className="text-xs text-muted-foreground">
          Same music, pages and pictures. Moving backgrounds, animations and autoplaying clips stay still, so a
          small or older device runs cooler and smoother. {status}
        </p>
        <div role="radiogroup" aria-label="Light mode" className="mt-3 inline-flex rounded-lg border border-border p-0.5">
          {CHOICES.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={pref === c.value}
              onClick={() => setLitePreference(c.value)}
              className={cn(
                'min-h-[36px] rounded-md px-3 text-xs font-medium',
                pref === c.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
