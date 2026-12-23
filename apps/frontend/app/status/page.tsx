'use client';

import { useEffect, useState } from 'react';

interface Book {
  instrument: string;
  bidLevels: number;
  askLevels: number;
  bestBid: string | null;
  bestAsk: string | null;
}

interface Status {
  engines: ({ instance: string; tradesWaitingToPublish: number; books: Book[] } | null)[];
  settlement: {
    queue: { notProcessed: number; dead: number };
    reconciliation: { ok: boolean; trades: number };
  } | null;
}

const REFRESH_MS = 3000;

export default function StatusPage() {
  const [status, setStatus] = useState<Status | null>(null); // null = still loading
  const [error, setError] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch('/api/status');
        if (!res.ok) throw new Error();
        setStatus(await res.json());
        setError(false);
      } catch {
        setError(true);
      }
    }
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  if (!status) return <p style={{ textAlign: 'center' }}>{error ? 'Помилка' : 'Завантаження…'}</p>;

  const { engines, settlement } = status;
  return (
    <main style={{ maxWidth: 640, margin: '60px auto' }}>
      <h1>Стан біржі</h1>
      {error && <p>Не вдалося оновити, дані можуть бути старі</p>}

      {engines.map((engine, i) => (
        <section key={i}>
          <h3>
            Сервер {engine?.instance ?? i + 1}: {engine ? 'працює' : 'не відповідає'}
          </h3>
          {engine &&
            (engine.books.length === 0 ? (
              <p>Не веде жодного інструмента</p>
            ) : (
              <table cellPadding={6}>
                <thead>
                  <tr>
                    <th>Інструмент</th>
                    <th>Рівнів купівлі</th>
                    <th>Рівнів продажу</th>
                    <th>Найкраща купівля</th>
                    <th>Найкращий продаж</th>
                  </tr>
                </thead>
                <tbody>
                  {engine.books.map((b) => (
                    <tr key={b.instrument}>
                      <td>{b.instrument}</td>
                      <td>{b.bidLevels}</td>
                      <td>{b.askLevels}</td>
                      <td>{b.bestBid ?? '—'}</td>
                      <td>{b.bestAsk ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
        </section>
      ))}

      <h3>Розрахунки: {settlement ? 'працюють' : 'не відповідають'}</h3>
      <ul>
        {/* the table is shared, any live engine knows the number */}
        <li>
          Угод чекає на відправку:{' '}
          {engines.find((e) => e)?.tradesWaitingToPublish ?? 'невідомо'}
        </li>
        {settlement && (
          <>
            <li>Угод у черзі: {settlement.queue.notProcessed}</li>
            <li>Зламаних повідомлень: {settlement.queue.dead}</li>
            <li>Проведено угод: {settlement.reconciliation.trades}</li>
            <li>Гроші: {settlement.reconciliation.ok ? 'сходяться' : 'НЕ СХОДЯТЬСЯ'}</li>
          </>
        )}
      </ul>
    </main>
  );
}
