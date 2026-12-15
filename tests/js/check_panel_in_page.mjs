// Check the panel works inside a Showdown page.
//
// This is the mode that matters now: serve.py passes Showdown's client through
// and adds our panel to it. Being in the page means the panel watches the
// client's own connection, so it sees the private feed carrying your team —
// the thing watching from outside could never get.
//
// A stand-in client is used rather than the real site, because this container
// can't reach Showdown. It connects to a local Showdown server and plays a real
// game, which is what the panel actually reads.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright';
import WebSocket from 'ws';

const WS = process.env.SHOWDOWN_WS ?? 'ws://localhost:8111/showdown/websocket';
const FAKE_PORT = 8898;
const MIRROR_PORT = 8142;

const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
};

// --- a stand-in for play.pokemonshowdown.com -----------------------------
// It is a real client in the one way that matters: it opens a websocket to a
// Showdown server and plays, so the panel has genuine traffic to read.
mkdirSync('/tmp/fakeclient', { recursive: true });
writeFileSync('/tmp/fakeclient/server.py', `
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import sys
PAGE = open('/tmp/fakeclient/index.html','rb').read()
class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type','text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(PAGE)))
        self.end_headers(); self.wfile.write(PAGE)
ThreadingHTTPServer(('127.0.0.1', ${FAKE_PORT}), H).serve_forever()
`);

const RUN = Date.now().toString(36).slice(-5);
writeFileSync('/tmp/fakeclient/index.html', `<!doctype html><html><head>
<meta charset="utf-8"><title>Showdown</title></head><body>
<div class="username">Player${RUN}</div><div id="client">stand-in client</div>
<script>
// The bit that matters: a real connection to a real Showdown server, playing a
// real game. The panel wraps WebSocket, so this is what it reads.
window.__lines = [];
const sock = new WebSocket('${WS}');
let room = null;
sock.onmessage = (e) => {
  window.__lines.push(String(e.data));
  for (const raw of String(e.data).split('\\n')) {
    if (raw.startsWith('>')) { room = raw.slice(1).trim(); continue; }
    if (raw.startsWith('|challstr|')) { sock.send('|/trn Player${RUN},0,'); }
    if (raw.startsWith('|updateuser|') && raw.includes('Player${RUN}')) {
      sock.send('|/utm null');
      setTimeout(() => sock.send('|/search gen9randombattle'), 300);
    }
    if (raw.startsWith('|request|') && raw.length > 40 && room) {
      let req; try { req = JSON.parse(raw.slice(9)); } catch { continue; }
      if (req.wait) continue;
      const r = room;
      setTimeout(() => {
        if (req.forceSwitch) {
          const opts = (req.side?.pokemon||[]).map((p,i)=>({p,i}))
            .filter(({p}) => !p.active && !p.condition.endsWith(' fnt'));
          if (opts.length) sock.send(r+'|/choose switch '+(opts[0].i+1)+'|'+req.rqid);
          return;
        }
        const mv = (req.active?.[0]?.moves||[]).map((m,i)=>({m,i}))
          .filter(({m}) => !m.disabled && (m.pp ?? 1) > 0);
        if (mv.length) sock.send(r+'|/choose move '+(mv[0].i+1)+'|'+req.rqid);
        else sock.send(r+'|/choose default|'+req.rqid);
      }, 1200);
    }
  }
};
</script>
</body></html>`);

const fake = spawn('python3', ['/tmp/fakeclient/server.py'], { stdio: 'ignore' });

