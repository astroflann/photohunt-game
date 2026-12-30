const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const PHOTO_MS = 12000;
const PING_MS = 30000;   // how often hunters get a fresh runner location
const STALE_MS = 15000;  // GPS older than this can't tag or be tagged

const ITEMS = ["Basketball Hoop","Park Bench","Paved Walking Trail","Oak Tree Canopy","Spanish Moss Hanging from a Branch","Palm Tree Silhouette","Playground Swing Set","Slide at a Park","Water Fountain","Dog Leash Clip or Water Bowl","Crosswalk Stripes","Pedestrian Walk Signal","Stop Sign","Street Name Sign","Speed Limit Sign","Sidewalk Crack with Weeds","Curb Ramp","Storm Drain Grate","Fire Hydrant","Streetlamp","Bicycle Rack","Parked Bicycle","Skateboarder or Scooter","Wooden Fence","Brick Wall","Colorful Mural","Storefront Awning","Vintage Neon or Marquee Sign","Open or Closed Door Sign","Outdoor Cafe Table and Umbrella","Menu Chalkboard Outside a Shop","Window Display","Potted Plants Outside a Storefront","Hanging Flower Basket","Newspaper or Community Flyer Box","Public Trash or Recycling Bin","Utility Pole with Wires","Transformer Box","Mail Drop Box","Parking Meter or Pay Station","Sidewalk Cafe Planter","Brick Paver Walkway","Porch Step or Front Stoop","String Lights Over a Patio","Garden Gnome or Yard Ornament","Bird Feeder or Birdhouse","Squirrel on a Branch or Fence","Ibis or Heron Near Water","Butterfly on a Flower","Fallen Leaves on Pavement","Puddle Reflecting the Sky","Shadow Stretch on a Sidewalk","Golden Hour Sunlight Through Trees","Cloud Formation Overhead","Lake Shore or Dock","Wooden Pier or Boardwalk","Duck or Goose on Water","Boat or Kayak on the Water","Bridge Over a Canal or Creek","Historic Landmark Plaque","Neighborhood Welcome Sign","Grocery Cart Outside a Store","Delivery Van or Truck","Bicyclist Riding Past a Storefront"];

const rooms = new Map();
const pick = (not) => { let i; do i = ITEMS[crypto.randomInt(ITEMS.length)]; while (i === not); return i; };
const code = () => { let c; do c = Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[crypto.randomInt(32)]).join(""); while (rooms.has(c)); return c; };
const clamp = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d;

function meters(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}
const fresh = (p, now) => p.pos && now - p.posAt < STALE_MS;
const send = (p, msg) => p.ws && p.ws.readyState === 1 && p.ws.send(JSON.stringify(msg));
const all = (room, msg) => room.players.forEach((p) => send(p, msg));

function view(room, me, now) {
  const playing = room.state === "playing";
  const headStart = playing && now < room.huntAt;
  const players = [];
  let nearest = null;
  for (const p of room.players.values()) {
    const o = { id: p.id, name: p.name, role: p.role, status: p.status, score: p.score, online: !!p.ws };
    if (playing) {
      if (p === me) o.pos = p.pos;
      else if (p.role === me.role) o.pos = p.status === "active" ? p.pos : null;
      else if (me.role === "runner") {          // runners track hunters live
        o.pos = p.pos;
        if (me.pos && fresh(p, now)) {
          const d = meters(me.pos, p.pos);
          if (nearest === null || d < nearest) nearest = d;
        }
      } else if (p.status === "active") o.pos = p.ping || null;  // hunters get delayed pings
    }
    players.push(o);
  }
  return {
    type: "state", code: room.code, you: me.id, host: room.hostId, state: room.state,
    settings: room.settings, players, nearest, result: room.result,
    timeLeft: playing ? Math.max(0, Math.ceil((room.endAt - now) / 1000)) : null,
    headStart: headStart ? Math.ceil((room.huntAt - now) / 1000) : 0,
    nextPing: playing ? Math.max(0, Math.ceil((room.pingAt - now) / 1000)) : null,
    item: me.item, photoLeft: me.photoBy ? Math.max(0, Math.ceil((me.photoBy - now) / 1000)) : null,
  };
}
const broadcast = (room) => { const now = Date.now(); room.players.forEach((p) => send(p, view(room, p, now))); };

function finish(room, result) {
  room.state = "over";
  room.result = result;
  room.players.forEach((p) => { p.photoBy = null; p.pos = p.ping = null; });
}

function checkEnd(room, now) {
  const list = [...room.players.values()];
  if (!list.some((p) => p.role === "runner" && p.status === "active")) finish(room, "Round over: no runners left in play.");
  else if (!list.some((p) => p.role === "hunter")) finish(room, "Round over: no hunters left.");
  else if (now >= room.endAt) finish(room, "Time is up! Runners without a photo did not escape.");
}

function tick() {
  const now = Date.now();
  for (const room of rooms.values()) {
    if ([...room.players.values()].every((p) => !p.ws)) {
      room.emptySince ||= now;
      if (now - room.emptySince > 10 * 60000) rooms.delete(room.code);
    } else room.emptySince = null;
    if (room.state !== "playing") continue;

    const list = [...room.players.values()];
    const runners = list.filter((p) => p.role === "runner" && p.status === "active");
    if (now >= room.pingAt) {
      runners.forEach((r) => (r.ping = r.pos));
      room.pingAt = now + PING_MS;
    }
    for (const r of runners) {
      if (r.photoBy && now > r.photoBy + 1000) { r.photoBy = null; r.score = Math.max(0, r.score - 1); }
      if (now < room.huntAt || !fresh(r, now) || r.acc > 40) { r.close = 0; continue; }
      const hunter = list.find((h) => h.role === "hunter" && fresh(h, now) && h.acc <= 40 &&
        meters(h.pos, r.pos) <= room.settings.radius);
      r.close = hunter ? r.close + 1 : 0;
      if (r.close >= 3) {                       // 3 seconds in range, so one GPS jump can't tag
        r.status = "tagged"; r.photoBy = null; hunter.score += 3;
        all(room, { type: "event", text: `${hunter.name} tagged ${r.name}!` });
      }
    }
    checkEnd(room, now);
    broadcast(room);
  }
}

