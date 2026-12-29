'use client';

import { useState } from 'react';
import { useAuth } from '@/hooks/auth/use-auth';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { message, loading, login, register, logout } = useAuth();

  return (
    <main className="narrow">
      <h1>Вхід</h1>
      <div className="card">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            login(email, password);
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
                if (e.currentTarget.form?.reportValidity()) register(email, password);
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
