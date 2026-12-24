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
  // a null field means the service runs but cannot read it now
  engines: ({ instance: string; tradesWaitingToPublish: number | null; books: Book[] } | null)[];
  settlement: {
    queue: { notProcessed: number; dead: number } | null;
    reconciliation: { ok: boolean; trades: number; checkedAt: string } | null;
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
    // a hidden tab does not ask, it catches up as soon as it is opened again
    const refresh = () => {
      if (!document.hidden) load();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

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
        <section key={i} className="card">
          <h3>
            Сервер {engine?.instance ?? i + 1}: {engine ? 'працює' : 'не відповідає'}
          </h3>
          {engine &&
            (engine.books.length === 0 ? (
              <p>Не веде жодного інструмента</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Інструмент</th>
                    <th className="num">Рівнів купівлі</th>
                    <th className="num">Рівнів продажу</th>
                    <th className="num">Найкраща купівля</th>
                    <th className="num">Найкращий продаж</th>
                  </tr>
                </thead>
                <tbody>
                  {engine.books.map((b) => (
                    <tr key={b.instrument}>
                      <td>{b.instrument}</td>
                      <td className="num">{b.bidLevels}</td>
                      <td className="num">{b.askLevels}</td>
                      <td className="num">{b.bestBid ?? '—'}</td>
                      <td className="num">{b.bestAsk ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
        </section>
      ))}

      <section className="card">
        <h3>Розрахунки: {settlement ? 'працюють' : 'не відповідають'}</h3>
        <ul>
          {/* the table is shared, any live engine knows the number */}
          <li>
            Угод чекає на відправку:{' '}
            {engines.find((e) => e)?.tradesWaitingToPublish ?? 'невідомо'}
          </li>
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
    </main>
  );
}