// --- the mirror, pointed at the stand-in ---------------------------------
writeFileSync('/tmp/fakeclient/run_mirror.py', `
import pathlib, sys
src = pathlib.Path('${process.cwd()}/serve.py').read_text()
src = src.replace('UPSTREAM = "https://play.pokemonshowdown.com"',
                  'UPSTREAM = "http://127.0.0.1:${FAKE_PORT}"')
sys.argv = ['serve.py', '--port', '${MIRROR_PORT}', '--quiet']
exec(compile(src, 'serve.py', 'exec'),
     {'__name__': '__main__', '__file__': '${process.cwd()}/serve.py'})
`);
// Games are saved by the server; point it at a fresh folder for this run.
const GAMES = '/tmp/fakeclient/games';
rmSync(GAMES, { recursive: true, force: true });
const mirror = spawn('python3', ['/tmp/fakeclient/run_mirror.py'], {
  stdio: 'ignore', env: { ...process.env, RANDBATS_GAMES: GAMES },
});

const stop = () => { try { fake.kill(); mirror.kill(); } catch { /* gone */ } };
process.on('exit', stop);
await new Promise((r) => setTimeout(r, 2500));

// --- drive it ------------------------------------------------------------
// A second player, so the ladder search finds a game.
const foe = new WebSocket(WS);
let foeRoom = null;
foe.on('message', (data) => {
  for (const raw of String(data).split('\n')) {
    if (raw.startsWith('>')) { foeRoom = raw.slice(1).trim(); continue; }
    if (raw.startsWith('|challstr|')) foe.send(`|/trn Foe${RUN},0,`);
    if (raw.startsWith('|updateuser|') && raw.includes(`Foe${RUN}`)) {
      foe.send('|/utm null');
      setTimeout(() => foe.send('|/search gen9randombattle'), 600);
    }
    if (raw.startsWith('|request|') && raw.length > 40 && foeRoom) {
      let req; try { req = JSON.parse(raw.slice(9)); } catch { continue; }
      if (req.wait) continue;
      const r = foeRoom;
      setTimeout(() => {
        if (req.forceSwitch) {
          const opts = (req.side?.pokemon ?? []).map((p, i) => ({ p, i }))
            .filter(({ p }) => !p.active && !p.condition.endsWith(' fnt'));
          if (opts.length) foe.send(`${r}|/choose switch ${opts[0].i + 1}|${req.rqid}`);
          return;
        }
        const mv = (req.active?.[0]?.moves ?? []).map((m, i) => ({ m, i }))
          .filter(({ m }) => !m.disabled && (m.pp ?? 1) > 0);
        if (mv.length) foe.send(`${r}|/choose move ${mv[0].i + 1}|${req.rqid}`);
        else foe.send(`${r}|/choose default|${req.rqid}`);
      }, 1200);
    }
  }
});

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(`http://127.0.0.1:${MIRROR_PORT}/`);

// 1. Did the panel get added to their page and start up?
try {
  await page.waitForSelector('#assist', { timeout: 30000 });
  check('the panel is added to their page', true);
} catch {
  check('the panel is added to their page', false, 'no #assist element');
}
try {
  await page.waitForFunction(
    () => !/starting up|failed/.test(document.getElementById('assist-call')?.textContent ?? ''),
    null, { timeout: 60000 });
  check('it loads its data and engine', true);
} catch {
  check('it loads its data and engine', false,
    await page.textContent('#assist-call').catch(() => '?'));
}
console.log(`         status: ${(await page.textContent('#assist-call')).trim()}`);

// 2. Did it see the client's traffic?
try {
  await page.waitForFunction(() => window.__lines?.length > 3, null, { timeout: 30000 });
  check('the client connected and is talking', true);
} catch {
  check('the client connected and is talking', false, 'no traffic');
}

// 3. Did it give advice from inside the page?
let call = '';
try {
  await page.waitForFunction(() => {
    const t = document.getElementById('assist-call')?.textContent ?? '';
    return t && !/starting up|ready|reading|connected|failed|waiting/i.test(t);
  }, null, { timeout: 90000 });
  call = (await page.textContent('#assist-call')).trim();
  const conf = (await page.textContent('#assist-conf')).trim();
  check('it recommends a move', true);
  console.log(`         "${call}" ${conf}`);
} catch {
  check('it recommends a move', false,
    `stuck at "${(await page.textContent('#assist-call')).trim()}"`);
}

