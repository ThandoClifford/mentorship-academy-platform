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

The API connects to the `mentorship_academy` database (the `dbName` option in
`server/config/database.js`) and Mongoose stores `User` documents in the
`users` collection. If a previously created account is not visible in Atlas,
confirm that the Render service and Atlas Data Explorer use the same cluster
and deployment; do not print or share the connection URI when investigating.

To create the initial administrator, set a randomly generated secret of at
least 32 bytes as `ADMIN_SIGNUP_INVITATION_CODE` in the Render backend
environment. Never put this value in the frontend or source control. Open
`/admin-signup` on the deployed frontend and submit the account details and
invitation. The API creates the user and a persistent one-time lock in a MongoDB
transaction, applies the normal User password-hashing hook, and logs in the
new administrator. Use a MongoDB deployment that supports transactions and
confirm the Atlas cluster tier and topology before signup. The API assigns the
`ADMIN` role itself and rejects registration if an administrator or matching
account already exists.

After confirming access to the admin dashboard, remove
`ADMIN_SIGNUP_INVITATION_CODE` from Render. The database lock remains, so the
invitation cannot be reused even if the environment value is later restored.
Do not delete or alter existing users if registration or login does not work;
first confirm the deployed backend's database target and inspect the existing
record safely.

### Additional administrators

For each additional administrator, generate a new random invitation secret of
at least 32 bytes and set it as
`ADMIN_ADDITIONAL_SIGNUP_INVITATION_CODE` in the Render backend environment.
Share the secret with the invitee over a secure channel and direct them to
`/admin-signup/additional`. An administrator must already exist. The endpoint
assigns the `ADMIN` role, rejects duplicate emails, and stores a one-time lock
and user in the same MongoDB transaction. The database stores a digest-derived
lock ID, not the invitation itself.

Each configured additional invitation permits one successful registration.
Remove the variable after use; to invite another administrator, configure a
new random secret. Never put this value in Netlify settings, frontend code,
source control, or logs. Use HTTPS when sharing and submitting invitations.

## Production build

```bash
npm run build
npm run start:server
```

The Vite build is written to `client/dist`. Hosting the built client is not
configured by the Express server in this foundation.
