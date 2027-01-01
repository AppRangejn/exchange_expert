import { useRef, useState } from 'react';
import { ask } from '@/lib/ask';
import { checkOrder } from '@/lib/orders/check-order';
import { newOrderId } from '@/lib/orders/new-order-id';

// what the user typed, still as text
export interface OrderForm {
  instrument: string;
  side: 'buy' | 'sell';
  price: string;
  quantity: string;
}

// people here often type a comma: "230,5" means 230.5
const toNumber = (text: string) => Number(text.replace(',', '.'));

const NO_ANSWER =
  'Біржа не відповіла. Натисніть «Подати» ще раз: якщо заявку вже прийнято, друга не з’явиться';

// checks an order, sends it and keeps the message for the user
export function useSubmitOrder() {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // while an order is on its way the button is off: a double click must not
  // place two orders
  const [sending, setSending] = useState(false);

  // the order which has no good answer yet. Sent again unchanged, it keeps its
  // id, and the engine does not place it twice
  const attempt = useRef<{ order: string; id: string } | null>(null);

  async function submit(form: OrderForm) {
    if (sending) return;
    const { instrument, side } = form;
    const price = toNumber(form.price);
    const quantity = toNumber(form.quantity);

    const problem = checkOrder(price, quantity);
    if (problem) {
      setResult({ ok: false, text: problem });
      return;
    }
    const order = JSON.stringify([instrument, side, price, quantity]);
    if (attempt.current?.order !== order) attempt.current = { order, id: newOrderId() };
    const clientOrderId = attempt.current.id;

    setSending(true);
    setResult(null);
    try {
      const answer = await ask<unknown[]>('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instrument, side, price, quantity, clientOrderId }),
      }).catch(() => null);
      // nobody knows whether the order was saved
      if (!answer || answer.status === 504) throw new Error(NO_ANSWER);
      const { ok, data: trades } = answer;
      // show what the server says: not logged in, bad price...
      if (!ok) throw new Error(trades.error);
      attempt.current = null; // the same order again is a new one
      setResult({ ok: true, text: `Заявку прийнято. Угод: ${trades.length}` });
    } catch (err) {
      setResult({ ok: false, text: (err as Error).message });
    } finally {
      setSending(false);
    }
  }

  return { result, sending, submit };
}
