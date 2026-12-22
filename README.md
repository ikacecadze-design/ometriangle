# Triangle

Live video chat for university students, in random groups of 3 or 4.

Node, Express and Socket.IO run sign-in, matching and call setup. The app is React. Video goes between browsers with WebRTC. Data is saved in Postgres, or in a local SQLite file if `DATABASE_URL` isn't set.

## Run it on your computer
    npm install
    npm start          # http://localhost:3000
Sign-in codes are printed in the terminal when email isn't set up.

## Put it online (Render)
Build command `npm install`, start command `npm start`. Add the settings from `.env.example` under **Environment**.
Sign-in stays off until it can send emails: set `GMAIL_SCRIPT_URL` (steps in `gmail-sender.gs`), or `BREVO_API_KEY` and `EMAIL_FROM`.
Without `DATABASE_URL`, Render's free plan wipes bans and reports on every restart.

## Where things are
- `server.js`: matching, rooms, the 5-minute vote, reports. Vote settings are at the top.
- `lib/auth.js`: university email sign-in. `data/university-domains.txt` is the list of accepted domains, from github.com/Hipo/university-domains-list. Add a missing one on its own line.
- `lib/store.js`: saving reports, blocks and bans.
- `lib/pages.js`: the text of every page.
- `public/app.js`, `public/site.css`: the app and its look.
- `/admin`: reports and bans. Opens with `ADMIN_KEY`.

## Limits
One server process holds all live calls. More than one needs the Socket.IO Redis adapter and shared queues.
Have the Terms and Privacy text checked before a big launch.
