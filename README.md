# Mentorship Academy Platform

A full-stack foundation with a React/Vite client and an Express API. The client
uses React Router and Axios; the server is prepared for MongoDB with Mongoose.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- MongoDB (optional for running the initial API health check)

## Setup

From the project root:

```bash
npm install
```

Copy `.env.example` to `.env` and update values as needed. The API can start
without MongoDB configured; it will report the database as `not_configured`.
Set `MONGO_URI` to connect to a MongoDB instance and provide a random
`JWT_SECRET` of at least 32 characters. `JWT_EXPIRES_IN` controls token
expiration (for example, `1d`).

## Microsoft Teams appointments

To create Teams meetings for confirmed virtual appointments, configure the
server-only `MICROSOFT_TENANT_ID`, `MICROSOFT_CLIENT_ID`,
`MICROSOFT_CLIENT_SECRET`, and `MICROSOFT_ORGANIZER_USER_ID` values in `.env`.
The Entra application requires the Microsoft Graph application permission
`Calendars.ReadWrite` with tenant admin consent. The configured organizer must
have a provisioned Exchange Online mailbox with Teams meetings enabled.
Without this configuration, appointments remain confirmed and calendar sync is
recorded as failed; no Microsoft credentials are returned by the API.

## Run in development

Run both the client and API:

```bash
npm run dev
```

Or start them separately in different terminals:

```bash
npm run dev:client
npm run dev:server
```

The client runs at <http://localhost:5173>, the API at
<http://localhost:5000>, and the health check at
<http://localhost:5000/api/health>. Vite proxies client `/api` requests to the
API during development.

## Frontend routes

The client uses React Router with a public layout and separate mentee, mentor,
and admin workspace layouts. Route titles, descriptions, and workspace
navigation are defined in `client/src/routes.js`. Every route currently renders
a shared placeholder that shows its title, description, current path, and a
link back to the Academy or its workspace.

Authentication, matching, messaging, and completed dashboards are not included
in these placeholders.

## Authentication

The API provides `POST /api/auth/register`, `POST /api/auth/login`, and
authenticated `GET /api/auth/me`. Public registration always creates a mentee
account. The client stores the JWT in session storage (never the password),
restores the current user through `/api/auth/me`, and protects each workspace
by role. Configure MongoDB and JWT values in `.env` before using authentication.

Mentees and mentors can manage their own profiles through
`/api/mentee/profile` and `/api/mentor/profile` (`GET` and `PUT`). Each role
also has a `/profile/completion` endpoint. Profile data is stored separately
from authentication data and is scoped to the authenticated user.

## Development integration-test accounts

The optional `npm run seed:test` command provisions one ADMIN, one MENTOR
applicant, and one MENTEE for local integration testing. It never runs during
server startup. The mentor is created as a MENTEE with a pending application;
use the normal admin approval endpoint to approve the application. The command
does not create mentorship relationships, messages, or goals.

Configure these values in the ignored root `.env` file:

- `TEST_ADMIN_EMAIL` / `TEST_ADMIN_PASSWORD`
- `TEST_MENTOR_EMAIL` / `TEST_MENTOR_PASSWORD`
- `TEST_MENTEE_EMAIL` / `TEST_MENTEE_PASSWORD`

Use unique email addresses in the reserved `.test` domain and distinct,
strong passwords of 8–72 UTF-8 bytes. The seed command does not print passwords
or change credentials for existing accounts. Existing accounts must have the
configured role, be active, and already match the configured password.

Provisioning requires both `NODE_ENV=development` and
`SEED_TEST_ACCOUNTS=true`. On PowerShell, run:

```powershell
$env:NODE_ENV = "development"
$env:SEED_TEST_ACCOUNTS = "true"
npm run seed:test
```

The command additionally refuses MongoDB URIs that do not point to
`localhost`, `127.0.0.1`, or `::1`. It uses the normal `MONGO_URI` only after
these checks, so it cannot seed a remote/production MongoDB instance. Never
enable this command in production.

## First production administrator

The one-time `node server/scripts/bootstrapAdmin.js` command creates the first
administrator through the existing `User` model and password-hashing hook. It
is never run during application startup. It refuses to modify an existing
account, and refuses to run if an administrator already exists.

In the Render backend service's environment settings, temporarily add:

- `ADMIN_BOOTSTRAP_CONFIRM` with the exact value `CREATE_FIRST_ADMIN`
- `ADMIN_FIRST_NAME`
- `ADMIN_LAST_NAME`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD` (store it as a secret)

Keep the existing `MONGO_URI` unchanged. Do not put the password in a shell
command or commit it to a file. After the backend has loaded the temporary
environment values, open its Render Shell at the repository root and run:

```bash
node server/scripts/bootstrapAdmin.js
```

The script prints only a generic success message. Verify by signing in through
the platform and opening the admin dashboard; admin routes require a valid
session and the `ADMIN` role. After successful verification, remove all five
temporary `ADMIN_BOOTSTRAP_*` / `ADMIN_*` values listed above from the Render
backend environment. Do not rerun the command if an account or administrator
already exists; investigate manually rather than changing existing accounts.

## First production administrator via the temporary API endpoint

The API also provides a temporary, one-time endpoint at
`POST /api/auth/bootstrap-admin`. It is disabled unless all bootstrap
environment variables are configured on the backend:

- `ADMIN_BOOTSTRAP_ENABLED=true`
- `ADMIN_BOOTSTRAP_CONFIRM=CREATE_FIRST_ADMIN`
- `ADMIN_BOOTSTRAP_KEY` (generate a random secret of at least 32 characters)
- `ADMIN_FIRST_NAME`
- `ADMIN_LAST_NAME`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD` (8–72 UTF-8 bytes)

Keep `MONGO_URI` unchanged. The endpoint accepts no credentials in its
request body. Send the secret only in the HTTPS request header
`x-admin-bootstrap-key`. It creates the configured account through the
existing `User` model, so the normal bcrypt password hook is applied. It
refuses to run if any administrator exists, if the configured email already
exists, or if the one-time database lock has already been claimed.

After a successful 201 response, immediately remove all seven
`ADMIN_BOOTSTRAP_*` and `ADMIN_*` variables listed above from the Render
backend environment. Do not expose the key or password in source control,
screenshots, chat, URL query parameters, or public frontend code. If setup
fails after the database lock is claimed, investigate the database state
before attempting recovery; do not delete the lock casually.

## Production build

```bash
npm run build
npm run start:server
```

The Vite build is written to `client/dist`. Hosting the built client is not
configured by the Express server in this foundation.
