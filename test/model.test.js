const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { lgamma, makeDist, project, fullWorkload, normName, propMean, PREDICTIVE_SPREAD, SNAP_BLEND, outcomeFloor, HEALTHY_SPREAD, ROLE_FLOOR_N, FULL_WORK_GAP, FULL_WORK_RATIO, regRole, returnerReady, applyLiveStatuses, applyChartTeams } = require('../site/model');

function factors() {
  return { rush_att: 1, ypc: 1, rush_td: 1, pass_att: 1, comp_pct: 1, ypa: 1, pass_td: 1, int: 1 };
}
function defense(pts) {
  return {
    factors: factors(),
    pos_factors: { QB: 1, RB: 1, WR: 1, TE: 1 },
    pos_yds_factors: { RB: 1, WR: 1, TE: 1 },
    ranks: { fp_QB: 16, fp_RB: 16, fp_WR: 16, fp_TE: 16 },
    allowed: { pts_pg: pts },
  };
}
function env(extra) {
  return {
    data: {
      league: { ypc: 4.3, ypa: 7.1, comp_pct: 0.65, ypt: 7.5, rush_td_rate: 0.03, pass_td_rate: 0.045, int_rate: 0.02, rec_td_rate: 0.05 },
      defense: { NYJ: defense(20), BUF: defense(24) },
      schedule: {
        6: [{ home: 'BUF', away: 'NYJ', id: 'g6', spread_line: 6.5, total_line: 47, home_score: null, away_score: null }],
      },
      team_off: { BUF: { pts_pg: 28 }, NYJ: { pts_pg: 18 } },
    },
    market: null,
    wx: {},
    ...extra,
  };
}
const qb = {
  id: 'qb1', name: 'Josh Allen', pos: 'QB', team: 'BUF', g: 5, cv: 0.35,
  ids: { espn: '3918298' },
  w: { pa: 34, py: 250, ptd: 1.8, int: 0.6, ca: 6, ry: 32, rtd: 0.4, tg: 0, rc: 0, rcy: 0, rctd: 0 },
  t: { pa: 170, py: 1250, ptd: 9, int: 3, ca: 30, ry: 160, rtd: 2, tg: 0, rc: 0, rcy: 0, rctd: 0, fl: 1, two: 0 },
  adv: {},
};

test('normal outcome quantiles match a widened CV', () => {
  assert.ok(Math.abs(lgamma(1)) < 1e-10);
  assert.ok(Math.abs(lgamma(5) - Math.log(24)) < 1e-8);
  assert.equal(PREDICTIVE_SPREAD, 1.25);
  const dist = makeDist(15, 0.4);
  const sd = 15 * 0.4 * PREDICTIVE_SPREAD;
  assert.ok(Math.abs(dist.sd - sd) < 1e-9);
  assert.ok(Math.abs(dist.quantile(0.5) - 15) < 1e-6);
  assert.ok(Math.abs(dist.quantile(0.1) - (15 + sd * -1.28155156554)) < 1e-4);
  assert.ok(Math.abs(dist.quantile(0.9) - (15 + sd * 1.28155156554)) < 1e-4);
  assert.ok(Math.abs(dist.cdf(dist.quantile(0.1)) - 0.1) < 1e-6);
  assert.ok(Math.abs(dist.pOver(15) - 0.5) < 1e-6);
  assert.ok(dist.pdf(15) > dist.pdf(15 + sd));
});

test('a quarterback uses half of the game-script move', () => {
  const plain = project(qb, 6, 'ppr', env());
  const full = project(qb, 6, 'ppr', Object.assign(env(), { tune: { qbVegas: 1 } }));
  const none = project(qb, 6, 'ppr', Object.assign(env(), { tune: { qbVegas: 0 } }));
  const ordered = [none.pts, plain.pts, full.pts].every((n, i, arr) => i === 0 || arr[i - 1] <= n + 1e-9)
    || [none.pts, plain.pts, full.pts].every((n, i, arr) => i === 0 || arr[i - 1] >= n - 1e-9);
  assert.ok(ordered, [none.pts, plain.pts, full.pts].join(' '));
  assert.ok(Math.abs(plain.pts - (none.pts + full.pts) / 2) < 0.35, [none.pts, plain.pts, full.pts].join(' '));
  assert.ok(Math.abs(plain.pts - full.pts) > 0.05);
});

test('project scores a starter and sends a bye team to zero', () => {
  const pr = project(qb, 6, 'ppr', env());
  assert.equal(pr.bye, false);
  assert.equal(pr.home, true);
  assert.equal(pr.opp, 'NYJ');
  assert.ok(pr.pts > 8 && pr.pts < 40, pr.pts);
  assert.ok(pr.floor < pr.pts && pr.pts < pr.ceil);
  assert.ok(pr.bb.boom >= 0 && pr.bb.boom <= 1);
  assert.ok(pr.bb.bust >= 0 && pr.bb.bust <= 1);
  const off = project({ ...qb, team: 'KC' }, 6, 'ppr', env());
  assert.equal(off.bye, true);
  assert.equal(off.pts, 0);
});

test('a higher total raises the projection and wind lowers it', () => {
  const base = project(qb, 6, 'ppr', env());
  const shootout = env();
  shootout.data.schedule[6][0] = { ...shootout.data.schedule[6][0], total_line: 58 };
  const high = project(qb, 6, 'ppr', shootout);
  assert.ok(high.pts > base.pts, `${high.pts} vs ${base.pts}`);
  const windy = env();
  windy.wx = { g6: { status: 'ok', wind: 25, gust: 30, precip: 0, snow: 0, pop: 0, temp: 60 } };
  const wet = project(qb, 6, 'ppr', windy);
  assert.ok(wet.pts < base.pts);
  assert.ok(wet.wx.pass < 1);
});

test('home favorite from a positive nflverse spread is the home team', () => {
  const home = project(qb, 6, 'ppr', env());
  const away = project({ ...qb, id: 'qb2', name: 'Aaron Rodgers', team: 'NYJ' }, 6, 'ppr', env());
  // spread_line > 0 means the home team is favored; the app negates it for home perspective.
  assert.ok(home.vg.teamSpread < 0);
  assert.ok(away.vg.teamSpread > 0);
  assert.ok(home.vg.itt > away.vg.itt);
});