// 4. The point of being in the page: does it know our own team exactly?
await page.click('#assist-bar').catch(() => {});
const ownKnowledge = await page.evaluate(() => {
  const opts = [...document.querySelectorAll('#assist-opts li .n')]
    .map((e) => e.textContent.trim());
  return { opts, hasNamedSwitch: opts.some((o) => /^Switch to /.test(o)) };
});
check('it lists real options', ownKnowledge.opts.length >= 2,
  ownKnowledge.opts.join(', '));
console.log(`         ${ownKnowledge.opts.slice(0, 5).join(', ')}`);
// From inside the page the private feed names our bench, so a switch can be
// named rather than collapsed into a vague "Switch out".
// The point of being in the page: the private feed names our bench, so a
// switch is a named Pokémon rather than a vague "switch out".
check('it names the teammate to switch to (private feed working)',
  ownKnowledge.hasNamedSwitch,
  ownKnowledge.opts.join(', '));

// 5. Chat shows above the bar: theirs on its own line, everything else below.
// This local server won't let unregistered guests talk in battles, so the
// lines go in where the client's own traffic does: through the early hook.
// The format is the server's (`|c|☆Name|text`); check_chat.mjs covers parsing.
await page.evaluate(([r, foeName, ourName]) => window.__assistFeed.listener(
  `>${r}\n|c|☆${foeName}|glhf from the foe\n|inactive|${foeName} has 60 seconds left.`
  + `\n|inactive|${foeName} disconnected and has a minute to reconnect!\n|c|☆${ourName}|hi from me`),
  [foeRoom, `Foe${RUN}`, `Player${RUN}`]);
try {
  await page.waitForFunction(() => /glhf from the foe/.test(document.getElementById('assist-chat-them')?.textContent ?? ''),
    null, { timeout: 15000 });
  check("the opponent's chat shows above the bar", true);
} catch {
  check("the opponent's chat shows above the bar", false,
    `them: "${await page.textContent('#assist-chat-them')}" all: "${await page.textContent('#assist-chat-all')}"`);
}
try {
  await page.waitForFunction(() => /hi from me/.test(document.getElementById('assist-chat-all')?.textContent ?? ''),
    null, { timeout: 15000 });
  check('everything else said shows on the line below it', true);
} catch {
  check('everything else said shows on the line below it', false,
    `all: "${await page.textContent('#assist-chat-all')}"`);
}
const strip = await page.evaluate(() => document.getElementById('assist-chat').textContent);
check('no timer countdowns in it', !/seconds left/.test(strip), strip);
check('their disconnect is in it, without the countdown', /disconnected/.test(strip) && !/to reconnect/.test(strip), strip);
try {
  await page.waitForFunction(() => / used /.test(document.getElementById('assist-chat-move')?.textContent ?? ''),
    null, { timeout: 60000 });
  check('their last move shows right above the bar', true);
  console.log(`         "${(await page.textContent('#assist-chat-move')).trim()}"`);
} catch {
  check('their last move shows right above the bar', false, `"${await page.textContent('#assist-chat-move')}"`);
}
const layout = await page.evaluate(() => {
  const chat = document.getElementById('assist-chat').getBoundingClientRect();
  const moves = document.getElementById('assist-moves').getBoundingClientRect();
  const them = document.getElementById('assist-chat-them').getBoundingClientRect();
  const all = document.getElementById('assist-chat-all').getBoundingClientRect();
  const move = document.getElementById('assist-chat-move').getBoundingClientRect();
  const bar = document.getElementById('assist-bar').getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(document.body).paddingBottom);
  // The moves row hides itself while their Pokémon is fainted and nothing is out.
  const rowShown = moves.height > 0;
  return { order: them.bottom <= all.top + 1 && all.bottom <= move.top + 1
                  && (rowShown ? move.bottom <= moves.top + 1 && moves.bottom <= bar.top + 1 : move.bottom <= bar.top + 1),
           pad, needed: chat.height + moves.height + bar.height };
});
check('order is: their chat, other chat, their last move, their moves, then the bar', layout.order);
check("the page keeps its own buttons clear of it", layout.pad >= layout.needed - 1, JSON.stringify(layout));