const handlers = {
  role(room, me, m) {
    if (room.state === "lobby" && ["runner", "hunter"].includes(m.role)) me.role = m.role;
  },
  start(room, me, m) {
    if (me.id !== room.hostId || room.state !== "lobby") return;
    const list = [...room.players.values()];
    if (!list.some((p) => p.role === "hunter") || !list.some((p) => p.role === "runner"))
      return send(me, { type: "error", text: "You need at least one hunter and one runner." });
    const s = m.settings || {};
    room.settings = { minutes: clamp(s.minutes, 1, 60, 10), radius: clamp(s.radius, 5, 40, 15), headStart: clamp(s.headStart, 0, 300, 60) };
    const now = Date.now();
    Object.assign(room, { state: "playing", result: null, huntAt: now + room.settings.headStart * 1000 });
    room.endAt = now + room.settings.minutes * 60000;
    room.pingAt = room.huntAt;
    list.forEach((p) => Object.assign(p, { status: "active", close: 0, photoBy: null, ping: null, item: p.role === "runner" ? pick(p.item) : null }));
  },
  pos(room, me, m) {
    if (room.state !== "playing") return false;
    if (!Number.isFinite(m.lat) || !Number.isFinite(m.lon) || Math.abs(m.lat) > 90 || Math.abs(m.lon) > 180) return false;
    me.pos = { lat: m.lat, lon: m.lon };
    me.acc = clamp(m.acc, 0, 10000, 10000);
    me.posAt = Date.now() - clamp(m.age, 0, 600000, 600000);
    return false; // the next tick broadcasts it
  },
  found(room, me) {
    if (room.state === "playing" && me.role === "runner" && me.status === "active" && !me.photoBy)
      me.photoBy = Date.now() + PHOTO_MS;
  },
  reroll(room, me) {
    if (room.state !== "playing" || me.role !== "runner" || me.status !== "active") return;
    me.item = pick(me.item); me.photoBy = null; me.score = Math.max(0, me.score - 1);
  },
  photo(room, me, m) {
    if (room.state !== "playing" || me.status !== "active" || !me.photoBy) return;
    // taken = ms left when the shutter was pressed; the AI check may finish later
    const left = clamp(m.left, 0, PHOTO_MS, 0);
    const thumb = typeof m.thumb === "string" && m.thumb.startsWith("data:image/jpeg;base64,") ? m.thumb : null;
    const points = Math.max(1, Math.ceil(left / 4000));
    me.score += points; me.status = "escaped"; me.photoBy = null;
    all(room, { type: "event", text: `${me.name} escaped with "${me.item}" (+${points})`, thumb, ai: String(m.ai || "not checked").slice(0, 40) });
    checkEnd(room, Date.now());
  },
  again(room, me) {
    if (me.id !== room.hostId || room.state !== "over") return;
    room.state = "lobby"; room.result = null;
    room.players.forEach((p) => (p.status = "active"));
  },
  leave(room, me) {
    room.players.delete(me.id);
    if (room.hostId === me.id) room.hostId = room.players.keys().next().value;
    if (!room.players.size) rooms.delete(room.code);
    else if (room.state === "playing") checkEnd(room, Date.now());
  },
};

const server = http.createServer((req, res) => {
  if (req.url.split("?")[0] !== "/") { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(path.join(__dirname, "public", "index.html")).pipe(res);
});

new WebSocketServer({ server, maxPayload: 200000 }).on("connection", (ws) => {
  let room = null, me = null;
  ws.on("error", () => {});
  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    const fail = (text) => ws.send(JSON.stringify({ type: "error", text, fatal: true }));

    if (["create", "join", "rejoin"].includes(m.type)) {
      if (me && room.players.has(me.id)) return;
      const wanted = String(m.code || "").toUpperCase();
      let r = rooms.get(wanted), p;
      if (m.type === "rejoin") {
        p = r && r.players.get(m.id);
        if (!p || p.token !== m.token) return fail("That lobby has ended.");
        if (p.ws) p.ws.close();
      } else {
        if (m.type === "create") { r = { code: code(), state: "lobby", players: new Map(), settings: { minutes: 10, radius: 15, headStart: 60 } }; rooms.set(r.code, r); }
        if (!r) return fail("No lobby with that code.");
        if (r.state !== "lobby") return fail("That round already started.");
        if (r.players.size >= 16) return fail("Lobby is full.");
        p = { id: crypto.randomUUID(), token: crypto.randomUUID(), name: String(m.name || "Player").slice(0, 20), role: "runner", status: "active", score: 0, close: 0 };
        r.players.set(p.id, p);
        r.hostId ||= p.id;
      }
      room = r; me = p; me.ws = ws;
      send(me, { type: "joined", code: room.code, id: me.id, token: me.token });
      return broadcast(room);
    }
    if (!me || me.ws !== ws || !Object.hasOwn(handlers, m.type)) return;
    if (handlers[m.type](room, me, m) !== false) broadcast(room);
    if (m.type === "leave") me = room = null;
  });
  ws.on("close", () => { if (me && me.ws === ws) { me.ws = null; broadcast(room); } });
});

setInterval(tick, 1000);
server.listen(PORT, () => console.log(`Photo Manhunt on http://localhost:${PORT}`));
