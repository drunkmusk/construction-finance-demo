# Tufa Renovation: project finance for a renovation contractor

A portfolio demo. The company, people, projects and figures are all invented.

A renovation contractor runs several jobs at once. Money leaves in cash, by card and by bank transfer, from different people, and it is hard to know which job is making money. This app keeps each job's budget, purchases, salaries and client payments together.

![Overview](docs/overview.jpg)

## Try it

The sign-in page lists three accounts. Click one to sign in.

| Role | What it can do |
|---|---|
| Leadership | Sees everything; approves purchases and quick payments |
| Sales manager | Adds purchases and quick payments; sees company contacts; sees no project totals |
| Project coordinator | Sends quick payments only |

The limits are enforced on the server: the other two roles are never sent budgets, contract amounts or other people's records.

## Features

- Project budgets by cost category, with warnings at 80% and 100%
- Purchases with item rows or a single total, in AMD or USD, with approval
- Quick payments that count only after review: as a new cost, a payment on a purchase, or a salary instalment, with duplicate warnings
- Fixed salary agreements: agreed, accepted and paid
- Client payment schedule, supplier and worker debts, cash held per person, loans between projects
- Profit per project, material price history, search, printable statement, CSV export
- English and Armenian, phone layout, installable to the home screen

![Budget by category](docs/project-budget.jpg)

## Stack

Next.js 16.5, React 19, TypeScript, SQLite (built into Node), no external services. Money is stored as whole hundredths.

| Path | Contents |
|---|---|
| `app/server.ts` | Actions, permissions, sign-in, request guards |
| `app/domain.ts` | Money rules (pure functions, unit tested) |
| `app/seed.ts` | The invented data, dated relative to today |
| `app/platform.ts`, `db/schema.sql` | Database and file storage |
| `app/workspace.tsx`, `app/extras.tsx` | Screens |

## Run it

Needs Node 22.13 or newer.

```bash
npm ci
```

```bash
npm run dev
```

Checks (build first):

```bash
npm run build
```

```bash
npm test
```

## Demo-only behaviour

- Data is restored once a day (midnight, Yerevan), and sooner if visitors add a very large number of records.
- Uploading and deleting files, adding users and changing passwords are switched off. `DEMO_LOCKED=false` turns them on for local use only.
- The demo accounts never lock after wrong passwords; requests are rate limited per visitor instead.
- This is not a production system: one instance, data held on local disk.
