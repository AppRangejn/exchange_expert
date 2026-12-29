import { useCallback, useState } from 'react';
import { usePolling } from '@/hooks/use-polling';
import type { Status } from '@/lib/status/types';

// the state of all services, asked again every few seconds
export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null); // null = still loading
  // the last request failed; the older status stays on the screen
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/status');
      if (!res.ok) throw new Error();
      setStatus(await res.json());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  usePolling(load);

  return { status, error };
}
