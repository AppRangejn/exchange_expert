// the access token lives in a cookie which page scripts cannot read
export const SESSION_COOKIE = 'session';
export const SESSION_SECONDS = 15 * 60; // lifetime of the engine access token

export const cookieOptions = {
  httpOnly: true, // not visible to JavaScript, so XSS cannot steal it
  sameSite: 'strict' as const, // other sites cannot send orders in your name
  // https only; set COOKIE_SECURE=false for local http
  secure: process.env.COOKIE_SECURE !== 'false',
  path: '/',
};
