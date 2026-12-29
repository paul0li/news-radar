# 📡 Pauta editorial

A tiny web app for live-stream hosts who comment on links. Paste the day's list (~40 links from news
sites, social media, videos; title + URL in almost any format) and an AI returns a running order
**grouped by topic**, read from each headline (a person counts as a topic when several links are about them): hard news first, then lighter topics, with the funny and viral ones at the end,
so the show doesn't jump from a tragedy to a joke and back. Every link opens in a new tab.

- One HTML file with no libraries, plus a Node server with **zero dependencies**.
- Uses the **OpenAI API** when `OPENAI_API_KEY` is set (Responses API with strict structured output,
  default model `gpt-6.1-terra`). Without it, it calls **Claude Code** in headless mode (`claude -p`),
  so it runs on your Claude subscription with no API key. It is meant for personal use.
- Headlines keep the editor's own words: the AI only fixes spelling (wrong letters and accents).
  Capitalization, punctuation, spacing and emojis stay exactly as written, and words are never added,
  removed or reordered. This is enforced in code (`titulo.js`), not only asked in the prompt: the
  AI's headline is compared word by word with yours, and anything beyond a spelling fix is undone.
- A headline can span several consecutive lines: they are joined. A blank line, or a line that starts with
  list numbering, starts a new headline. List numbering (`4.`, `4)`, `4 -`, `18•`) is dropped, while figures
  such as `5.4` or `3-1` are kept.
- The pasted text is always saved with the pauta (`texto`), and each link keeps its own lines (`original`),
  so what was pasted can be compared with what came out.
- A link pasted **without a headline** is not sent to the AI: it shows as the link itself
  (domain + path), goes to a "Sin título" block at the end, and the page warns about it until you
  give it a headline with ✎.
- The AI only returns **ids**, a tone, a topic label and the spell-checked headline. URLs always come from your original list,
  so they can never be invented or altered. Missing or duplicated ids are fixed server-side
  (anything missing goes at the end). Links with the same topic are always kept together in code
  (`tema.js`): each topic block sits where its first link was placed, even if the AI interleaved them.

> The UI and the editorial prompt are in Spanish, since the app was built for a Chilean stream.

## Run locally

