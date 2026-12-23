import type { Toast } from '../lib/ui';

interface Props {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}

export default function Toasts({ toasts, onDismiss }: Props) {
  return (
    <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          {t.msg}
          {t.action && (
            <button className="toast-action" onClick={() => { t.action!(); onDismiss(t.id); }}>
              {t.actionLabel}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
