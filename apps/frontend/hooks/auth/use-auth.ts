import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ask } from '@/lib/ask';

// log in, register and log out, with the message for the user. The tokens stay
// in cookies which the page cannot read
export function useAuth() {
  const router = useRouter();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function send(mode: 'login' | 'register', email: string, password: string) {
    setMessage(null);
    setLoading(true);
    try {
      const { ok, data } = await ask('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, email, password }),
      });
      if (!ok) throw new Error(data.error);
      router.push('/orders');
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }

  const login = (email: string, password: string) => send('login', email, password);
  const register = (email: string, password: string) => send('register', email, password);

  async function logout() {
    setMessage(null);
    try {
      const res = await fetch('/api/auth', { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setMessage({ ok: true, text: 'Ви вийшли' });
    } catch {
      // the cookies are still here, so the user must know
      setMessage({ ok: false, text: 'Не вдалося вийти, спробуйте ще' });
    }
  }

  return { message, loading, login, register, logout };
}
