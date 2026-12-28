# Personal Finance Tracker

[![CI](https://github.com/Peter-Ka-hub/personal-finance-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/Peter-Ka-hub/personal-finance-tracker/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020?logo=cloudflare&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)

**📘 API:** [docs/openapi.yaml](docs/openapi.yaml)
&nbsp;·&nbsp; **☁️ Konfiguracja Cloudflare:** [cloudflare/BOOTSTRAP.md](cloudflare/BOOTSTRAP.md)
&nbsp;·&nbsp; **🛠️ Dziennik problemów (historia Azure):** [docs/PROBLEMY-I-ROZWIAZANIA.md](docs/PROBLEMY-I-ROZWIAZANIA.md)

Aplikacja do śledzenia finansów osobistych: rejestracja/logowanie, kategorie przychodów
i wydatków, dodawanie i przeglądanie transakcji oraz wykresy.

Repozytorium obsługuje dwa tryby uruchomienia oparte o ten sam kontrakt REST (`/api`):
- **Produkcja ($0/mies. na Cloudflare):** jeden **Cloudflare Worker z Static Assets** (statyczny
  frontend React + API w Hono/Zod/Web Crypto) oraz baza serverless **Cloudflare D1 (SQLite)**,
  wdrażane automatycznie z **GitHub Actions**.
- **Lokalny stack mikroserwisowy (Docker Compose):** React + **3 serwisy Node/Express** (`auth`,
  `categories`, `transactions`) + brama **Nginx** + **PostgreSQL 16**.

> Projekt portfolio. Punktem wyjścia był monolit CRUD; został przemigrowany do mikrousług,
> uzupełniony o testy, konteneryzację i wdrożenie w Azure Container Apps (dziennik 21 realnych
> problemów produkcyjnych: [docs/PROBLEMY-I-ROZWIAZANIA.md](docs/PROBLEMY-I-ROZWIAZANIA.md)),
> a następnie przeniesiony na bezpłatny stack **Cloudflare Workers + D1**.

## Stack technologiczny

| Warstwa | Produkcja (Cloudflare Free Tier) | Lokalnie (Docker Compose) |
|---|---|---|
| Frontend | React 19, React Router 7, React Query, Recharts, Tailwind CSS, Axios (Static Assets) | ten sam build Reacta serwowany za Nginx |
| Backend / API | Cloudflare Worker (Hono, Zod, Web Crypto PBKDF2 + JWT HS256) | 3 mikroserwisy Node.js / Express 5, Sequelize, JWT, bcrypt |
| Brama / routing | Cloudflare Edge (`run_worker_first` + SPA fallback) | Nginx (reverse proxy) |
| Baza danych | Cloudflare D1 (SQLite + wersjonowane migracje SQL) | PostgreSQL 16 |
| Testy | `node:test` (unit + e2e przeciwko `wrangler dev` + lokalny D1) | Jest + Supertest (unit), `node:test` (e2e) |
| CI/CD | GitHub Actions (`wrangler d1 migrations apply` + `wrangler deploy`) | docker-compose w CI |

## Architektura

### Produkcja (Cloudflare Workers + Static Assets + D1)

```mermaid
flowchart TD
    Browser["Przeglądarka"] -->|HTTPS| CF["Cloudflare Edge<br/>(Workers + Static Assets)"]
    CF -->|"/* (SPA fallback: index.html)"| FE["Frontend React<br/>(statyczny build)"]
    CF -->|"/api/* i /health"| WORKER["Cloudflare Worker<br/>(Hono + Zod + Web Crypto)"]
    WORKER -->|"SQL + batch()"| D1[("Cloudflare D1<br/>(SQLite)")]
```

- Statyczny frontend i API działają pod **tą samą domeną** (`/api`), więc **nie ma problemu z CORS**.
- Pliki SPA serwowane są bezpośrednio z CDN bez zużywania limitu wywołań Workera.
- Hasła hashowane są natywnym **Web Crypto API (`PBKDF2-SHA256`, 100 000 iteracji)** z losową solą,
  a tokeny JWT (`HS256`) podpisywane przez `HMAC-SHA256` — mieści się to w limicie 10 ms CPU darmowego planu.
- Rejestracja atomowo (`DB.batch()`) tworzy użytkownika i **zasiewa 10 domyślnych kategorii**.

### Lokalnie (architektura mikroserwisowa — `docker-compose.yml`)

```mermaid
flowchart TD
    Browser["Przeglądarka"] -->|HTTP :80| GW["Brama Nginx"]
    GW -->|"/"| FE["Frontend React"]
    GW -->|"/api/auth"| AUTH["Auth Service :3001"]
    GW -->|"/api/categories"| CAT["Categories Service :3002"]
    GW -->|"/api/transactions"| TX["Transactions Service :3003"]
    AUTH -->|"seed (X-Internal-Key)"| CAT
    AUTH --> DB[("PostgreSQL 16")]
    CAT --> DB
    TX --> DB
```

## API (prefiks `/api`)

| Metoda | Ścieżka | Auth | Opis |
|---|---|---|---|
| POST | `/api/auth/register` | — | Rejestracja; zwraca JWT i zasiewa 10 domyślnych kategorii |
| POST | `/api/auth/login` | — | Logowanie; zwraca JWT |
| GET | `/api/categories` | JWT | Lista kategorii użytkownika |
| POST | `/api/categories` | JWT | Dodanie kategorii |
| DELETE | `/api/categories/:id` | JWT | Usunięcie kategorii |
| GET | `/api/transactions` | JWT | Lista transakcji użytkownika |
| POST | `/api/transactions` | JWT | Dodanie transakcji |
| DELETE | `/api/transactions/:id` | JWT | Usunięcie transakcji |

Dostępny jest również endpoint `GET /health`. W lokalnym stacku mikroserwisowym serwis `categories`
wystawia dodatkowo wewnętrzny endpoint `POST /api/categories/seed` chroniony nagłówkiem `X-Internal-Key`.

## Uruchomienie lokalne

### Wariant 1: Lokalny runtime Cloudflare (Wrangler + lokalny D1, bez Dockera)

```bash
# 1. Zbuduj frontend
cd frontend && npm ci && REACT_APP_API_URL=/api npm run build

# 2. Skonfiguruj lokalny sekret, zainstaluj zależności i nałóż migracje D1
cd ../cloudflare
cp .dev.vars.example .dev.vars
npm ci
npm run db:migrate:local

# 3. Uruchom aplikację (http://127.0.0.1:8787)
npm run dev
```

### Wariant 2: Pełny stack mikroserwisowy (Docker + docker-compose)

```bash
# 1. Skonfiguruj zmienne środowiskowe
cp .env.example .env        # następnie uzupełnij hasła/sekrety

# 2. Zbuduj i uruchom cały stack
docker compose up --build

# 3. Otwórz aplikację
#    http://localhost  (brama Nginx na porcie 80)
```

Zmienne środowiskowe (`.env`) dla `docker-compose`:

| Zmienna | Opis |
|---|---|
| `DB_USER` / `DB_PASSWORD` / `DB_NAME` | Dane logowania PostgreSQL |
| `JWT_SECRET` | Sekret do podpisu JWT (min. 32 znaki) |
| `INTERNAL_API_KEY` | Klucz wywołań wewnętrznych (auth → categories) |

## Testy

```bash
# Testy jednostkowe warstwy Cloudflare Worker (mock D1)
cd cloudflare && npm ci && npm test

# Testy jednostkowe danego mikroserwisu (baza mockowana)
cd services/auth && npm ci && npm test          # auth / categories / transactions

# Testy frontendu
cd frontend && npm ci && npm test -- --watchAll=false

# Testy E2E (przeciwko lokalnemu wrangler dev lub docker-compose)
E2E_BASE_URL=http://127.0.0.1:8787 node --test e2e/app.test.mjs
# lub dla docker-compose (domyślnie http://localhost):
node --test e2e/app.test.mjs
```

## CI/CD i wdrożenie na Cloudflare

Jednorazowa konfiguracja konta Cloudflare i 3 sekretów GitHub opisana jest w
[cloudflare/BOOTSTRAP.md](cloudflare/BOOTSTRAP.md).

- [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — przy każdym PR/push: testy jednostkowe
  3 mikroserwisów, build + testy frontendu, testy jednostkowe + **E2E warstwy Cloudflare** (lokalny
  `wrangler dev` + D1) oraz **E2E na docker-compose**.
- [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) — wdrożenie na Cloudflare dopiero
  po przejściu wszystkich testów: build frontendu → idempotentne utworzenie/odczyt bazy D1 →
  `wrangler d1 migrations apply --remote` → `wrangler deploy` → synchronizacja `JWT_SECRET` →
  smoke test `/health`.

## Struktura repozytorium

```
.
├── frontend/            # Aplikacja React (CRA + Tailwind)
├── cloudflare/          # Wdrożenie produkcyjne: Cloudflare Worker (Hono) + migracje D1 + BOOTSTRAP.md
├── services/            # Lokalny stack mikroserwisowy (Node/Express + Sequelize)
│   ├── auth/            # Rejestracja, logowanie, wydawanie JWT
│   ├── categories/      # Kategorie + zasiew domyślnych
│   └── transactions/    # CRUD transakcji
├── gateway/             # Brama Nginx dla docker-compose
├── e2e/                 # Testy end-to-end (wspólne dla Cloudflare i docker-compose)
├── docs/                # Specyfikacja OpenAPI + historyczny dziennik debugowania Azure
└── docker-compose.yml   # Lokalny stack mikroserwisowy
```

## Czego ten projekt dowodzi

- Projektowanie zarówno **architektury mikroserwisowej** (Express + Nginx + PostgreSQL), jak i
  **serverless edge** (Cloudflare Workers Static Assets + D1) przy zachowaniu wspólnego kontraktu REST.
- Bezpieczeństwo: silne hashowanie haseł (PBKDF2-SHA256 / bcrypt), autoryzacja JWT, walidacja wejścia
  (Zod), nagłówki bezpieczeństwa (secureHeaders / Helmet), izolacja danych per użytkownik, sekrety poza kodem.
- **Pełna automatyzacja**: testy jednostkowe + podwójne testy E2E w CI, wersjonowane migracje bazy,
  automatyczny deploy bez kosztów stałych ($0/mies.).
