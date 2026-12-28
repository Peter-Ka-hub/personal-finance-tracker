import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import authRoutes from './routes/auth.js';
import categoriesRoutes from './routes/categories.js';
import transactionsRoutes from './routes/transactions.js';

const app = new Hono();

app.use('*', secureHeaders());

// Optional CORS restriction when API is accessed cross-origin.
// When served together with Static Assets on the same Worker, requests are same-origin.
app.use('/api/*', async (c, next) => {
  const allowed = c.env?.CORS_ORIGIN;
  if (!allowed) {
    await next();
    return;
  }
  const origins = allowed.split(',').map((o) => o.trim()).filter(Boolean);
  return cors({ origin: origins })(c, next);
});

app.get('/health', (c) => c.json({ status: 'ok', service: 'cloudflare-worker' }, 200));

app.route('/api/auth', authRoutes);
app.route('/api/categories', categoriesRoutes);
app.route('/api/transactions', transactionsRoutes);

app.all('/api/*', (c) => c.json({ message: 'Nie znaleziono' }, 404));

app.all('*', async (c) => {
  if (c.env?.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.json({ message: 'Nie znaleziono' }, 404);
});

app.onError((err, c) => {
  console.error('[cloudflare-worker] Nieobsłużony błąd:', err);
  return c.json({ message: 'Błąd serwera' }, 500);
});

export default app;