test('props are keyed by ESPN id so same-name players do not collide', () => {
  const e = env();
  e.market = {
    week: 6,
    props: {
      '3918298': { name: 'Josh Allen', espn: '3918298', game: 'NYJ@BUF', pass_yds: { line: 275 } },
      '999': { name: 'Josh Allen', espn: '999', game: 'NYJ@BUF', pass_yds: { line: 40 } },
    },
  };
  const pr = project(qb, 6, 'ppr', e);
  assert.equal(pr.pm.pass_yds.line, 275);
  const other = project({ ...qb, ids: { espn: '999' } }, 6, 'ppr', e);
  assert.equal(other.pm.pass_yds.line, 40);
  // An older file keyed only by name still works for a player with no ESPN id.
  const legacy = env();
  legacy.market = { week: 6, props: { joshallen: { name: 'Josh Allen', game: 'NYJ@BUF', pass_yds: { line: 260 } } } };
  const unnamed = project({ ...qb, ids: {} }, 6, 'ppr', legacy);
  assert.equal(unnamed.pm.pass_yds.line, 260);
  assert.equal(normName('Josh Allen Jr.'), 'joshallen');
});

function seaWeek(roles, players) {
  const e = env();
  e.data.schedule[3] = [{ home: 'WAS', away: 'SEA', id: 'g3', spread_line: 3, total_line: 45, home_score: null, away_score: null }];
  e.data.defense.WAS = defense(22);
  e.data.team_off.SEA = { pts_pg: 24 };
  e.data.team_off.WAS = { pts_pg: 20 };
  e.data.roles = roles ? { 3: roles } : null;
  e.data.players = players;
  return e;
}
const darnold = {
  id: '00-0034869', name: 'Sam Darnold', pos: 'QB', team: 'SEA', g: 1, cv: 0.4,
  w: { pa: 2, py: 14, ptd: 0, int: 0, ca: 1, ry: 4, rtd: 0, tg: 0, rc: 0, rcy: 0, rctd: 0 },
  t: { pa: 2, py: 14, ptd: 0, int: 0, ca: 1, ry: 4, rtd: 0, tg: 0, rc: 0, rcy: 0, rctd: 0, fl: 0, two: 0 },
  log: [{ wk: 1, pa: 2, py: 14, ptd: 0 }],
};
const lock = {
  id: '00-0035704', name: 'Drew Lock', pos: 'QB', team: 'SEA', g: 2, cv: 0.4,
  w: { pa: 24, py: 170, ptd: 1, int: 0.5, ca: 2, ry: 8, rtd: 0, tg: 0, rc: 0, rcy: 0, rctd: 0 },
  t: { pa: 48, py: 340, ptd: 2, int: 1, ca: 4, ry: 16, rtd: 0, tg: 0, rc: 0, rcy: 0, rctd: 0, fl: 0, two: 0 },
  log: [{ wk: 1, pa: 22 }, { wk: 2, pa: 26 }],
};
const charted = { out: [], chart: { SEA: { QB: [darnold.id, lock.id] } } };

test('a charted starter with backup volume inherits the teammate who was playing', () => {
  const bare = project(darnold, 3, 'ppr', seaWeek(null, [darnold, lock]));
  const handed = project(darnold, 3, 'ppr', seaWeek(charted, [darnold, lock]));
  assert.ok(bare.comps.pa < 8, bare.comps.pa);
  assert.ok(bare.pts < 4, bare.pts);
  assert.ok(handed.comps.pa > 15, handed.comps.pa);
  assert.ok(handed.pts > bare.pts * 3, `${handed.pts} vs ${bare.pts}`);
  assert.equal(darnold.w.pa, 2);
  // A starter who already has a full attempt line does not take anyone else's.
  const dart = { ...darnold, id: 'dart', w: { ...darnold.w, pa: 29 }, t: { ...darnold.t, pa: 29 } };
  const busy = project(dart, 3, 'ppr', seaWeek({ out: [], chart: { SEA: { QB: ['dart', lock.id] } } }, [dart, lock]));
  assert.ok(Math.abs(busy.comps.pa - bare.comps.pa * (29 / 2)) < 1.5, busy.comps.pa);
});

test('an unavailable charted starter keeps his own volume and a healthy QB1 caps the backup', () => {
  const out = project(darnold, 3, 'ppr', seaWeek({ out: [darnold.id], chart: charted.chart }, [darnold, lock]));
  assert.ok(out.comps.pa < 8, out.comps.pa);
  const capped = project(lock, 3, 'ppr', seaWeek(charted, [darnold, lock]));
  const free = project(lock, 3, 'ppr', seaWeek(null, [darnold, lock]));
  assert.ok(free.comps.pa > 15, free.comps.pa);
  assert.ok(capped.comps.pa < 6, capped.comps.pa);
  assert.equal(lock.w.pa, 24);
  // A healthy starter who is actually throwing still caps the backup. The
  // backup's recent average can be a starter's from weeks he was playing.
  const busy = { ...darnold, w: { ...darnold.w, pa: 30 }, t: { ...darnold.t, pa: 30 }, log: [{ wk: 1, pa: 30 }] };
  const kept = project(lock, 3, 'ppr', seaWeek({ out: [], chart: charted.chart }, [busy, lock]));
  assert.ok(kept.comps.pa < 6, kept.comps.pa);
});

