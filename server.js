const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const PHOTO_MS = 12000;
const REVIEW_MS = 30000; // photo counts if the host has not rejected it by then

const ITEMS = [
  "Basketball Hoop",
  "Park Bench",
  "Paved Walking Trail",
  "Oak Tree Canopy",
  "Spanish Moss Hanging from a Branch",
  "Palm Tree Silhouette",
  "Playground Swing Set",
  "Slide at a Park",
  "Water Fountain",
  "Dog Leash Clip or Water Bowl",
  "Crosswalk Stripes",
  "Pedestrian Walk Signal",
  "Stop Sign",
  "Street Name Sign",
  "Speed Limit Sign",
  "Sidewalk Crack with Weeds",
  "Curb Ramp",
  "Storm Drain Grate",
  "Fire Hydrant",
  "Streetlamp",
  "Bicycle Rack",
  "Parked Bicycle",
  "Skateboarder or Scooter",
  "Wooden Fence",
  "Brick Wall",
  "Colorful Mural",
  "Storefront Awning",
  "Vintage Neon or Marquee Sign",
  "Open or Closed Door Sign",
  "Outdoor Cafe Table and Umbrella",
  "Menu Chalkboard Outside a Shop",
  "Window Display",
  "Potted Plants Outside a Storefront",
  "Hanging Flower Basket",
  "Newspaper or Community Flyer Box",
  "Public Trash or Recycling Bin",
  "Utility Pole with Wires",
  "Transformer Box",
  "Mail Drop Box",
  "Parking Meter or Pay Station",
  "Sidewalk Cafe Planter",
  "Brick Paver Walkway",
  "Porch Step or Front Stoop",
  "String Lights Over a Patio",
  "Garden Gnome or Yard Ornament",
  "Bird Feeder or Birdhouse",
  "Squirrel on a Branch or Fence",
  "Ibis or Heron Near Water",
  "Butterfly on a Flower",
  "Fallen Leaves on Pavement",
  "Puddle Reflecting the Sky",
  "Shadow Stretch on a Sidewalk",
  "Golden Hour Sunlight Through Trees",
  "Cloud Formation Overhead",
  "Lake Shore or Dock",
  "Wooden Pier or Boardwalk",
  "Duck or Goose on Water",
  "Boat or Kayak on the Water",
  "Bridge Over a Canal or Creek",
  "Historic Landmark Plaque",
  "Neighborhood Welcome Sign",
  "Grocery Cart Outside a Store",
  "Delivery Van or Truck",
  "Bicyclist Riding Past a Storefront",
  "Produce Display with Fruit or Vegetables",
  "Bakery Pastry Case",
  "Coffee Machine or Espresso Tap",
  "Bookshelf or Book Display",
  "Record Bin or Vinyl Rack",
  "Clothing Rack or Hanger Row",
  "Price Tag or Shelf Label",
  "Aisle Marker Sign",
  "Checkout Counter or Cash Register",
  "Shopping Basket Stack",
  "Ice Cream Cooler or Freezer Door",
  "Bulk Bins or Jar Wall",
  "Indoor Cafe Seating",
  "Lobby or Waiting Area Couch",
  "Indoor Potted Plant or Atrium",
  "Bulletin Board or Event Flyers",
  "Gallery Wall or Framed Art",
  "Neon or LED Indoor Sign",
  "Ceiling Pendant Light or Chandelier",
  "Tiled Floor Pattern",
  "Restroom Sign or Hallway Door",
  "Vending Machine",
  "Locker Row or Cubbies",
  "Coat Rack or Umbrella Stand",
  "Deli Counter with Meats or Cheeses",
  "Spice Rack or Tea Tin Wall",
  "Shoe Wall or Display Shelf",
  "Jewelry or Sunglasses Case",
  "Gift Bag or Greeting Card Rack",
  "Flower Bucket Display in a Shop",
  "Grocery Scale or Bagging Station",
  "Receipt Printer or Tap-to-Pay Reader",
  "Atrium Staircase or Railing",
  "Library Study Table or Reading Lamp",
  "Museum Bench or Exhibit Plinth",
  "Lobby Information Desk or Directory",
  "Water Bottle Refill Station",
  "Hand Sanitizer or Tissue Dispenser",
  "Indoor Skylight or Glass Roof",
  "Escalator or Elevator Doors"
];

