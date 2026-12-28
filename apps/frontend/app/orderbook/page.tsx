'use client';

import { useState } from 'react';
import { useLiveBook } from '@/hooks/orderbook/use-live-book';
import { INSTRUMENT_HINT, INSTRUMENT_PATTERN, TICKERS } from '@/lib/instruments';
import { short } from '@/lib/numbers';
import type { Level } from '@/lib/orderbook/types';

const DEFAULT_INSTRUMENT = TICKERS[0];

export default function OrderBookPage() {
  const [instrument, setInstrument] = useState(DEFAULT_INSTRUMENT);
  const [typed, setTyped] = useState(DEFAULT_INSTRUMENT);
  const [inputError, setInputError] = useState<string | null>(null);

  function pick(name: string) {
    setInputError(null);
    setTyped(name);
    setInstrument(name);
  }

  function show(e: React.FormEvent) {
    e.preventDefault();
    const name = typed.trim().toUpperCase();
    if (!INSTRUMENT_PATTERN.test(name)) {
      setInputError(INSTRUMENT_HINT);
      return;
    }
    pick(name);
  }

  return (
    <main>
      <h1>Order Book — {instrument}</h1>
      <form className="card row" onSubmit={show}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Інструмент" />
        <button type="submit">Показати</button>
        {TICKERS.map((t) => (
          <button key={t} type="button" aria-pressed={t === instrument} onClick={() => pick(t)}>
            {t}
          </button>
        ))}
      </form>
      {inputError && <p className="message error">{inputError}</p>}
      {/* a new key = a new component: nothing is left from the previous instrument */}
      <LiveBook key={instrument} instrument={instrument} />
    </main>
  );
}

// its own connection (see useLiveBook), so updates of another instrument cannot arrive here
function LiveBook({ instrument }: { instrument: string }) {
  const { book, trades, status, error } = useLiveBook(instrument);

  function levels(title: string, rows: Level[], side: 'buy' | 'sell') {
    return (
      <div className="card">
        <h3 className={side}>{title}</h3>
        {rows.length === 0 ? (
          <p className="muted">Порожньо</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th className="num">Ціна</th>
                <th className="num">Кількість</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.price}>
                  <td className={`num ${side}`}>{l.price}</td>
                  <td className="num">{short(l.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }

  return (
    <>
      <p className="muted">Статус з&apos;єднання: {status}</p>
      {error && <p className="message error">{error}</p>}
      {book === null ? (
        <p className="muted">Завантаження книги…</p>
      ) : (
        <div className="columns">
          {levels('Bids (купують)', book.bids, 'buy')}
          {levels('Asks (продають)', book.asks, 'sell')}
        </div>
      )}
      <div className="card">
        <h3>Останні угоди</h3>
        {trades === null ? (
          <p className="muted">Завантаження угод…</p>
        ) : trades.length === 0 ? (
          <p className="muted">Угод ще не було</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Час</th>
                <th className="num">Ціна</th>
                <th className="num">Кількість</th>
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => (
                <tr key={t.id}>
                  <td>{new Date(t.executedAt).toLocaleTimeString('uk-UA')}</td>
                  <td className="num">{t.price}</td>
                  <td className="num">{short(t.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