test('the next charted receiver inherits an unavailable teammate only when his own usage is thin', () => {
  const wr1 = {
    id: 'wr1', name: 'WR1', pos: 'WR', team: 'SEA', g: 1, cv: 0.5,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 8, rc: 5, rcy: 70, rctd: 0.3 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 8, rc: 5, rcy: 70, rctd: 0, fl: 0, two: 0 },
    log: [{ wk: 1, tg: 8 }],
  };
  const wr2 = {
    id: 'wr2', name: 'WR2', pos: 'WR', team: 'SEA', g: 1, cv: 0.5,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 1, rc: 0, rcy: 0, rctd: 0 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 1, rc: 0, rcy: 0, rctd: 0, fl: 0, two: 0 },
    log: [{ wk: 1, tg: 1 }],
  };
  const deep = {
    id: 'wr4', name: 'WR4', pos: 'WR', team: 'SEA', g: 1, cv: 0.5,
    w: { ...wr2.w }, t: { ...wr2.t }, log: [{ wk: 1, tg: 1 }],
  };
  const roles = { out: ['wr1'], chart: { SEA: { WR: ['wr1', 'wr2', 'wr3', 'wr4'] } } };
  const e = seaWeek(roles, [wr1, wr2, deep]);
  const next = project(wr2, 3, 'ppr', e);
  const buried = project(deep, 3, 'ppr', e);
  assert.ok(next.comps.tg > 5, next.comps.tg);
  assert.ok(buried.comps.tg < 3, buried.comps.tg);
});

test('receiving yardage uses the position rate instead of the all-positions rate', () => {
  const wr = {
    id: 'wr1', name: 'Wideout', pos: 'WR', team: 'BUF', g: 1, cv: 0.5,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 6, rc: 4, rcy: 50, rctd: 0.2 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 6, rc: 4, rcy: 50, rctd: 0, fl: 0, two: 0 },
  };
  const low = project(wr, 6, 'ppr', env());
  const e = env();
  e.data.league_pos = { WR: { rec_yds_pg: 150, tgt_pg: 18, rec_td_pg: 0.9 } };
  const high = project(wr, 6, 'ppr', e);
  assert.ok(high.comps.rcy > low.comps.rcy, `${high.comps.rcy} vs ${low.comps.rcy}`);
});

test('a missing snap share leaves the projection unchanged', () => {
  assert.equal(SNAP_BLEND, 0.35);
  assert.equal(PREDICTIVE_SPREAD, 1.25);
  const base = project(qb, 6, 'ppr', env());
  const off = project(qb, 6, 'ppr', env({ tune: { snapBlend: 0 } }));
  assert.equal(base.pts, off.pts);
  assert.equal(base.comps.pa, off.comps.pa);
});

test('recent snap share moves thin usage toward the snap-implied rate', () => {
  const thin = { ...qb, w: { ...qb.w, pa: 8 }, snapImplied: { pa: 32, ca: 2, tg: 0 } };
  const raised = project(thin, 6, 'ppr', env());
  const plain = project({ ...thin, snapImplied: null }, 6, 'ppr', env());
  assert.ok(raised.comps.pa > plain.comps.pa + 4, `${raised.comps.pa} vs ${plain.comps.pa}`);
  const frozen = project(thin, 6, 'ppr', env({ tune: { snapBlend: 0 } }));
  assert.ok(Math.abs(frozen.comps.pa - plain.comps.pa) < 0.05, frozen.comps.pa);
});

test('snap share mixes after a charted starter inherits volume', () => {
  const plain = project(darnold, 3, 'ppr', seaWeek(charted, [darnold, lock]));
  const low = project({ ...darnold, snapImplied: { pa: 2, ca: 0, tg: 0 } }, 3, 'ppr', seaWeek(charted, [darnold, lock]));
  assert.ok(low.comps.pa < plain.comps.pa, `${low.comps.pa} vs ${plain.comps.pa}`);
  assert.ok(low.comps.pa > 8, low.comps.pa);
});

test('missing defenders do not change the opponent factor unless the adjustment is on', () => {
  const e = env();
  e.data.def_avail = { 6: { NYJ: { pass_out: 0.25, pass_out_base: 0, run_out: 0, run_out_base: 0, names: ['Sauce Gardner'] } } };
  const off = project(qb, 6, 'ppr', e);
  const plain = project(qb, 6, 'ppr', env());
  assert.equal(off.pts, plain.pts);
  assert.equal(off.defNote, null);
  const on = project(qb, 6, 'ppr', { ...e, tune: { defInj: 0.5, defInjCap: 0.08, defQ: 0 } });
  assert.ok(on.pts > off.pts + 0.2, `${on.pts} vs ${off.pts}`);
  assert.equal(on.defNote, 'Sauce Gardner');
  const rb = {
    ...qb, id: 'rb1', name: 'James Cook', pos: 'RB',
    w: { ...qb.w, pa: 0, py: 0, ptd: 0, ca: 14, ry: 60, rtd: 0.3 },
    t: { ...qb.t, pa: 0, py: 0, ptd: 0, ca: 70, ry: 300, rtd: 2 },
  };
  const rbOff = project(rb, 6, 'ppr', e);
  const rbOn = project(rb, 6, 'ppr', { ...e, tune: { defInj: 0.5, defInjCap: 0.08, defQ: 0 } });
  assert.ok(Math.abs(rbOn.pts - rbOff.pts) < 0.05, `${rbOn.pts} vs ${rbOff.pts}`);
});

test('propMean stays available to the player page', () => {
  assert.equal(propMean({ line: 100, p_over: 0.5 }, true), 105);
  assert.equal(propMean({ line: 20 }, false), 20);
});

