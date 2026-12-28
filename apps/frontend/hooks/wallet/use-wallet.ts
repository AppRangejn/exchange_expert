import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import type { Balance } from '@/lib/wallet/types';

// signals can get lost (server lost Redis), so also look from time to time
const RELOAD_MS = 30_000;

// the balances of the logged in user, reloaded when the server says they changed
export function useWallet() {
  const [balances, setBalances] = useState<Balance[] | null>(null); // null = still loading
  const [error, setError] = useState<string | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let closed = false;
    let loading = false;
    let again = false; // a signal came while we were loading

    // one request at a time, so an old answer cannot replace a newer one
    async function load() {
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      try {
        const res = await fetch('/api/wallet');
        const data = await res.json();
        if (closed) return;
        setLoggedOut(res.status === 401);
        if (!res.ok) throw new Error(data.error);
        setBalances(data);
        setError(null);
      } catch (err) {
        if (!closed) setError((err as Error).message);
      } finally {
        loading = false;
        if (again && !closed) {
          again = false;
          load();
        }
      }
    }

    const wsUrl = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001';
    const socket: Socket = io(wsUrl, { transports: ['websocket'] });
    let watching = false;

    async function watch() {
      try {
        const res = await fetch('/api/wallet/ticket', { method: 'POST' });
        if (!res.ok) return;
        const { ticket } = await res.json();
        socket.emit('watch-wallet', ticket, (answer: { ok: boolean }) => {
          watching = answer.ok;
          setLive(answer.ok);
          load(); // something could change before we started to listen
        });
      } catch {
        // the timer below tries again
      }
    }

    load();
    socket.on('connect', watch);
    socket.on('wallet-changed', load);
    socket.on('disconnect', () => {
      watching = false;
      setLive(false);
    });
    const timer = setInterval(() => {
      load();
      if (socket.connected && !watching) watch();
    }, RELOAD_MS);

    return () => {
      closed = true;
      clearInterval(timer);
      socket.disconnect();
    };
  }, []);

  return { balances, error, loggedOut, live };
}
