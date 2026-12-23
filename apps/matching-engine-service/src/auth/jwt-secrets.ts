// The only place which reads the token secrets. No default value
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export const accessSecret = () => required('JWT_ACCESS_SECRET');
export const refreshSecret = () => required('JWT_REFRESH_SECRET');