test('the displayed floor stays at or above zero, and only a healthy starter uses the tighter spread', () => {
  assert.equal(PREDICTIVE_SPREAD, 1.25);
  assert.equal(ROLE_FLOOR_N, 12);
  assert.deepEqual(HEALTHY_SPREAD, { QB: 1.05, RB: 1, WR: 0.95, TE: 0.85 });
  const z = -1.2815515655446004;
  assert.equal(outcomeFloor(6.93, 0.749, 'WR', false), 0);
  const role = 19 + 19 * 0.808 * HEALTHY_SPREAD.WR * z;
  assert.ok(Math.abs(outcomeFloor(19, 0.808, 'WR', true) - Math.max(0, role)) < 1e-6);
  assert.ok(outcomeFloor(24.8, 0.37, 'QB', true) > outcomeFloor(24.8, 0.37, 'QB', false));

  const skill = (id, extra) => ({
    id, name: id, pos: 'WR', team: 'BUF', g: 5, cv: 0.8,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 9, rc: 6, rcy: 80, rctd: 0.4 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 45, rc: 30, rcy: 400, rctd: 2, fl: 0, two: 0 },
    adv: { snap_pct: 0.8 },
    ...extra,
  });
  const star = skill('star');
  const questionable = skill('q', { sl_inj: { status: 'Questionable', body: 'Foot' }, cv: 0.75 });
  const thin = skill('thin', {
    cv: 0.9,
    adv: { snap_pct: 0.4 },
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: 3, rc: 2, rcy: 20, rctd: 0 },
  });
  const e = env();
  e.data.players = [star, questionable, thin];
  const played = project(star, 6, 'ppr', e);
  const tagged = project(questionable, 6, 'ppr', e);
  const backup = project(thin, 6, 'ppr', e);
  const alone = project(star, 6, 'ppr', env());
  assert.equal(played.roleFloor, true);
  assert.equal(played.pts, alone.pts);
  assert.equal(played.ceil, alone.ceil);
  assert.equal(played.ceil, played.dist.quantile(0.9));
  assert.equal(played.pts, played.dist.mean);
  assert.ok(played.floor > alone.floor && played.floor < played.pts);
  assert.equal(tagged.roleFloor, false);
  assert.equal(tagged.floor, 0);
  assert.ok(tagged.dist.quantile(0.1) < 0);
  assert.equal(backup.roleFloor, false);
  assert.ok(Math.abs(backup.floor - Math.max(0, backup.dist.quantile(0.1))) < 1e-6);
  assert.ok(Math.abs(alone.floor - Math.max(0, alone.dist.quantile(0.1))) < 1e-6);
});

test('full workload is a second number and does not change the official projection', () => {
  assert.equal(FULL_WORK_GAP, 1.5);
  assert.equal(FULL_WORK_RATIO, 1.15);
  const e = env();
  e.data.meta = { season: 2026 };
  e.data.schedule[4] = [{ home: 'BUF', away: 'NYJ' }];
  e.data.schedule[5] = [{ home: 'NYJ', away: 'BUF' }];
  e.data.team_off.BUF.pass_att_pg = 34;
  const prior = { ca: 18, ts: 0.12, pa: 0, t: { ca: 280, ry: 1100, rtd: 7, tg: 40, rc: 30, rcy: 220, rctd: 1, pa: 0, py: 0, ptd: 0, int: 0, fl: 0 } };
  const healthy = {
    id: 'rb-healthy', name: 'Healthy Back', pos: 'RB', team: 'BUF', g: 5, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 15, ry: 70, rtd: 0.4, tg: 3, rc: 2, rcy: 16, rctd: 0.1 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 75, ry: 350, rtd: 2, tg: 15, rc: 10, rcy: 80, rctd: 0, fl: 0, two: 0 },
    log: [1, 2, 3, 4, 5].map(wk => ({ wk, ca: 15, ry: 70, rtd: 0, tg: 3, rc: 2, rcy: 16, rctd: 0, ts: 0.1, sp: 0.7, pa: 0 })),
    prior,
  };
  const healthyBefore = project(healthy, 6, 'ppr', e).pts;
  assert.equal(fullWorkload(healthy, 6, 'ppr', e), null);
  assert.equal(project(healthy, 6, 'ppr', e).pts, healthyBefore);

  const hurt = {
    id: 'rb-hurt', name: 'Hurt Back', pos: 'RB', team: 'BUF', g: 3, cv: 0.5,
    inj: { practice: 'Limited Participation in Practice' },
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 6, ry: 24, rtd: 0, tg: 1.2, rc: 1, rcy: 6, rctd: 0 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 32, ry: 140, rtd: 0, tg: 6, rc: 4, rcy: 20, rctd: 0, fl: 0, two: 0 },
    log: [
      { wk: 1, ca: 15, ry: 70, rtd: 0, tg: 3, rc: 2, rcy: 12, rctd: 0, ts: 0.12, sp: 0.72, pa: 0 },
      { wk: 2, ca: 2, ry: 5, rtd: 0, tg: 1, rc: 1, rcy: 4, rctd: 0, ts: 0.03, sp: 0.1, pa: 0 },
      { wk: 3, ca: 15, ry: 65, rtd: 0, tg: 2, rc: 1, rcy: 4, rctd: 0, ts: 0.1, sp: 0.7, pa: 0 },
    ],
    prior,
  };
  const carries = hurt.w.ca;
  const official = project(hurt, 6, 'ppr', e);
  const full = fullWorkload(hurt, 6, 'ppr', e);
  assert.ok(full, 'expected a full-workload number');
  assert.ok(full.pts >= official.pts + FULL_WORK_GAP, `${full.pts} vs ${official.pts}`);
  assert.ok(full.pts >= official.pts * FULL_WORK_RATIO);
  assert.equal(full.practice, 'Limited Participation in Practice');
  assert.equal(full.missed, true);
  assert.equal(full.collapsed, true);
  assert.equal(hurt.w.ca, carries);
  assert.equal(project(hurt, 6, 'ppr', e).pts, official.pts);
  const halfOff = project(hurt, 6, 'half', e);
  const halfFull = fullWorkload(hurt, 6, 'half', e);
  assert.ok(halfFull && halfFull.pts !== official.pts);
  assert.ok(halfFull.pts > halfOff.pts);
  assert.equal(project(hurt, 6, 'ppr', e).pts, official.pts);
});

function roleEnv(players, chart, out) {
  const schedule = {};
  for (let w = 1; w <= 7; w++) schedule[w] = [{ home: 'CHI', away: 'GB', id: 'g' + w }];
  return {
    data: {
      players,
      schedule,
      roles: { 8: { out: out || [], chart: { CHI: chart } } },
    },
  };
}
function logGame(wk, extra) {
  return { wk, pa: 0, ca: 0, tg: 0, sp: 0, ...extra };
}

