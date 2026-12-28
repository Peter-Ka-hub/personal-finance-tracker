import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/index.js';
import { hashPassword, verifyPassword, signJwt, verifyJwt } from '../src/lib/crypto.js';

const JWT_SECRET = 'test-secret-key-min-32-characters-long!!';

// Lightweight in-memory mock implementing the Cloudflare D1 prepared-statement API
// exercised by the Worker routes.
function createMockD1() {
  const users = [];
  const categories = [];
  const transactions = [];

  function execute(sql, params) {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q.startsWith('SELECT id FROM users WHERE username = ?')) {
      const user = users.find((u) => u.username === params[0]);
      return { first: user ? { id: user.id } : null };
    }

    if (q.startsWith('SELECT id, username, password FROM users WHERE username = ?')) {
      const user = users.find((u) => u.username === params[0]);
      return {
        first: user ? { id: user.id, username: user.username, password: user.password } : null,
      };
    }

    if (q.startsWith('INSERT INTO users')) {
      const [id, username, password, created_at, updated_at] = params;
      if (users.some((u) => u.username === username)) {
        throw new Error('UNIQUE constraint failed: users.username');
      }
      users.push({ id, username, password, created_at, updated_at });
      return { meta: { changes: 1 } };
    }

    if (q.startsWith('INSERT INTO categories')) {
      const [id, user_id, name, type, color, icon, created_at, updated_at] = params;
      categories.push({ id, user_id, name, type, color, icon, created_at, updated_at });
      return { meta: { changes: 1 } };
    }

    if (q.includes('FROM categories WHERE user_id = ?')) {
      const results = categories
        .filter((c) => c.user_id === params[0])
        .map((c) => ({
          id: c.id,
          userId: c.user_id,
          name: c.name,
          type: c.type,
          color: c.color,
          icon: c.icon,
          createdAt: c.created_at,
          updatedAt: c.updated_at,
        }));
      return { results };
    }

    if (q.startsWith('DELETE FROM categories WHERE id = ? AND user_id = ?')) {
      const idx = categories.findIndex((c) => c.id === params[0] && c.user_id === params[1]);
      if (idx === -1) return { meta: { changes: 0 } };
      categories.splice(idx, 1);
      return { meta: { changes: 1 } };
    }

    if (q.startsWith('INSERT INTO transactions')) {
      const [id, user_id, type, amount, category_id, description, date, created_at, updated_at] =
        params;
      transactions.push({
        id,
        user_id,
        type,
        amount,
        category_id,
        description,
        date,
        created_at,
        updated_at,
      });
      return { meta: { changes: 1 } };
    }

    if (q.includes('FROM transactions WHERE user_id = ?')) {
      const results = transactions
        .filter((t) => t.user_id === params[0])
        .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
        .map((t) => ({
          id: t.id,
          userId: t.user_id,
          type: t.type,
          amount: t.amount,
          categoryId: t.category_id,
          description: t.description,
          date: t.date,
          createdAt: t.created_at,
          updatedAt: t.updated_at,
        }));
      return { results };
    }

    if (q.startsWith('DELETE FROM transactions WHERE id = ? AND user_id = ?')) {
      const idx = transactions.findIndex((t) => t.id === params[0] && t.user_id === params[1]);
      if (idx === -1) return { meta: { changes: 0 } };
      transactions.splice(idx, 1);
      return { meta: { changes: 1 } };
    }

    throw new Error(`Unhandled SQL in mock D1: ${q}`);
  }

  return {
    users,
    categories,
    transactions,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          return execute(sql, bound).first;
        },
        async all() {
          return { results: execute(sql, bound).results ?? [] };
        },
        async run() {
          return { success: true, meta: execute(sql, bound).meta ?? { changes: 0 } };
        },
        _exec() {
          return execute(sql, bound);
        },
      };
      return stmt;
    },
    async batch(statements) {
      return statements.map((s) => ({ success: true, ...s._exec() }));
    },
  };
}

function makeEnv(db = createMockD1()) {
  return { DB: db, JWT_SECRET };
}

