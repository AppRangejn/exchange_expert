'use client';

import Link from 'next/link';
import { useWallet } from '@/hooks/wallet/use-wallet';
import { short } from '@/lib/numbers';

const CASH = '$CASH';

export default function WalletPage() {
  const { balances, error, loggedOut, live } = useWallet();

  if (loggedOut) {
    return (
      <main className="narrow">
        <h1>Гаманець</h1>
        <p>
          <Link href="/login">Увійдіть</Link>, щоб побачити свій гаманець
        </p>
      </main>
    );
  }

  // money first, the rest keeps its order
  const rows = [...(balances ?? [])].sort(
    (a, b) => Number(b.asset === CASH) - Number(a.asset === CASH),
  );

  return (
    <main className="narrow">
      <h1>Гаманець</h1>
      <p className="muted">Оновлення: {live ? 'наживо' : 'підключаємось…'}</p>
      {error && <p className="message error">Не вдалося оновити: {error}</p>}
      {balances === null ? (
        !error && <p>Завантаження…</p>
      ) : (
        <>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th />
                  <th className="num">Доступно</th>
                  <th className="num">Заброньовано</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.asset}>
                    <td>{b.asset === CASH ? <b>Гроші</b> : b.asset}</td>
                    <td className="num">{short(b.available)}</td>
                    <td className="num">{short(b.reserved)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            <small>
              Заброньоване чекає у відкритих <Link href="/my-orders">заявках</Link>. Скасуйте
              заявку, і воно знову стане доступним.
            </small>
          </p>
          <p className="muted">
            <small>
              Кожен починає з 1 000 000 грошей, 1000 AAPL, 1000 TSLA і 10 BTC. Кошти тестові.
            </small>
          </p>
        </>
      )}
    </main>
  );
}