const rooms = new Map();
const pick = (not) => { let i; do i = ITEMS[crypto.randomInt(ITEMS.length)]; while (i === not); return i; };
const code = () => { let c; do c = Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[crypto.randomInt(32)]).join(""); while (rooms.has(c)); return c; };
const clamp = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d;

const send = (p, msg) => p.ws && p.ws.readyState === 1 && p.ws.send(JSON.stringify(msg));
const all = (room, msg) => room.players.forEach((p) => send(p, msg));

function view(room, me, now) {
  const playing = room.state === "playing";
  const headStart = playing && now < room.huntAt;
  const players = [];
  for (const p of room.players.values()) {
    const o = { id: p.id, name: p.name, role: p.role, status: p.status, score: p.score, online: !!p.ws };
    if (playing) {
      if (p === me) o.pos = p.pos;
      else if (p.role === me.role) o.pos = p.status === "active" ? p.pos : null;
      else if (me.role === "hunter" && p.status === "active") o.pos = p.ping || null;  // delayed pings
    }
    players.push(o);
  }
  const head = playing && me.id === room.hostId ? queue(room)[0] : null;
  return {
    review: head ? { id: head.id, name: head.name, item: head.item, thumb: head.review.thumb, left: Math.max(0, Math.ceil((head.review.by - now) / 1000)) } : null,
    type: "state", code: room.code, you: me.id, host: room.hostId, state: room.state,
    settings: room.settings, players, result: room.result,
    timeLeft: playing ? Math.max(0, Math.ceil((room.endAt - now) / 1000)) : null,
    headStart: headStart ? Math.ceil((room.huntAt - now) / 1000) : 0,
    nextPing: playing && room.settings.mode === "classic" ? Math.max(0, Math.ceil((room.pingAt - now) / 1000)) : null,
    item: me.item, photoLeft: me.photoBy ? Math.max(0, Math.ceil((me.photoBy - now) / 1000)) : null,
  };
}
// Photos waiting for the host, oldest first. Only the oldest is under review.
const queue = (room) => [...room.players.values()].filter((p) => p.status === "review").sort((a, b) => a.review.at - b.review.at);
function nextReview(room) {
  const head = queue(room)[0];
  if (head) head.review.by ||= Date.now() + REVIEW_MS;
}
function decide(room, p, ok) {
  const { points, thumb } = p.review;
  p.review = null;
  if (!ok) {
    p.status = "active";
    send(p, { type: "event", text: "The host rejected your photo. Try again." });
  } else {
    const photo = room.settings.mode === "photo";
    p.score += points; p.status = photo ? "winner" : "safe";
    all(room, { type: "event", text: `${p.name} ${photo ? "wins" : "is safe"} with "${p.item}" (+${points})`, thumb });
    if (photo) return finish(room, `${p.name} got the first approved photo and wins!`);
  }
  nextReview(room);
  checkEnd(room, Date.now());
}
const broadcast = (room) => { const now = Date.now(); room.players.forEach((p) => send(p, view(room, p, now))); };

function finish(room, result) {
  room.state = "over";
  room.result = result;
  room.players.forEach((p) => { p.photoBy = p.review = null; p.pos = p.ping = null; });
}

function checkEnd(room, now) {
  if (room.state !== "playing" || queue(room).length) return; // wait for the host
  const list = [...room.players.values()];
  const active = list.filter((p) => p.role === "runner" && p.status === "active");
  if (room.settings.mode === "photo") {
    if (now >= room.endAt || !active.length) finish(room, "Time is up! Nobody got a photo.");
    return;
  }
  if (now >= room.endAt) {
    active.forEach((p) => (p.status = "out"));
    finish(room, "Time is up! Runners without a photo are out.");
  } else if (!active.length) finish(room, "Round over: every runner is safe or out.");
  else if (!list.some((p) => p.role === "hunter")) finish(room, "Round over: no hunters left.");
}

function tick() {
  const now = Date.now();
  for (const room of rooms.values()) {
    if ([...room.players.values()].every((p) => !p.ws)) {
      room.emptySince ||= now;
      if (now - room.emptySince > 10 * 60000) rooms.delete(room.code);
    } else room.emptySince = null;
    if (room.state !== "playing") continue;

    const runners = [...room.players.values()].filter((p) => p.role === "runner" && p.status === "active");
    const due = now >= room.pingAt;
    if (due) room.pingAt = now + room.settings.ping * 1000;
    for (const r of runners) {
      if (r.photoBy && now > r.photoBy + 1000) { r.photoBy = null; r.score = Math.max(0, r.score - 1); }
      // also fill in a first ping for anyone whose GPS arrived late
      if (now >= room.huntAt && (due || !r.ping)) r.ping = r.pos;
    }
    const head = queue(room)[0];
    if (head && now >= head.review.by) decide(room, head, true);
    checkEnd(room, now);
    broadcast(room);
  }
}

