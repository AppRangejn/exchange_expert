'use client';

import { useState } from 'react';
import { TickerButtons } from '@/components/ticker-buttons';
import { useSubmitOrder } from '@/hooks/orders/use-submit-order';
import { TICKERS } from '@/lib/instruments';

export default function OrdersPage() {
  const [instrument, setInstrument] = useState(TICKERS[0]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const { result, sending, submit } = useSubmitOrder();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit({ instrument, side, price, quantity });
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
            <TickerButtons selected={instrument} onPick={setInstrument} />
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
