# imp-service

Interactive Marketing Platform. A modular monolith.

- `apps/api` - Express 5 + TypeScript + Zod, built with Vite, tested with Vitest, Prisma on PostgreSQL
- `apps/web` - Nuxt (SSR) + TypeScript
- `packages/ui` - `@imp/ui`, the shared component kit
- RabbitMQ for inter-module (async) events

## First-time setup on a new machine

Follow these steps in order. Each one ends with a check, so you know it worked before moving on.
Commands work in PowerShell, Git Bash, macOS Terminal and Linux shells unless a note says otherwise.

### 1. Install the tools

| Tool                                        | Version                | Why                           | Check                    |
| ------------------------------------------- | ---------------------- | ----------------------------- | ------------------------ |
| Git                                         | any recent             | clone the repo                | `git --version`          |
| Node.js                                     | 22 or newer (`.nvmrc`) | run the API and web app       | `node --version`         |
| npm                                         | ships with Node        | install packages (workspaces) | `npm --version`          |
| PostgreSQL                                  | 16 or newer            | the database                  | `psql --version`         |
| Docker Desktop (or any Docker with Compose) | any recent             | runs RabbitMQ                 | `docker compose version` |

Tips:

- Node: with [nvm](https://github.com/nvm-sh/nvm) run `nvm install 22 && nvm use 22`. On Windows use
  [nvm-windows](https://github.com/coreybutler/nvm-windows) or the installer from nodejs.org.
- PostgreSQL runs on your machine, not in Docker. Keep the default port `5432` and remember the
  password you set for the `postgres` user during installation.
- Start Docker Desktop before step 6.

### 2. Get the code

    git clone https://github.com/devKojo/imp-monolith.git
    cd imp-monolith

Check: `git status` shows a clean working tree on `main`.

### 3. Install dependencies

    npm install

This installs every workspace in one go. It also generates the Prisma client (API `postinstall`),
prepares Nuxt (web `postinstall`) and sets up the Husky git hooks.

Check: the command finishes without errors. If it fails on the Prisma step, run
`npm run prisma:generate -w @imp/api` after step 5.

### 4. Create your `.env`

    cp .env.example .env

On PowerShell use `Copy-Item .env.example .env`. The `.env` file is ignored by git and never goes
into a commit. Open it and set the values below. Everything else can stay as it is.

| Variable                                                                                        | What to put                                                                                 |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                  | `postgresql://app_runtime:<runtime password>@localhost:5432/imp?schema=public`              |
| `MIGRATE_DATABASE_URL`                                                                          | `postgresql://app_migrator:<migrator password>@localhost:5432/imp?schema=public`            |
| `DATABASE_URL_SYSTEM`                                                                           | `postgresql://app_system:<system password>@localhost:5432/imp?schema=public`                |
| `DATABASE_URL_PLATFORM`                                                                         | `postgresql://app_platform:<platform password>@localhost:5432/imp?schema=public`            |
| `PROVISION_DATABASE_URL`                                                                        | `postgresql://postgres:<your postgres password>@localhost:5432/imp` (uncomment it)          |
| `APP_MIGRATOR_PASSWORD`, `APP_RUNTIME_PASSWORD`, `APP_SYSTEM_PASSWORD`, `APP_PLATFORM_PASSWORD` | Choose four passwords (uncomment them). They must match the ones in the URLs above.         |
| `SESSION_SECRET`                                                                                | A random string of 32 or more characters, for example `openssl rand -hex 32` (uncomment it) |

Notes:

- `imp` is the database name used in this guide. Use another name if you like, but use it
  everywhere.
- Use simple passwords for local work (letters and numbers). Special characters in a password must
  be URL-encoded inside the connection URLs.
- Leave `SMTP_USER` and `SMTP_PASS` empty for now. Verification and reset tokens are then printed in
  the API console instead of being emailed (see step 9).
- Defaults that already work locally: `PORT=3000` (API), the web app on `3001`,
  `RABBITMQ_URL=amqp://guest:guest@localhost:5672`.

### 5. Create the database and its roles

The API uses four database roles so that tenant isolation is enforced by the database
(row-level security). A one-off script creates them.

1. Create an empty database as the `postgres` user:

       psql -U postgres -c "CREATE DATABASE imp;"

   (Or create it in pgAdmin.)

2. Create the roles with the passwords you put in `.env`:

       npm run db:provision-roles -w @imp/api

   Check: the output says `created role app_migrator`, `app_runtime`, `app_system`, `app_platform`
   and ends with `OK: roles provisioned`. Running it again is safe.

3. Apply the migrations:

       npm run prisma:deploy -w @imp/api

   Check: it lists the migrations and ends with `All migrations have been successfully applied`.

4. Verify the database:

       npm run smoke:db
       npm run db:verify -w @imp/api

   Check: both finish without a `FAIL` line.

### 6. Start RabbitMQ

    npm run infra:up

Check: `docker compose ps` shows `rabbitmq` as `healthy`. The management UI is at
http://localhost:15672 (user `guest`, password `guest`).

### 7. Run the app

    npm run dev

This starts the API and the web app together. Check:

- API: http://localhost:3000/health responds.
- Web: http://localhost:3001 shows the site. Business sign-in is on the business entry page,
  participant pages are public.

Stop with `Ctrl+C`. Stop RabbitMQ with `npm run infra:down`.

### 8. Run the tests

    npm test

This runs every workspace. The API tests that touch the database use the same `.env` database, so
step 5 must be done first. Run one package on its own with, for example,
`npm test -w @imp/web` or `npm test -w @imp/api`.

### 9. Create your first account

1. Open http://localhost:3001 and register a business account.
2. With no SMTP settings, the verification link or token is printed in the terminal where
   `npm run dev` is running. Copy it into the browser. Verification is optional in local
   development, so you can also sign in straight away.
3. To receive real emails, set `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` in `.env`. Use a Google
   **App Password** (needs 2-Step Verification): https://myaccount.google.com/apppasswords. Never
   use the account password. Restart `npm run dev` after changing `.env`.

### Troubleshooting

| Symptom                                                 | Fix                                                                                                                                                                         |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `password authentication failed for user "app_runtime"` | The password in `DATABASE_URL` differs from `APP_RUNTIME_PASSWORD`. Make them match. If the role already exists, reset it in psql: `ALTER ROLE app_runtime PASSWORD '...';` |
| `FAIL: PROVISION_DATABASE_URL is not set`               | Uncomment it in `.env` and give it the `postgres` user's password.                                                                                                          |
| `database "imp" does not exist`                         | Run the `CREATE DATABASE` command in step 5 or fix the name in the URLs.                                                                                                    |
| `ECONNREFUSED 127.0.0.1:5672` in the API                | RabbitMQ is not running. Start Docker Desktop and run `npm run infra:up`.                                                                                                   |
| Web opens on port 3000 or the page cannot reach the API | Something else is using 3001. Free it and restart. The API owns port 3000.                                                                                                  |
| `Cannot find module '.../generated/prisma'`             | Run `npm run prisma:generate -w @imp/api`.                                                                                                                                  |
| `Unsupported engine` on `npm install`                   | Your Node is older than 22. Install Node 22 and reinstall.                                                                                                                  |
| `SESSION_SECRET` errors                                 | It must be at least 32 characters.                                                                                                                                          |

## Day-to-day commands

| Command                             | What it does                                   |
| ----------------------------------- | ---------------------------------------------- |
| `npm run dev`                       | API (3000) and web (3001) with reload          |
| `npm run infra:up` / `infra:down`   | Start or stop RabbitMQ                         |
| `npm run db:migrate`                | Create and apply a new migration (development) |
| `npm run prisma:deploy -w @imp/api` | Apply existing migrations only                 |
| `npm test`                          | Tests for every workspace                      |
| `npm run build`                     | Production build of the API and web app        |

Lint, format, typecheck and `db:check` run in GitHub Actions on every pull request, so you do not
need to run the full suite locally. Run `npx eslint <files>` or a single test when it helps.

## Working in this repo

- Never commit or push to `main`. Create a `feat/`, `fix/`, `chore/` or `docs/` branch and open a
  pull request. One focused change per pull request.
- Secrets live in `.env` only.
- The full rules are in `CLAUDE.md`. What "done" means is in `docs/definition-of-done.md`. The plan
  is `docs/execution-plan.md`; frontend decisions are in `docs/frontend/README.md`.
- The component gallery is at http://localhost:3001/ui/components once the app is running.

## Module rules (API)

Each folder in `apps/api/src/modules/<name>` is a module with a public surface in `index.ts`.

- Other modules may import only from `modules/<name>` (index.ts), never from its internals.
- Modules communicate asynchronously through events on the RabbitMQ bus (`infrastructure/messaging`), or through the public interface exported by the module.
- Keep Zod schemas at the module boundary (HTTP in, events in/out).
