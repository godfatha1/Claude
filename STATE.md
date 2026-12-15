# Session state

Kept current so work can resume after a context reset without re-deriving
anything. If you're picking this up cold, read this file then `docs/research.md`.

**Version:** 0.8.4
**Branch:** `claude/pokemon-showdown-assistant-3xna06`
**Last updated:** 2026-12-15
**Dashboard:** https://claude.ai/artifact/8pWEDEB4TewZaaZkbYvaAz
  (published private by default — needs sharing turned on from the page's Share menu
   to be reachable without a sign-in)

## House rules

Plain words, short answers, no jargon. See CLAUDE.md.

## What we're building

A helper that watches a live Gen 9 random battle in the Showdown client and tells
the player what to click, with reasons. It advises — it does not play. Target is
the random battle ladder specifically, because that format hands us deterministic
stats and a public set database, and both are big advantages.

## Decisions already made (don't relitigate)

- **Search, not learning.** Foul Play won the Gen 9 OU bracket at the PokéAgent
  Challenge (NeurIPS 2025) 50–14 against RL entries. Search is state of the art
  here and it needs no training run.
- **Engine is `poke-engine`** (Rust, Gen 9). Builds from source in ~37s. Verified
  268,000 MCTS visits/sec single-threaded on this box. Exposes
  `monte_carlo_tree_search`, `calculate_damage`, `State.from_string`.
- **Set data is `pkmn/randbats`** `gen9randombattle.json`, 509 species, role-based.
  Fetch via `raw.githubusercontent.com` (`pkmn.github.io` and `data.pkmn.cc` are
  both blocked by the egress proxy — use the raw GitHub host).
- **No language model in the decision path.** Challenge results showed it trails
  search and degrades under time pressure.
- **It runs on the phone, in Termux, like PhotoFrame and GameBible.** `serve.py`
  passes Showdown's site through and adds the panel to their page. That fixes
  three things at once: their client refuses to run in a frame (nothing is in a
  frame here), logging in from another website is blocked (through the mirror
  every request is same-origin, as on their own site), and a spectator can't see
  your own team (from inside the page the panel reads the same feed the client
  does). Install with `deploy-android/install.sh`.
- **Pushing is shipping.** The phone server keeps itself on this branch: it
  checks every 5 minutes and whenever the page is opened, pulls, and restarts
  itself in place (same pid, same port, after in-flight requests finish) if
  `serve.py` changed. On by default in Termux, off elsewhere (`--no-update`
  to turn it off). The panel shows the `VERSION` it's running, bottom right.
  Bump `VERSION` on every push.
- **But the phone is currently off that path.** As of 2026-10-30 it runs
  0.7.1 merged with the desktop session's local patches ("p13", kept on its
  desktop as `deploy/patches_on_0.7.1.diff`), with `--no-update` in the boot
  hook so the pull can't `reset --hard` over them. Pushes reach it only when
  that session merges them. To get back to automatic: get that diff, fold
  what's still needed into this branch, then the phone can drop `--no-update`.
- **The GitHub Pages version still works** as the no-install fallback, but it
  can only watch from outside and so can't see your own bench.
- **Engine compiled to WebAssembly** — originally for Pages, still right here:
  the search runs on the phone either way.
  Forced by phone + Pages hosting, and better anyway: nothing to deploy, nothing
  leaves the device. Measured ~43k positions/sec on mid-range phone hardware,
  210 KB gzipped. Crucially the ranking doesn't change with the budget, so a
  phone gets the same answer as a desktop. See `docs/browser-engine.md`.
- **The assistant watches your battle as a guest spectator.** A static site can't
  log in to Showdown — the official client posts to a same-origin
  `/~~showdown/action.php` that Pages has no way to proxy. Spectating needs no
  account at all, and `/cmd userdetails <name>` finds your live battle from your
  username, so there's nothing to paste on a phone. All verified against a real
  server. Trade-off: a spectator doesn't get the `request` feed, so our own
  hidden set is inferred rather than known, with an optional one-tap confirm for
  the lead. See `docs/connecting.md`.
- **Never plays for you.** A spectator connection physically cannot choose a move.
- **Choice-lock tracking ships with item inference, not after it.** Laplace
  measured a 39% game loss from adding item stats without it.
- **Set data is a strong prior, never a hard constraint.** The per-role item
  pools we rely on are derived — pkmn ran the generator many times and recorded
  what came out — so they're only as complete as that sampling. If what we
  observe contradicts every candidate role, fall back to the species' full pool
  rather than concluding "impossible". Ruling out the truth is worse than
  knowing nothing.

