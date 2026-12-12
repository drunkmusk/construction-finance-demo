// Password hashing with the platform's Web Crypto (PBKDF2-SHA256). Workers cap PBKDF2 at 100,000 iterations.
const ITERATIONS = 100000;
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations}, key, 256));
}
export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(await derive(password, salt, ITERATIONS))}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [kind, iterations, salt, hash] = stored.split('$');
  if (kind !== 'pbkdf2' || !salt || !hash) return false;
  const got = await derive(password, unb64(salt), Number(iterations)), want = unb64(hash);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ (want[i] ?? 0);
  return diff === 0;
}
let dummy: Promise<string> | null = null;
// Compared against when the email is unknown, so a wrong email and a wrong password take the same time.
export const dummyHash = () => (dummy ??= hashPassword('not-a-real-password'));
export function passwordProblem(password: string, email = '') {
  if (password.length < 10 || password.length > 200) return true;
  if (email && password.toLowerCase() === email.toLowerCase()) return true;
  if (/^(.)\1+$/.test(password)) return true;
  return false;
}
export const sha256Hex = async (value: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(b => b.toString(16).padStart(2, '0')).join('');
