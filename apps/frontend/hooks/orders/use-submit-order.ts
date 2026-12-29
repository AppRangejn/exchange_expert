import { useState } from 'react';
import { checkOrder } from '@/lib/orders/check-order';

// what the user typed, still as text
export interface OrderForm {
  instrument: string;
  side: 'buy' | 'sell';
  price: string;
  quantity: string;
}

// people here often type a comma: "230,5" means 230.5
const toNumber = (text: string) => Number(text.replace(',', '.'));

// checks an order, sends it and keeps the message for the user
export function useSubmitOrder() {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // while an order is on its way the button is off: a double click must not
  // place two orders
  const [sending, setSending] = useState(false);

  async function submit(form: OrderForm) {
    if (sending) return;
    const { instrument, side } = form;
    const price = toNumber(form.price);
    const quantity = toNumber(form.quantity);

    const problem = checkOrder(instrument, price, quantity);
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
        body: JSON.stringify({ instrument, side, price, quantity }),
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

  return { result, sending, submit };
}