## Environment facts worth not rediscovering

- Python 3.13.16, Node 22.22, Rust/cargo 1.97 all present.
- `poke-engine` has **no prebuilt wheel** — must build from source:
  `pip install poke-engine==0.0.48 --no-binary poke-engine`
- Egress proxy blocks `pkmn.github.io` and `data.pkmn.cc`; `raw.githubusercontent.com` works.
- Engine state string format confirmed, comma-separated, `=` separates the two sides.
- The npm `pokemon-showdown` package is a frozen snapshot while our live set data
  tracks the current ladder, so levels drift between them (11 species differ
  against 0.11.11). That's expected, not a bug — tests report it instead of
  failing on it.

## Set data: things that cost time to work out

- **Spreads are nearly fixed but not quite.** 85 EVs / 31 IVs and a neutral
  nature, except: HP walks down in fours from 85 (to 73 in practice) so Stealth
  Rock chip divides evenly; Attack is zeroed when nothing in the set reads it;
  Speed is zeroed for Trick Room and Gyro Ball. All three rules are ported from
  the simulator and checked against 2,400 of its own generated sets, so every
  spread and every stat matches exactly.
- **Speed is therefore exact**, which is what makes turn order evidence rather
  than a hint.
- **Cosmetic formes arrive under a forme name.** Gastrodon-East, Minior-Blue,
  Maushold-Four, Polteageist-Antique, Pikachu-Alola and others are filed under
  the base species. Look up the exact name first, then the base.
- **Two formes are decided by the item.** Zacian plus Rusted Sword is
  Zacian-Crowned: Fairy/Steel instead of Fairy, 148 base Speed instead of 138.
  Same for Zamazenta. The generator reports the *base* name, so resolving
  through the item is required or both the type chart and the speed check go
  wrong. Handled by `dex.battle_forme`.
- **Six of 509 species reuse a role name** across sets with different movepools.
  The pkmn data unions them, which makes our pools slightly looser than the
  simulator's actual sets — the safe direction.
- **The two data sources have different shapes.** The simulator keys by id with a
  `sets` list and publishes no items (it picks those at runtime). pkmn keys by
  display name with a `roles` map and *does* give per-role item pools, derived by
  sampling. Those item pools are the single most useful thing we have for
  narrowing a set, which is why we use pkmn's copy.

## Build order

Tiers come from `docs/research.md`. Tier 1 is a useful tool on its own; Tier 2 is
where it gets strong.

- [x] 1. Research survey → `docs/research.md`
- [x] 2. Repo scaffold + this file
- [x] 3. Public dashboard → https://claude.ai/artifact/8pWEDEB4TewZaaZkbYvaAz
- [x] 4. Set data layer — exact spreads, stats, formes, role pools (34 tests green)
- [x] 5a. Delivery architecture settled and verified (browser engine, guest spectator)
- [x] 5. State reader — protocol → tracked position, Choice Scarf proof
- [x] 6. Set inference and world sampling
- [x] 7. Search layer — MCTS per world, pooled, blunder guards
- [x] 8. The page itself — watches your battle, ranked advice with reasons
- [ ] 9. Strength measurement → perceived rating  ← **current**

## Perceived rating

Not measured yet. Deliberately blank rather than guessed. Reference points for
when we do measure: Laplace self-reports a 2231 peak on this exact ladder, and
the strongest public baselines sit around strong-human level.

## How it's laid out

Everything the browser runs is at the repo root, because Pages serves static
files from there with no build step:

```
index.html          the page
app/                data.js, battle.js, infer.js, advisor.js, engine.js, showdown.js
engine/             the compiled search engine (committed; rebuild with scripts/build_wasm.sh)
data/               the set bundle (committed; rebuild with scripts/build_data.py)
assistant/          the Python layer — now a build-time generator and test oracle
tests/              python + js, including a full browser run against a live battle
```

The Python layer is no longer the runtime. Since everything moved into the
browser it generates `data/` and acts as the reference the JS port is checked
against — both are verified against the same 2,400 simulator sets.

## What the engine is told (and the rule for changing it)

The search itself — sampling, pooling, the blunder guards — hasn't been touched
since it was built, and the rule is: don't, unless it's certainly better on
paper. What *has* changed is how much of the position reaches it. Everything
below is a fact the engine already models and the tracker already knew; it just
wasn't being handed over:

