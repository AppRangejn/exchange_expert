import { useEffect } from 'react';

const REFRESH_MS = 3000;

// calls load at once and then every few seconds. A hidden tab does not ask,
// it catches up as soon as it is opened again.
// load must be wrapped in useCallback, otherwise every render restarts the
// timer and asks again at once
export function usePolling(load: () => unknown) {
  useEffect(() => {
    load();
    const refresh = () => {
      if (!document.hidden) load();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);
}
