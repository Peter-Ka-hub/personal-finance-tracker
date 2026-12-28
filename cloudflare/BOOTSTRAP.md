# Cloudflare Bootstrap — jednorazowa konfiguracja ($0/mies.)

Wykonaj te kroki **raz** (nie wymaga podawania karty kredytowej ani instalowania `wrangler` lokalnie).
Potem każdy `git push` na `master` automatycznie:
1. uruchamia testy jednostkowe (3 mikroserwisy + frontend + warstwa Cloudflare) oraz testy E2E (Docker + lokalny Wrangler),
2. buduje frontend React (`REACT_APP_API_URL=/api`),
3. idempotentnie tworzy bazę **Cloudflare D1** (region `eeur`), jeśli jeszcze nie istnieje,
4. nakłada migracje SQL (`cloudflare/migrations/`),
5. wdraża **Cloudflare Worker + Static Assets** i synchronizuje sekret `JWT_SECRET`.

> Architektura na Cloudflare (plan darmowy Free Tier):
> `Cloudflare Edge (Static Assets: frontend/build)` + `Worker API (/api/*, /health)` → `Cloudflare D1 (SQLite)`.

---

## 1. Załóż darmowe konto Cloudflare i skopiuj Account ID

1. Zaloguj się do [dash.cloudflare.com](https://dash.cloudflare.com) (plan **Free** — bez karty).
2. Jeśli jeszcze nie aktywowałeś subdomeny `*.workers.dev`:
   wejdź w **Workers & Pages** → utwórz lub zaakceptuj swoją bezpłatną subdomenę `<twoja-subdomena>.workers.dev`.
3. Skopiuj **Account ID** (prawa kolumna na stronie **Workers & Pages → Overview** lub z adresu URL panelu: `dash.cloudflare.com/<ACCOUNT_ID>/...`).

---

## 2. Utwórz Cloudflare API Token

1. W panelu Cloudflare kliknij ikonę profilu → **My Profile → API Tokens → Create Token**.
2. Wybierz **Create Custom Token** i nadaj nazwę np. `personal-finance-tracker-github`.
3. Ustaw następujące **Permissions**:
   - `Account` → `Workers Scripts` → `Edit`
   - `Account` → `D1` → `Edit`
   - `Account` → `Account Settings` → `Read`
4. W **Account Resources** wybierz swoje konto (`Include → Specific account`).
5. Kliknij **Continue to summary → Create Token** i skopiuj wygenerowany token.

---

## 3. Ustaw 3 sekrety w GitHub Actions

Wejdź w repozytorium: **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Wartość |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Token API z kroku 2 |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID z kroku 1 |
| `JWT_SECRET` | Losowy sekret (min. 32 znaki), np. wygenerowany przez `openssl rand -hex 32` |

> Stare sekrety po Azure (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `RESOURCE_GROUP`, `POSTGRES_ADMIN_PASSWORD`) nie są już używane — możesz je bezpiecznie usunąć.

---

## 4. Pierwszy deploy

Wypchnij zmiany na gałąź `master` albo uruchom ręcznie:
**Actions → Deploy to Cloudflare → Run workflow**.

Po zakończeniu joba *Deploy* docelowy URL aplikacji pojawi się w podsumowaniu uruchomienia (*Job Summary*), w formacie:

```
https://personal-finance-tracker.<twoja-subdomena>.workers.dev
```

---

## 5. (Ważne!) Posprzątaj stare zasoby w Azure

Usunięcie folderu `infra/` z repozytorium **nie usuwa** zasobów uruchomionych wcześniej w Azure.
Gdy potwierdzisz, że aplikacja działa poprawnie na Cloudflare, usuń grupę zasobów Azure, aby zatrzymać naliczanie opłat:

```bash
az group delete --name rg-finance-tracker-prod --yes --no-wait
```

---

## 6. Opcjonalnie: własna domena i WAF Rate Limiting

- **Własna domena:** w panelu Cloudflare → **Workers & Pages → personal-finance-tracker → Settings → Domains & Routes → Add → Custom Domain**.
- **Rate Limiting na `/api/auth/*`:** jeśli podepniesz własną domenę w strefie Cloudflare, możesz dodać darmową regułę w **Security → WAF → Rate limiting rules** (np. ścieżka zaczyna się od `/api/auth/`, limit 100 zapytań / 15 min na IP).

---

## Uruchomienie lokalne warstwy Cloudflare

```bash
# 1. Zbuduj frontend
cd frontend && npm ci && REACT_APP_API_URL=/api npm run build

# 2. Przygotuj sekret i lokalną bazę D1
cd ../cloudflare
cp .dev.vars.example .dev.vars
npm ci
npm run db:migrate:local

# 3. Uruchom lokalny Worker + Static Assets (http://127.0.0.1:8787)
npm run dev
```
