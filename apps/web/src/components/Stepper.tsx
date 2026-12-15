import { CheckIcon } from './icons';

const STEPS = ['Choose flight', 'Pick seats', 'Passengers & pay', 'E-ticket'] as const;

/** Booking progress indicator. `current` is 0-based. */
export function Stepper({ current }: { current: number }) {
  return (
    <ol className="no-print flex items-center gap-2 overflow-x-auto text-xs font-semibold sm:text-sm" aria-label="Booking progress">
      {STEPS.map((label, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={label} className="flex shrink-0 items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] ${
                done ? 'bg-emerald-500 text-white' : active ? 'bg-brand-600 text-white ring-4 ring-brand-100' : 'bg-slate-200 text-slate-500'
              }`}
              aria-current={active ? 'step' : undefined}
            >
              {done ? <CheckIcon size={14} /> : index + 1}
            </span>
            <span className={active ? 'text-slate-900' : 'text-slate-500'}>{label}</span>
            {index < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-slate-300 sm:w-10" />}
          </li>
        );
      })}
    </ol>
  );
}
