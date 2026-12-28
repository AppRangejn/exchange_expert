'use client';

import { useState } from 'react';
import { checkOrder } from '@/lib/check-order';
import { TICKERS } from '@/lib/instruments';

// people here often type a comma: "230,5" means 230.5
const toNumber = (text: string) => Number(text.replace(',', '.'));

export default function OrdersPage() {
  const [instrument, setInstrument] = useState(TICKERS[0]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // while an order is on its way the button is off: a double click must not
  // place two orders
  const [sending, setSending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const problem = checkOrder(instrument, toNumber(price), toNumber(quantity));
    if (problem) {
      setResult({ ok: false, text: problem });
      return;
    }
    setSending(true);
    setResult(null);
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instrument,
          side,
          price: toNumber(price),
          quantity: toNumber(quantity),
        }),
      });
      const data = await res.json();
      // show what the server says: not logged in, bad price...
      if (!res.ok) throw new Error(data.error);
      const trades = data;
      setResult({ ok: true, text: `Заявку прийнято. Угод: ${trades.length}` });
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message });
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="narrow">
      <h1>Подати заявку</h1>
      <div className="card">
        <form className="stack" onSubmit={onSubmit}>
          <label>
            Інструмент
            <input
              value={instrument}
              onChange={(e) => setInstrument(e.target.value.toUpperCase())}
            />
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
          <button type="submit" disabled={sending}>
            {sending ? 'Відправляємо…' : 'Подати'}
          </button>
        </form>
        {result && <p className={`message ${result.ok ? 'ok' : 'error'}`}>{result.text}</p>}
      </div>
    </main>
  );
}
