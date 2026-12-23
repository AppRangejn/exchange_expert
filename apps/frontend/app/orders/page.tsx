'use client';

import { useState } from 'react';
import { TICKERS } from '@/lib/instruments';

export default function OrdersPage() {
  const [instrument, setInstrument] = useState(TICKERS[0]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setResult(null);
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instrument,
          side,
          price: Number(price),
          quantity: Number(quantity),
        }),
      });
      const data = await res.json();
      // show what the server says: not logged in, bad price...
      if (!res.ok) throw new Error(data.error);
      const trades = data;
      setResult({ ok: true, text: `Заявку прийнято. Угод: ${trades.length}` });
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message });
    }
  }

  return (
    <main className="narrow">
      <h1>Подати заявку</h1>
      <div className="card">
        <form className="stack" onSubmit={onSubmit}>
          <label>
            Інструмент
            <input value={instrument} onChange={(e) => setInstrument(e.target.value)} />
          </label>
          <div className="row">
            {TICKERS.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={t === instrument}
                onClick={() => setInstrument(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <label>
            Напрям
            <select value={side} onChange={(e) => setSide(e.target.value as 'buy' | 'sell')}>
              <option value="buy">Купівля (buy)</option>
              <option value="sell">Продаж (sell)</option>
            </select>
          </label>
          <label>
            Ціна
            <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" />
          </label>
          <label>
            Кількість
            <input
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              inputMode="decimal"
            />
          </label>
          <button type="submit">Подати</button>
        </form>
        {result && <p className={`message ${result.ok ? 'ok' : 'error'}`}>{result.text}</p>}
      </div>
    </main>
  );
}
