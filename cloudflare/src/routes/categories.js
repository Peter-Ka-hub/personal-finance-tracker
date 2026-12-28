import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth.js';
import { categorySchema, parseJsonBody } from '../lib/validators.js';

const categories = new Hono();

categories.use('*', authMiddleware);

categories.get('/', async (c) => {
  const user = c.get('user');

  try {
    const { results } = await c.env.DB.prepare(
      `SELECT id, user_id AS userId, name, type, color, icon,
              created_at AS createdAt, updated_at AS updatedAt
       FROM categories
       WHERE user_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
      .bind(user.id)
      .all();

    return c.json(results, 200);
  } catch (err) {
    console.error('[cloudflare-worker] Błąd pobierania kategorii:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

categories.post('/', async (c) => {
  const parsed = await parseJsonBody(c, categorySchema);
  if (!parsed.ok) return parsed.response;

  const user = c.get('user');
  const { name, type, color = null, icon = null } = parsed.data;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await c.env.DB.prepare(
      `INSERT INTO categories (id, user_id, name, type, color, icon, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, user.id, name, type, color, icon, now, now)
      .run();

    return c.json(
      {
        id,
        userId: user.id,
        name,
        type,
        color,
        icon,
        createdAt: now,
        updatedAt: now,
      },
      201
    );
  } catch (err) {
    console.error('[cloudflare-worker] Błąd dodawania kategorii:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

categories.delete('/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');

  try {
    const result = await c.env.DB.prepare(
      'DELETE FROM categories WHERE id = ? AND user_id = ?'
    )
      .bind(id, user.id)
      .run();

    if ((result.meta?.changes ?? 0) === 0) {
      return c.json({ message: 'Kategoria nie znaleziona lub brak dostępu' }, 404);
    }

    return c.json({ message: 'Kategoria usunięta', id }, 200);
  } catch (err) {
    console.error('[cloudflare-worker] Błąd usuwania kategorii:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

export default categories;
