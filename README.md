# ZESTMED

Full-stack healthcare, diagnostics, and pharmacy web application built with the PERN stack (PostgreSQL, Express.js, React.js, Node.js) for patients, lab executives, and administrators in Guwahati and across Assam.

Live deployment: https://zestmed.vercel.app/

## Overview

ZESTMED combines an online pharmacy, diagnostic test booking with home sample collection, doctor consultations, physiotherapy, daycare surgery packages, and preventive wellness packages into a single platform backed by Neon Serverless PostgreSQL and Vercel Blob storage.

### Portals

- **Public Storefront (`/`)** — Medicine catalog (`/medicines`), diagnostic tests (`/diagnostics`), doctor appointments (`/doctor-appointment`), surgery packages (`/surgery-packages`), wellness packages (`/wellness-packages`), physiotherapy (`/physiotherapy`), and senior citizen pickup/drop requests.
- **Patient Dashboard (`/patient-dashboard`)** — Overview, bookings history, downloadable PDF lab reports (single & bulk ZIP), prescription uploads, health records vault, and saved Assam delivery addresses (`78xxxx`).
- **Admin Dashboard (`/admin`)** — Management views for users, medicines, lab tests, doctors, surgery/wellness/physiotherapy packages, bookings, medicine orders, Razorpay payments and refunds, lab executives, reports, prescriptions, support tickets, and revenue analytics.
- **Lab Executive Dashboard (`/lab`)** — Lab and wellness booking approvals, home sample collection queue, test processing status updates, and diagnostic report publishing.

## Tech Stack

- **Frontend:** React 18, Vite 6, React Router 6, Tailwind CSS 3, Recharts, Lucide React
- **Backend:** Node.js (`>=22.13.0`), Express 5
- **Database:** PostgreSQL via `@neondatabase/serverless` (30 relational tables with foreign keys, indexes, and `JSONB` payloads)
- **Object Storage:** Vercel Blob (`@vercel/blob`) for prescriptions, lab reports, and uploaded assets
- **Payments:** Razorpay (`razorpay` SDK + HMAC-SHA256 server-side signature verification)
- **Testing:** Node.js built-in test runner (`node --test`)

## Project Structure

```text
├── api/                  # Vercel serverless API entrypoint
├── public/               # Static assets, logos, and service images
├── scripts/              # Database migration and staff provisioning scripts
├── server/
│   ├── app.js            # Express app setup and middleware
│   ├── dataStore.js      # Database & storage routing (Neon Postgres + Vercel Blob)
│   ├── postgresSchema.js # 30-table relational PostgreSQL schema & sync helpers
│   ├── postgresStore.js  # Neon query layer
│   ├── razorpayService.js# Order creation & HMAC-SHA256 verification
│   └── routes/           # REST API endpoints (/api/*)
├── src/
│   ├── components/       # Shared UI, modals, admin views, and layout components
│   ├── context/          # Auth, Cart, Location, and Toast state providers
│   ├── pages/            # Public pages and Patient/Admin/Lab portals
│   ├── services/         # Frontend API & domain service modules
│   └── utils/            # PDF generation and formatting helpers
├── test/                 # Automated backend and service tests
└── server.js             # Local Express API server
```

## Local Setup

1. **Install dependencies:**

```bash
npm install
```

2. **Configure environment variables:**

Create `.env.local` in the project root with:

```env
DATABASE_URL=your_neon_postgresql_connection_string
BLOB_READ_WRITE_TOKEN=your_vercel_blob_token
RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
VITE_RAZORPAY_KEY_ID=your_razorpay_key_id
JWT_SECRET=your_jwt_secret
NODE_ENV=development
OTP_DEV_MODE=true
```

3. **Run the backend and frontend locally:**

```bash
# Terminal 1: Express API server (http://localhost:5000)
npm run server

# Terminal 2: Vite dev server (http://localhost:5173)
npm run dev
```

4. **Provision a local staff account (Admin / Lab Executive):**

```bash
npm run provision:staff
```

## Scripts

- `npm run dev` — Start Vite development server
- `npm run server` — Start Express API server (`server.js`)
- `npm run build` — Build production bundle (`dist/`)
- `npm run preview` — Preview production build locally
- `npm test` — Run the automated test suite (`node --test`)