const handlers = {
  mode(room, me, m) {
    if (me.id === room.hostId && room.state === "lobby" && ["classic", "photo"].includes(m.mode)) room.settings.mode = m.mode;
  },
  tagged(room, me) {
    if (room.state !== "playing" || room.settings.mode !== "classic" || Date.now() < room.huntAt || Date.now() >= room.endAt) return;
    if (me.role !== "runner" || me.status !== "active") return;
    me.status = "tagged"; me.photoBy = null; me.ping = null;
    all(room, { type: "event", text: `${me.name} was tagged and is out.` });
    checkEnd(room, Date.now());
  },
  role(room, me, m) {
    if (room.state === "lobby" && ["runner", "hunter"].includes(m.role)) me.role = m.role;
  },
  start(room, me, m) {
    if (me.id !== room.hostId || room.state !== "lobby") return;
    const list = [...room.players.values()];
    const s = m.settings || {};
    const classic = room.settings.mode === "classic";
    if (classic && (!list.some((p) => p.role === "hunter") || !list.some((p) => p.role === "runner")))
      return send(me, { type: "error", text: "You need at least one hunter and one runner." });
    if (!classic) list.forEach((p) => (p.role = "runner"));
    room.settings = { mode: room.settings.mode, minutes: clamp(s.minutes, 1, 60, 10), headStart: classic ? clamp(s.headStart, 0, 300, 60) : 0, ping: clamp(s.ping, 5, 600, 30) };
    const now = Date.now();
    Object.assign(room, { state: "playing", result: null, huntAt: now + room.settings.headStart * 1000 });
    room.endAt = now + room.settings.minutes * 60000;
    room.pingAt = room.huntAt;
    list.forEach((p) => Object.assign(p, { status: "active", photoBy: null, review: null, ping: null, item: p.role === "runner" ? pick(p.item) : null }));
  },
  pos(room, me, m) {
    if (room.state !== "playing") return false;
    if (!Number.isFinite(m.lat) || !Number.isFinite(m.lon) || Math.abs(m.lat) > 90 || Math.abs(m.lon) > 180) return false;
    me.pos = { lat: m.lat, lon: m.lon };
    return false; // the next tick broadcasts it
  },
  found(room, me) {
    if (room.state === "playing" && Date.now() < room.endAt && me.role === "runner" && me.status === "active" && !me.photoBy)
      me.photoBy = Date.now() + PHOTO_MS;
  },
  reroll(room, me) {
    if (room.state !== "playing" || me.role !== "runner" || me.status !== "active") return;
    me.item = pick(me.item); me.photoBy = null; me.score = Math.max(0, me.score - 1);
  },
  photo(room, me, m) {
    const now = Date.now();
    if (room.state !== "playing" || me.status !== "active" || !me.photoBy) return;
    const left = me.photoBy - now;
    if (left < -1000 || now > room.endAt + 1000) return;
    if (typeof m.thumb !== "string" || !m.thumb.startsWith("data:image/jpeg;base64,")) return;
    me.review = { thumb: m.thumb, points: Math.max(1, Math.ceil(left / 4000)), at: now, by: 0 };
    me.status = "review"; me.photoBy = null;
    nextReview(room);
  },
  review(room, me, m) {
    const head = room.state === "playing" && me.id === room.hostId && queue(room)[0];
    if (head && head.id === m.id) decide(room, head, m.ok === true);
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
    else if (room.state === "playing") { nextReview(room); checkEnd(room, Date.now()); }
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
        if (m.type === "create") { r = { code: code(), state: "lobby", players: new Map(), settings: { mode: "classic", minutes: 10, headStart: 60, ping: 30 } }; rooms.set(r.code, r); }
        if (!r) return fail("No lobby with that code.");
        if (r.state !== "lobby") return fail("That round already started.");
        if (r.players.size >= 16) return fail("Lobby is full.");
        p = { id: crypto.randomUUID(), token: crypto.randomUUID(), name: String(m.name || "Player").slice(0, 20), role: "runner", status: "active", score: 0 };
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
