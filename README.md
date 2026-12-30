# Photo Manhunt (multiplayer)
### this is vibecoded (im sorry) and made for js me and my friends. you can use if you'd like but just know that
## Run
    npm install
    npm start          # http://localhost:3000

## Play on phones
GPS and camera only work over HTTPS. Either:
- Deploy the folder to a Node host that supports WebSockets (build: `npm install`, start: `npm start`), or
- Run it on your computer and use a tunnel: `cloudflared tunnel --url http://localhost:3000`

One person creates a lobby, shares the 6-character code and picks a mode.

## Modes
**Classic** (at least 1 hunter and 1 runner)
- Runners get a head start, then hunters can tag them.
- Hunters see runner locations, updated at the interval the host sets. Runners never see hunters.
- Get your photo to be safe. Tap "I got tagged" if caught (honor system).
- Runners without a photo when time runs out are out.

**First Photo Wins** (no hunters)
- Everyone gets an item. The first accepted photo to reach the server wins.

In both, tap "I found it", then take the photo within 12 seconds.

## Limits
- Keep the screen on and the app in front; phones pause GPS in the background.
- The AI check runs on the runner's phone. It can be wrong or switched off, and a
  determined cheater can bypass it or fake GPS. Fine for friends, not for prizes.
- If the AI model is still downloading, photos are accepted and marked "not checked".
- Lobbies live in memory: restarting the server ends them.
