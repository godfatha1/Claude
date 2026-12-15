// Working out their item from the damage numbers.
//
// When their move hits us we know exactly how much HP it took, because our
// own HP is exact. Work the same hit out for every item they could be holding
// and any item that can't explain the number is struck off. Hit harder than
// anything without a boosting item could, and Leftovers, Boots and the rest
// go, leaving Choice Band, Life Orb and the like. The same works the other
// way: our hit on them, against Assault Vest or Eviolite.
//
// Only clean hits count: no crit, one hit, nothing in between (a Substitute,
// Focus Sash, Disguise), and none of the abilities whose boosts the engine
// can't be told about. Better to learn nothing from a hit than the wrong thing.

import { sampleWorlds } from './infer.js';
import { toId } from './data.js';

// Power that depends on things the engine isn't told, or that hit more than once.
const SKIP_MOVES = new Set([
  'ragefist', 'lastrespects', 'beatup', 'present', 'magnitude', 'psywave', 'spitup',
  'fling', 'naturalgift', 'echoedvoice', 'furycutter', 'rollout', 'iceball', 'round',
  'stompingtantrum', 'temperflare', 'retaliate', 'payback', 'revenge', 'avalanche',
  'assurance', 'boltbeak', 'fishiousrend', 'futuresight', 'doomdesire', 'counter',
  'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'pursuit', 'electroball', 'gyroball',
  'hardpress', 'crushgrip', 'wringout', 'punishment', 'storedpower', 'powertrip',
  'terablast', 'weatherball', 'hydrosteam', 'psyblade', 'risingvoltage', 'expandingforce',
  'grassyglide', 'mistyexplosion', 'collisioncourse', 'electrodrift',
]);
// Abilities that change damage in ways the engine may not be told about.
const SKIP_ABILITIES = new Set([
  'supremeoverlord', 'protosynthesis', 'quarkdrive', 'stakeout', 'sniper', 'analytic',
  'parentalbond', 'multiscale', 'shadowshield', 'disguise', 'iceface', 'sturdy',
  'flashfire', 'unburden', 'defeatist', 'slowstart', 'guts', 'flareboost', 'toxicboost',
  'rivalry', 'neuroforce', 'tintedlens', 'wonderguard', 'orichalcumpulse', 'hadronengine',
]);
const MULTI_HIT = new Set([
  'armthrust', 'barrage', 'bonemerang', 'bonerush', 'bulletseed', 'cometpunch', 'doublehit',
  'doubleironbash', 'doublekick', 'doubleslap', 'dragondarts', 'dualchop', 'dualwingbeat',
  'furyattack', 'furyswipes', 'geargrind', 'iciclespear', 'pinmissile', 'rockblast',
  'scaleshot', 'spikecannon', 'surgingstrikes', 'tachyoncutter', 'tailslap', 'tripledive',
  'twinbeam', 'twineedle', 'watershuriken', 'populationbomb', 'tripleaxel', 'triplekick',
]);

export class DamageWatch {
  constructor(dex) {
    this.dex = dex;
    this.pending = null;
  }

  /**
   * Read one line, before the battle applies it (so HP before the hit is
   * still there). `engine` is the loaded engine. Returns notes for anything
   * newly struck off, or an empty list.
   */
  read(raw, battle, engine) {
    if (!raw?.startsWith('|') || !battle?.ourSlot || !engine) return [];
    const parts = raw.slice(1).split('|');
    const cmd = parts[0];
    const p = this.pending;

    if (cmd === 'move') {
      this.pending = this.start(parts, battle);
      return [];
    }
    if (!p) return [];
    const target = (ref) => typeof ref === 'string' && ref.startsWith(p.defSlot);
    const from = parts.some((x) => /^\[from\]/.test(x));

    if (cmd === '-crit' || cmd === '-immune' || cmd === '-miss' || cmd === '-fail') { this.pending = null; return []; }
    if (cmd === '-activate' && target(parts[1]) && /substitute|disguise|ice face|protect|endure|sturdy/i.test(parts[2] ?? '')) {
      this.pending = null; return [];
    }
    if (cmd === '-hitcount') { this.pending = null; return []; }
    if (cmd === '-damage' && target(parts[1]) && !from) {
      this.pending = null;
      return this.judge(p, parts[2], battle, engine);
    }
    if (['', 'turn', 'switch', 'drag', 'faint', 'upkeep', 'win', 'tie', 'cant'].includes(cmd)) this.pending = null;
    return [];
  }