- Volatile statuses on either active (Encore, Taunt, Substitute, confusion,
  Leech Seed, two-turn moves, recharge…) with turns remaining, counted down each
  turn. Durations are the format's nominal ones (Encore 3, Taunt 3, confusion
  2, Yawn 1, Slow Start 5) — close, not exact.
- The last move each side used, which is what Encore and a Choice lock key off.
- Showdown's own word on *our* active, from the request: which moves are
  usable right now, PP, and whether we're trapped. Authoritative — it's what
  the client greys out — so it overrides anything inferred.
- Substitute HP, as a quarter of max HP when it goes up. An upper bound: we
  can't see damage it takes afterwards, but it beats "no Substitute".
- Sleep turns counted, Rest's own clock.
- **Tap to confirm.** In the panel, tap a move, item or ability you know they
  have. It's treated like something seen: the set narrows, a confirmed Scarf
  moves the speed numbers, a confirmed move is in every sampled set. Tap again
  to undo. Things actually witnessed are locked and can't be undone.

- **Truant.** Showdown never logs the loaf as a status, only `|cant|...|ability:
  Truant` when it happens, so the tracker works it out: a Truant Pokémon that
  just moved loafs next turn. The engine already models it (a TRUANT volatile
  means "this turn is the loaf"); now it's told. Known for Slaking outright,
  since Truant is its only ability.
- **Tera is on in the engine.** It was built with `gen9` but not the
  `terastallization` feature, so the search never considered Tera for either
  side — the author's own Gen 9 build (`Makefile`) uses both. Now it offers
  "move + Tera" as its own option, named `move-tera`, and the panel shows it as
  "Close Combat + Tera Ground". Our real Tera type comes from the request.
- **The Tera box.** A checkbox in the panel, "Tera <type> now". Ticked, every
  sampled world has our active already Tera'd, so the advice and the damage
  numbers both answer "what if I click it this turn". Untick to go back.
- **Damage numbers**, from the engine's own calculator (`engine.damage`): each
  of our moves against their active and each of their likely moves against
  ours, as a share of max HP, with KO / can KO marks. Run over the same sampled
  sets as the search, so their possible items and abilities widen the range
  honestly. Guessed moves are faded.
- **The rating after the game.** The ladder posts `Name's rating: 1234 &rarr;
  <strong>1250</strong>` as a `|raw|` line a moment after `|win|`; the bar
  shows "X won · 1234 → 1250 (+16)" once it lands.

- **Odds, from the real generator.** The bundle now carries pkmn's per-role
  counts (`data/stats/gen9randombattle.json`): how often each role is picked
  and how often each move, item, ability and Tera type comes up in it. The
  panel shows "Knock Off 68%"; seen and confirmed moves just show damage.
  Role odds update on what's seen (a role that runs Band half the time is half
  as likely once Leftovers shows).
- **The sampler follows those odds.** This is the one change to how the
  recommender builds its guesses: roles, moves, items, abilities and Tera are
  drawn by real frequency instead of evenly, and moves a role always has always
  go in. Same odds the panel shows, so the two can't disagree.
- **Only option = assumed.** If every set it could be running has the same
  item or ability, it's treated as known (chip says "only option") until
  something else is seen. 231 species have a single item.
- **Revealed in passing.** `[from] item: Leftovers` on a heal, `[from] ability:
  Rough Skin|[of] ...` on chip damage, `[from] ability: Drought` on weather,
  `-enditem` for a used berry. Who gets credited depends on the line (Rough
  Skin names the holder in `[of]`, Volt Absorb names the attacker there), so
  each kind of line says who to try first and the species' ability pool
  settles it. Checked on real games: every credited ability and item matched.
- **Calling their next move.** Tap a move of theirs once: they have it. Again:
  "they use this next turn" — the search then only lets them pick that move
  (with or without Tera) at the first turn, so our ranking is the best answer
  to it. Clears when the turn ends. If the move isn't usable for them (Choice
  lock), it says so instead of pretending.
- **Illusion.** Zoroark coming in disguised used to get its moves, items and a
  possible "proven Scarf" pinned on the disguise. On `|replace|` all of that is
  handed back. Likely the cause of the one false Scarf claim never reproduced.

- **Statuses reach the engine without crashing it.** The engine's own name
  parser has no fallback for status, weather or terrain: an unknown name panics,
  which in the browser is an `unreachable` trap. Showdown's spellings (`tox`,
  `par`, `slp`) were exactly the unknown names, so the first status on either
  side killed every search for the rest of the game, and the panel kept the
  old advice up as if current. The wrapper now reads those three by hand
  (both spellings, anything else is none). Found by the desktop session.
