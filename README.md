# X Assistant

A responsive AI chat app with streamed responses powered by Gemini 2.5 Flash. The API key is used only by the Node.js backend and is never sent to the browser.

## Run locally

1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env`.
3. Add a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) to `GEMINI_API_KEY` in `.env`.
4. Run `npm start` and open [http://localhost:3000](http://localhost:3000).

No npm packages are required. The server uses Node's built-in HTTP server and `fetch`.

## Deploy to Netlify

1. Import `spain6672-web/x-assistant` from GitHub in Netlify and deploy the `main` branch.
2. In the Netlify site, open **Site configuration → Environment variables** and add `GEMINI_API_KEY` with your Google AI Studio key. Do not put the key in a committed file or in the browser.
3. Trigger a new deployment so the Edge Functions receive the environment variable.
4. Open the site's deployed URL.

The Netlify deployment serves `public/` and uses Edge Functions for `/api/health` and the streaming `/api/chat` endpoint. GitHub Codespaces secrets are separate and are not automatically shared with Netlify.

The chat endpoint has no sign-in or per-user rate limit. Anyone who can access a public deployment can send requests that use your Gemini quota; keep the URL private or add access controls before sharing it.

## Configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes | — | Google Gemini API key |
| `PORT` | No | `3000` | HTTP port |

The chat is kept in browser memory and is sent to the backend as conversation context when a message is submitted. The app does not persist conversations on the server.

## Checks

Run `npm run check` to check the JavaScript syntax. `GET /api/health` reports whether a Gemini API key is configured.
