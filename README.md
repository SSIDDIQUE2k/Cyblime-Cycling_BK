# CyBlime Cycling Club website

The club site that runs at the Railway web service. Everything that is deployed lives in `site/`.

## What's here

| Path | What it does |
| --- | --- |
| `site/server.mjs` | Node HTTP server (no dependencies): routes, security headers, static files |
| `site/pages.mjs` | Renders the home page, story pages and sitemap on the server |
| `site/posts.mjs` | Club stories storage and the password-protected posting API |
| `site/rides.mjs` | Reads upcoming club rides from a Strava club-events calendar feed |
| `site/links.mjs` | Safe link previews for shared articles |
| `site/public/` | Templates, CSS, client scripts, fonts, images, posting page (`/admin/`) |
| `site/test/` | `node --test` suites |

## Run locally

```sh
cd site
PORT=8000 ADMIN_PASSWORD=choose-a-long-one DATA_DIR=./data node server.mjs
```

Tests: `cd site && node --test test/posts.test.mjs test/rides.test.mjs`

## Settings (Railway variables)

| Variable | Purpose |
| --- | --- |
| `ADMIN_PASSWORD` | Turns on the posting page at /admin/ (8+ characters) |
| `PUBLIC_URL` | Site address used in canonical links, share cards and the sitemap |
| `STRAVA_EVENTS_ICS` | Club-events calendar link from Strautomator; feeds the Next ride card |
| `DATA_DIR` | Where posts and photos are stored (`/data` volume on Railway) |

The old Django/React project that used to live in this repository is kept on the `archive/legacy-django` branch.
