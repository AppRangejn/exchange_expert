import { useState } from 'react';
import { useRouter } from 'next/navigation';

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

  const login = (email: string, password: string) => send('login', email, password);
  const register = (email: string, password: string) => send('register', email, password);

  async function logout() {
    await fetch('/api/auth', { method: 'DELETE' });
    setMessage({ ok: true, text: 'Ви вийшли' });
  }

  return { message, loading, login, register, logout };
}
