// 32 random letters and digits. Not crypto.randomUUID(): without https a browser
// has it only on localhost
export function newOrderId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
