# imp-service

Interactive Marketing Platform. Businesses run campaigns (quizzes, polls, surveys, giveaways).
Participants join them on a public site and can win rewards.

It is one codebase that you run on your own computer:

| Part        | Folder        | What it is                                   | Address on your machine |
| ----------- | ------------- | -------------------------------------------- | ----------------------- |
| API         | `apps/api`    | The back end (Express, TypeScript, Prisma)   | http://localhost:3000   |
| Web app     | `apps/web`    | The website (Nuxt, TypeScript)               | http://localhost:3001   |
| UI kit      | `packages/ui` | Shared buttons, forms and other screen parts | used by the web app     |
| Database    | -             | PostgreSQL, installed on your machine        | `localhost:5432`        |
| Message bus | -             | RabbitMQ, started with Docker                | `localhost:5672`        |

## Setup guide

Follow the steps in order. Each step ends with a **Check** line. If the check does not match, stop
and fix that step before you go on. The commands work in PowerShell, Git Bash, macOS Terminal and
Linux shells, unless a note says otherwise. Plan for about 20 minutes.

### 1. Install the tools

| Tool                                         | Version     | What it is for               | How to check             |
| -------------------------------------------- | ----------- | ---------------------------- | ------------------------ |
| Node.js (includes npm)                       | 22 or newer | runs the API and the web app | `node --version`         |
| PostgreSQL                                   | 16 or newer | the database                 | `psql --version`         |
| Docker Desktop (or Docker with Compose)      | any recent  | runs RabbitMQ                | `docker compose version` |
| Git (only if you clone instead of unzipping) | any recent  | downloads the code           | `git --version`          |

Notes:

