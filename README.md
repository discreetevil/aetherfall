# Aetherfall

A colorful third-person adventure arena built with Three.js and Vite.

## Requirements

- Node.js 18 or newer
- npm

## Run locally

The application lives in the `aether fall/` directory:

```bash
cd "aether fall"
npm install
npm run dev
```

Open the local URL printed by Vite.

## Production build

```bash
cd "aether fall"
npm run build
npm run preview
```

The production bundle is generated in `aether fall/dist/`.

## Deployment

The root `vercel.json` configures Vercel to install dependencies, build the Vite app in `aether fall/`, and publish its `dist/` directory.

## Project layout

- `aether fall/src/` — application modules and game systems
- `aether fall/public/assets/` — static GLB assets
- `aether fall/index.html` — application shell
- `aether fall/styles.css` — interface styles
- `.github/workflows/build.yml` — pull-request production build check
