# Frontend

React + Vite + Tailwind, with Radix for controls and Recharts for the desk's charts.

## Separation of concerns

| Layer | Role |
|---|---|
| `src/types` | Shared response shapes |
| `src/api` | HTTP client only |
| `src/hooks` | UI state / loading / errors |
| `src/components` | Research desk: settings panel, result tabs, tables and charts |
| `src/lab` | Trading lab: contest logic (`contest.ts`), charts, Live (`StoryView.tsx`) and Detailed views |
| `public/lab` | Saved runs, written by `examples/export_lab_data.py` |
| `src/ResearchDesk.tsx` | Research desk page |
| `src/App.tsx` | Header and view switching (`#live`, `#detailed`, `#desk`) |

Talks to `api/` (FastAPI). Does not import or modify Python `src/`.

## Dev

From repo root, start the API, then:

```bash
npm install
npm run dev
```
