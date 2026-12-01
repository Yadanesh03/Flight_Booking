import { dismissToast, useToasts } from '../lib/toast';

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-start justify-between gap-3 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${
            toast.kind === 'error' ? 'bg-rose-600' : toast.kind === 'success' ? 'bg-emerald-600' : 'bg-slate-800'
          }`}
        >
          <span>{toast.message}</span>
          <button type="button" className="opacity-80 hover:opacity-100" onClick={() => dismissToast(toast.id)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
