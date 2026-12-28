import { Hono } from 'hono';
import { hashPassword, verifyPassword, signJwt } from '../lib/crypto.js';
import { DEFAULT_CATEGORIES } from '../lib/defaults.js';
import { registerSchema, loginSchema, parseJsonBody } from '../lib/validators.js';

const auth = new Hono();

auth.post('/register', async (c) => {
  const parsed = await parseJsonBody(c, registerSchema);
  if (!parsed.ok) return parsed.response;

  const { username, password } = parsed.data;

  try {
    const existing = await c.env.DB.prepare('SELECT id FROM users WHERE username = ?')
      .bind(username)
      .first();

    if (existing) {
      return c.json({ message: 'Użytkownik o takiej nazwie już istnieje' }, 400);
    }

    const userId = crypto.randomUUID();
    const hashedPassword = await hashPassword(password);
    const now = new Date().toISOString();

    // Insert user + 10 default categories atomically in a single D1 batch transaction
    const statements = [
      c.env.DB.prepare(
        'INSERT INTO users (id, username, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(userId, username, hashedPassword, now, now),
      ...DEFAULT_CATEGORIES.map((cat) =>
        c.env.DB.prepare(
          'INSERT INTO categories (id, user_id, name, type, color, icon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(
          crypto.randomUUID(),
          userId,
          cat.name,
          cat.type,
          cat.color,
          cat.icon,
          now,
          now
        )
      ),
    ];

    await c.env.DB.batch(statements);

    const token = await signJwt({ id: userId, username }, c.env.JWT_SECRET);
    return c.json({ token, username }, 201);
  } catch (err) {
    if (err?.message?.includes('UNIQUE constraint failed')) {
      return c.json({ message: 'Użytkownik o takiej nazwie już istnieje' }, 400);
    }
    console.error('[cloudflare-worker] Błąd rejestracji:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

auth.post('/login', async (c) => {
  const parsed = await parseJsonBody(c, loginSchema);
  if (!parsed.ok) return parsed.response;

  const { username, password } = parsed.data;

  try {
    const user = await c.env.DB.prepare(
      'SELECT id, username, password FROM users WHERE username = ?'
    )
      .bind(username)
      .first();

    if (!user) {
      return c.json({ message: 'Nieprawidłowa nazwa użytkownika lub hasło' }, 400);
    }

    const isMatch = await verifyPassword(password, user.password);
    if (!isMatch) {
      return c.json({ message: 'Nieprawidłowa nazwa użytkownika lub hasło' }, 400);
    }

    const token = await signJwt({ id: user.id, username: user.username }, c.env.JWT_SECRET);
    return c.json({ token, username: user.username }, 200);
  } catch (err) {
    console.error('[cloudflare-worker] Błąd logowania:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

export default auth;
