import Link from 'next/link';
import './globals.css';

// Built for every request: each answer has its own nonce, see middleware.ts
export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Mini Exchange',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="uk">
      <body>
        <nav>
          <Link href="/orderbook">Книга заявок</Link>
          <Link href="/orders">Подати заявку</Link>
          <Link href="/my-orders">Мої заявки</Link>
          <Link href="/wallet">Гаманець</Link>
          <Link href="/status">Стан</Link>
          <Link href="/login">Вхід</Link>
        </nav>
        {children}
      </body>
    </html>
  );
}