Requires Node ≥ 20 and either `OPENAI_API_KEY` in `.env` or [Claude Code](https://code.claude.com)
installed and logged in.

```bash
npm run dev            # http://localhost:3000
```

## Deploy

With OpenAI, set `OPENAI_API_KEY` in the environment (e.g. the systemd `EnvironmentFile`) and skip the
Claude Code steps below. Otherwise, on any Linux server with Node ≥ 20 and Claude Code installed:

```bash
claude setup-token     # creates a long-lived token for your subscription
git clone https://github.com/paul0li/news-radar.git && cd news-radar/pauta
CLAUDE_CODE_OAUTH_TOKEN=... APP_PASSWORD=change-me node server.js
```

If you already ran `claude` and logged in on that machine, you can skip the token.

Or with Docker (Claude Code is installed in the image):

```bash
docker build -t pauta .
docker run -d --restart unless-stopped -p 3000:3000 \
  -e CLAUDE_CODE_OAUTH_TOKEN=... -e APP_PASSWORD=change-me pauta
```

`GET /healthz` returns `ok` without auth.

### Private deploy with Tailscale and auto-deploy

This is how the reference instance runs. It is only reachable from devices on the owner's tailnet,
so it needs no password:

1. Run the app as a systemd service bound to localhost: [`deploy/pauta.service`](deploy/pauta.service),
   with its variables (`HOST=127.0.0.1`, `PORT=3010`, the token) in an env file outside the repo.
2. Expose it to the tailnet over HTTPS (certificate handled by Tailscale, persists across reboots):
   ```bash
   sudo tailscale serve --bg --https=443 http://127.0.0.1:3010
   ```
3. Deploy whatever lands on `main`: a cron job runs [`deploy/autodeploy.sh`](deploy/autodeploy.sh)
   every minute. When `origin/main` moves, it resets the checkout, updates the systemd unit if it
   changed, restarts the service and checks `/healthz`. A failed deploy is retried on the next run.
   ```cron
   * * * * * /path/to/news-radar/pauta/deploy/autodeploy.sh >> ~/news-radar-deploy.log 2>&1
   ```
   Pause it with `touch ~/.news-radar-autodeploy-paused`. Adjust the paths at the top of the
   script and in the unit file to match your server.

To expose it publicly instead, put a reverse proxy with HTTPS (nginx, Caddy) in front and set
`APP_PASSWORD`, since every request spends your AI usage.

## OBS headline ticker

`/ticker` is a page made for an OBS **Browser Source**: a transparent page with a bar that keeps
scrolling the (spell-checked) headlines of the most recent pauta, in running order. Above the bar, in
a larger font, it shows the **current story**: the last link opened in that pauta. It polls every
3 seconds, so the current story and the bar change almost right away: when a new pauta is created
or its headlines change, the bar fades out and restarts with the new ones. Responses carry
`Cache-Control: no-store`, so OBS never shows a cached page or cached headlines.

In OBS: *Sources → + → Browser*, URL `https://<your-host>/ticker`, width 1920, height 1080 (full
screen, since the current story sits above the bar; with `actual=no` the bar's height is enough). The machine running OBS must be able to reach the app (e.g. be on the same tailnet).

Optional URL parameters:

| Parameter | Default | |
|---|---|---|
| `velocidad` | `90` | Scroll speed in px per second. |
| `tam` | `40` | Font size in px. |
| `alto` | `tam × 1.8` | Bar height in px. |
| `fondo` | `#0b0b0dd9` | Bar background (any CSS color) or `transparente`. |
| `color` | `#ffffff` | Text color. |
| `acento` | `#c2410c` | Label background. |
| `etiqueta` | `Titulares` | Label text; empty (`etiqueta=`) hides it. |
| `posicion` | `abajo` | `abajo` or `arriba`. |
| `fuente` | `system-ui` | Font family. |
| `aviso` | empty | Highlighted message shown between headlines (e.g. a fundraising call). |
| `cada` | `5` | Show `aviso` after every N headlines (at least once per loop). |
| `actual` | `si` | `no` hides the current story. |
| `tamactual` | `tam × 1.5` | Font size of the current story in px. |
| `ahora` | `Ahora` | Label above the current story; empty (`ahora=`) hides it. |
| `sello` | `En vivo` | Slanted badge left of the current story; empty (`sello=`) hides it. |
| `hora` | `si` | `no` hides the Chile time (HH:MM) next to the current story. |
| `paleta` | `clasica` | Colors of the current story: `clasica`, `tv`, `tv-rosa`, `24` or `24-calido`. With `tv-rosa` the strip's label turns pink and the notice blue (unless `acento` is set); its background stays black. |
| `franja` | `si` | `no` hides the bar and shows only the current story, so it can live in its own OBS source (full screen) that you show and hide separately. |

Example: `/ticker?tam=48&velocidad=120&etiqueta=Hoy`. The data comes from `GET /api/ticker`
(`{ id, createdAt, titulares: [{ texto, tono }], actual: { texto, tono } | null }`).

## Fortune cookies and horoscope

The **🥠 Galletitas y horóscopo** tab is for viewers who ask for a fortune cookie or their horoscope
with a donation. It offers two buttons:

- **Generar galletitas**: the host writes the whole request to the AI, as they want it (up to 4000
  characters, e.g. "En Chile hay tormentas, inundaciones y eventuales tornados. Hágame 15 frases tipo
  galleta de la suerte para animar a los auditores"). There are no built-in cookie rules: the AI just
  writes what is asked, and may look things up on the web (OpenAI's `web_search` tool, or Claude Code's WebSearch).
- **Pegar galletitas**: paste cookies written elsewhere (e.g. another AI's answer, as is). The AI only
  splits them into separate cookies, word for word, dropping numbering, formatting, intros and closing lines.

Either way they become today's cookies (1 to 50), and at the same time the server fetches the day's
horoscope from [La Cuarta](https://www.lacuarta.com/temas/horoscopo/), with Yolanda Sultana
(published on primedigital.cl) as the backup. The donations dock in OBS
([obs-remote](https://github.com/paul0li/obs-remote)) hands them out: each donation gets a random
cookie that hasn't been given yet (once all are out, they repeat), and the page shows who got which.
Edit any cookie with ✎; the dock shows the new text from then on.

The server checks every hour and saves each horoscope by date. La Cuarta publishes today's in the early
morning (around 4:00 in Chile); when La Cuarta fails or doesn't have today's yet, the server also fetches
Yolanda Sultana's latest (her site only keeps the latest, usually published the day before). Yolanda's
never replaces a day that already has La Cuarta's, and La Cuarta's always replaces Yolanda's. If today's
never showed up, the closest one within 3 days is used and the page says which day it is.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | — | When set, the app uses the OpenAI API instead of Claude Code. |
| `OPENAI_MODEL` | `gpt-6.1-terra` | OpenAI model id. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Only for tests or an OpenAI-compatible proxy. |
| `CLAUDE_CODE_OAUTH_TOKEN` | — | Token from `claude setup-token`. Not needed if the machine already has a Claude Code login. |
| `APP_PASSWORD` | empty | When set, the browser asks for a password (Basic Auth, any username). Recommended for public deployments. |
| `MODEL` | `opus` | Claude only: passed to `claude --model` (`opus`, `sonnet`, `haiku` or a full model id). |
| `EFFORT` | `low` | Reasoning effort for either provider: `low` / `medium` / `high`. Ordering ~40 titles doesn't need more than `low`. |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code binary if it isn't on `PATH`. |
| `HOST` | `0.0.0.0` | Interface to listen on. Use `127.0.0.1` behind a proxy or `tailscale serve`. |
| `PORT` | `3000` | |
| `HOROSCOPO` | empty | `no` turns off the hourly horoscope check. |
| `HOROSCOPO_LACUARTA_URL` | empty | La Cuarta horoscope index to look in instead of lacuarta.com's (for tests). |
| `HOROSCOPO_URL` | empty | Fixed Yolanda Sultana article URL instead of looking up the latest (for tests). |
| `DATA_DIR` | `./data` (next to `server.js`) | Where the history of pautas is saved, one JSON file per pauta. Keep it outside the repo if your deploy runs `git reset --hard`. |

## API

Every pauta is saved on the server, so the UI can show a history and remember which links were
already opened and any manual reordering (drag a row by its ⋮⋮ handle, or focus it and use ↑/↓).
All endpoints use the same auth as the page.

| Method & path | Body | Response |
|---|---|---|
| `POST /api/ordenar` | `{ texto, criterio? }` | `{ pauta, model }` (calls the AI and saves the result) |
| `GET /api/pautas` | | `{ pautas: [{ id, createdAt, updatedAt, count, doneCount, preview }] }`, newest first (max 30) |
| `GET /api/pautas/:id` | | `{ pauta }` |
| `PUT /api/pautas/:id` | `{ order?, done?, actual? }` | `{ pauta }`. `order` must be a permutation of all item ids; `done` is the full list of opened item ids; `actual` is the id of the story being discussed (or `null`). |
| `DELETE /api/pautas/:id` | | `{ ok: true }` |
| `GET /api/extras` | | Today's (Chile) `{ fecha, tema, origen, createdAt, galletitas: [{ id, texto, usos: [{ donacion, usuario, at }] }], horoscopo, errorHoroscopo }`. `horoscopo` is `{ fuente, url, fecha, titulo, signos: [{ signo, nombre, fechas, texto }] }` or `null`. |
| `POST /api/extras` | `{ tema }` | Same as `GET`. The AI writes fortune cookies following `tema` (the host's request, as is), replacing today's, and the horoscope is refreshed. `origen` is `"generadas"`. |
| `POST /api/extras/horoscopo` | | Same as `GET`, after looking for a newer horoscope. |
| `PATCH /api/extras/galletitas/:id` | `{ texto }` | `{ galleta }`. Edits one of today's cookies (also for donations that already got it). |
| `POST /api/extras/pegar` | `{ texto }` | Same as `GET`. The AI splits pasted cookies (1–50) word for word and makes them today's; `origen` is `"pegadas"`. |
| `POST /api/extras/galletita` | `{ donacion, usuario? }` | `{ galleta, nueva, sinUsar }`. The same donation always gets the same cookie; `409` if there are none today. |
| `PATCH /api/pautas/:id/items/:itemId` | `{ titulo }` | `{ pauta, item }`. Edits the headline shown on screen; an empty `titulo` restores the original title. |

A pauta is `{ id, createdAt, updatedAt, criterio, texto, actual, items: [{ id, title, titulo, url, domain, tono, tema, original, sinTitulo?, done }] }`;
the order of `items` is the running order. Invalid input returns `400`, unknown ids `404`, both as `{ error }`.

## Tuning the editorial rules

The rules (topic blocks, hard news first and funny stories last, no jokes right next to a tragedy,
headlines only spell-checked, and so on) live in the `SYSTEM` prompt in [`server.js`](server.js).
Fortune cookies have no rules of their own: the host's request goes to the AI as is. The UI also has an
optional "extra instruction" field for the day.

## Tests

```bash
npm test
```

To try the whole app without spending AI usage, leave `OPENAI_API_KEY` empty and point `CLAUDE_BIN` at the bundled fake, which
shuffles the links and assigns random tones (`FAKE_DELAY_MS` sets its response delay, default 1500):

```bash
DATA_DIR=$(mktemp -d) CLAUDE_BIN=./test/fake-claude.js FAKE_DELAY_MS=300 npm run dev
```
