'use client';

import { useState } from 'react';
import { LevelsTable } from '@/components/orderbook/levels-table';
import { TradesTable } from '@/components/orderbook/trades-table';
import { useLiveBook } from '@/hooks/orderbook/use-live-book';
import { INSTRUMENT_HINT, INSTRUMENT_PATTERN, TICKERS } from '@/lib/instruments';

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

  return (
    <>
      <p className="muted">Статус з&apos;єднання: {status}</p>
      {error && <p className="message error">{error}</p>}
      {book === null ? (
        <p className="muted">Завантаження книги…</p>
      ) : (
        <div className="columns">
          <LevelsTable title="Bids (купують)" rows={book.bids} side="buy" />
          <LevelsTable title="Asks (продають)" rows={book.asks} side="sell" />
        </div>
      )}
      <TradesTable trades={trades} />
    </>
  );
}