// 6. Their moves sit in a row above the bar: every one they could have, with damage.
let rowMatch = null;
for (let i = 0; i < 20 && !rowMatch?.ok; i++) {
  rowMatch = await page.evaluate(() => {
    const them = window.__assist?.battle?.them?.active;
    if (!them || them.fainted) return { ok: false, why: 'no live opponent' };
    // Moves it can't have (under half a percent) are left out on purpose.
    const want = [...them.moveOdds()].filter(([id, p]) => p >= 0.005 || them.revealedMoves.has(id)).map(([id]) => id).sort();
    const chips = [...document.querySelectorAll('#assist-moves .mv')];
    const got = chips.map((b) => b.dataset.id).sort();
    const withDamage = chips.filter((b) => b.querySelector('.md')).length;
    return { ok: want.length > 0 && want.join() === got.join() && withDamage === chips.length, want, got, withDamage,
             readHasMoves: [...document.querySelectorAll('#assist-read .chips .lbl')].some((l) => l.textContent === 'Moves') };
  });
  if (!rowMatch.ok) await new Promise((r) => setTimeout(r, 1000));
}
check('every move they could have is in the row above the bar, with damage', rowMatch.ok, JSON.stringify(rowMatch));
check('…and not repeated in the collapsed menu', rowMatch.readHasMoves === false);
console.log(`         ${(await page.textContent('#assist-moves')).replace(/\s+/g, ' ').trim().slice(0, 110)}`);

const deep = await page.evaluate(() => ({
  pressed: document.querySelector('#assist-seg [aria-pressed="true"]')?.dataset.budget,
  cost: document.getElementById('assist-cost').textContent,
}));
check('deep is on from the start', deep.pressed === 'deep' && /^6 sets/.test(deep.cost), JSON.stringify(deep));

await page.screenshot({ path: 'tests/js/panel-moves.png', fullPage: false });

// 6b. Tapping a recommendation clicks the client's own button for it. The
// stand-in has no battle buttons, so put the old client's in, wired to note clicks.
// Wait for advice that fits the request on screen.
await page.waitForFunction(() => {
  const b = document.getElementById('assist-play');
  const req = window.__assist?.battle?.us?.lastRequest;
  if (!b || b.hidden || !req || req.wait) return false;
  const c = b.dataset.choice ?? '';
  return /^switch /.test(c) || (req.active?.[0]?.moves ?? []).some((m) => m.id === c.replace(/-tera$/, ''));
}, null, { timeout: 60000 }).catch(() => {});
const tapped = await page.evaluate(async () => {
  const a = window.__assist;
  const req = a.battle.us.lastRequest;
  const moves = req?.active?.[0]?.moves ?? [];
  const box = document.createElement('div');
  box.innerHTML = moves.map((m, i) => `<button name="chooseMove" value="${i + 1}">${m.move}</button>`).join('')
    + (req.side.pokemon.map((p, i) => `<button name="chooseSwitch" value="${i}">${p.ident}</button>`).join(''))
    + '<input type="checkbox" name="terastallize">';
  document.body.appendChild(box);
  window.__clicked = [];
  box.addEventListener('click', (e) => { if (e.target.name) window.__clicked.push(`${e.target.name}:${e.target.value}:${box.querySelector('input').checked}`); });
  const choice = document.getElementById('assist-play').dataset.choice;
  const want = moves.findIndex((m) => m.id === choice.replace(/-tera$/, ''));
  document.getElementById('assist-play').click();
  await new Promise((r) => setTimeout(r, 300));
  // The team order changes after a switch, so go by the request as it is now.
  const now = a.battle.us.lastRequest;
  const sw = now.side.pokemon.findIndex((p, i) => i > 0 && !/fnt/.test(p.condition));
  const swName = sw > 0 ? now.side.pokemon[sw].details.split(',')[0] : null;
  if (swName) a.play(`switch ${swName}`);
  const out = { choice, want, clicked: window.__clicked, sw, conf: document.getElementById('assist-conf').textContent };
  box.remove();
  return out;
});
const isSwitch = /^switch /.test(tapped.choice);
const wantMove = `chooseMove:${tapped.want + 1}:${/-tera$/.test(tapped.choice)}`;
check('tapping play clicks that choice in the client (Tera box set to match)',
  isSwitch ? /^chooseSwitch:\d+:false$/.test(tapped.clicked[0] ?? '') : tapped.want >= 0 && tapped.clicked[0] === wantMove,
  JSON.stringify(tapped));
