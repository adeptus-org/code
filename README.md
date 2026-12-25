# my-app

This project uses the Adeptus `app` template. Use Node.js ^22.18.0 || ^24.11.0 || >=26.15.1 and npm.

```sh
npm install
npm run dev
```

Open the local URL printed by Vite, then follow the Calima link. Each screen has a
folder in `src/screens` with its code and its styles. `src/app.ts` and `src/style.css` put them together.

## Verify a production build

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

Run `npm start` after building to serve the app on Node.js. Add server services in `src/app.server.ts` (`appLayer` once for the server, `services` for each request) and form handlers in `src/**/*.actions.server.ts`. The type check runs `adeptus sync` to verify those handlers.

The guide for your installed version is `node_modules/@adeptus/core/README.md`. Coding agents start from `AGENTS.md`.

## Work on Adeptus Code in Adeptus Code

Run `npm run stable` and open http://localhost:5180. It serves a build of the last commit, with its
own threads, and works on this repository. Editing `src/`, building or restarting the dev server
doesn't end its turns.

To update it, commit and run the command again. Running turns stop, and waiting threads continue as
soon as the new copy starts. If the new version fails to build
or start, the old copy keeps running. Set `PORT` to use
another port.

To open it from a phone on the same Wi-Fi, name this Mac's address each time you run it:

```sh
HARNESS_HOSTS=$(ipconfig getifaddr en0):5180 npm run stable
```

There is no sign-in: anyone who can reach that address can read the threads and start agents.
