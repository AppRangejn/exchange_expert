// Where the browser opens the websocket. Next.js puts the value in during the
// build and only finds the full name, so do not shorten or destructure it
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001';
