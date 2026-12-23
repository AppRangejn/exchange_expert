'use client';

import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';

interface Level {
  price: string;
  quantity: string;
}

interface BookState {
  seq: number;
  bids: Level[];
  asks: Level[];
}

interface Trade {
  id: string;
  price: string;
  quantity: string;
  executedAt: string;
}

const DEFAULT_INSTRUMENT = 'ABC';
// the same rule as in the engine
const INSTRUMENT_PATTERN = /^[A-Z0-9]{1,12}$/;
const SHOWN_TRADES = 20;

// the history and live trades may overlap, so merge by id, newest first
function mergeTrades(old: Trade[] | null, incoming: Trade[]): Trade[] {
  const byId = new Map([...(old ?? []), ...incoming].map((t) => [t.id, t]));
  return [...byId.values()]
    .sort((a, b) => b.executedAt.localeCompare(a.executedAt))
    .slice(0, SHOWN_TRADES);
}

export default function OrderBookPage() {
  const [instrument, setInstrument] = useState(DEFAULT_INSTRUMENT);
  const [typed, setTyped] = useState(DEFAULT_INSTRUMENT);
  const [inputError, setInputError] = useState<string | null>(null);

  function show(e: React.FormEvent) {
    e.preventDefault();
    const name = typed.trim().toUpperCase();
    if (!INSTRUMENT_PATTERN.test(name)) {
      setInputError('Лише латинські літери й цифри, до 12 символів');
      return;
    }
    setInputError(null);
    setTyped(name);
    setInstrument(name);
  }

  return (
    <main style={{ maxWidth: 480, margin: '60px auto' }}>
      <h1>Order Book — {instrument}</h1>
      <form onSubmit={show}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Інструмент" />{' '}
        <button type="submit">Показати</button>
      </form>
      {inputError && <p>{inputError}</p>}
      {/* a new key = a new component: nothing is left from the previous instrument */}
      <LiveBook key={instrument} instrument={instrument} />
    </main>
  );
}

// its own connection, so updates of another instrument cannot arrive here
function LiveBook({ instrument }: { instrument: string }) {
  // null = still loading
  const [book, setBook] = useState<BookState | null>(null);
  const [trades, setTrades] = useState<Trade[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'connecting' | 'live' | 'stale' | 'reconnecting'>(
    'connecting',
  );

  useEffect(() => {
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001';
    const socket: Socket = io(wsUrl, { transports: ['websocket'] });

    // number of the last applied update, null while waiting for a full snapshot
    let lastSeq: number | null = null;

    socket.on('connect', () => {
      setError(null);
      socket.emit('subscribe', instrument);
    });
    // always accepted: after a server restart the numbering starts over
    socket.on('snapshot', (data: BookState) => {
      lastSeq = data.seq;
      setBook(data);
      setStatus('live');
    });
    socket.on('book', (data: BookState) => {
      if (lastSeq === null || data.seq <= lastSeq) return; // old or not needed yet
      if (data.seq !== lastSeq + 1) {
        // we missed something: ask for the full book again
        lastSeq = null;
        setStatus('stale');
        socket.emit('subscribe', instrument);
        return;
      }
      lastSeq = data.seq;
      setBook(data);
    });
    socket.on('trades', (data: Trade[]) => setTrades((old) => mergeTrades(old, data)));
    socket.on('trade', (data: Trade) => setTrades((old) => mergeTrades(old, [data])));
    socket.on('connect_error', () => {
      setStatus('reconnecting');
      setError('Немає зв’язку з сервером, пробуємо ще');
    });
    socket.on('disconnect', () => {
      lastSeq = null;
      setStatus('reconnecting');
    });
    // the server may be unable to answer (owner is changing): ask again
    const retry = setInterval(() => {
      if (socket.connected && lastSeq === null) socket.emit('subscribe', instrument);
    }, 2000);

    return () => {
      clearInterval(retry);
      socket.disconnect();
    };
  }, [instrument]);

  function levels(title: string, rows: Level[]) {
    return (
      <div>
        <h3>{title}</h3>
        {rows.length === 0 ? (
          <p>Порожньо</p>
        ) : (
          <ul>
            {rows.map((l) => (
              <li key={l.price}>
                {l.price} × {l.quantity}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <>
      <p>Статус з&apos;єднання: {status}</p>
      {error && <p>{error}</p>}
      {book === null ? (
        <p>Завантаження книги…</p>
      ) : (
        <div style={{ display: 'flex', gap: 32 }}>
          {levels('Bids (купують)', book.bids)}
          {levels('Asks (продають)', book.asks)}
        </div>
      )}
      <h3>Останні угоди</h3>
      {trades === null ? (
        <p>Завантаження угод…</p>
      ) : trades.length === 0 ? (
        <p>Угод ще не було</p>
      ) : (
        <ul>
          {trades.map((t) => (
            <li key={t.id}>
              {new Date(t.executedAt).toLocaleTimeString('uk-UA')}: {Number(t.quantity)} по {t.price}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
