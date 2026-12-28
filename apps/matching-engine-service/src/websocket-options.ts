// Used by both gateways: they share one socket.io server, and Nest takes the
// settings of the gateway which starts first.
//
// A hung server does not close its connections. The page notices it only when
// no ping comes for pingInterval + pingTimeout, and until then it shows an old
// book as "live". The default is 45 s, here it is 10 s
export const WEBSOCKET_OPTIONS = {
  cors: { origin: '*' },
  pingInterval: 5000,
  pingTimeout: 5000,
};