- **A failed search says so.** If every sampled set fails, the panel says
  "search failed", clears the old advice, loads a fresh copy of the engine (a
  crash leaves its memory unusable) and tries again, once per turn.
- **Tera Blast** with Tera, or once Tera'd, is the Tera type for the
  immunity veto: "Tera Blast + Tera Fire" into a Ghost is no longer vetoed.
- **Mid-battle formes have their own stats.** Eiscue-Noice (Speed 130 vs 50),
  Terapagos-Terastal/Stellar, Meloetta-Pirouette, Minior-Meteor and
  Palafin-Hero were read with the base form's stats, so the faster form
  moving first "proved" a Choice Scarf. They now have their own entries
  (`BATTLE_FORMES` in `scripts/build_data.py`), the tracker follows
  `detailschange` and `-formechange`, a forme's own ability comes with it
  (Tera Shell), and no turn where a forme changed is read for a Scarf.
- **Not credited as their moves:** Struggle, and anything used after
  transforming (Ditto). **First ability shown is its own:** Calyrex's As One
  later announces "Chilling Neigh"; that no longer replaces it, and "As One"
  maps to "As One (Glastrier)".

- **The engine's last-move tracking is on.** It only tracks last move and
  damage dealt when something in the position needs them, decided by
  `set_conditional_mechanics()`, which its own loader calls and our
  hand-built state never did. With it off, Fake Out worked every turn in the
  search, Counter and friends never knew the damage, and a benched Encore
  user could Encore a side whose last action was a switch, which panicked the
  engine several turns down the tree — 6 crashes in 25 deep games. Fixed in
  the wrapper; two of those positions are kept in `tests/js/fixtures/`.
- **`check_engine_never_crashes.mjs`** plays real games, replays each from
  one player's own feed, and runs every position through search (at deep),
  damage and options. That's what found the Encore crash; one watched game
  at a time never would.
- The private-feed handling moved from the panel into `Battle.applyRequest`
  so the tests replay exactly what the panel does.

## Saved games (from 0.7.8)

Until 0.7.8 no game was saved anywhere; the panel only held the current one
in memory. Now `app/recorder.js` records every game: the battle room's lines
from your own feed (requests included), each recommendation shown (top ten
options with share, average and worst/best-set value, and `at`, the line it
was made after), and your taps. The panel posts it to `serve.py`
(`/_assist/games/save`) every five turns and once more after the result and
rating land; closing the tab sends what there is. The server keeps games in
`~/.local/share/randbats/games/<day>/<room>.json` (outside the checkout, so
updates and resets never touch them) and lists them at `/_assist/games`.

Games stay on the phone; nothing is uploaded (you asked for phone only). To
read them from elsewhere: the list is at `/_assist/games` and each file at
`/_assist/games/<day>/<room>.json`, so anything that can reach the phone's
server can fetch them.

`scripts/review_game.mjs` replays saved games through the current advisor:
for each call, what it said then, what you clicked, what it says now. That's
the loop for improving the advice on real games.

## 0.8.4: the nine red-button notes

Read from the worker link the phone writes to (the notes repo wasn't set up
yet). Note 1 (box opening by itself) was 0.8.2. The rest:

- **2. Their moves row:** seen or tapped moves are blue with a ✓; a move every
  possible set has (100%) gets a green outline instead of "100%"; moves under
  half a percent are dropped.
- **3. Multi-hit totals:** the engine's damage is per hit, so the panel
  multiplies: 2 for Double Kick-type moves, 3 for Triple Axel / Surging
  Strikes / Triple Dive (the engine works Triple Axel as 3x40 = the real
  20+40+60), 2–5 for Bullet Seed-type (5 with Skill Link, 4–5 with Loaded
  Dice), 6–10 for Population Bomb. The search already counted hits.
- **4. Two games at once:** one game per battle room (own battle, recording,
  chat, advice). The panel shows the room the client has on screen
  (`app.curRoom.id` / `PS.room.id`, polled every 0.5s) and only thinks for
  that one; a new game doesn't take over one you're watching. `|deinit`
  (room closed) drops it.
- **5. Tap to play:** the green ▶ beside the bar, or any option in the list,
  clicks the client's own button (old client `chooseMove`/`chooseSwitch` +
  `terastallize` box; new client `data-cmd="/move N"` / `/switch N` + `tera`
  box). Nothing new in serve.py's hook; the client's Cancel still works. The
  button hides when a new request arrives until new advice is up.
