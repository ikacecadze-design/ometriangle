# Ometriangle

Random 3- and 4-person video chat. Node + Express + Socket.IO (matchmaking and WebRTC signaling), SQLite (reports, blocks, bans), React + Tailwind client, WebRTC mesh video.

- https://ometriangle.onrender.com/

## Run
    npm install
    ADMIN_KEY=your-long-random-key npm start      # http://localhost:3000
Camera access needs https or localhost. Moderation: `/admin?key=YOUR_ADMIN_KEY`.

## Needs configuring
- **TURN server** (required in production): set TURN_URL / TURN_USER / TURN_PASS (coturn, Twilio, Cloudflare, Metered). STUN alone fails for many users behind strict NATs.
- **HTTPS** (reverse proxy such as Caddy or nginx), and a persistent disk for `ometriangle.db`.
- **Legal text**: Terms, Privacy and Guidelines are placeholders; have them reviewed.
- Scaling past one server process needs the Socket.IO Redis adapter and shared queues.
