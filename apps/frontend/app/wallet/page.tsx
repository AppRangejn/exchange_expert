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

  const cash = balances?.find((b) => b.asset === CASH);
  const instruments = balances?.filter((b) => b.asset !== CASH) ?? [];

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
            <b>Гроші: {cash ? short(cash.balance) : 0}</b>
          </div>
          <div className="card">
            <h3>Інструменти</h3>
            {instruments.length === 0 ? (
              <p className="muted">Порожньо</p>
            ) : (
              <table>
                <tbody>
                  {instruments.map((b) => (
                    <tr key={b.asset}>
                      <td>{b.asset}</td>
                      <td className="num">{short(b.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="muted">
            <small>
              Усі починають з нуля, тому після купівлі грошей стає менше нуля, а після продажу
              менше нуля стає інструмент.
            </small>
          </p>
        </>
      )}
    </main>
  );
}
