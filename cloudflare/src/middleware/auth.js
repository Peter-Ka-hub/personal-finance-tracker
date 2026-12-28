import { verifyJwt } from '../lib/crypto.js';

export async function authMiddleware(c, next) {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ message: 'Brak autoryzacji, token nie został dostarczony' }, 401);
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const payload = await verifyJwt(token, c.env.JWT_SECRET);
  if (!payload || !payload.id) {
    return c.json({ message: 'Nieprawidłowy token' }, 401);
  }

  c.set('user', payload);
  await next();
}