- **6. Items from damage** (`app/itemcheck.js`): when their move hits us
  (exact HP) or ours hits them (percent), the same hit is worked out for every
  item they could hold and any that can't explain it is struck off, with a
  note. Skips crits, multi-hits, Substitute/Sash/Disguise, variable-power
  moves and abilities the engine may not be told about. Never strikes the last
  item standing. Struck items drop out of the odds, the sampled sets and the
  readout (`ruledOutItems`).
- **7. Learning sets:** at game end the record gets `sets` (ours exact from
  the request; theirs only what was seen, taps left out). serve.py serves
  `/_assist/games/learned.json` (older games: our team from the last request).
  The panel loads it at start; anything the published data doesn't cover
  becomes an extra set "Seen in your games" for that species (weight 0.06 per
  sighting, up to 0.3).
- **8. Who moves first:** a badge on the call and each option: green 1st,
  red 2nd, yellow 1st? (could go either way). Ours is exact from the request
  stats; theirs is a range (Trick Room sets, an unproven Scarf, Tailwind,
  boosts, paralysis). Priority, Prankster, Gale Wings and Triage counted;
  Trick Room flips it; switches get no badge.
- **9. Revival Blessing:** the revived Pokémon is named without a slot letter
  (`p2: Misdreavus`), and the tracker took that as the active, so the HP went
  on the wrong one and the revived one stayed marked fainted (0 HP → engine
  had only "No Move"). Now a ref without a slot letter finds that Pokémon by
  name, HP above 0 clears fainted, and the request's condition sets it both
  ways. During the pick the panel says "Bring one back" and lists the fainted
  ones, tappable.

Tests: `tests/js/check_fix_notes.mjs` (revive, items from damage, multi-hit,
learned sets); `check_panel_in_page.mjs` adds tap-to-play and two games;
`tests/test_serve_games.py` covers learned.json.

## 0.8.1 fixes

- **Two-turn moves** (Meteor Beam, Solar Beam, Fly, Dig, Phantom Force...):
  the charge was never cleared when the move hit, so the engine thought it
  was still charging, and with Power Herb (fires the same turn) locked in
  twice. Now cleared on the move line without `[still]`.
- **Ditto (Imposter):** `-transform` now records what it copied. Its engine
  entry becomes the copy (types, ability, stats except HP, moves at 5 PP),
  its moves row shows the copied moves, its Speed is the copy's. Before, it
  was plain Ditto with only Transform.
- **Compact panel:** smaller type throughout; their moves in a 2-row x
  3-column grid of two-line chips, more columns to the right if needed.

## The fix list (from 0.8.0)

A red **!** button sits above the panel. Tap it, type what's wrong or what
should change, Send. The note is saved on the phone with the game as it stood:
version, room, turn, both players, the call and its reason, the top options,
the read on their Pokémon, our active, and the last 80 log lines. The full
game is in the saved games under the same room.

Notes are appended to `~/.local/share/randbats/feedback.jsonl` (outside the
checkout). Listed at `/_assist/feedback`, raw at `/_assist/feedback.jsonl`.

**Notes reach Claude (0.8.3):** with `~/.config/randbats/notes-sync.json`
(`remote`, `branch`, `ssh_key`), the server commits `feedback.jsonl` to a
git repo after every note and pushes it (retrying on the next note and at
start). The remote is the private repo `godfatha1/randbats-notes`, written by
a deploy key on the phone. Claude reads it with add_repo + git pull. Before
this, notes sat on the phone and never reached anyone who could fix them.

## Is the advice any good? (checked 2026-11-24)

`tests/js/check_advisor_strength.mjs` lets the advisor play real games on a
local server against a random clicker and a max-damage clicker, and checks
three positions with an obvious answer. Over about 120 games at quick/normal
it won nearly all of them against random and the large majority against
greedy. So the search itself works.

What that run found were five bugs in what the panel told the engine, each
of which made the advice wrong or empty in a specific spot:

1. **After U-turn, Volt Switch or Flip Turn** the engine wasn't told a
   replacement was needed, so it recommended another move.
2. **After a locked-in Pokémon (Outrage, Petal Dance) or a trapped one
   fainted**, "trapped" carried over from the previous request, the engine
   removed every switch, and the call was "No Move".
3. **After Hyper Beam or Giga Impact** "must recharge" was never cleared, so
   every later call for that Pokémon was "No Move".