check('a switch clicks that Pokémon', tapped.sw < 0 || tapped.clicked.includes(`chooseSwitch:${tapped.sw}:${/-tera$/.test(tapped.choice)}`), JSON.stringify(tapped));

// 6c. A second game at the same time. The client says which room is on
// screen; the panel follows it, and the first game keeps its own state.
const multi = await page.evaluate(async (realRoom) => {
  const a = window.__assist;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.app = { curRoom: { id: realRoom } };
  const turnBefore = a.battle.turn;
  const other = 'battle-gen9randombattle-999999';
  window.__assistFeed.listener(`>${other}\n|init|battle\n|player|p1|Someone|1|\n|player|p2|Else|2|`
    + '\n|teamsize|p1|6\n|teamsize|p2|6\n|gen|9\n|start'
    + '\n|switch|p1a: Dodrio|Dodrio, L85, M|100/100\n|switch|p2a: Blissey|Blissey, L88, F|100/100\n|turn|1');
  await wait(100);
  const dbg = { realRoom, room1: a.room, turnBefore, turn1: a.battle.turn, rooms: [...a.games.keys()] };
  const stayed = a.room === realRoom && a.battle.turn >= turnBefore;
  window.app.curRoom.id = other;
  await wait(900);
  const followed = a.room === other && a.battle.turn === 1;
  Object.assign(dbg, { room2: a.room, them2: a.battle.them?.active?.speciesName, slot: a.battle.ourSlot });
  window.app.curRoom.id = realRoom;
  await wait(900);
  const back = a.room === realRoom && a.battle.turn >= turnBefore && a.games.size === 2;
  window.__assistFeed.listener(`>${other}\n|deinit`);
  await wait(100);
  const closed = a.games.size === 1 && a.room === realRoom;
  delete window.app;
  return { stayed, followed, back, closed, dbg };
}, foeRoom);
check('a second game starting does not take over the one on screen', multi.stayed, JSON.stringify(multi));
check('switching rooms in the client switches the panel', multi.followed, JSON.stringify(multi));
check('switching back finds the first game as it was', multi.back, JSON.stringify(multi));
check('closing a room drops its game', multi.closed, JSON.stringify(multi));