test('regression lists keep the starting quarterback and drop a backup who is not playing', () => {
  const starter = {
    id: 'qb-start', name: 'Caleb Williams', pos: 'QB', team: 'CHI',
    log: [5, 6, 7].map(wk => logGame(wk, { pa: 32, sp: 1 })),
  };
  const backup = {
    id: 'qb-backup', name: 'Tyson Bagent', pos: 'QB', team: 'CHI',
    log: [logGame(4, { pa: 34, sp: 1 }), logGame(5, { pa: 21, sp: 0.67 })],
  };
  const data = roleEnv([starter, backup], { QB: ['qb-start', 'qb-backup'] }).data;
  assert.equal(regRole(starter, 8, data), true);
  assert.equal(regRole(backup, 8, data), false);
  const promoted = roleEnv([starter, backup], { QB: ['qb-start', 'qb-backup'] }, ['qb-start']).data;
  assert.equal(regRole(backup, 8, promoted), false);
  backup.log.push(logGame(7, { pa: 28, sp: 0.92 }));
  const nowStarting = roleEnv([
    { ...starter, inj: { status: 'Out' } },
    backup,
  ], { QB: ['qb-start', 'qb-backup'] }).data;
  assert.equal(regRole(backup, 8, nowStarting), true);
});

test('regression lists drop players who are out and garbage-time or deep-chart cameos', () => {
  const out = { id: 'wr-out', name: 'Out Wide', pos: 'WR', team: 'CHI', inj: { status: 'IR' }, log: [6, 7].map(wk => logGame(wk, { tg: 8, sp: 0.8 })) };
  const garbage = { id: 'wr-junk', name: 'Garbage Wide', pos: 'WR', team: 'CHI', log: [logGame(6, { tg: 1, sp: 0.08 }), logGame(7, { tg: 2, sp: 0.12 })] };
  const deep = { id: 'rb-deep', name: 'Deep Back', pos: 'RB', team: 'CHI', log: [logGame(6, { ca: 11, tg: 4, sp: 0.55 })] };
  const committee = {
    id: 'rb-two', name: 'Committee Back', pos: 'RB', team: 'CHI',
    log: [logGame(6, { ca: 12, tg: 3, sp: 0.6 }), logGame(7, { ca: 9, tg: 2, sp: 0.48 })],
  };
  const data = roleEnv(
    [out, garbage, deep, committee],
    { WR: ['wr-other', 'wr-junk', 'wr-out'], RB: ['rb-1', 'rb-two', 'rb-deep'] },
  ).data;
  assert.equal(regRole(out, 8, data), false);
  assert.equal(regRole(garbage, 8, data), false);
  assert.equal(regRole(deep, 8, data), false);
  assert.equal(regRole(committee, 8, data), true);
  deep.log.push(logGame(7, { ca: 10, tg: 3, sp: 0.5 }));
  assert.equal(regRole(deep, 8, data), true);
});

test('a cleared back with no 2026 games projects his healthy prior, and the fill-in gives the extra carries back', () => {
  const e = env();
  e.data.team_off.BUF.pass_att_pg = 32;
  e.data.roles = { 6: { out: ['zach'], chart: { BUF: { RB: ['zach', 'fill'] } } } };
  e.data.players = [];
  const prior = { ca: 11.5, ts: 0.052, pa: 0, t: { ca: 184, ry: 730, rtd: 12, tg: 24, rc: 20, rcy: 144, rctd: 0, pa: 0, py: 0, ptd: 0, int: 0, fl: 0 } };
  const zach = {
    id: 'zach', name: 'Zach Charbonnet', pos: 'RB', team: 'BUF', g: 0, tradeOnly: true,
    w: {}, t: {}, log: [], prior,
  };
  const fill = {
    id: 'fill', name: 'Emanuel Wilson', pos: 'RB', team: 'BUF', g: 7, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 18.5, ry: 70, rtd: 0.6, tg: 1.4, rc: 1, rcy: 11, rctd: 0.1 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 130, ry: 490, rtd: 4, tg: 10, rc: 7, rcy: 77, rctd: 1, fl: 0, two: 0 },
    prior: { ca: 10.3, ts: 0.05, pa: 0, t: { ca: 125, ry: 496, rtd: 3, tg: 17, rc: 15, rcy: 99, rctd: 0, pa: 0, py: 0, ptd: 0, int: 0, fl: 0 } },
  };
  e.data.players = [zach, fill];
  assert.equal(returnerReady(zach, 6, e), false);
  zach.cleared = true;
  e.data.roles[6].out = [];
  const back = project(zach, 6, 'ppr', e);
  assert.equal(back.bye, false);
  assert.equal(back.returning, true);
  assert.ok(back.pts > 8, 'pts ' + back.pts);
  assert.ok(back.comps.ca > 10 && back.comps.ca < 14, 'carries ' + back.comps.ca);
  const stillOut = project({ ...zach, cleared: false, sl_inj: { status: 'PUP', body: 'Knee - ACL' } }, 6, 'ppr', e);
  assert.ok(!(stillOut.pts > 8), 'pup line ' + stillOut.pts);
  const committee = project(fill, 6, 'ppr', e);
  assert.ok(committee.comps.ca < 12, 'fill-in carries ' + committee.comps.ca);
  assert.ok(committee.comps.ca > 9, 'fill-in floor ' + committee.comps.ca);
  assert.equal(fullWorkload(zach, 6, 'ppr', e), null);
  const played = {
    id: 'zach', name: 'Zach Charbonnet', pos: 'RB', team: 'CHI', cleared: true,
    sl_inj: { status: 'PUP', body: 'Knee - ACL' },
    log: [6, 7].map(wk => ({ wk, ca: 12, tg: 3, sp: 0.62, pa: 0 })),
  };
  const data = roleEnv([played], { RB: ['zach'] }).data;
  assert.equal(regRole(played, 8, data), true);
  played.cleared = false;
  assert.equal(regRole(played, 8, data), false);
});

