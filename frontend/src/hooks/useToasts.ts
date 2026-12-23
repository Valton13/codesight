import { useCallback, useRef, useState } from 'react';
import type { Toast, ToastFn } from '../lib/ui';

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const toast = useCallback<ToastFn>((msg, kind = 'info', action, actionLabel) => {
    const id = ++toastId.current;
    setToasts(cur => [...cur, { id, msg, kind, action, actionLabel }]);
    window.setTimeout(() => setToasts(cur => cur.filter(t => t.id !== id)), 5000);
  }, []);

  const dismiss = useCallback((id: number) => {
    setToasts(cur => cur.filter(t => t.id !== id));
  }, []);

  return { toasts, toast, dismiss };
}
