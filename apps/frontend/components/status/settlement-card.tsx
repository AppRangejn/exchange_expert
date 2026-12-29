import type { SettlementStatus } from '@/lib/status/types';

interface SettlementCardProps {
  settlement: SettlementStatus | null;
  tradesWaiting?: number | null; // known by the engines, not by settlement
}

// the queue of trades and whether the money adds up
export function SettlementCard({ settlement, tradesWaiting }: SettlementCardProps) {
  return (
    <section className="card">
      <h3>Розрахунки: {settlement ? 'працюють' : 'не відповідають'}</h3>
      <ul>
        <li>Угод чекає на відправку: {tradesWaiting ?? 'невідомо'}</li>
        {settlement && (
          <>
            <li>Угод у черзі: {settlement.queue?.notProcessed ?? 'невідомо'}</li>
            <li>Зламаних повідомлень: {settlement.queue?.dead ?? 'невідомо'}</li>
            <li>Проведено угод: {settlement.reconciliation?.trades ?? 'невідомо'}</li>
            <li>
              Гроші:{' '}
              {!settlement.reconciliation
                ? 'невідомо'
                : `${settlement.reconciliation.ok ? 'сходяться' : 'НЕ СХОДЯТЬСЯ'} (перевірено о ${new Date(settlement.reconciliation.checkedAt).toLocaleTimeString('uk-UA')})`}
            </li>
          </>
        )}
      </ul>
    </section>
  );
}