async function req(path, { method = 'GET', body, token, env } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return app.request(
    path,
    {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env
  );
}

test('crypto: password hash and verify (PBKDF2-SHA256)', async () => {
  const hash = await hashPassword('super-secret-123');
  assert.ok(hash.startsWith('pbkdf2_sha256$100000$'));
  assert.notEqual(hash, 'super-secret-123');
  assert.equal(await verifyPassword('super-secret-123', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
  assert.equal(await verifyPassword('super-secret-123', 'malformed'), false);
});

test('crypto: JWT sign, verify, tamper rejection, and expiry', async () => {
  const token = await signJwt({ id: 'u1', username: 'żółć' }, JWT_SECRET, 60);
  const payload = await verifyJwt(token, JWT_SECRET);
  assert.equal(payload.id, 'u1');
  assert.equal(payload.username, 'żółć');

  // Tampered signature must fail
  assert.equal(await verifyJwt(`${token}x`, JWT_SECRET), null);
  assert.equal(await verifyJwt(token, 'other-secret-key-min-32-chars!!!!'), null);

  // Expired token must fail
  const expired = await signJwt({ id: 'u1' }, JWT_SECRET, -10);
  assert.equal(await verifyJwt(expired, JWT_SECRET), null);
});

test('GET /health returns 200 ok with security headers', async () => {
  const res = await req('/health', { env: makeEnv() });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok', service: 'cloudflare-worker' });
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('auth: register creates user, seeds 10 default categories, and login works', async () => {
  const db = createMockD1();
  const env = makeEnv(db);

  const regRes = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'alice', password: 'secret123' },
    env,
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.equal(regBody.username, 'alice');
  assert.ok(regBody.token);
  assert.equal(db.categories.length, 10);

  // Stored password must never be plaintext
  assert.notEqual(db.users[0].password, 'secret123');

  // Duplicate username rejected
  const dupRes = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'alice', password: 'secret123' },
    env,
  });
  assert.equal(dupRes.status, 400);

  // Login succeeds with valid password
  const loginRes = await req('/api/auth/login', {
    method: 'POST',
    body: { username: 'alice', password: 'secret123' },
    env,
  });
  assert.equal(loginRes.status, 200);
  assert.ok((await loginRes.json()).token);

  // Login fails with wrong password
  const badLogin = await req('/api/auth/login', {
    method: 'POST',
    body: { username: 'alice', password: 'wrong' },
    env,
  });
  assert.equal(badLogin.status, 400);
});

test('auth: validation rejects short password and malformed JSON', async () => {
  const env = makeEnv();
  const shortRes = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'bob', password: '123' },
    env,
  });
  assert.equal(shortRes.status, 400);
  const body = await shortRes.json();
  assert.ok(Array.isArray(body.errors));

  const badJson = await app.request(
    '/api/auth/register',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' },
    env
  );
  assert.equal(badJson.status, 400);
});

test('categories & transactions: auth guard, CRUD, and cross-user isolation', async () => {
  const db = createMockD1();
  const env = makeEnv(db);

  // Unauthenticated requests rejected
  assert.equal((await req('/api/categories', { env })).status, 401);
  assert.equal((await req('/api/transactions', { env })).status, 401);

  // Register two users
  const u1 = await (
    await req('/api/auth/register', {
      method: 'POST',
      body: { username: 'user1', password: 'password123' },
      env,
    })
  ).json();
  const u2 = await (
    await req('/api/auth/register', {
      method: 'POST',
      body: { username: 'user2', password: 'password123' },
      env,
    })
  ).json();

  // List seeded categories
  const listCatRes = await req('/api/categories', { token: u1.token, env });
  assert.equal(listCatRes.status, 200);
  const seeded = await listCatRes.json();
  assert.equal(seeded.length, 10);

  // Create custom category
  const createCatRes = await req('/api/categories', {
    method: 'POST',
    token: u1.token,
    body: { name: 'Podróże', type: 'expense', color: '#0000FF', icon: 'plane' },
    env,
  });
  assert.equal(createCatRes.status, 201);
  const createdCat = await createCatRes.json();
  assert.equal(createdCat.name, 'Podróże');

  // User 2 cannot delete User 1's category
  const stealCat = await req(`/api/categories/${createdCat.id}`, {
    method: 'DELETE',
    token: u2.token,
    env,
  });
  assert.equal(stealCat.status, 404);

  // User 1 deletes own category
  const delCat = await req(`/api/categories/${createdCat.id}`, {
    method: 'DELETE',
    token: u1.token,
    env,
  });
  assert.equal(delCat.status, 200);

  // Invalid category type rejected
  const badCat = await req('/api/categories', {
    method: 'POST',
    token: u1.token,
    body: { name: 'X', type: 'invalid' },
    env,
  });
  assert.equal(badCat.status, 400);

  // Create transaction
  const createTxRes = await req('/api/transactions', {
    method: 'POST',
    token: u1.token,
    body: {
      type: 'expense',
      amount: 42.5,
      categoryId: seeded[0].id,
      description: 'Obiad',
      date: '2026-06-02',
    },
    env,
  });
  assert.equal(createTxRes.status, 201);
  const createdTx = await createTxRes.json();
  assert.equal(createdTx.amount, 42.5);

  // Negative amount rejected
  const badTx = await req('/api/transactions', {
    method: 'POST',
    token: u1.token,
    body: {
      type: 'expense',
      amount: -10,
      categoryId: seeded[0].id,
      description: 'X',
      date: '2026-06-02',
    },
    env,
  });
  assert.equal(badTx.status, 400);

  // User 2 sees 0 transactions, User 1 sees 1
  const u2Txs = await (await req('/api/transactions', { token: u2.token, env })).json();
  assert.equal(u2Txs.length, 0);
  const u1Txs = await (await req('/api/transactions', { token: u1.token, env })).json();
  assert.equal(u1Txs.length, 1);

  // User 2 cannot delete User 1's transaction
  const stealTx = await req(`/api/transactions/${createdTx.id}`, {
    method: 'DELETE',
    token: u2.token,
    env,
  });
  assert.equal(stealTx.status, 404);

  // User 1 deletes own transaction
  const delTx = await req(`/api/transactions/${createdTx.id}`, {
    method: 'DELETE',
    token: u1.token,
    env,
  });
  assert.equal(delTx.status, 200);
});

test('unknown /api/* path returns JSON 404', async () => {
  const res = await req('/api/does-not-exist', { env: makeEnv() });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { message: 'Nie znaleziono' });
});
