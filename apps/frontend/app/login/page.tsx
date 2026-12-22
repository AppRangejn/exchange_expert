'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function send(mode: 'login' | 'register') {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, email, password }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      router.push('/orders');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    await fetch('/api/auth', { method: 'DELETE' });
    setError('Ви вийшли');
  }

  return (
    <main style={{ maxWidth: 360, margin: '60px auto' }}>
      <h1>Вхід</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send('login');
        }}
      >
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email"
          required
        />
        <br />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Пароль (від 8 символів)"
          required
        />
        <br />
        <button type="submit" disabled={loading}>
          Увійти
        </button>{' '}
        <button type="button" disabled={loading} onClick={() => send('register')}>
          Зареєструватись
        </button>{' '}
        <button type="button" onClick={logout}>
          Вийти
        </button>
      </form>
      {error && <p>{error}</p>}
    </main>
  );
}