test('out, IR, PUP, and suspended project zero, and doubtful is a small fraction', () => {
  const base = project(qb, 6, 'ppr', env());
  assert.ok(base.pts > 8, base.pts);
  for (const status of ['Out', 'IR', 'PUP', 'Suspended']) {
    const pr = project({ ...qb, sl_inj: { status } }, 6, 'ppr', env());
    assert.equal(pr.sit, true, status);
    assert.equal(pr.pts, 0, status);
    assert.equal(pr.comps.pa, 0, status);
  }
  const ruled = env();
  ruled.data.roles = { 6: { out: [qb.id], chart: { BUF: { QB: [qb.id] } } } };
  const fromChart = project(qb, 6, 'ppr', ruled);
  assert.equal(fromChart.pts, 0);
  const doubtful = project({ ...qb, sl_inj: { status: 'Doubtful' } }, 6, 'ppr', env());
  assert.equal(doubtful.sit, false);
  assert.ok(Math.abs(doubtful.pts - base.pts * 0.2) < 0.05, `${doubtful.pts} vs ${base.pts}`);
  const q = project({ ...qb, sl_inj: { status: 'Questionable' } }, 6, 'ppr', env());
  assert.ok(Math.abs(q.pts - base.pts) < 0.05, q.pts);
  const back = project({ ...qb, sl_inj: { status: 'IR', body: 'Knee' }, cleared: true }, 6, 'ppr', env());
  assert.equal(back.sit, false);
  assert.ok(back.pts > 8, back.pts);
  assert.equal(fullWorkload({ ...qb, sl_inj: { status: 'Out' } }, 6, 'ppr', env()), null);
});

test('an injured starter hands his carries to the next back, and a healthy starter does not', () => {
  const e = env();
  e.data.roles = { 6: { out: [], chart: { BUF: { RB: ['starter', 'next', 'deep'] } } } };
  const pack = (id, ca, inj) => ({
    id, name: id, pos: 'RB', team: 'BUF', g: 4, cv: 0.45,
    ids: { sl: id },
    sl_inj: inj ? { status: inj } : null,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca, ry: ca * 4, rtd: 0.3, tg: 3, rc: 2, rcy: 12, rctd: 0.1 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: ca * 4, ry: ca * 16, rtd: 1, tg: 12, rc: 8, rcy: 48, rctd: 0, fl: 0, two: 0 },
    log: [1, 2, 3, 4].map(wk => ({ wk, ca, tg: 3, pa: 0 })),
  });
  const starter = pack('starter', 18, 'Out');
  const next = pack('next', 3, null);
  const deep = pack('deep', 8, null);
  e.data.players = [starter, next, deep];
  const lead = project(next, 6, 'ppr', e);
  const buried = project(deep, 6, 'ppr', e);
  const sit = project(starter, 6, 'ppr', e);
  assert.equal(sit.pts, 0);
  assert.ok(lead.comps.ca > 12, 'next carries ' + lead.comps.ca);
  assert.ok(lead.pts > 8, 'next pts ' + lead.pts);
  assert.ok(buried.comps.ca < lead.comps.ca, 'deep ' + buried.comps.ca);
  const healthyEnv = env();
  healthyEnv.data.meta = { next_week: 6, season: 2026 };
  healthyEnv.data.roles = { 6: { out: [], chart: { BUF: { RB: ['starter', 'next', 'deep'] } } } };
  const healthy = pack('starter', 18, null);
  const backup = pack('next', 3, null);
  const third = pack('deep', 8, null);
  healthyEnv.data.players = [healthy, backup, third];
  const capped = project(backup, 6, 'ppr', healthyEnv);
  assert.ok(capped.comps.ca < 8, 'healthy backup ' + capped.comps.ca);
  const { applyAvailability } = require('../site/model');
  const moved = applyAvailability(healthyEnv.data, { next: { injury_status: null, depth_chart_order: 1 }, starter: { injury_status: 'IR', injury_body_part: 'Knee', depth_chart_order: 2 } }, null);
  assert.ok(moved >= 1);
  assert.equal(healthyEnv.data.players.find(p => p.id === 'starter').sl_inj.status, 'IR');
  assert.ok(healthyEnv.data.roles[6].out.includes('starter'));
});

test('a fill-in does not keep the starter workload after the lead back returns', () => {
  const e = env();
  e.data.defense.KC = defense(22);
  e.data.defense.IND = defense(22);
  e.data.defense.CIN = defense(22);
  e.data.schedule[6].push(
    { home: 'KC', away: 'CIN', id: 'gkc', spread_line: 3, total_line: 45, home_score: null, away_score: null },
    { home: 'PHI', away: 'IND', id: 'gphi', spread_line: 1, total_line: 46, home_score: null, away_score: null },
  );
  e.data.team_off.KC = { pts_pg: 24 };
  e.data.team_off.PHI = { pts_pg: 24 };
  e.data.roles = { 6: { out: [], chart: { KC: { RB: ['walker', 'emmett'] }, PHI: { RB: ['saquon'] } } } };
  const totals = (ca, tg) => ({
    pa: 0, py: 0, ptd: 0, int: 0, ca: ca * 8, ry: ca * 8 * 4.4, rtd: 3, tg: tg * 8, rc: tg * 8 * 0.75, rcy: tg * 8 * 7, rctd: 1, fl: 1, two: 0,
  });
  const walker = {
    id: 'walker', name: 'Kenneth Walker III', pos: 'RB', team: 'KC', g: 8, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 18, ry: 80, rtd: 0.6, tg: 3, rc: 2, rcy: 16, rctd: 0.1 },
    t: totals(18, 3),
    log: [{ wk: 5, ca: 20, tg: 3, ppr: 18 }],
  };
  const emmett = {
    id: 'emmett', name: 'Emmett Johnson', pos: 'RB', team: 'KC', g: 8, cv: 0.5,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 12, ry: 55, rtd: 0.4, tg: 4, rc: 3.2, rcy: 36, rctd: 0.15 },
    t: totals(12, 4),
    log: [2, 3, 4].map(wk => ({ wk, ca: 20, tg: 5, ppr: 22 })).concat([{ wk: 5, ca: 1, tg: 3, ppr: 6 }]),
    snapImplied: { pa: 0, ca: 14, tg: 4 },
  };
  const saquon = {
    id: 'saquon', name: 'Saquon Barkley', pos: 'RB', team: 'PHI', g: 8, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 11, ry: 55, rtd: 0.4, tg: 1, rc: 0.6, rcy: 5, rctd: 0.05 },
    t: totals(11, 1),
    log: [{ wk: 5, ca: 13, tg: 1, ppr: 18 }],
  };
  e.data.players = [walker, emmett, saquon];
  const fillIn = project(emmett, 6, 'ppr', e);
  const starter = project(saquon, 6, 'ppr', e);
  assert.ok(fillIn.comps.ca < 5, 'fill-in carries ' + fillIn.comps.ca);
  assert.ok(fillIn.comps.tg < 3.6, 'fill-in targets ' + fillIn.comps.tg);
  assert.ok(fillIn.pts < starter.pts, fillIn.pts + ' vs ' + starter.pts);
  const gone = {
    id: 'pierce', name: 'Dameon Pierce', pos: 'RB', team: 'PHI', g: 3, cv: 0.5,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 13, ry: 55, rtd: 0.3, tg: 3, rc: 2, rcy: 14, rctd: 0.1 },
    t: totals(13, 3),
    log: [{ wk: 2, ca: 12, tg: 2, ppr: 12 }],
  };
  e.data.players.push(gone);
  const stale = project(gone, 6, 'ppr', e);
  assert.ok(stale.comps.ca < 4, 'off-chart carries ' + stale.comps.ca);
  assert.ok(stale.pts < starter.pts, stale.pts + ' vs ' + starter.pts);
});

