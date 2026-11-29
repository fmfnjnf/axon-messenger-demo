# AXON Messenger

AXON is a full-stack, real-time messaging project built with React, Vite, Express, Socket.IO, and PostgreSQL.

- Direct and group chats, channels, replies, reactions and polls.
- Voice notes, video notes, attachments and message search.
- Account sessions, QR sign-in, and moderation tools.

## Run locally

Use Node.js 22.12+ and a local PostgreSQL instance. Create a database named `axon_demo`.

```bash
npm ci --prefix client
npm ci --prefix server
cp client/.env.example client/.env
cp server/.env.example server/.env
```

In PowerShell, use `Copy-Item` in place of `cp`. Set `DATABASE_URL` in `server/.env` to your local database connection. Fill in `JWT_SECRET` and `JWT_REFRESH_SECRET` with two different random values. Run this command twice to generate them.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Apply the database migrations and load the fictional demo accounts, one group chat, and one channel.

```bash
npm run migrate --prefix server
npm run seed:demo --prefix server
```

The seed prints the sign-in password for `mira@example.test` and `lev@example.test`. Each run rotates their local demo password. The seed runs only against the local `axon_demo` database.

Start the backend and frontend in two terminals.

```bash
npm run dev:server
npm run dev:client
```

Open http://localhost:5173. Sign in with one account, then open a private browser window and sign in with the other to try live messaging. The seeded accounts can sign in without SMTP. Registration and password recovery require your own mail settings. Browser push notifications require your own VAPID keys.

## Checks

```bash
npm run build
npm test --prefix client
npm test --prefix server
```

FFmpeg is used for media processing. Install it locally to run the FFmpeg-dependent server tests.
