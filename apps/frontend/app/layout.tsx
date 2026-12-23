import Link from 'next/link';

export const metadata = {
  title: 'Mini Exchange — starter',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="uk">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0 }}>
        <nav style={{ display: 'flex', gap: 16, justifyContent: 'center', padding: 12 }}>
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
