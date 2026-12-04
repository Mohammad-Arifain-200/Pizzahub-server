# PizzaHub — Pizza Ordering & Delivery Platform (Server)

Standalone Express.js + TypeScript + MongoDB + Better Auth + Stripe backend API for PizzaHub, configured for local development and Zero-Config Express deployment on Vercel.

## Repositories & Live Links

- **Server Repository:** https://github.com/Mohammad-Arifain-200/Pizzahub-server
- **Client Repository:** https://github.com/Mohammad-Arifain-200/pizzahub-client
- **Live Server API:** https://pizzahub-server-pi.vercel.app

## Key Features

- **Database:** Native MongoDB Atlas driver (`mongodb`) managing `users`, `menuItems`, `orders`, `transactions`, `reviews`, and `favorites` collections with indexed queries.
- **Authentication & RBAC:** JWT (`jsonwebtoken`) + Better Auth (`better-auth`) with MongoDB adapter, Google OAuth 2.0 flow, password strength validation, and server-side `verifyJwt`, `requireRole`, and `requireNotBlocked` middleware.
- **Menu, Orders & Moderation:** Vendor menu CRUD (enforcing 3-item free limit vs. unlimited Premium), Admin moderation (`pending` -> `approved` / `rejected` / `inactive`), duplicate order prevention, and strict resource ownership checks.
- **Image Hosting:** ImgBB API upload proxy (`POST /api/upload`) with automatic MongoDB media storage fallback (`GET /api/upload/file/:id`).
- **Stripe Subscriptions:** Stripe Checkout session creation (`POST /api/payments/create-checkout-session`) and raw-body Stripe webhook verification (`POST /api/payments/webhook`) so Premium access activates only after verified webhook confirmation.

## Technology Stack (Server)

- **Server & Runtime:** `express`, `dotenv`, `tsx`, `typescript`
- **Database & Auth:** `mongodb`, `better-auth`, `jsonwebtoken`
- **Payments:** `stripe`

## Environment Variables (`server/.env`)

- `PORT`, `NODE_ENV`
- `APP_URL`, `BETTER_AUTH_URL`, `CLIENT_URL`, `CORS_ORIGIN`
- `MONGODB_URI`, `MONGODB_DB_NAME`
- `JWT_SECRET`, `BETTER_AUTH_SECRET`
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEED_DEMO_PASSWORD`
- Optional integrations: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `IMGBB_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`

## Local Installation & Setup

```bash
npm install
cp .env.example .env
# Fill MONGODB_URI, JWT_SECRET, BETTER_AUTH_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, SEED_DEMO_PASSWORD
npm run dev
```

Seed database / type-check:

```bash
npm run seed
npm run lint
```

## Challenge Implementation Notes

- **Advanced Search & Price Sorting (`GET /api/menu`):** Supports `search` (regex-escaped query across item name, description, toppings, vendor name, and location), `category`, `location`, `sort` (`price_asc`, `price_desc`, `rating`, `featured`), `page`, and `limit` query parameters on approved & active items.
- **JWT & Role Verification Flow:** Every protected route passes through `verifyJwt` (extracting Bearer token, `pizzahub_token` HttpOnly cookie, or Better Auth session; verifying signature and `isBlocked` state) followed by `requireRole('customer' | 'vendor' | 'admin')` and controller-level ownership checks (`vendorId` / `customerId`).

## Vercel Deployment (Standalone Repo)

1. Import `Mohammad-Arifain-200/Pizzahub-server` in Vercel (Zero-Config Express using root `index.ts`).
2. Add the environment variables above to **Production** and **Preview**.
3. Allow `0.0.0.0/0` in MongoDB Atlas **Network Access**.
4. If using Google OAuth, add `https://<your-server>.vercel.app/api/auth/better/callback/google` to **Authorized redirect URIs** in Google Cloud Console.
5. Verify `https://<your-server>.vercel.app/api/health` returns `"ok": true` and `"dbMode": "mongodb"`.
