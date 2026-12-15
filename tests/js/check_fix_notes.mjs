// The fixes from the red-button notes (0.8.4), each checked against the
// real engine in a browser, with hand-built protocol so each case is exact.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 8746;
const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: process.cwd(), stdio: 'ignore' });
process.on('exit', () => { try { server.kill(); } catch { /* gone */ } });
await new Promise((r) => setTimeout(r, 1200));

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`http://localhost:${PORT}/tests/js/harness.html`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });

const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
};

const out = await page.evaluate(async () => {
  const { Battle } = await import('/app/battle.js');
  const { sampleWorlds } = await import('/app/infer.js');
  const { DamageWatch } = await import('/app/itemcheck.js');
  const { Dex } = await import('/app/data.js');
  const { dex, engine } = window.__h;
  const res = {};

  // ---- Revival Blessing brings back the right Pokemon (note 9)
  {
    const mon = (species, level, hp, active, moves) => ({
      ident: `p1: ${species}`, details: `${species}, L${level}, M`, condition: hp, active,
      stats: { atk: 200, def: 150, spa: 150, spd: 150, spe: 200 }, moves, baseAbility: 'voltabsorb',
      item: '', ability: 'voltabsorb', teraType: 'Electric', terastallized: '', reviving: false,
    });
    const team = (pawHp, misHp, reviving = false) => [
      { ...mon('Pawmot', 80, pawHp, true, ['nuzzle', 'doubleshock', 'closecombat', 'revivalblessing']), reviving },
      { ...mon('Misdreavus', 90, misHp, false, ['calmmind', 'willowisp', 'shadowball', 'drainingkiss']), baseAbility: 'levitate', ability: 'levitate' },
    ];
    const b = new Battle(dex);
    for (const l of ['|player|p1|Us|1|', '|player|p2|Them|2|', '|teamsize|p1|2', '|teamsize|p2|6',
      '|gametype|singles', '|gen|9', '|start',
      '|switch|p1a: Misdreavus|Misdreavus, L90, M|254/254', '|switch|p2a: Slowking|Slowking, L85, M|100/100', '|turn|1',
      '|move|p2a: Slowking|Scald|p1a: Misdreavus', '|-damage|p1a: Misdreavus|0 fnt', '|faint|p1a: Misdreavus',
      '|switch|p1a: Pawmot|Pawmot, L80, M|243/243', '|turn|2']) b.handle(l);
    b.setOurName('Us');
    b.applyRequest({ active: [{ moves: [] }], side: { name: 'Us', id: 'p1', pokemon: team('243/243', '0 fnt') } });
    b.handle('|move|p1a: Pawmot|Revival Blessing|p1a: Pawmot');
    b.applyRequest({ forceSwitch: [true], side: { name: 'Us', id: 'p1', pokemon: team('243/243', '0 fnt', true) } });
    res.revivingFlag = b.us.reviving;
    b.handle('|-heal|p1: Misdreavus|127/254|[from] move: Revival Blessing');
    const mis = b.us.find('Misdreavus'), paw = b.us.find('Pawmot');
    res.revive = { misFainted: mis.fainted, misHp: mis.hpExact, pawHp: paw.hpExact };
    b.applyRequest({ active: [{ moves: [] }], side: { name: 'Us', id: 'p1', pokemon: team('243/243', '127/254') } });
    b.handle('|move|p2a: Slowking|Scald|p1a: Pawmot');
    b.handle('|-damage|p1a: Pawmot|0 fnt'); b.handle('|faint|p1a: Pawmot');
    b.handle('|switch|p1a: Misdreavus|Misdreavus, L90, M|127/254'); b.handle('|turn|3');
    const w = sampleWorlds(dex, b, { count: 1, seed: 3 })[0];
    res.afterRevive = engine.options(w);
  }

  // ---- Items from damage (note 6): Dodrio's Double-Edge into our Blissey
  {
    const setup = () => {
      const b = new Battle(dex);
      for (const l of ['|player|p1|Us|1|', '|player|p2|Them|2|', '|teamsize|p1|6', '|teamsize|p2|6',
        '|gametype|singles', '|gen|9', '|start',
        `|switch|p1a: Corviknight|Corviknight, L${dex.get('corviknight').l}, F|500/500`, '|switch|p2a: Dodrio|Dodrio, L85, M|100/100',
        '|turn|1']) b.handle(l);
      b.setOurName('Us');
      const maxhp = b.us.active.bestGuessSet().maxhp;
      b.handle(`|switch|p1a: Corviknight|Corviknight, L${dex.get('corviknight').l}, F|${maxhp}/${maxhp}`);
      b.handle('|turn|2');
      return { b, maxhp };
    };
    const { b: probe, maxhp } = setup();
    const w = sampleWorlds(dex, probe, { count: 1, seed: 1 })[0];
    const them = w.theirs.pokemon[w.theirs.active];
    them.item = 'heavydutyboots'; them.moves = ['doubleedge']; them.disabled = []; them.pp = [16];
    const plain = engine.damage(w).theirs.find((x) => x.id === 'doubleedge');
    res.plain = plain;

    const hit = (dmg) => {
      const { b } = setup();
      const watch = new DamageWatch(dex);
      const before = b.them.active.itemOdds();
      for (const l of ['|move|p2a: Dodrio|Double-Edge|p1a: Corviknight',
        `|-damage|p1a: Corviknight|${maxhp - dmg}/${maxhp}`]) { watch.read(l, b, engine); b.handle(l); }
      return {
        out: [...b.them.active.ruledOutItems.keys()],
        before: Object.fromEntries(before), after: Object.fromEntries(b.them.active.itemOdds()),
        notes: b.notes.map((n) => n.text),
      };
    };
    res.big = hit(Math.round(plain.max * 1.45));
    res.small = hit(Math.round(plain.max * 0.95));
    // A crit says nothing.
    {
      const { b } = setup();
      const watch = new DamageWatch(dex);
      for (const l of ['|move|p2a: Dodrio|Double-Edge|p1a: Corviknight', '|-crit|p1a: Corviknight',
        `|-damage|p1a: Corviknight|${maxhp - Math.round(plain.max * 1.45)}/${maxhp}`]) { watch.read(l, b, engine); b.handle(l); }
      res.crit = [...b.them.active.ruledOutItems.keys()];
    }
  }

  // ---- Multi-hit: the engine's damage is per hit (note 3 shows the total)
  {
    const b = new Battle(dex);
    for (const l of ['|player|p1|Us|1|', '|player|p2|Them|2|', '|teamsize|p1|6', '|teamsize|p2|6',
      '|gametype|singles', '|gen|9', '|start',
      '|switch|p1a: Blissey|Blissey, L88, F|100/100', '|switch|p2a: Ambipom|Ambipom, L84, F|100/100',
      '|turn|1']) b.handle(l);
    b.setOurName('Us');
    const w = sampleWorlds(dex, b, { count: 1, seed: 1 })[0];
    const them = w.theirs.pokemon[w.theirs.active];
    them.item = 'choiceband'; them.ability = 'technician';
    them.moves = ['tripleaxel', 'icepunch']; them.disabled = []; them.pp = [16, 16];
    const d = engine.damage(w).theirs;
    res.axel = d.find((x) => x.id === 'tripleaxel')?.max;
    res.icepunch = d.find((x) => x.id === 'icepunch')?.max;
  }

  // ---- Learned sets (note 7)
  {
    const fresh = new Dex(JSON.parse(JSON.stringify({
      format: dex.format, species: dex.species, moves: dex.moves, names: dex.names,
      types: dex.types, aliases: dex.aliases, itemFormes: dex.itemFormes,
    })));
    const added = fresh.mergeLearned({ species: {
      ambipom: [{ moves: ['fakeout', 'tripleaxel'], item: 'lifeorb', ability: 'technician', tera: null, complete: false, n: 2 }],
      // Already covered by the published sets: changes nothing.
      dodrio: [{ moves: ['bravebird', 'doubleedge'], item: 'choiceband', ability: 'earlybird', tera: null, complete: false, n: 1 }],
    } });
    const b = new Battle(fresh);
    for (const l of ['|player|p1|Us|1|', '|player|p2|Them|2|', '|teamsize|p1|6', '|teamsize|p2|6',
      '|gametype|singles', '|gen|9', '|start',
      '|switch|p1a: Blissey|Blissey, L88, F|100/100', '|switch|p2a: Ambipom|Ambipom, L84, F|100/100',
      '|turn|1', '|move|p2a: Ambipom|Fake Out|p1a: Blissey', '|-damage|p1a: Blissey|90/100',
      '|move|p1a: Blissey|Soft-Boiled|p1a: Blissey', '|turn|2',
      '|move|p2a: Ambipom|Triple Axel|p1a: Blissey', '|-damage|p1a: Blissey|70/100', '|turn|3']) b.handle(l);
    b.setOurName('Us');
    const mon = b.them.active;
    res.learned = {
      added, roles: mon.candidateRoles().map((r) => r.name),
      lifeorb: mon.itemOdds().get('lifeorb') ?? 0,
      dodrioRoles: Object.keys(fresh.species.dodrio.r),
    };
  }

  // ---- ruleOutItem never strikes the last one
  {
    const b = new Battle(dex);
    for (const l of ['|player|p1|Us|1|', '|player|p2|Them|2|', '|start',
      '|switch|p2a: Chien-Pao|Chien-Pao, L72|100/100']) b.handle(l);
    b.setOurName('Us');
    const mon = b.them.active;
    res.lastOne = [mon.ruleOutItem('heavydutyboots'), mon.ruleOutItem('choiceband')];
  }
  return res;
});