test('a third running back behind healthy starters does not keep a starter line', () => {
  const e = env();
  e.data.roles = { 6: { out: [], chart: { BUF: { RB: ['rb1', 'rb2', 'rb3'] } } } };
  const pack = (id, ca) => ({
    id, name: id, pos: 'RB', team: 'BUF', g: 4, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca, ry: ca * 4, rtd: 0.2, tg: 2, rc: 1, rcy: 8, rctd: 0 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: ca * 4, ry: ca * 16, rtd: 1, tg: 8, rc: 4, rcy: 32, rctd: 0, fl: 0, two: 0 },
    log: [1, 2, 3, 4].map(wk => ({ wk, ca, tg: 2 })),
  });
  const rb1 = pack('rb1', 16);
  const rb2 = pack('rb2', 8);
  const rb3 = pack('rb3', 14);
  e.data.players = [rb1, rb2, rb3];
  const deep = project(rb3, 6, 'ppr', e);
  const lead = project(rb1, 6, 'ppr', e);
  assert.ok(deep.comps.ca < 5, 'deep carries ' + deep.comps.ca);
  assert.ok(lead.comps.ca > 12, 'lead carries ' + lead.comps.ca);
  assert.ok(deep.pts < lead.pts * 0.4, `${deep.pts} vs ${lead.pts}`);
});

test('a fill-in receiver or tight end does not keep the starter target share', () => {
  const e = env();
  const line = (pos, id, tg, lastTg, wk) => ({
    id, name: id, pos, team: 'BUF', g: 8, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg, rc: tg * 0.65, rcy: tg * 8, rctd: 0.2 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: tg * 8, rc: tg * 5, rcy: tg * 64, rctd: 2, fl: 0, two: 0 },
    log: [{ wk, tg: lastTg }],
  });
  const wr1 = line('WR', 'wr1', 9, 10, 5);
  const wrFill = line('WR', 'wrfill', 9, 2, 5);
  const te1 = line('TE', 'te1', 6, 7, 5);
  const teFill = line('TE', 'tefill', 6, 1, 5);
  e.data.roles = { 6: { out: [], chart: { BUF: { WR: ['wr1', 'wrfill'], TE: ['te1', 'tefill'] } } } };
  e.data.players = [wr1, wrFill, te1, teFill];
  const wr = project(wrFill, 6, 'ppr', e);
  const lead = project(wr1, 6, 'ppr', e);
  assert.ok(wr.comps.tg < 4, 'wr fill-in targets ' + wr.comps.tg);
  assert.ok(lead.comps.tg > 6, 'wr starter targets ' + lead.comps.tg);
  assert.ok(wr.pts < lead.pts, wr.pts + ' vs ' + lead.pts);
  const te = project(teFill, 6, 'ppr', e);
  const teLead = project(te1, 6, 'ppr', e);
  assert.ok(te.comps.tg < 3.5, 'te fill-in targets ' + te.comps.tg);
  assert.ok(teLead.comps.tg > 4, 'te starter targets ' + teLead.comps.tg);
  assert.ok(te.pts < teLead.pts, te.pts + ' vs ' + teLead.pts);
});

test('a returning starter keeps his line, and a stale backup does not', () => {
  const e = env();
  const skill = (id, pos, team, tg, wk) => ({
    id, name: id, pos, team, g: 6, cv: 0.45,
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg, rc: tg * 0.6, rcy: tg * 8, rctd: 0.15 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: 0, ry: 0, rtd: 0, tg: tg * 6, rc: tg * 4, rcy: tg * 48, rctd: 1, fl: 0, two: 0 },
    log: [{ wk, tg }],
  });
  const back = skill('wr1', 'WR', 'BUF', 9, 1);
  const active = skill('wr2', 'WR', 'BUF', 7, 5);
  const dormant = skill('wr3', 'WR', 'BUF', 8, 1);
  e.data.roles = { 6: { out: [], chart: { BUF: { WR: ['wr1', 'wr2', 'wr3'], QB: ['qb1'] } } } };
  e.data.players = [back, active, dormant];
  const returned = project(back, 6, 'ppr', e);
  const buried = project(dormant, 6, 'ppr', e);
  assert.ok(returned.comps.tg > 6, 'returning starter targets ' + returned.comps.tg);
  assert.ok(buried.comps.tg < 4, 'dormant targets ' + buried.comps.tg);
  assert.ok(buried.pts < returned.pts, buried.pts + ' vs ' + returned.pts);

  const passer = (id, pa, wk) => ({
    id, name: id, pos: 'QB', team: 'BUF', g: 4, cv: 0.4,
    w: { pa, py: pa * 7, ptd: 1.2, int: 0.5, ca: 2, ry: 8, rtd: 0, tg: 0, rc: 0, rcy: 0, rctd: 0 },
    t: { pa: pa * 4, py: pa * 28, ptd: 5, int: 2, ca: 8, ry: 32, rtd: 0, tg: 0, rc: 0, rcy: 0, rctd: 0, fl: 0, two: 0 },
    log: [{ wk, pa }],
  });
  const listed = passer('qb1', 32, 5);
  const stale = passer('rush', 28, 1);
  const recent = passer('cousins', 34, 5);
  e.data.players.push(listed, stale, recent);
  const gone = project(stale, 6, 'ppr', e);
  const still = project(recent, 6, 'ppr', e);
  assert.ok(gone.comps.pa < 6, 'off-chart stale attempts ' + gone.comps.pa);
  assert.ok(still.comps.pa > 20, 'recent off-chart starter ' + still.comps.pa);
});

