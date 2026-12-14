# UserSphere

UserSphere is a two-part account portal: a React/Vite frontend in `frontend/` and an Express API backed by MySQL in `backend/`.

## Features

- Email registration and login, bcrypt password hashing (passwords limited to 72 UTF-8 bytes), duplicate-email handling, and JWT sessions.
- Email-based password reset with a single-use token stored as a SHA-256 hash and a 30-minute expiry.
- User profile edits and image uploads; account preferences, deactivation, and password-confirmed deletion.
- Private notifications and activity history, user-owned support requests, and role-protected support administration.
- Dashboard APIs and UI for account details, activity counts, unread notifications, recent notices, and support requests.

## Requirements

- Node.js 20+ and npm
- MySQL 8+
- SMTP credentials to deliver password-reset emails

## Setup

1. Create the database and tables by running `backend/database/schema.sql` with a MySQL client.
2. Copy `backend/.env.example` to `backend/.env` and set the MySQL credentials, a random `JWT_SECRET` of at least 32 characters, a private random `OWNER_REGISTRATION_CODE`, and SMTP settings. Set `FRONTEND_URL` to the frontend origin.
3. In `backend/`, run `npm install`, then `npm run dev`. The API listens on port 4000 by default.
4. Copy `frontend/.env.example` to `frontend/.env` if the API is not at `http://localhost:4000`.
5. In `frontend/`, run `npm install`, then `npm run dev`. Vite prints the local URL (normally `http://localhost:5173`).

The sign-in screen separates **User** and **Owner / Admin** accounts. Public registration always creates a regular user. Owner registration is a separate form protected by `OWNER_REGISTRATION_CODE`; configure that code only in the backend environment and provide it only to trusted owners. Authenticated users see their role beside their profile, and the server also checks that the selected sign-in type matches their actual role.

Password reset takes the target user's registered email address (whether a user or owner). The reset link is sent from the configured SMTP account. For Gmail, enable 2-Step Verification and create a 16-character Google App Password. Use `smtp.gmail.com`, port `587`, `SMTP_SECURE=false`, your full sender address as `SMTP_USER`, and that App Password as `SMTP_PASSWORD` (not your normal Gmail password). Spaces copied between the App Password's displayed groups are removed automatically. Set `SMTP_FROM` to a sender label and address, for example `UserSphere <you@example.com>`. These sender credentials must remain in `backend/.env`; never put them in the frontend or expose them in a browser form. If delivery fails, the forgot-password request returns an error instead of falsely confirming that email was sent.

For administrator access, you can alternatively register the account normally, then promote that user from a trusted MySQL admin connection:

```sql
UPDATE users SET role = 'admin' WHERE email = 'admin@example.com';
```

The admin can open **Admin requests** to review and update support statuses. Never expose database credentials or grant admin role from the public registration form.

For local password-reset testing without sending real email, set `SMTP_MODE=console` in `backend/.env` while `NODE_ENV=development`. Submit a reset request using a test account; the reset link will be printed in the backend terminal. Console mode does not use SMTP credentials and is rejected outside development. Restore `SMTP_MODE=smtp` when testing actual email delivery.

## API overview

All API routes are prefixed with `/api`. Authenticated endpoints require `Authorization: Bearer <token>`.

| Area | Routes |
| --- | --- |
| Auth | `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`; `GET /auth/me` |
| Profile | `GET /profile`, `PATCH /profile`, `POST /profile/image` (multipart field `image`) |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `DELETE /notifications/:id` |
| Support | `POST /support`, `GET /support`; admin: `GET /admin/support`, `PATCH /admin/support/:id` |
| Activity/settings | `GET /activities`, `GET /settings`, `PATCH /settings` |
| Account/dashboard | `POST /account/deactivate`, `DELETE /account`, `GET /dashboard` |

Database foreign keys cascade account-owned records on deletion. Profile images are stored under the backend's `uploads/` directory; configure `UPLOAD_DIR` if needed. In production, serve uploads from controlled object storage and use HTTPS.

## Validation

Run backend unit tests with `cd backend; npm test` and create a production frontend bundle with `cd frontend; npm run build`.
