# X Assistant

A responsive AI chat app with streamed responses powered by Gemini 2.5 Flash. The API key is used only by the Node.js backend and is never sent to the browser.

## Run locally

1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env`.
3. Add a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) to `GEMINI_API_KEY` in `.env`.
4. Run `npm start` and open [http://localhost:3000](http://localhost:3000).

No npm packages are required. The server uses Node's built-in HTTP server and `fetch`.

## Configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes | — | Google Gemini API key |
| `PORT` | No | `3000` | HTTP port |

The chat is kept in browser memory and is sent to the backend as conversation context when a message is submitted. The app does not persist conversations on the server.

## Checks

Run `npm run check` to check the JavaScript syntax. `GET /api/health` reports whether a Gemini API key is configured.
