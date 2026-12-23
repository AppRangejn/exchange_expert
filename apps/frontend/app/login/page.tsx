'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function send(mode: 'login' | 'register') {
    setMessage(null);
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
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    await fetch('/api/auth', { method: 'DELETE' });
    setMessage({ ok: true, text: 'Ви вийшли' });
  }

  return (
    <main className="narrow">
      <h1>Вхід</h1>
      <div className="card">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            send('login');
          }}
        >
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>
            Пароль
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="від 8 символів"
              required
            />
          </label>
          <div className="row">
            <button type="submit" className="grow" disabled={loading}>
              Увійти
            </button>
            <button
              type="button"
              className="grow"
              disabled={loading}
              onClick={(e) => {
                // the same check of the fields as for "submit"
                if (e.currentTarget.form?.reportValidity()) send('register');
              }}
            >
              Зареєструватись
            </button>
            <button type="button" onClick={logout}>
              Вийти
            </button>
          </div>
        </form>
        {message && <p className={`message ${message.ok ? 'ok' : 'error'}`}>{message.text}</p>}
      </div>
    </main>
  );
}
