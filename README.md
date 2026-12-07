# PM Cortex

A modern project portfolio reporting and resource workload dashboard designed to simplify management reporting.

## Features

- Project portfolio overview (implemented)
- Interactive weekly and monthly timelines (implemented)
- Rich text timeline comments (implemented)
- Custom activity statuses (implemented)
- Drag-and-drop activity ordering (implemented)
- Resource workload reporting (implemented)
- Excel report export (implemented)
- External project management integration (interface and daily sync schedule ready; live API synchronization planned)
- User management and role-based access (implemented with Supabase Auth; local demo fallback when unconfigured)
- Light and dark themes (implemented)

## Tech Stack

- Next.js
- TypeScript
- Tailwind CSS
- shadcn/ui
- Supabase
- ExcelJS
- Poppins
- Lenis

## Getting Started

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

## Configuration

Copy `.env.example` to `.env.local` and configure the required environment variables.

## Deployment

Designed for deployment on Vercel with Supabase.

## Project Status

Under active development.
