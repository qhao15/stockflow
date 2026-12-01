<p align="center">
  <img src="client/public/logo.svg" alt="StockFlow logo" width="96" height="96" />
</p>

<h1 align="center">StockFlow</h1>

<p align="center">
  A full-stack <b>Sales &amp; Inventory Management</b> system built with React, Node.js and MySQL, with a Flutter app for customers.
</p>

<p align="center">
  <a href="https://github.com/qhao15/stockflow/actions/workflows/ci.yml"><img src="https://github.com/qhao15/stockflow/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/qhao15/stockflow/actions/workflows/mobile.yml"><img src="https://github.com/qhao15/stockflow/actions/workflows/mobile.yml/badge.svg" alt="Mobile" /></a>
</p>

StockFlow tracks products across several warehouses, handles purchase orders from suppliers and sales orders to customers, and keeps every stock change traceable through a movement ledger instead of a single editable number. Customers order from their own app, and Staff confirm each order before any stock moves.

**Live demo: [stockflow-ap0c.onrender.com](https://stockflow-ap0c.onrender.com)**. It runs on free hosting, so the first visit after a quiet spell can take about a minute. Sign-up is closed: use the [demo logins](#demo-logins).

> **Status:** version **0.6.0**, in active development. See the [Roadmap](#roadmap).
>
> This page is the summary. Everything in detail (design decisions, every module, the full API, all the tests, hosting) is in **[docs/DETAILS.md](docs/DETAILS.md)**.

## Features

**Web app for Staff, Managers and Admins**

- **Products and categories** in a fast server-side grid: inline price edits with optimistic locking, Excel import and export.
- **Warehouses and stock:** stock per warehouse, transfers and adjustments, and a movement history that explains every change.
- **Purchase orders** (draft → approved → received) and **sales orders** with PDF invoices. Stock can't be oversold, even by two people at the same moment.
- **Customers and suppliers** with their totals and order history, and **app logins** for customers (invite with a one-time code).
- **Dashboard and reports:** revenue and gross profit, top products, low stock.
- **Roles and permissions:** Admin, Manager and Staff. Staff never see revenue or cost prices.
- **Audit log:** who changed what and when, with the values before and after.
- **AI assistant:** questions in plain language, answered from read-only lookups that follow each role's permissions (Google Gemini's free tier, with a basic fallback).

**Customer app (Flutter, Android and browser)**

- Sign in with an invite code from Staff; a Home screen with orders at a glance.
- Browse products with prices and In stock / Low / Out of stock (no cost prices or stock numbers), fill a cart and send orders.
- Orders wait as **Pending** until Staff confirm them (pick the warehouse, and the stock is taken then) or reject them with a reason.
- Follow orders, cancel while pending, download invoices, edit contact details, and ask the assistant about products and your own orders.

More: [all features](docs/DETAILS.md#features) · [customer app](docs/DETAILS.md#customer-app) · [assistant](docs/DETAILS.md#assistant).

## Tech stack

| Layer    | Technology |
| -------- | ---------- |
| Frontend | React 18, Vite, Material UI, AG Grid, Recharts, React Router |
| Backend  | Node.js, Express, Swagger UI, ExcelJS, PDFKit, express-rate-limit |
| Database | MySQL 8 / MariaDB 10.4+ (`mysql2`) |
| Auth     | JWT, bcrypt |
| Mobile   | Flutter 3.50 (Dart): go_router, Provider, http, flutter_secure_storage |
| AI       | Any OpenAI-compatible provider (Google Gemini's free tier on the live demo) |
| Testing  | Node.js test runner, Playwright, Flutter tests; GitHub Actions CI |
| Hosting  | Render (app) and Aiven (MySQL) |

## Demo logins

| Role | Email | Password | Where |
| ---- | ----- | -------- | ----- |
| Manager | `manager@stockflow.demo` | `pass1234` | [Web app](https://stockflow-ap0c.onrender.com): everything except users, warehouses and the audit log |
| Staff | `staff@stockflow.demo` | `pass1234` | Web app: the everyday view, without revenue, profit or cost prices |
| Customer | `customer@stockflow.demo` | `pass1234` | Customer app, as Bao Ngoc Electronics |

**The customer app without installing Flutter:** open the latest [Mobile run on `main`](https://github.com/qhao15/stockflow/actions/workflows/mobile.yml?query=branch%3Amain), download **stockflow-customer-app** under Artifacts (signed in to GitHub), and install `app-release.apk` on an Android phone. It talks to the live demo.

It's shared demo data, reset from time to time, so feel free to change things.

## Getting started

You need [Node.js](https://nodejs.org/) 24 and MySQL 8 or MariaDB 10.4+ running locally (for example XAMPP). The customer app also needs the [Flutter SDK](https://docs.flutter.dev/get-started/install).

```bash
git clone https://github.com/<your-username>/stockflow.git
cd stockflow
npm run install:all
cp server/.env.example server/.env    # then set your MySQL login and a long random JWT_SECRET
npm run dev                           # web app http://localhost:5173, API http://localhost:5000
npm run seed --prefix server          # optional: a year of demo data and demo accounts (password demo1234)
```

The database and its tables are created automatically on the first start. API documentation: http://localhost:5000/api/docs.

The customer app, in Chrome (add `http://localhost:8080` to `CLIENT_URL` in `server/.env` first):

```bash
cd mobile
flutter pub get
flutter run -d chrome --web-port 8080
```

More: [all settings](docs/DETAILS.md#2-configure-the-server) · [creating accounts](docs/DETAILS.md#creating-accounts) · [running the customer app](docs/DETAILS.md#running-the-customer-app) (emulator, phone, live demo).

## Tests

```bash
npm test --prefix server              # API and services, against MySQL
npx playwright install chromium       # once
npm run test:e2e                      # browser tests
cd mobile && flutter analyze && flutter test
```

Over 200 tests in all. They cover, for example, two people selling the last unit at the same moment, a stock row that always equals the sum of its movements, every role refused what it may not see, and one customer never reaching another customer's data. CI runs them on every pull request. More: [tests in detail](docs/DETAILS.md#tests).

## Project structure

```
stockflow/
├── client/      # React web app (Vite)
├── server/      # Node.js + Express API, database schema, seed, tests
├── mobile/      # Flutter customer app
├── e2e/         # Playwright browser tests
├── docs/        # DETAILS.md: the full documentation
├── ERD.md       # Entity Relationship Diagram
└── SECURITY.md  # How to report a vulnerability
```

More: [the full structure](docs/DETAILS.md#project-structure) · [database design](docs/DETAILS.md#database) · [ERD](ERD.md).

## Documentation

| Topic | Where |
| ----- | ----- |
| How stock, orders and the ledger work | [Stock](docs/DETAILS.md#stock-module) · [Purchase orders](docs/DETAILS.md#purchase-orders-module) · [Sales orders](docs/DETAILS.md#sales-orders-module) · [Orders from the customer app](docs/DETAILS.md#orders-from-the-customer-app) |
| Products, customers and suppliers | [Products](docs/DETAILS.md#products-module) · [Customers and suppliers](docs/DETAILS.md#customers-and-suppliers-module) · [Customer app logins and API](docs/DETAILS.md#customer-app-logins-and-api) |
| Security | [Roles and permissions](docs/DETAILS.md#roles-and-permissions) · [Authentication design](docs/DETAILS.md#authentication-design) · [Audit log](docs/DETAILS.md#audit-log-module) |
| Reports and speed | [Reports and performance](docs/DETAILS.md#reports-and-performance) |
| The API | [All endpoints](docs/DETAILS.md#api), or Swagger at `/api/docs` |
| Demo data | [What the seed creates](docs/DETAILS.md#demo-data) |
| Hosting and workflow | [Deployment](docs/DETAILS.md#deployment) · [Development workflow](docs/DETAILS.md#development-workflow) |

## Roadmap

Progress is tracked on the [project board](https://github.com/users/qhao15/projects/1); each version is a [milestone](https://github.com/qhao15/stockflow/milestones?state=closed) and a [release](https://github.com/qhao15/stockflow/releases).

| Version | What it brought |
| ------- | --------------- |
| [v0.1.0](https://github.com/qhao15/stockflow/releases/tag/v0.1.0) Foundation | Project setup, sign-in, roles, database schema, products and categories |
| [v0.2.0](https://github.com/qhao15/stockflow/releases/tag/v0.2.0) Stock & orders | Warehouses and stock, purchase orders, sales orders and invoices, customers and suppliers |
| [v0.3.0](https://github.com/qhao15/stockflow/releases/tag/v0.3.0) Reports & audit | Dashboard charts and reports, audit log |
| [v0.4.0](https://github.com/qhao15/stockflow/releases/tag/v0.4.0) Testing & deployment | Browser tests in CI, the live demo |
| [v0.5.0](https://github.com/qhao15/stockflow/releases/tag/v0.5.0) AI assistant | The chat assistant with a free AI model |
| [v0.6.0](https://github.com/qhao15/stockflow/releases/tag/v0.6.0) Customer app | Customer logins and API, orders confirmed by Staff, the Flutter app and its assistant |
| v0.7 Updates | Coming soon: more updates are being planned |

Every item with its issue: [the full roadmap](docs/DETAILS.md#roadmap).
