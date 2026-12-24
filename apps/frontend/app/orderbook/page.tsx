'use client';

import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { TICKERS } from '@/lib/instruments';

interface Level {
  price: string;
  quantity: string;
}

interface BookState {
  seq: number;
  bids: Level[];
  asks: Level[];
}

// only the price levels which changed, quantity 0 = the level is gone
interface BookDelta {
  prevSeq: number;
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

const DEFAULT_INSTRUMENT = TICKERS[0];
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

// bids go from the highest price down, asks from the lowest up
function applyChanges(levels: Level[], changes: Level[], side: 'buy' | 'sell'): Level[] {
  const byPrice = new Map(levels.map((l) => [l.price, l]));
  for (const change of changes) {
    if (Number(change.quantity) === 0) byPrice.delete(change.price);
    else byPrice.set(change.price, change);
  }
  const direction = side === 'buy' ? -1 : 1;
  return [...byPrice.values()].sort((a, b) => direction * (Number(a.price) - Number(b.price)));
}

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
      setInputError('Лише латинські літери й цифри, до 12 символів');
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

    // the book as it is on the screen, null while waiting for a full one
    let current: BookState | null = null;

    function show(next: BookState) {
      current = next;
      setBook(next);
      setStatus('live');
    }

    // we missed something: ask for the full book again
    function resync() {
      current = null;
      setStatus('stale');
      socket.emit('subscribe', instrument);
    }

    socket.on('connect', () => {
      setError(null);
      socket.emit('subscribe', instrument);
    });
    // always accepted: after a server restart the numbering starts over
    socket.on('snapshot', show);
    // a full book sent to everybody: fine if it is newer than ours
    socket.on('book', (data: BookState) => {
      if (current && data.seq > current.seq) show(data);
    });
    socket.on('delta', (data: BookDelta) => {
      if (!current || data.seq <= current.seq) return; // old or not needed yet
      // changes fit only the book they were counted from
      if (data.prevSeq !== current.seq) return resync();
      show({
        seq: data.seq,
        bids: applyChanges(current.bids, data.bids, 'buy'),
        asks: applyChanges(current.asks, data.asks, 'sell'),
      });
    });
    // the newest number, repeated: are we behind?
    socket.on('head', (seq: number) => {
      if (current && seq > current.seq) resync();
    });
    socket.on('trades', (data: Trade[]) => setTrades((old) => mergeTrades(old, data)));
    socket.on('trade', (data: Trade) => setTrades((old) => mergeTrades(old, [data])));
    socket.on('connect_error', () => {
      setStatus('reconnecting');
      setError('Немає зв’язку з сервером, пробуємо ще');
    });
    socket.on('disconnect', () => {
      current = null;
      setStatus('reconnecting');
    });
    // the server may be unable to answer (owner is changing): ask again
    const retry = setInterval(() => {
      if (socket.connected && current === null) socket.emit('subscribe', instrument);
    }, 2000);

    return () => {
      clearInterval(retry);
      socket.disconnect();
    };
  }, [instrument]);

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
                  <td className="num">{Number(l.quantity)}</td>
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
                  <td className="num">{Number(t.quantity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