console.log('\nRevival Blessing');
check('the reviving request is spotted', out.revivingFlag === true);
check('revived Pokémon is no longer marked fainted', out.revive.misFainted === false, JSON.stringify(out.revive));
check('its HP goes on it, not on the one that used the move', out.revive.misHp === 127 && out.revive.pawHp === 243, JSON.stringify(out.revive));
console.log(JSON.stringify(out.afterRevive).slice(0,400));
check('once it comes in, the engine offers moves (not "No Move")',
  [].concat(out.afterRevive.ours ?? out.afterRevive).some((c) => /calmmind|shadowball|willowisp|drainingkiss/.test(c)), JSON.stringify(out.afterRevive));

console.log('\nItems from damage');
check('engine gives a plain Double-Edge number', out.plain?.max > 0, JSON.stringify(out.plain));
check('hit too hard for no boost: Boots struck, Choice Band kept',
  out.big.out.includes('heavydutyboots') && !out.big.out.includes('choiceband'), JSON.stringify(out.big));
check('…and Choice Band becomes the likely item', (out.big.after.choiceband ?? 0) > 0.95, JSON.stringify(out.big.after));
check('…with a note saying why', out.big.notes.some((n) => /not Heavy-Duty Boots/.test(n)), JSON.stringify(out.big.notes));
check('hit too soft for Choice Band: Band struck, Boots kept',
  out.small.out.includes('choiceband') && !out.small.out.includes('heavydutyboots'), JSON.stringify(out.small));
check('a crit rules nothing out', out.crit.length === 0, JSON.stringify(out.crit));
check('never strikes the last item standing', out.lastOne[0] === true && out.lastOne[1] === false, JSON.stringify(out.lastOne));

console.log('\nMulti-hit');
check('Triple Axel comes back per hit (well under a 75-power Ice Punch), so the panel multiplies it',
  out.axel > 0 && out.axel < out.icepunch, `axel ${out.axel}, ice punch ${out.icepunch}`);

console.log('\nLearned sets');
check('a set the data lacks is added', out.learned.added === 1, JSON.stringify(out.learned));
check('…and pins it once its moves show up', out.learned.roles.length === 1 && out.learned.roles[0] === 'Seen in your games', JSON.stringify(out.learned.roles));
check('…with its item', out.learned.lifeorb > 0.9, JSON.stringify(out.learned));
check('a set already covered changes nothing', !out.learned.dodrioRoles.includes('Seen in your games'));

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
