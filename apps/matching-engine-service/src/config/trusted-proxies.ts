// Whose X-Forwarded-For header is believed: nginx is on a private network. If
// somebody connects from the internet directly, the header could be made up
export const TRUSTED_PROXIES = ['loopback', 'linklocal', 'uniquelocal'];
