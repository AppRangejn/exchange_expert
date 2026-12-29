'use client';

import { useCallback, useState } from 'react';
import { EngineCard } from '@/components/status/engine-card';
import { SettlementCard } from '@/components/status/settlement-card';
import { usePolling } from '@/hooks/use-polling';
import type { Status } from '@/lib/status/types';

export default function StatusPage() {
  const [status, setStatus] = useState<Status | null>(null); // null = still loading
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

  if (!status) {
    return (
      <main>
        <p className="muted">{error ? 'Помилка' : 'Завантаження…'}</p>
      </main>
    );
  }

  const { engines, settlement } = status;
  return (
    <main>
      <h1>Стан біржі</h1>
      {error && <p className="message error">Не вдалося оновити, дані можуть бути старі</p>}

      {engines.map((engine, i) => (
        <EngineCard key={i} engine={engine} number={i + 1} />
      ))}
      {/* the table is shared, any live engine knows the number */}
      <SettlementCard
        settlement={settlement}
        tradesWaiting={engines.find((e) => e)?.tradesWaitingToPublish}
      />
    </main>
  );
}