- Node 22: download it from https://nodejs.org, or use [nvm](https://github.com/nvm-sh/nvm)
  (`nvm install 22 && nvm use 22`). On Windows use
  [nvm-windows](https://github.com/coreybutler/nvm-windows).
- PostgreSQL: install it normally (not in Docker). Keep the default port `5432`. The installer asks
  you for a password for the `postgres` user. Write it down, you need it in step 4.
- Docker Desktop must be open and running before step 6.

### 2. Get the code

If you received a zip file, unzip it and open a terminal in the unzipped folder.

If you are using Git:

    git clone https://github.com/devKojo/imp-monolith.git
    cd imp-monolith

Check: you are in the folder that contains `package.json`, `apps` and `docker-compose.yml`.

### 3. Install the packages

    npm install

This downloads everything the project needs. It takes a few minutes.

Check: the command ends without the word `ERR`. Warnings are fine.

### 4. Create your settings file (`.env`)

Copy the example file:

    cp .env.example .env

On PowerShell use `Copy-Item .env.example .env`.

Open `.env` in a text editor. Change the values in the table below. Leave everything else as it is.
Lines that start with `#` are switched off. Remove the `#` to switch a line on.

| Setting                                                                                         | What to put                                                                                    |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                  | `postgresql://app_runtime:RUNTIMEPASS@localhost:5432/imp?schema=public`                        |
| `MIGRATE_DATABASE_URL`                                                                          | `postgresql://app_migrator:MIGRATORPASS@localhost:5432/imp?schema=public`                      |
| `DATABASE_URL_SYSTEM`                                                                           | `postgresql://app_system:SYSTEMPASS@localhost:5432/imp?schema=public`                          |
| `DATABASE_URL_PLATFORM`                                                                         | `postgresql://app_platform:PLATFORMPASS@localhost:5432/imp?schema=public`                      |
| `PROVISION_DATABASE_URL` (remove the `#`)                                                       | `postgresql://postgres:YOUR_POSTGRES_PASSWORD@localhost:5432/imp`                              |
| `APP_MIGRATOR_PASSWORD`, `APP_RUNTIME_PASSWORD`, `APP_SYSTEM_PASSWORD`, `APP_PLATFORM_PASSWORD` | Remove the `#`. Use the same four passwords you typed in the URLs above (`MIGRATORPASS` etc.). |
| `SESSION_SECRET` (remove the `#`)                                                               | Any random text of 32 or more characters, for example the output of `openssl rand -hex 32`     |

What this means:

- `imp` is the name of the database you create in step 5. Use another name if you want, but use it
  in every line.
- You choose the four role passwords (`RUNTIMEPASS` and the others). Use letters and numbers only.
  Symbols break the URLs.
- Leave `SMTP_USER` and `SMTP_PASS` empty. The app then prints email links in the terminal instead
  of sending real emails (see step 9).
- These defaults already work and need no change: API on port `3000`, web on port `3001`, RabbitMQ at
  `amqp://guest:guest@localhost:5672`.

Check: the file is saved as `.env` (not `.env.example` and not `.env.txt`) in the project root.

### 5. Create the database

The API connects to the database with four separate users, each with limited rights. This keeps one
business from ever seeing another business's data. A script creates these users for you.

1. Create an empty database. Use the `postgres` password from step 1:

       psql -U postgres -c "CREATE DATABASE imp;"

   You can also create a database named `imp` in pgAdmin.

2. Create the four users:

       npm run db:provision-roles -w @imp/api

   Check: the output lists `app_migrator`, `app_runtime`, `app_system` and `app_platform`, and ends
   with `OK: roles provisioned`. It is safe to run again.

3. Create the tables:

       npm run prisma:deploy -w @imp/api

   Check: the output ends with `All migrations have been successfully applied`.

4. Test the database:

       npm run smoke:db
       npm run db:verify -w @imp/api

   Check: neither command prints a line that contains `FAIL`.

### 6. Start RabbitMQ

RabbitMQ passes messages between parts of the app. Make sure Docker Desktop is running, then:

    npm run infra:up

Check: `docker compose ps` shows `rabbitmq` as `healthy` (this can take about 30 seconds). Its admin
page is at http://localhost:15672 (user `guest`, password `guest`).

### 7. Start the app

    npm run dev

This starts the API and the web app together. The first start of the web app takes about a minute.
Leave this terminal open.

Check:

- http://localhost:3000/health opens and returns a short status message.
- http://localhost:3001 shows the website.

To stop the app press `Ctrl+C` in that terminal. To stop RabbitMQ run `npm run infra:down`.

### 8. Run the tests (optional)

Open a second terminal in the project folder and run:

    npm test

This runs the tests of every part. Some API tests use the database from step 5, so that step must
be done first. To run one part only:

    npm test -w @imp/api
    npm test -w @imp/web

Check: the output ends with every test file passing and no failures.

### 9. Try it out

**As a business (creates campaigns):**

1. Open http://localhost:3001/business/register and create an account.
2. Business accounts must verify their email. No email is sent in this setup. Look at the terminal
   where `npm run dev` is running for a line like `[dev mailer] email verification token: ...`.
   Copy the token and open `http://localhost:3001/verify-email?token=PASTE_TOKEN_HERE`.
3. Sign in at http://localhost:3001/business/signin. You land on the business dashboard, where you
   can create a campaign.

**As a participant (joins campaigns):**

1. Open http://localhost:3001/signup and create an account. Participants can sign in right away.
2. Browse campaigns at http://localhost:3001/discover. A campaign shows up there only after a
   business has published it.

**Real emails (optional):** set `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` in `.env`. For Gmail use an
App Password, never your normal password (https://myaccount.google.com/apppasswords). Restart
`npm run dev` afterwards.

**UI component gallery:** http://localhost:3001/ui/components shows every shared screen part.

## If something goes wrong

| What you see                                            | What to do                                                                                                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `password authentication failed for user "app_runtime"` | The password in `DATABASE_URL` does not match `APP_RUNTIME_PASSWORD`. Make them the same. If the user already exists, fix it in psql: `ALTER ROLE app_runtime PASSWORD 'newpassword';` |
| `PROVISION_DATABASE_URL is not set`                     | Remove the `#` in front of it in `.env` and enter the `postgres` password.                                                                                                             |
| `database "imp" does not exist`                         | Run the `CREATE DATABASE` command in step 5, or fix the database name in `.env`.                                                                                                       |
| `ECONNREFUSED 127.0.0.1:5672`                           | RabbitMQ is not running. Open Docker Desktop and run `npm run infra:up`.                                                                                                               |
| The site loads but pages cannot reach the API           | Check that http://localhost:3000/health works. Another program may be using port 3000 or 3001. Close it and restart.                                                                   |
| `Cannot find module '.../generated/prisma'`             | Run `npm run prisma:generate -w @imp/api`.                                                                                                                                             |
| `Unsupported engine` during `npm install`               | Your Node is older than 22. Install Node 22, then run `npm install` again.                                                                                                             |
| An error about `SESSION_SECRET`                         | It must be at least 32 characters long.                                                                                                                                                |
| Business sign-in says the email is not verified         | Do the token step in section 9 again. Tokens expire after 24 hours. Register again or use "resend" on the check-your-email page for a new one.                                         |

## Everyday commands

| Command                             | What it does                                         |
| ----------------------------------- | ---------------------------------------------------- |
| `npm run dev`                       | Starts the API and the web app, and reloads on edits |
| `npm run infra:up` / `infra:down`   | Starts or stops RabbitMQ                             |
| `npm run prisma:deploy -w @imp/api` | Applies existing database migrations                 |
| `npm run db:migrate`                | Creates and applies a new migration (developers)     |
| `npm test`                          | Runs the tests of every part                         |
| `npm run build`                     | Builds the API and the web app for production        |

## More documentation

- `docs/architecture.md` - how the system is organised.
- `docs/execution-plan.md` - the delivery plan.
- `docs/frontend/README.md` - website and UI kit decisions.

## For contributors

- Never commit directly to `main`. Create a `feat/`, `fix/`, `chore/` or `docs/` branch and open a
  pull request. Keep each pull request to one change.
- Lint, formatting, type checks and tests run on GitHub for every pull request. You do not need to
  run all of them on your machine.
- Secrets belong in `.env` only. That file is never committed.
- API code lives in modules: each folder in `apps/api/src/modules/<name>` exposes a public surface in
  `index.ts`. Other modules import only from there, and talk to each other through RabbitMQ events or
  that public surface. Validate input and events with Zod at the module boundary.
