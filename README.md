# PizzaHub — Pizza Ordering & Delivery Platform (Server)

Standalone **Express.js + TypeScript + MongoDB + Better Auth + Stripe** backend API for **PizzaHub**, configured for local development and Zero-Config Express deployment on **Vercel**.

---

## Repositories & Live Links

* **Live Server API:** https://pizzahub-server-pi.vercel.app
* **Server Repository:** https://github.com/Mohammad-Arifain-200/Pizzahub-server
* **Client Repository:** https://github.com/Mohammad-Arifain-200/pizzahub-client

---

## Key Features

* **Database:** Native MongoDB Atlas driver (`mongodb`) managing `users`, `menuItems`, `orders`, `transactions`, `reviews`, and `favorites` collections with indexed queries.
* **Authentication & RBAC:** JWT (`jsonwebtoken`) + Better Auth (`better-auth`) with MongoDB adapter, Google OAuth 2.0 flow, password strength validation, and server-side `verifyJwt`, `requireRole`, and `requireNotBlocked` middleware.
* **Menu, Orders & Moderation:** Vendor menu CRUD (enforcing 3-item free limit vs. unlimited Premium), Admin moderation (`pending` -> `approved` / `rejected` / `inactive`), duplicate order prevention, and strict resource ownership checks.
* **Image Hosting:** ImgBB API upload proxy (`POST /api/upload`) with automatic MongoDB media storage fallback (`GET /api/upload/file/:id`).
* **Stripe Subscriptions:** Stripe Checkout session creation (`POST /api/payments/create-checkout-session`) and raw-body Stripe webhook verification (`POST /api/payments/webhook`) so Premium access activates only after verified webhook confirmation.

---

## Technology Stack (Server)

* **Server & Runtime:** `express`, `dotenv`, `tsx`, `typescript`
* **Database & Auth:** `mongodb`, `better-auth`, `jsonwebtoken`
* **Payments:** `stripe`

---

## Environment Variables (`server/.env`)

### Core & Server Configuration
* `PORT`, `NODE_ENV`
* `APP_URL`, `BETTER_AUTH_URL`, `CLIENT_URL`, `CORS_ORIGIN`

### Database & Security
* `MONGODB_URI`, `MONGODB_DB_NAME`
* `JWT_SECRET`, `BETTER_AUTH_SECRET`

### Admin & Seed Credentials
* `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD`

### Optional Integrations
* `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
* `IMGBB_API_KEY`
* `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`

---

## Local Installation & Setup

```bash
npm install
cp .env.example .env
# Fill MONGODB_URI, JWT_SECRET, BETTER_AUTH_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, SEED_DEMO_PASSWORD
npm run dev
