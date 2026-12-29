'use client';

import { EngineCard } from '@/components/status/engine-card';
import { SettlementCard } from '@/components/status/settlement-card';
import { useStatus } from '@/hooks/status/use-status';

export default function StatusPage() {
  const { status, error } = useStatus();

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
