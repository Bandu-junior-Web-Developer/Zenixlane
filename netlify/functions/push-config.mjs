
import { json } from './lib/shared.mjs';
export default async () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  if (!publicKey) return json(503, { error: 'not_configured' });
  return json(200, { publicKey });
};
export const config = { path: '/.netlify/functions/push-config' };
