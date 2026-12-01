# Auto Destruction online, on Fly.io

`derby/server/server.mjs` hands out the game page and runs the lobby and the round relay (`derby/server/relay.mjs`,
copied from Monster Mayhem's `playtest/relay.mjs` and changed for cars). `Dockerfile` builds the page and the server;
`fly.toml` runs it on one always-on machine (shared-cpu-1x, 512 MB, region iad): about $3 a month plus a little for
traffic. It is an app of its own, so deploying it never touches Monster Mayhem's.

## Once: the app (on the Mac, in Terminal)

The Fly.io account and card are already set up for Monster Mayhem. Get the repo and create the app without deploying
yet. Pick a name nobody else on Fly.io has, because it becomes the address:

    git clone https://github.com/willkellyga/AutoDestruction.git
    cd AutoDestruction
    fly launch --copy-config --no-deploy --name <app name> --region iad

If it asks "Do you want to tweak these settings before proceeding?", answer **No**. It writes the name into
`fly.toml`; commit that change so later deploys use it.

## Once: device reports

Every game page reports how it runs on that device (frame rate, slowest frame, quality step, load time, errors, reloads
after a crash) every 3 seconds; `derby/server/reports.mjs` keeps them in `/data/reports.jsonl`. Before the first deploy
that has the `[mounts]` lines in `fly.toml`, make the volume they need (1 GB, about $0.15 a month) and pick a secret
word for the host page (never put it in the repository):

    fly volumes create ad_reports --size 1 --region iad -y
    fly secrets set HOST_KEY=<your word>

Then, after a deploy, open `https://<app name>.fly.dev/host?key=<your word>` once: the browser remembers the key and the
page lists every device with its latest numbers. To copy all the reports to the Mac:

    fly ssh sftp get /data/reports.jsonl reports.jsonl

Add `?perf=1` to the game's address to see the same numbers in a corner of the screen, or `?report=0` to send none.

## Each deploy

Merging to `main` deploys by itself: `.github/workflows/fly-deploy.yml` runs `flyctl deploy --remote-only --ha=false`
with the repo secret `FLY_API_TOKEN` (made with `fly tokens create deploy -a auto-destruction`). Watch it, or run it again
by hand with **Run workflow**, in the repo's Actions tab. To deploy from a Mac instead (in the repo's folder, after `git pull`):

    fly deploy --ha=false

`--ha=false` matters: the rooms live in the server's memory, so there must be exactly one machine. When it finishes,
players open `https://<app name>.fly.dev`. On the start card, under Start: a name, **Play online** (a room for the mode
on the card: a 10 second countdown from the first player in, bots in every empty seat) and **With friends** (a room with
a four-letter code and a Copy link button; the host picks the mode and taps Start). A friend types the code and taps
Join, or opens the link.

Checks: `fly status` should show one machine, started, with a passing check. `fly logs` shows each round and, every
minute while anyone is on, a line with the rooms, players and traffic. `/stats` gives the same counts. If it ever shows
two machines, `fly scale count 1`.

To pause: `fly scale count 0` (and `1` to bring it back). To stop paying: `fly apps destroy <app name>`.

## Trying it at home first

    npm install
    npm run build && npm start

then open http://localhost:8080 in two browsers (or one normal window and one private one: each is its own player).
`npm test` checks the lobby and the relay without a browser.

A copy of the page served from somewhere else (CrazyGames, say) can still play online: build it with
`AD_SERVER=wss://<app name>.fly.dev/ws node derby/build.mjs`, or open it with `?server=wss://<app name>.fly.dev`.

## Crash breadcrumbs

Each game page sends a small line to `POST /crumb` for each start, ok, left (gone before the round counted), died (the
last page stopped without leaving: on iOS, almost always out of memory) and away (it stopped while hidden). They land
in `/data/events.jsonl` as `e:"crumb"` lines; there is no web page for them. To see the totals:

    fly ssh console -a auto-destruction -C "node /app/derby/tools/crumbs.mjs /data/events.jsonl"

died / start is the crash rate. A death is only counted when the game is opened again on that device, so treat it as
a floor.