  start(parts, battle) {
    if (parts.slice(3).some((x) => /^\[(from|still|miss|notarget|zeffect)/.test(x))) return null;
    const atkSide = battle.sideOf(parts[1]);
    if (!atkSide) return null;
    const defSide = atkSide === battle.us ? battle.them : battle.us;
    const attacker = atkSide.active, defender = defSide.active;
    const id = toId(parts[2]);
    const move = this.dex.move(id);
    if (!attacker || !defender || !move || move.category === 'Status') return null;
    if (move.fixedDamage || move.damageCallback || SKIP_MOVES.has(id) || MULTI_HIT.has(id)) return null;
    if (attacker.transformedInto || defender.transformedInto) return null;
    // Which one's item is in question: theirs, whichever end of the hit it is.
    const theirs = atkSide === battle.them ? attacker : defender;
    if (theirs.item || theirs.itemKnownGone) return null;
    for (const mon of [attacker, defender]) {
      const abilities = mon.ability ? [toId(mon.ability)] : [...mon.abilityOdds().keys()];
      if (abilities.some((a) => SKIP_ABILITIES.has(a))) return null;
      if ([...mon.volatiles].some((v) => /protosynthesis|quarkdrive|flashfire|charge|helpinghand/.test(v))) return null;
    }
    let world;
    try { world = sampleWorlds(this.dex, battle, { count: 1, seed: 1 })[0]; } catch { return null; }
    return {
      id, move, world,
      theyAttack: atkSide === battle.them,
      defSlot: defSide === battle.us ? battle.ourSlot : (battle.ourSlot === 'p1' ? 'p2' : 'p1'),
      mon: theirs,
      // Ours is exact HP; theirs is a percentage.
      before: defSide === battle.us
        ? (defender.hpIsExact && defender.hpExact != null ? defender.hpExact : null)
        : defender.hpPercent,
    };
  }

  judge(p, hpText, battle, engine) {
    if (p.before == null) return [];
    const fainted = /fnt/.test(hpText ?? '');
    const m = /^(\d+)\/(\d+)/.exec(hpText ?? '');
    if (!fainted && !m) return [];
    const after = fainted ? 0 : parseInt(m[1], 10);
    // Ours: exact HP. Theirs: the percentage the log shows.
    const observed = p.before - (p.theyAttack ? after : (fainted ? 0 : after));
    if (observed <= 0) return [];
    const atLeast = fainted; // a KO only says it did at least this much

    const mon = p.mon;
    const items = [...new Set(mon.candidateRoles().flatMap((r) => r.i ?? []))]
      .filter((i) => !mon.ruledOutItems.has(i));
    if (items.length < 2) return [];
    const abilities = mon.ability ? [toId(mon.ability)]
      : [...mon.abilityOdds()].filter(([, o]) => o > 0.01).map(([a]) => a);
    if (!abilities.length) abilities.push('');

    const sideKey = p.theyAttack ? 'theirs' : 'ours';
    const ranges = new Map();
    for (const item of items) {
      let lo = Infinity, hi = 0;
      for (const ability of abilities) {
        const w = structuredClone(p.world);
        const them = w.theirs.pokemon[w.theirs.active];
        them.item = item;
        them.ability = ability;
        // Only the move that was used, on the side that used it.
        const atk = w[sideKey].pokemon[w[sideKey].active];
        atk.moves = [p.id]; atk.disabled = []; atk.pp = [16];
        w.theirs.rootMove = '';
        let d;
        try { d = engine.damage(w); } catch { return []; }
        const e = (p.theyAttack ? d.theirs : d.ours).find((x) => x.id === p.id);
        if (!e || !(e.max > 0)) return [];
        const scale = p.theyAttack ? 1 : 100 / d.theirMaxhp;
        lo = Math.min(lo, e.min * scale);
        hi = Math.max(hi, e.max * scale);
      }
      ranges.set(item, { lo, hi });
    }
    // Room for rounding: a couple of HP on ours, a couple of percent on theirs.
    const slack = p.theyAttack ? 2 + 0.02 * ourMaxHp(battle) : 2.5;
    const fits = (r) => (atLeast ? observed <= r.hi + slack : observed >= r.lo - slack && observed <= r.hi + slack);
    const ok = items.filter((i) => fits(ranges.get(i)));
    if (!ok.length || ok.length === items.length) return [];

    const unit = (x) => (p.theyAttack ? `${Math.round(x / ourMaxHp(battle) * 100)}%` : `${Math.round(x)}%`);
    const notes = [];
    for (const item of items) {
      if (ok.includes(item)) continue;
      const r = ranges.get(item);
      const why = `${p.move.name} did ${unit(observed)}${atLeast ? '+' : ''}; with ${this.itemName(item)} it would be ${unit(r.lo)}–${unit(r.hi)}`;
      if (mon.ruleOutItem(item, why)) notes.push(`${mon.speciesName}: not ${this.itemName(item)} (${why})`);
    }
    for (const text of notes) battle.notes.push({ turn: battle.turn, kind: 'item', text });
    return notes;
  }

  itemName(id) { return this.dex.names?.items?.[id] ?? id; }
}

function ourMaxHp(battle) {
  const mon = battle.us.active;
  if (!mon) return 100;
  if (mon.hpIsExact && mon.hpExact != null && mon.hpPercent > 0) return Math.round(mon.hpExact / (mon.hpPercent / 100));
  return mon.bestGuessSet().maxhp;
}