// 7. At the end, a gg button that says gg in the battle room.
await page.evaluate(() => {
  window.__sent = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) { window.__sent.push(String(data)); return send.call(this, data); };
});
foe.send(`${foeRoom}|/forfeit`);
try {
  await page.waitForSelector('#assist-gg', { timeout: 30000 });
  check('a gg button shows when the game ends', true);
  await page.click('#assist-gg');
  const gg = await page.evaluate(() => ({ sent: window.__sent, label: document.getElementById('assist-gg')?.textContent }));
  check('tapping it says gg in the battle room, and nothing else',
    // (The stand-in client keeps sending its own /choose lines; those aren't ours.)
    gg.sent.filter((m) => !/\|\/choose /.test(m)).join() === `${foeRoom}|gg` && gg.label === 'gg sent', JSON.stringify(gg));
  const refused = await page.evaluate((r) => [window.__assistFeed.say(r, '/forfeit'), window.__assistFeed.say(r, 'a|b'),
    window.__assistFeed.say('lobby', 'hi')], foeRoom);
  check('the hook refuses commands and anything outside a battle room', refused.every((x) => x === false), JSON.stringify(refused));
  await new Promise((r) => setTimeout(r, 3000));
  const bar = (await page.textContent('#assist-call')).trim();
  check('the bar says who won, not a stale move', / won/.test(bar), bar);
  const leftover = await page.evaluate(() => document.querySelectorAll('#assist-opts li').length);
  check("last turn's options are cleared", leftover === 0, `${leftover} left`);

  // The whole game, saved on the server once it's over.
  let saved = null;
  for (let i = 0; i < 20 && !saved?.final; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const days = existsSync(GAMES) ? readdirSync(GAMES) : [];
    for (const day of days) for (const f of readdirSync(`${GAMES}/${day}`)) {
      if (f === `${foeRoom}.json`) saved = JSON.parse(readFileSync(`${GAMES}/${day}/${f}`, 'utf8'));
    }
  }
  check('the finished game is saved on the phone', saved?.final === true, saved ? `final=${saved.final}` : 'no file');
  if (saved) {
    const requests = saved.lines.filter((l) => l.startsWith('|request|')).length;
    const calls = saved.advice.filter((a) => a.actions?.length).length;
    check('…with the whole log, our private feed included', saved.lines.length > 30 && requests > 0
      && saved.lines.some((l) => l.startsWith('|win|')), `${saved.lines.length} lines, ${requests} requests`);
    check('…every recommendation it showed, and where', calls > 0
      && saved.advice.every((a) => a.at > 0 && a.at <= saved.lines.length), `${calls} calls`);
    check('…and who played and who won', saved.us === `Player${RUN}` && saved.winner === `Player${RUN}`,
      `${saved.us} / ${saved.winner}`);
    console.log(`         ${saved.lines.length} lines, ${calls} recommendations, ${saved.taps.length} taps, version ${saved.version}`);
  }
} catch (err) {
  check('a gg button shows when the game ends', false, `${err.message} — bar: "${await page.textContent('#assist-call')}"`);
}

// If the engine failed on a position, keep it so it can be reproduced.
const failure = await page.evaluate(() => window.__assist?.advisor?.lastFailure ?? null).catch(() => null);
if (failure) {
  mkdirSync('tests/js/engine-failures', { recursive: true });
  const name = `tests/js/engine-failures/${Date.now()}.json`;
  writeFileSync(name, JSON.stringify(failure, null, 1));
  console.log(`\n  the engine failed on a position: saved to ${name}`);
}

// 8. Clean?
const real = errors.filter((e) => !/favicon|Failed to load resource/i.test(e));
check('no page errors', real.length === 0, real.slice(0, 3).join(' / '));

await page.screenshot({ path: 'tests/js/panel-in-page.png', fullPage: false });
// The damage list and their chips, and the collapsed bar with chat over it.
await page.evaluate(() => document.getElementById('assist-dmg').scrollIntoView());
await page.screenshot({ path: 'tests/js/panel-damage.png', fullPage: false });
await page.evaluate(() => document.getElementById('assist-read').scrollIntoView());
await page.screenshot({ path: 'tests/js/panel-read.png', fullPage: false });
await page.click('#assist-bar');
await page.screenshot({ path: 'tests/js/panel-collapsed.png', fullPage: false });
console.log('\n  screenshots: tests/js/panel-{in-page,damage,read,collapsed}.png');

await browser.close();
foe.close();
stop();

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} FAILED` : '\nall green');
process.exit(failed ? 1 : 0);
