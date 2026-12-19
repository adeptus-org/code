# my-app

This project uses the Adeptus `app` template. Use Node.js ^22.18.0 || ^24.11.0 || >=26.15.1 and npm.

```sh
npm install
npm run dev
```

Open the local URL printed by Vite, then follow the Calima link. Edit the pages in
`src/app.ts` and styles in `src/style.css`.

## Verify a production build

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

Run `npm start` after building to serve the app on Node.js. Add server services in `src/app.server.ts` (`appLayer` once for the server, `services` for each request) and form handlers in `src/**/*.actions.server.ts`. The type check runs `adeptus sync` to verify those handlers.

The guide for your installed version is `node_modules/@adeptus/core/README.md`. Coding agents start from `AGENTS.md`.