4. **Sleep was counted every turn instead of every attempt**, and at four the
   engine's wake-up chance divided by zero and the search crashed (a new
   fixture, `sleep-crash-1`). Now counted from `|cant|...|slp` and Sleep Talk,
   and clamped in the wrapper.
5. Three of the tests (state reader, crash hunt, strength) took `|tier|`, the
   line every game opens with, for `|tie`, and stopped after ~10 turns. The
   crash hunt had only ever seen early game; whole games found bug 4.

**Why the percentages look low.** The number is how much of the search went
to that option, not a chance of winning. With four moves, four "move + Tera"
versions and five switches, an obvious move like a 4x Ice Beam lands around
40%; the median top option across these games was 34–43%.

`tests/js/check_facts_reach_engine.mjs` proves each one arrives and changes the
legal options (an Encore leaves one move; trapped removes every switch; Tera
Ground makes Headlong Rush hit harder; Slaking loafs after attacking; a called
move is the only one the search lets them use).

## The panel, top to bottom (collapsed)

1. Their chat (red edge), last two lines.
2. Your chat and spectators', plus your opponent leaving, disconnecting,
   reconnecting or forfeiting (in red, countdown stripped).
3. Their last move and what it did to you: "Garchomp used Earthquake ·
   Great Tusk −42%", or "missed" / "no effect"; multi-hits add up.
4. Their possible moves, one thin row, type-coloured like the games: damage
   to you, and the odds for any not seen or confirmed. Swipe for more; tap
   works as before (have it → next turn → undo). They're no longer repeated
   in the collapsed menu, which keeps your own damage list.
5. The bar: the call and how sure.

When the game ends, row 4 becomes a **gg** button. It goes through the early
hook in `serve.py`, which only passes a plain chat line into a battle room:
anything starting with `/` or `!`, or containing `|` or a newline, is
refused, so it still can't choose a move or forfeit for you. Search depth
defaults to **deep**.

Deliberately left out (you asked): timer countdowns, the rating line,
server notices, bot announcements.

The page's bottom padding follows that height so the client's own buttons stay
clear. The local test server won't let guests chat in battles, so the in-page
test feeds chat lines through the same early hook real traffic uses;
`tests/js/check_chat.mjs` covers the parsing.

## Measured

- Engine: ~43k positions/sec on mid-range phone hardware, 256 KB gzipped
  (Tera on). On this box a normal budget (48k positions) takes ~200 ms, deep
  (150k) ~620 ms; the Tera box costs nothing extra.
- Data bundle: 519 species, 954 moves, 74 KB gzipped (with odds and names).
- A full turn's advice on throttled phone hardware: **4 sampled sets, 48k
  positions, 600–900 ms.** Comfortably inside a turn.
- Choice Scarf check, real games (2026-10-30): every claim real across the
  last 120 games; the earlier false claims were forme changes (fixed) and two
  test bugs (judging by the end-of-game item after a Knock Off).
- Abilities and items credited, last 60 real games: 76 and 136, all correct.
- **The real-games test was hollow after its first run per server.** It
  reused player names, the server rejoined old battles under them, and the
  test watched those with no real teams, skipping every per-team check while
  printing green. Names are unique per run now, and a game with no captured
  team fails. Treat any "all green" from it before 2026-10-30 with suspicion.

## Open questions

- **Our own bench** — solved in the Termux version, which reads the private feed
  and names every teammate from turn one. Still a limitation on the Pages
  version, which watches from outside.
- **The old unexplained false Scarf claim** was most likely a forme change
  (Eiscue-Noice or Terapagos), now fixed, or Illusion, also handled. The test
  still saves any false claim to `tests/js/false-scarfs/`.
- **A Zoroark that leaves without its Illusion breaking** can't be caught:
  the log never says it was there. The test counts those separately.
- **Unseen bench generation** is the known weak point in every randbats bot, ours
  included. Sampled uniformly from the roster, which is at least unbiased.
- **Scarf recall is only lightly measured.** Precision is solid (no false claims
  in 521 turns) but random-move play rarely creates provable situations. Needs
  real ladder games.
- **Damage numbers are max-roll based.** The engine's calculator returns the
  top roll (and the top crit); the low end is taken as 85% of it, which is the
  real roll range. Shown as a share of max HP, not current.
- **Reaching into the phone from here** still isn't possible: the Cloudflare
  worker and Access endpoints are blocked by this container's network policy,
  and there's no ssh key here. It doesn't need to be — the phone pulls. The
  only case that needs a hand is an install from before 2026-10-16, which has
  no self-update at all: run the installer once and it's automatic after.
