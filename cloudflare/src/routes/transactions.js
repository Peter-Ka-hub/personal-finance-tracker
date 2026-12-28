import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth.js';
import { transactionSchema, parseJsonBody } from '../lib/validators.js';

const transactions = new Hono();

transactions.use('*', authMiddleware);

transactions.get('/', async (c) => {
  const user = c.get('user');

  try {
    const { results } = await c.env.DB.prepare(
      `SELECT id, user_id AS userId, type, amount, category_id AS categoryId,
              description, date, created_at AS createdAt, updated_at AS updatedAt
       FROM transactions
       WHERE user_id = ?
       ORDER BY date DESC, created_at DESC, rowid DESC`
    )
      .bind(user.id)
      .all();

    return c.json(results, 200);
  } catch (err) {
    console.error('[cloudflare-worker] Błąd pobierania transakcji:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

transactions.post('/', async (c) => {
  const parsed = await parseJsonBody(c, transactionSchema);
  if (!parsed.ok) return parsed.response;

  const user = c.get('user');
  const { type, amount, categoryId, description, date } = parsed.data;
  const roundedAmount = Math.round(amount * 100) / 100;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await c.env.DB.prepare(
      `INSERT INTO transactions
         (id, user_id, type, amount, category_id, description, date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, user.id, type, roundedAmount, categoryId, description, date, now, now)
      .run();

    return c.json(
      {
        id,
        userId: user.id,
        type,
        amount: roundedAmount,
        categoryId,
        description,
        date,
        createdAt: now,
        updatedAt: now,
      },
      201
    );
  } catch (err) {
    console.error('[cloudflare-worker] Błąd dodawania transakcji:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

transactions.delete('/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');

  try {
    const result = await c.env.DB.prepare(
      'DELETE FROM transactions WHERE id = ? AND user_id = ?'
    )
      .bind(id, user.id)
      .run();

    if ((result.meta?.changes ?? 0) === 0) {
      return c.json({ message: 'Transakcja nie znaleziona lub brak dostępu' }, 404);
    }

    return c.json({ message: 'Transakcja usunięta', id }, 200);
  } catch (err) {
    console.error('[cloudflare-worker] Błąd usuwania transakcji:', err);
    return c.json({ message: 'Błąd serwera' }, 500);
  }
});

export default transactions;
