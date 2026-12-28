# Engine XP

A Windows XP style desktop in the browser that will host small AI apps (Messenger, Control Panel, ...) running on the visitor's own AI key. Right now it has the window manager with two apps (About and Notepad), opened from a temporary launcher; the desktop, taskbar and Start menu come next.

Static site: Vite + React + TypeScript (strict) with [XP.css](https://github.com/botoxparty/XP.css) (MIT). No server and no secrets.

## Prerequisites

- Node.js 24 (see `.nvmrc`) and npm 11.

## Run locally

```sh
npm ci
npm run dev        # dev server on http://localhost:5173
```

## Scripts

- `npm run dev`: dev server with hot reload
- `npm run build`: type-check, then build the static site into `dist/`
- `npm run preview`: serve the built `dist/` locally
- `npm run lint`: ESLint and the Prettier check (`npm run format` fixes formatting)
- `npm run typecheck`: TypeScript only
- `npm test`: Vitest + Testing Library

CI (`.github/workflows/ci.yml`) runs install, audit, lint, typecheck, test and build on every PR and on pushes to `develop` and `main`, and builds and smoke-tests the Docker image.

## Apps and windows

- `src/apps/registry.ts` lists every app (id, name, icon, component, default size, optional min size and `singleInstance`). Adding an app = one entry there plus its component; the shell needs no change.
- `src/wm/windowStore.ts` is the window state: one pure reducer (open, focus/z-order, move, resize, minimise, maximise/restore, close) with unit tests next to it. `src/wm/Window.tsx` draws a window with XP.css and moves/resizes it with pointer events.
- `src/launcher/` is a temporary launcher until the taskbar arrives; delete the folder and its line in `src/App.tsx` to remove it.

## Configuration

There are no environment variables. The site title lives in one constant, `APP_TITLE` in `src/config.ts`.

## Deploy

The output is a plain static site in `dist/`, so any static host works (`npm ci && npm run build`, publish `dist`).

On our server it runs in Coolify from the included `Dockerfile` (Node 24 builds, nginx serves `dist`):

- Coolify resource: this repo, branch `develop`, build pack **Dockerfile**.
- Exposed port: **80** (nginx). Coolify maps it to a local port that the Cloudflare tunnel points at.
- No build arguments or environment variables are needed.

To try the image locally: `docker build -t engine-xp . && docker run --rm -p 8080:80 engine-xp`, then open http://localhost:8080.

## Search engines

The site is not meant to be indexed yet: `index.html` has `<meta name="robots" content="noindex, nofollow">` and `public/robots.txt` disallows everything. Remove both only when the founder decides to go public.

## Assets

No original Microsoft assets (wallpaper, icons, logos, sounds, font files) belong in this repo. Use own or openly licensed look-alikes and credit them.
