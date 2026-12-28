import { z } from 'zod';

export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Nazwa użytkownika musi mieć co najmniej 3 znaki')
    .max(50, 'Nazwa użytkownika może mieć najwyżej 50 znaków'),
  password: z
    .string()
    .min(8, 'Hasło musi mieć co najmniej 8 znaków')
    .max(100, 'Hasło może mieć najwyżej 100 znaków'),
});

export const loginSchema = z.object({
  username: z.string().min(1, 'Nazwa użytkownika jest wymagana'),
  password: z.string().min(1, 'Hasło jest wymagane'),
});

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Nazwa kategorii jest wymagana').max(50),
  type: z.enum(['income', 'expense'], {
    message: "Typ musi być 'income' lub 'expense'",
  }),
  color: z.string().trim().max(20).optional(),
  icon: z.string().trim().max(40).optional(),
});

export const transactionSchema = z.object({
  type: z.enum(['income', 'expense'], {
    message: "Typ musi być 'income' lub 'expense'",
  }),
  amount: z.coerce.number().positive('Kwota musi być dodatnia'),
  categoryId: z.coerce.string().min(1, 'Kategoria jest wymagana'),
  description: z.string().trim().min(1, 'Opis jest wymagany').max(255),
  date: z.string().min(1, 'Data jest wymagana'),
});

export async function parseJsonBody(c, schema) {
  let raw;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: c.json({ message: 'Nieprawidłowe dane wejściowe', errors: [] }, 400),
    };
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      response: c.json(
        {
          message: 'Nieprawidłowe dane wejściowe',
          errors: result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        400
      ),
    };
  }

  return { ok: true, data: result.data };
}
