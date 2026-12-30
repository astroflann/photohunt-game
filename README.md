# Photo Manhunt (multiplayer)

## Run
    npm install
    npm start          # http://localhost:3000

## Play on phones
GPS and camera only work over HTTPS. Either:
- Deploy the folder to a Node host that supports WebSockets (build: `npm install`, start: `npm start`), or
- Run it on your computer and use a tunnel: `cloudflared tunnel --url http://localhost:3000`

One person creates a lobby and shares the 6-character code. You need at least 1 hunter and 1 runner.

## Rules
- Runners get a head start, then hunters can tag them.
- A tag is 3 seconds within the tag radius, with GPS accuracy of 40 m or better.
- Runners see hunters live. Hunters see runners every 30 seconds.
- Tap "I found it", then take the photo within 12 seconds. An accepted photo means you escaped.

## Limits
- Keep the screen on and the app in front; phones pause GPS in the background.
- The AI check runs on the runner's phone. It can be wrong or switched off, and a
  determined cheater can bypass it or fake GPS. Fine for friends, not for prizes.
- If the AI model is still downloading, photos are accepted and marked "not checked".
- Lobbies live in memory: restarting the server ends them.