test('a pass-attempt prop does not restore a backup quarterback', () => {
  const e = seaWeek(charted, [darnold, lock]);
  const plain = project(lock, 3, 'ppr', e);
  assert.ok(plain.comps.pa < 6, plain.comps.pa);
  const lifted = seaWeek(charted, [darnold, { ...lock, ids: { espn: 'lockespn' } }]);
  lifted.market = {
    week: 3,
    props: { lockespn: { espn: 'lockespn', game: 'SEA@WAS', pass_att: { line: 32 } } },
  };
  const backup = lifted.data.players[1];
  const propped = project(backup, 3, 'ppr', lifted);
  assert.ok(propped.comps.pa < 6, 'propped backup attempts ' + propped.comps.pa);
  assert.ok(Math.abs(propped.comps.pa - plain.comps.pa) < 0.4, `${propped.comps.pa} vs ${plain.comps.pa}`);
});

test('a committee back can still be lifted by a rush-attempt prop', () => {
  const e = env();
  e.data.roles = { 6: { out: [], chart: { BUF: { RB: ['rb1', 'rb2'] } } } };
  const pack = (id, ca) => ({
    id, name: id, pos: 'RB', team: 'BUF', g: 4, cv: 0.4, ids: { espn: id },
    w: { pa: 0, py: 0, ptd: 0, int: 0, ca, ry: ca * 4, rtd: 0.3, tg: 2, rc: 1.4, rcy: 10, rctd: 0.05 },
    t: { pa: 0, py: 0, ptd: 0, int: 0, ca: ca * 4, ry: ca * 16, rtd: 1, tg: 8, rc: 6, rcy: 40, rctd: 0, fl: 0, two: 0 },
    log: [{ wk: 5, ca, tg: 2 }],
  });
  const rb1 = pack('rb1', 16);
  const rb2 = pack('rb2', 11);
  e.data.players = [rb1, rb2];
  const plain = project(rb2, 6, 'ppr', e);
  const propped = env();
  propped.data.roles = e.data.roles;
  propped.data.players = [rb1, rb2];
  propped.market = { week: 6, props: { rb2: { espn: 'rb2', game: 'NYJ@BUF', rush_att: { line: 16 } } } };
  const raised = project(rb2, 6, 'ppr', propped);
  assert.ok(raised.comps.ca > plain.comps.ca + 1, `${raised.comps.ca} vs ${plain.comps.ca}`);
});

test('a game-day inactive tag zeroes the projection', () => {
  const e = env();
  e.data.meta = { next_week: 6 };
  const tagged = { ...qb, id: 'qb-live' };
  e.data.players = [tagged];
  e.data.roles = { 6: { out: [], chart: { BUF: { QB: ['qb-live'] } } } };
  const n = applyLiveStatuses(e.data, { '3918298': 'Inactive' });
  assert.equal(n, 1);
  assert.equal(tagged.sl_inj.status, 'Inactive');
  assert.ok(e.data.roles['6'].out.includes('qb-live'));
  const pr = project(tagged, 6, 'ppr', e);
  assert.equal(pr.pts, 0);
  assert.equal(pr.sit, true);
});

test('a stale team tag follows the depth chart instead of a bye', () => {
  const e = env();
  e.data.meta = { next_week: 14 };
  e.data.defense.TB = defense(22);
  e.data.team_off.BAL = { pts_pg: 22 };
  e.data.schedule[14] = [{ home: 'BAL', away: 'TB', id: 'gbal', spread_line: 2.5, total_line: 43.5, home_score: null, away_score: null }];
  const brissett = { ...qb, id: '00-0033119', name: 'Jacoby Brissett', team: 'ARI' };
  e.data.players = [brissett];
  e.data.roles = { 14: { out: [], chart: { BAL: { QB: [brissett.id] } } } };
  assert.equal(applyChartTeams(e.data), 1);
  assert.equal(brissett.team, 'BAL');
  const pr = project(brissett, 14, 'ppr', e);
  assert.equal(pr.bye, false);
  assert.equal(pr.opp, 'TB');
  assert.ok(pr.pts > 0, pr.pts);
  const bye = { ...qb, id: 'still-ari', name: 'Still Arizona', team: 'ARI' };
  e.data.players = [bye];
  assert.equal(applyChartTeams(e.data), 0);
  assert.equal(bye.team, 'ARI');
  assert.equal(project(bye, 14, 'ppr', e).bye, true);
  const both = { ...qb, id: 'both', name: 'Listed Twice', team: 'ARI' };
  e.data.players = [both];
  e.data.roles[14].chart.ARI = { QB: ['both'] };
  e.data.roles[14].chart.BAL.QB = ['both'];
  assert.equal(applyChartTeams(e.data), 0);
  assert.equal(both.team, 'ARI');
  const app = fs.readFileSync(require('node:path').join(__dirname, '../site/app.js'), 'utf8');
  assert.match(app, /applyChartTeams\(data\)/);
});

test('the regression cards use the playing-role filter', () => {
  const app = fs.readFileSync(require('node:path').join(__dirname, '../site/app.js'), 'utf8');
  assert.match(app, /MLModel\.regRole\(r\.pl, week, state\.data\)/);
  assert.match(app, /garbage-time cameos are left off/);
});
