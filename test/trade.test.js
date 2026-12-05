const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const trade = require('../site/trade');

const site = path.join(__dirname, '..', 'site');
const data = JSON.parse(fs.readFileSync(path.join(site, 'data.json'), 'utf8'));

function row(id, name, value, extra) {
  return { id, name, value, ...extra };
}

test('injury text maps to games missed and a vague blurb does not', () => {
  assert.equal(trade.missFromText('placed on IR'), Infinity);
  assert.equal(trade.missFromText('PUP list'), Infinity);
  assert.equal(trade.missFromText('suspended'), Infinity);
  assert.equal(trade.missFromText('ruled out'), 1);
  assert.equal(trade.missFromText('Doubtful'), 0.75);
  assert.equal(trade.missFromText('Questionable'), 0.25);
  assert.equal(trade.missFromText('limited in practice'), 0.25);
  assert.equal(trade.missFromText('under the weather'), 0);
  assert.equal(trade.newsMiss([{ injury: true, headline: 'dealing with a sore knee' }]), 0);
  assert.equal(trade.newsMiss([{ injury: true, headline: 'ruled out for Sunday' }]), 1);
  assert.equal(trade.combineMiss(0.25, 1), 1);
  assert.equal(trade.availability(12, 1), 11 / 12);
  assert.equal(trade.availability(12, Infinity), 0);
  assert.equal(trade.availability(12, 0.25), (12 - 0.25) / 12);
});

test('status miss keeps a quarter game and IR is the season', () => {
  assert.equal(trade.statusMiss({ sl_inj: { status: 'Questionable' } }), 0.25);
  assert.equal(trade.statusMiss({ inj: { practice: 'Limited Participation in Practice' } }), 0.25);
  assert.equal(trade.statusMiss({ sl_inj: { status: 'IR' } }), Infinity);
  const stored = trade.round1(0.25);
  assert.notEqual(stored, 0.25);
  const q = data.players.find(p => p.tv && p.tv.miss === 0.25);
  assert.ok(q, 'a questionable player keeps miss 0.25');
});

test('age curve favors a young running back over a 30-year-old', () => {
  assert.ok(trade.ageFactor('RB', 24) > trade.ageFactor('RB', 30));
  assert.equal(trade.ageFactor('QB', 30), 1.08);
  assert.equal(trade.ageFactor('QB', 38), 0.4);
});

test('a 2-for-1 discounts the deeper side by 4 percent and caps at 12', () => {
  const two = trade.adjustSide(100, 2, 1);
  assert.equal(two.cut, 0.04);
  assert.equal(two.total, 96);
  const pile = trade.adjustSide(100, 6, 1);
  assert.equal(pile.cut, 0.12);
  assert.equal(pile.total, 88);
  const even = trade.adjustSide(50, 2, 2);
  assert.equal(even.cut, 0);
  assert.equal(even.total, 50);
});

test('grading thresholds and edge cases', () => {
  assert.deepEqual(trade.gradeGap(0), ['A+', 'fair']);
  assert.deepEqual(trade.gradeGap(0.04), ['A+', 'fair']);
  assert.deepEqual(trade.gradeGap(0.08), ['A', 'fair']);
  assert.deepEqual(trade.gradeGap(0.12), ['B', 'edge']);
  assert.deepEqual(trade.gradeGap(0.18), ['C', 'clear']);
  assert.deepEqual(trade.gradeGap(0.26), ['D', 'lopsided']);
  assert.deepEqual(trade.gradeGap(0.30), ['F', 'lopsided']);

  const dup = trade.analyze(
    [row('a', 'Ada', 40), row('a', 'Ada', 40)],
    [row('b', 'Bea', 40)],
  );
  assert.equal(dup.a.players.length, 1);
  assert.match(dup.notes.join(' '), /counted once/);

  const both = trade.analyze(
    [row('a', 'Ada', 80), row('s', 'Sam', 20)],
    [row('s', 'Sam', 20), row('b', 'Bea', 70)],
  );
  assert.equal(both.a.total, 80);
  assert.equal(both.b.total, 70);
  assert.match(both.notes.join(' '), /both sides/);

  const empty = trade.analyze([row('a', 'Ada', 90)], []);
  assert.equal(empty.empty, true);
  assert.equal(empty.grade, null);
  assert.equal(empty.verdict, 'Add at least one player to each side.');

  const depth = trade.analyze(
    [row('a', 'Ace', 50), row('c', 'Cam', 50)],
    [row('b', 'Bea', 100)],
  );
  assert.equal(depth.a.cut, 0.04);
  assert.equal(depth.a.total, 96);
  assert.equal(depth.b.cut, 0);
});

test('published values sit on a 0–100 scale with scarcity and injury', () => {
  const skill = data.players.filter(p => /^(QB|RB|WR|TE)$/.test(p.pos));
  assert.ok(skill.every(p => p.tv && p.tv.v && p.tv.v.ppr && p.tv.v.ppr.qb1 && p.tv.v.ppr.sflex));
  const top = skill.filter(p => p.tv.top);
  assert.equal(top.length, 250);
  assert.equal(data.meta.trade.top, 250);
  assert.equal(trade.TOP_N, 250);
  assert.equal(trade.ADP_FIT_N, 150);
  for (const p of skill) {
    for (const scoring of ['ppr', 'half', 'std']) {
      for (const mode of ['qb1', 'sflex']) {
        for (const v of p.tv.v[scoring][mode]) {
          assert.ok(v >= 0 && v <= 100, p.name + ' ' + v);
        }
      }
    }
  }
  const best = Math.max(...skill.map(p => p.tv.v.ppr.qb1[0]));
  assert.equal(best, 100);
  assert.equal(data.meta.trade.v, 7);
  assert.equal(data.meta.trade.playoff, 1.5);
  assert.equal(data.meta.trade.slots.qb1.QB, 20);
  assert.equal(data.meta.trade.slots.sflex.QB, 32);
  const priced = p => p.adp && p.tv.inj;
  const below = skill.filter(p => p.tv.par.ppr.qb1[0] <= 0 && !priced(p));
  assert.ok(below.length > 0);
  const above = skill.filter(p => p.tv.par.ppr.qb1[0] > 0 && !priced(p));
  const worstAbove = Math.min(...above.map(p => p.tv.v.ppr.qb1[0]));
  assert.ok(below.every(p => p.tv.v.ppr.qb1[0] <= worstAbove));

  const ir = skill.find(p => p.tv.season && p.tv.base && p.tv.base[0] >= 12);
  assert.ok(ir, 'a season-ending star keeps a baseline');
  assert.ok(ir.tv.v.ppr.qb1[0] < 8, ir.name + ' redraft ' + ir.tv.v.ppr.qb1[0]);
  assert.ok(ir.tv.v.ppr.qb1[1] > ir.tv.v.ppr.qb1[0] + 10, ir.name + ' dynasty');

  const qb = skill.filter(p => p.pos === 'QB' && p.tv.v.ppr.qb1[0] > 5)
    .sort((a, b) => b.tv.v.ppr.sflex[0] - a.tv.v.ppr.sflex[0])[0];
  assert.ok(qb.tv.v.ppr.sflex[0] > qb.tv.v.ppr.qb1[0], qb.name);

  const wr = skill.find(p => p.pos === 'WR' && p.tv.top);
  assert.equal(wr.tv.v.ppr.qb1[0], wr.tv.v.ppr.sflex[0]);

  const news = trade.valueOf(qb, { scoring: 'ppr', qb: 'qb1', horizon: 'redraft', newsMiss: 1, max: data.meta.trade.max.ppr.qb1[0] });
  assert.ok(news < qb.tv.v.ppr.qb1[0]);
  assert.equal(trade.valueOf(qb, { scoring: 'ppr', qb: 'qb1', horizon: 'redraft', newsMiss: 0 }), qb.tv.v.ppr.qb1[0]);
});

test('rest-of-season values rank with later actual points', () => {
  const { project, SCORING } = require('../site/model');
  const result = trade.backtest(data, project, SCORING);
  assert.ok(result.n >= 50, 'n=' + result.n);
  assert.ok(result.spearman >= 0.5, 'spearman=' + result.spearman);
  if (data.meta.trade.backtest && data.meta.trade.backtest.spearman != null) {
    // A model change may rank rest-of-season value better than the copy baked
    // into data.json. It must not fall off that published correlation.
    assert.ok(result.spearman + 0.02 >= data.meta.trade.backtest.spearman, result.spearman + ' vs ' + data.meta.trade.backtest.spearman);
  }
});

test('a bye is not a missed game and every player shares the games basis', () => {
  assert.equal(trade.gamesBasis({ meta: { next_week: 6 } }), 13);
  assert.equal(trade.gameEq(13, 0, false), 13);
  const scoring = {
    ppr: { rec: 1, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
    half: { rec: 0.5, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
    std: { rec: 0, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
  };
  const comps = { rc: 6, rcy: 80, rctd: 0.5, py: 0, ptd: 0, int: 0, ry: 10, rtd: 0.2, fl: 0, two: 0 };
  const pack = {
    meta: { next_week: 6, last_completed_week: 5, season: 2026 },
    team_off: { DAL: { pts_pg: 24 }, PHI: { pts_pg: 24 } },
    players: [
      { id: 'bye', name: 'Bye Week', pos: 'WR', team: 'DAL', g: 5, last_wk: 5, ppr_pg: 16, std_pg: 10, w: { tg: 8 }, t: {} },
      { id: 'full', name: 'Full Slate', pos: 'WR', team: 'PHI', g: 5, last_wk: 5, ppr_pg: 16, std_pg: 10, w: { tg: 8 }, t: {} },
    ],
  };
  const project = (pl, week) => (pl.id === 'bye' && week === 14) ? { bye: true } : { comps };
  trade.attachTrade(pack, { project, scoring });
  assert.equal(pack.players[0].tv.ros[0], pack.players[1].tv.ros[0]);
  assert.ok(pack.players[0].tv.ros[0] > 0);
  assert.equal(pack.players[0].tv.g, 13);
});

test('playoff weeks count extra and a soon return keeps most of the healthy share', () => {
  assert.equal(trade.PLAYOFF_WEIGHT, 1.5);
  assert.equal(trade.RETURN_RAMP, 0.9);
  assert.equal(trade.DYNASTY_SHORT, 0.15);
  assert.equal(trade.weekWeight(6), 1);
  assert.equal(trade.weekWeight(14), 1);
  assert.equal(trade.weekWeight(15), 1.25);
  assert.equal(trade.weekWeight(16), 1.25);
  assert.equal(trade.weekWeight(17), 1.5);
  assert.equal(trade.weekWeight(18), 1);
  assert.equal(trade.playedShare(6, 0, false), 1);
  assert.equal(trade.playedShare(6, Infinity, false), 0);
  const soon = trade.playedShare(6, 1, true);
  assert.ok(Math.abs(soon - 12.9 / 14) < 1e-9, 'brown share ' + soon);
  const later = trade.playedShare(6, 4, true);
  assert.ok(Math.abs(later - 9.9 / 14) < 1e-9, 'week-10 share ' + later);
  assert.ok(later < soon - 0.15);
  const earlyMiss = 1 - trade.playedShare(6, 1, false);
  const playoffMiss = 1 - trade.playedShare(14, 1, false);
  assert.ok(playoffMiss > earlyMiss, playoffMiss + ' vs ' + earlyMiss);
  const shave = 1 - soon;
  assert.ok(Math.abs(trade.dynastyShare(soon) - (1 - 0.15 * shave)) < 1e-9);
});

test('IR timelines keep a return and an ACL is a redraft zero', () => {
  const fresh = trade.injuryPlan({ status: 'IR', body: 'Ankle', lastWeek: 5, nextWeek: 6, basis: 13, news: [] });
  assert.equal(fresh.ret, 10);
  assert.equal(fresh.miss, 4);
  assert.ok(fresh.eq > 0);
  const back = trade.injuryPlan({ status: 'IR', body: 'Ankle', lastWeek: 1, nextWeek: 6, basis: 13, news: ['A.J. Brown returning to practice'] });
  assert.equal(back.ret, 7);
  assert.ok(back.eq > fresh.eq);
  const acl = trade.injuryPlan({ status: 'IR', body: 'Knee - ACL', lastWeek: 3, nextWeek: 6, basis: 13, news: [] });
  assert.equal(acl.long, true);
  assert.equal(acl.eq, 0);
  assert.equal(trade.parseNews('designated to return in week 12').returnWeek, 12);
  assert.equal(trade.parseNews('dealing with a sore knee').long, undefined);
});

test('two quiet weeks do not erase a prior WR1', () => {
  const rate = trade.talentRate(13.8, 23, 5, 16.4, false);
  // Five games at 13.8 against a 23-point prior (weight 4, the gap is large)
  // then 35 percent of the way to the market pace of 16.4.
  assert.ok(Math.abs(rate - 17.37) < 0.05, 'rate ' + rate);
  assert.equal(trade.talentRate(13.8, 23, 5, 16.4, true), 13.8);
  assert.equal(trade.talentRate(13.8, 0, 5, 0, false), 13.8);
  assert.equal(trade.tierOf('WR', 6), 'WR1');
  assert.equal(trade.tierOf('WR', 23), 'WR2');
});

test('full practice overrides a stale PUP or ACL tag', () => {
  const comment = 'Charbonnet (knee) was a full participant at Wednesday\'s practice. He tore the ACL in his left knee last January.';
  const plan = trade.injuryPlan({
    status: 'PUP', body: 'Knee - ACL', lastWeek: 0, nextWeek: 7, basis: 12,
    name: 'Zach Charbonnet', comment, practice: comment, news: [],
  });
  assert.equal(plan.long, false);
  assert.equal(plan.practice, 'Full practice');
  assert.equal(plan.miss, 1);
  assert.equal(plan.ret, 8);
  assert.match(plan.note, /not out for the season/);
  const season = trade.injuryPlan({
    status: 'Out', body: 'Knee', lastWeek: 6, nextWeek: 7, basis: 12, name: 'Terry McLaurin',
    comment: 'McLaurin will miss the rest of the season with a torn patellar tendon.',
  });
  assert.equal(season.long, true);
  assert.equal(season.note, 'Out for the season');
  const limited = trade.injuryPlan({
    status: 'IR', body: 'Hamstring', lastWeek: 4, nextWeek: 7, basis: 12, name: 'Sam',
    comment: 'Sam was a limited participant after the team opened his practice window.',
    trending: true,
  });
  assert.equal(limited.long, false);
  assert.equal(limited.miss, 2);
  assert.equal(limited.practice, 'Limited, trending up');
  const roundup = 'Mike Evans\' Achilles; significant injuries to Terry McLaurin, Davante Adams';
  assert.equal(trade.parseNews(roundup, 'Davante Adams').long, undefined);
  assert.equal(trade.parseNews('Dell is on track to return and make his season debut in Week 7', 'Tank Dell').returnWeek, 7);
  const debut = trade.injuryPlan({
    status: 'IR', body: 'Knee - ACL + MCL', lastWeek: 0, nextWeek: 7, basis: 12, name: 'Tank Dell',
    news: ['Dell is on track to return and make his season debut in Week 7'],
  });
  assert.equal(debut.long, false);
  assert.equal(debut.miss, 1);
  const evansComment = 'Evans (ribs/Achilles) officially didn\'t practice Wednesday. As expected, Evans didn\'t mix into drills just two days removed from exiting Monday\'s game early due to an Achilles injury. Afterward, the coach termed the issue right Achilles soreness, which isn\'t believed to be a long-term concern. The coach also expressed hope that Evans will be able to play Sunday.';
  const evans = trade.injuryPlan({
    status: 'Questionable', body: 'Achilles', lastWeek: 6, nextWeek: 7, basis: 12, name: 'Mike Evans',
    comment: evansComment, practice: evansComment,
  });
  assert.equal(evans.long, false);
  assert.equal(evans.miss, 0.25);
  assert.equal(evans.practice, '');
});

test('activation clears a stale PUP and ACL tag without a full-practice sentence', () => {
  const comment = 'Charbonnet (knee) does not carry an injury designation into Monday\'s game. He has been cleared to make his 2026 regular-season debut after tearing his ACL in January.';
  const plan = trade.injuryPlan({
    status: 'PUP', body: 'Knee - ACL', lastWeek: 0, nextWeek: 8, basis: 10,
    name: 'Zach Charbonnet', comment, practice: comment, news: [],
  });
  assert.equal(plan.long, false);
  assert.equal(plan.activated, true);
  assert.equal(plan.miss, 0);
  assert.equal(plan.practice, 'Activated');
  assert.match(plan.note, /Not out for the season/);
  const active = trade.injuryPlan({
    status: 'Active', body: 'Knee - ACL', lastWeek: 0, nextWeek: 8, basis: 10,
    name: 'Zach Charbonnet', comment: '', news: [],
  });
  assert.equal(active.long, false);
  assert.equal(active.miss, 0);
  const still = trade.injuryPlan({ status: 'IR', body: 'Knee - ACL', lastWeek: 3, nextWeek: 8, basis: 10, name: 'Zach Charbonnet', news: [] });
  assert.equal(still.long, true);
  const build = fs.readFileSync(path.join(__dirname, '..', 'build_trade.js'), 'utf8');
  assert.doesNotMatch(build, /acl\|achilles\/i\.test\(body\) && severity\(current\) < 4/);
  const star = {
    id: 'zach', name: 'Zach Charbonnet', pos: 'RB', team: 'SEA', g: 0, last_wk: 0,
    sl_inj: { status: 'PUP', body: 'Knee - ACL' },
    tv: {
      age: 25, g: 10, miss: 10, season: true, week: 8,
      base: [11.5, 10.8, 10.1], nxt: [180, 170, 160],
      ros: [0, 0, 0], share: 0,
      pre: { ppr: { qb1: [11, 10], sflex: [11, 10] }, half: { qb1: [11, 10], sflex: [11, 10] }, std: { qb1: [11, 10], sflex: [11, 10] } },
      v: { ppr: { qb1: [0, 0], sflex: [0, 0] }, half: { qb1: [0, 0], sflex: [0, 0] }, std: { qb1: [0, 0], sflex: [0, 0] } },
      par: { ppr: { qb1: [0, 0], sflex: [0, 0] }, half: { qb1: [0, 0], sflex: [0, 0] }, std: { qb1: [0, 0], sflex: [0, 0] } },
      inj: { st: 'PUP', body: 'Knee - ACL', ret: null, long: true, miss: 10, note: 'Out for the season' },
    },
  };
  const payload = { injuries: [{ injuries: [{
    status: 'Active',
    shortComment: comment,
    longComment: 'The torn ACL is behind him.',
    details: { type: '', returnDate: '' },
    athlete: { displayName: 'Zach Charbonnet' },
  }] }] };
  const bundle = {
    meta: { next_week: 8, season: 2026, trade: data.meta.trade },
    schedule: { 8: [{ date: '2026-11-02', home: 'SEA', away: 'CHI' }] },
    roles: { 8: { out: ['zach'], chart: {} } },
    players: [star],
  };
  assert.equal(trade.applyPractice(bundle, payload), 1);
  assert.equal(star.sl_inj, null);
  assert.equal(star.cleared, true);
  assert.deepEqual(bundle.roles[8].out, []);
  assert.equal(star.tv.season, false);
  assert.equal(star.tv.inj.long, false);
  assert.match(star.tv.inj.note, /Not out for the season/);
  assert.ok(star.tv.v.ppr.qb1[0] > 0, 'redraft ' + star.tv.v.ppr.qb1[0]);
});

test('a returning lead back keeps a short discount instead of a season zero', () => {
  const star = { id: 'star', name: 'Zach Charbonnet', pos: 'RB', team: 'SEA', g: 0, ppr_pg: 11.09, last_wk: 0, sl_inj: { status: 'PUP', body: 'Knee - ACL' } };
  const fill = { id: 'fill', name: 'Emanuel Wilson', pos: 'RB', team: 'SEA', g: 6, ppr_pg: 9.4, w: { ca: 15.9, tg: 1.6 } };
  const cow = { id: 'cow', name: 'Workhorse', pos: 'RB', team: 'SEA', g: 6, ppr_pg: 16, w: { ca: 18, tg: 3 } };
  assert.equal(trade.isLead(star, [star, fill], {}), true);
  assert.equal(trade.isLead(star, [star, cow], {}), false);
  const data = {
    meta: {
      next_week: 7, season: 2026,
      trade: {
        repl: { ppr: { qb1: { RB: [131.4, 149] }, sflex: { RB: [131.4, 149] } }, half: { qb1: { RB: [120, 130] }, sflex: { RB: [120, 130] } }, std: { qb1: { RB: [100, 110] }, sflex: { RB: [100, 110] } } },
        max: { ppr: { qb1: [173.5, 270], sflex: [173.5, 270] }, half: { qb1: [160, 240], sflex: [160, 240] }, std: { qb1: [140, 200], sflex: [140, 200] } },
      },
    },
    schedule: { 7: [{ date: '2026-10-25', home: 'SEA', away: 'KC' }] },
    players: [star, fill],
  };
  star.tv = {
    age: 25, g: 12, miss: 12, season: true, week: 7,
    base: [11.8, 11.1, 10.4], nxt: [202, 189.4, 177],
    ros: [0, 0, 0], share: 0,
    pre: { ppr: { qb1: [11.4, 10.6], sflex: [11.4, 10.6] }, half: { qb1: [13, 13], sflex: [13, 13] }, std: { qb1: [16, 17], sflex: [16, 17] } },
    v: { ppr: { qb1: [1.4, 7.4], sflex: [1.7, 7.4] }, half: { qb1: [1.6, 9.6], sflex: [2, 9.6] }, std: { qb1: [1.7, 13.6], sflex: [2.2, 13.6] } },
    par: { ppr: { qb1: [-131.4, 11], sflex: [-131.4, 11] }, half: { qb1: [0, 0], sflex: [0, 0] }, std: { qb1: [0, 0], sflex: [0, 0] } },
    inj: { st: 'PUP', body: 'Knee - ACL', ret: null, long: true, miss: 12, note: 'Out for the season' },
  };
  const payload = { injuries: [{ displayName: 'Seattle Seahawks', injuries: [{
    status: 'Out',
    shortComment: 'Charbonnet (knee) was a full participant at Wednesday\'s practice.',
    longComment: 'He tore the ACL last January and was a full participant for the first time.',
    details: { type: 'Knee - ACL', returnDate: '2026-10-25', fantasyStatus: { description: 'PUP-R' } },
    athlete: { displayName: 'Zach Charbonnet' },
  }] }] };
  const n = trade.applyPractice(data, payload);
  assert.equal(n, 1);
  assert.equal(star.tv.season, false);
  assert.equal(star.tv.inj.long, false);
  assert.equal(star.tv.inj.practice, 'Full practice');
  assert.equal(star.tv.miss, 1);
  assert.equal(star.tv.inj.lead, true);
  assert.ok(star.tv.v.ppr.qb1[0] > 8, 'redraft ' + star.tv.v.ppr.qb1[0]);
  assert.ok(star.tv.v.ppr.qb1[0] < star.tv.pre.ppr.qb1[0] + 0.05);
  assert.ok(star.tv.v.ppr.qb1[1] > star.tv.v.ppr.qb1[0] - 1);
  assert.match(star.tv.inj.note, /Lead role/);
});

test('the value curve stays smooth and a better quarterback ranks higher', () => {
  assert.equal(trade.CURVE_T, 20);
  assert.equal(trade.SLOTS.qb1.QB, 20);
  assert.equal(trade.SLOTS.sflex.QB, 32);
  let prev = -Infinity;
  for (let s = -80; s <= 160; s += 1) {
    const y = trade.curve(s);
    assert.ok(y > prev, 'curve step at ' + s);
    prev = y;
  }
  const step = s => trade.curve(s) - trade.curve(s - 1);
  assert.ok(Math.abs(step(0) - step(1)) < 0.05);

  const skill = data.players.filter(p => /^(QB|RB|WR|TE)$/.test(p.pos) && p.tv);
  for (const mode of ['qb1', 'sflex']) {
    for (const hi of [0, 1]) {
      for (const pos of ['QB', 'RB', 'WR', 'TE']) {
        const rows = skill.filter(p => p.pos === pos && !(p.adp && p.tv.inj)).sort((a, b) => b.tv.par.ppr[mode][hi] - a.tv.par.ppr[mode][hi]);
        for (let i = 1; i < rows.length; i++) {
          if (rows[i - 1].tv.par.ppr[mode][hi] <= rows[i].tv.par.ppr[mode][hi]) continue;
          assert.ok(rows[i - 1].tv.v.ppr[mode][hi] >= rows[i].tv.v.ppr[mode][hi], rows[i].name + ' outranks a better ' + pos);
        }
      }
    }
  }

  const avg = (rows, mode) => rows.reduce((s, p) => s + p.tv.v.ppr[mode][0], 0) / rows.length;
  const qbs = skill.filter(p => p.pos === 'QB').sort((a, b) => b.tv.ros[0] - a.tv.ros[0]);
  const rbs = skill.filter(p => p.pos === 'RB').sort((a, b) => b.tv.ros[0] - a.tv.ros[0]).slice(5, 12);
  const wrs = skill.filter(p => p.pos === 'WR').sort((a, b) => b.tv.ros[0] - a.tv.ros[0]).slice(5, 12);
  const qAvg = avg(qbs.slice(0, 5), 'qb1');
  const mid = avg(rbs.concat(wrs), 'qb1');
  assert.ok(qAvg > mid * 0.6 && qAvg < mid * 1.25, 'top QB ' + qAvg.toFixed(1) + ' mid skill ' + mid.toFixed(1));

  const sf = skill.slice().sort((a, b) => b.tv.v.ppr.sflex[0] - a.tv.v.ppr.sflex[0]);
  const sfQ = sf.filter(p => p.pos === 'QB').slice(0, 3);
  for (const q of sfQ) {
    const rank = sf.findIndex(p => p.id === q.id);
    assert.ok(rank >= 0 && rank < 15, q.name + ' superflex rank ' + (rank + 1));
  }
  const starters = skill.filter(p => p.pos === 'QB' && p.tv.starter);
  assert.equal(new Set(starters.map(p => p.team)).size, 32);
  for (const q of starters) {
    assert.ok(q.tv.v.ppr.qb1[0] > 0, q.name + ' 1QB');
    assert.ok(q.tv.v.ppr.sflex[0] > q.tv.v.ppr.qb1[0], q.name + ' superflex');
  }
});

test('the deep tail of the top 250 stays ordered and off zero', () => {
  const top = data.players.filter(p => p.tv && p.tv.top);
  assert.equal(top.length, 250);
  assert.ok(top.every(p => p.tv.v.ppr.qb1[0] > 0 && p.tv.v.ppr.qb1[1] > 0));
  for (const pos of ['QB', 'RB', 'WR', 'TE']) {
    const rows = top.filter(p => p.pos === pos && !(p.adp && p.tv.inj)).sort((a, b) => b.tv.par.ppr.qb1[0] - a.tv.par.ppr.qb1[0] || b.tv.ros[0] - a.tv.ros[0]);
    for (let i = 1; i < rows.length; i++) {
      const parBetter = rows[i - 1].tv.par.ppr.qb1[0] > rows[i].tv.par.ppr.qb1[0];
      const rosBetter = rows[i - 1].tv.ros[0] > rows[i].tv.ros[0];
      if (!parBetter && !rosBetter) continue;
      const av = rows[i - 1].tv.v.ppr.qb1[0];
      const bv = rows[i].tv.v.ppr.qb1[0];
      const tail = av < 1 && bv < 1;
      assert.ok(tail ? av > bv : av >= bv, pos + ' ' + rows[i - 1].name + ' ' + av + ' vs ' + rows[i].name + ' ' + bv);
    }
  }
  const bottom = top.slice().sort((a, b) => a.tv.v.ppr.qb1[0] - b.tv.v.ppr.qb1[0]).slice(0, 40);
  const uniq = new Set(bottom.map(p => p.tv.v.ppr.qb1[0]));
  assert.ok(uniq.size >= 20, 'bottom unique ' + uniq.size + ' ' + [...uniq].sort((a, b) => a - b).join(','));
  const min = Math.min(...top.map(p => p.tv.v.ppr.qb1[0]));
  const atMin = top.filter(p => p.tv.v.ppr.qb1[0] === min);
  const proj = new Set(atMin.map(p => p.tv.par.ppr.qb1[0] + ':' + p.tv.ros[0]));
  assert.equal(proj.size, 1, 'different projections tied at ' + min);
  const starters = data.players.filter(p => p.tv && p.tv.starter);
  assert.ok(starters.some(p => !p.tv.top), 'a starter can sit outside the top 250');
  assert.ok(starters.every(p => p.tv.v.ppr.qb1[0] > 0));
  const outside = starters.filter(p => !p.tv.top);
  assert.ok(outside.every(p => /^(QB|RB|WR|TE)$/.test(p.pos)));
});

test('suggestion tiers still name roles inside the top 250', () => {
  const pool = data.players.filter(p => p.tv && p.tv.top).map(p => ({
    id: p.id, name: p.name, pos: p.pos, value: p.tv.v.ppr.qb1[0], inj: '',
  }));
  assert.equal(pool.length, 250);
  const byPos = {};
  for (const p of pool) (byPos[p.pos] = byPos[p.pos] || []).push(p);
  for (const pos of ['QB', 'RB', 'WR', 'TE']) byPos[pos].sort((a, b) => b.value - a.value);
  assert.equal(trade.tierOf('RB', byPos.RB.findIndex(p => p.id === byPos.RB[13].id) + 1), 'RB2');
  assert.equal(trade.tierOf('WR', 30), 'WR3');
  assert.ok(byPos.RB.length > 36 && byPos.WR.length > 36);
  const ranked = pool.slice().sort((a, b) => b.value - a.value);
  let hit = null;
  for (const a of ranked) {
    if (a.value < 20 || a.value > 40) continue;
    for (const b of ranked) {
      if (b.id === a.id || b.value >= a.value || b.value < a.value * 0.55) continue;
      const lop = trade.fairer([a], [b], pool);
      const adds = lop.suggestions.filter(s => s.kind === 'add' && /\b(RB2|WR3)\b/.test(s.text));
      if (!adds.length) continue;
      hit = adds;
      assert.ok(adds.every(s => s.examples.length && s.examples.every(ex => pool.some(p => p.id === ex.id))));
      break;
    }
    if (hit) break;
  }
  assert.ok(hit, 'a modest gap in the top 250 still suggests an RB2 or a WR3');
});

test('an older trade file widens to the top 250 without rebuilding', () => {
  const copy = JSON.parse(JSON.stringify(data));
  copy.meta.trade.v = 5;
  copy.meta.trade.top = 150;
  const ranked = copy.players.filter(p => p.tv).sort((a, b) => Math.max(b.tv.v.ppr.qb1[0], b.tv.v.ppr.qb1[1]) - Math.max(a.tv.v.ppr.qb1[0], a.tv.v.ppr.qb1[1]));
  ranked.forEach((p, i) => { p.tv.top = i < 150; });
  const before = copy.players.find(p => p.name === 'Puka Nacua').tv.v.ppr.qb1[0];
  trade.ensure(copy);
  assert.equal(copy.meta.trade.v, 6);
  assert.equal(copy.meta.trade.top, 250);
  assert.equal(copy.players.filter(p => p.tv && p.tv.top).length, 250);
  assert.equal(copy.players.find(p => p.name === 'Puka Nacua').tv.v.ppr.qb1[0], before);
  assert.equal(trade.ensure(copy), copy);
});

test('Zach Charbonnet is searchable from a healthy baseline', () => {
  const p = data.players.find(pl => pl.name === 'Zach Charbonnet');
  assert.ok(p, 'Zach Charbonnet is in the trade file');
  assert.equal(p.pos, 'RB');
  assert.equal(p.team, 'SEA');
  assert.equal(String(p.id).trim(), '00-0039165');
  assert.ok(p.tv && (p.tv.keep || p.tv.top || p.tv.starter));
  assert.match((p.tv.inj.st || '') + ' ' + (p.tv.inj.body || ''), /PUP|ACL/i);
  assert.match(p.tv.inj.body || '', /ACL/);
  assert.ok(p.tv.base[0] >= 8, 'baseline ' + p.tv.base[0]);
  assert.ok(p.tv.v.ppr.qb1[0] > 0 && p.tv.v.ppr.qb1[0] < p.tv.pre.ppr.qb1[0], 'redraft ' + p.tv.v.ppr.qb1[0]);
  assert.ok(p.tv.v.ppr.qb1[1] > 5, 'dynasty ' + p.tv.v.ppr.qb1[1]);
  assert.ok(p.tv.v.ppr.qb1[1] > p.tv.v.ppr.qb1[0]);
  const src = fs.readFileSync(path.join(__dirname, '..', 'build_trade.js'), 'utf8');
  assert.match(src, /resolveGsis/);
  assert.match(src, /DEPTH_N/);
  const tradeSrc = fs.readFileSync(path.join(site, 'trade.js'), 'utf8');
  assert.match(tradeSrc, /tv\.keep/);
});

test('depth-chart and recent producers stay searchable below the cutoff', () => {
  const listed = data.players.filter(p => p.tv && p.tv.keep);
  assert.ok(listed.length >= 80, 'listed ' + listed.length);
  assert.ok(listed.every(p => p.tv.v.ppr.qb1[0] > 0 || p.tv.v.ppr.qb1[1] > 0));
  const below = listed.filter(p => !p.tv.top);
  assert.ok(below.length >= 20, 'below cutoff ' + below.length);
  assert.ok(below.every(p => p.tv.v.ppr.qb1[0] > 0 || p.tv.v.ppr.qb1[1] > 0));
  const sleeperPath = path.join(__dirname, '..', 'data', 'sleeper_players.json');
  if (!fs.existsSync(sleeperPath)) return;
  const sl = JSON.parse(fs.readFileSync(sleeperPath, 'utf8'));
  const bySl = new Map(data.players.filter(p => p.ids && p.ids.sl).map(p => [String(p.ids.sl), p]));
  const DEPTH = { QB: 2, RB: 3, WR: 5, TE: 2 };
  const buckets = {};
  for (const [sid, sp] of Object.entries(sl)) {
    if (!sp || !/^(QB|RB|WR|TE)$/.test(sp.position) || !/^[A-Z]{2,3}$/.test(sp.team || '')) continue;
    const raw = sp.depth_chart_position || sp.position;
    const pos = raw === 'LWR' || raw === 'RWR' || raw === 'SWR' ? 'WR' : raw;
    if (!DEPTH[pos]) continue;
    const key = sp.team + '|' + pos;
    (buckets[key] = buckets[key] || []).push({ sid, order: sp.depth_chart_order || 99, rank: sp.search_rank == null ? 9999 : sp.search_rank, name: sp.full_name });
  }
  const missing = [];
  for (const [key, rows] of Object.entries(buckets)) {
    const pos = key.split('|')[1];
    rows.sort((a, b) => a.order - b.order || a.rank - b.rank);
    for (const row of rows.slice(0, DEPTH[pos])) {
      const pl = bySl.get(row.sid);
      if (!pl || !pl.tv || !(pl.tv.top || pl.tv.starter || pl.tv.keep)) missing.push(row.name + ' ' + key);
    }
  }
  assert.deepEqual(missing, []);
});

test('starters and injured stars stay searchable', () => {
  const teams = Object.keys(data.team_names);
  assert.equal(teams.length, 32);
  for (const tm of teams) {
    const qb = data.players.find(p => p.team === tm && p.pos === 'QB' && p.tv && p.tv.starter);
    const rb = data.players.find(p => p.team === tm && p.pos === 'RB' && p.tv && p.tv.starter);
    const wr = data.players.find(p => p.team === tm && p.pos === 'WR' && p.tv && p.tv.starter);
    assert.ok(qb && qb.tv.v.ppr.qb1[0] > 0, tm + ' QB');
    assert.ok(rb && rb.tv, tm + ' RB');
    assert.ok(wr && wr.tv, tm + ' WR');
  }
  const dak = data.players.find(p => p.name === 'Dak Prescott');
  assert.ok(dak && dak.tv.starter && dak.tv.v.ppr.qb1[0] > 0 && dak.tv.v.ppr.sflex[0] > dak.tv.v.ppr.qb1[0]);
  const brown = data.players.find(p => p.name === 'A.J. Brown');
  assert.ok(brown && brown.tv, 'A.J. Brown is valued');
  const order = data.players.filter(p => p.tv).sort((a, b) => Math.max(b.tv.v.ppr.qb1[0], b.tv.v.ppr.qb1[1]) - Math.max(a.tv.v.ppr.qb1[0], a.tv.v.ppr.qb1[1]));
  const brownRank = order.findIndex(p => p.id === brown.id);
  assert.ok(brownRank >= 0 && brownRank < 80, 'rank ' + brownRank);
  assert.ok(brown.tv.v.ppr.qb1[0] > 10, 'redraft ' + brown.tv.v.ppr.qb1[0]);
  const brownGap = 1 - brown.tv.v.ppr.qb1[0] / brown.tv.pre.ppr.qb1[0];
  assert.ok(brownGap >= 0 && brownGap <= 0.15, 'gap ' + brownGap + ' value ' + brown.tv.v.ppr.qb1[0] + ' healthy ' + brown.tv.pre.ppr.qb1[0]);
  const brownDyn = 1 - brown.tv.v.ppr.qb1[1] / brown.tv.pre.ppr.qb1[1];
  assert.ok(brownDyn >= -0.001 && brownDyn <= 0.05, 'dynasty gap ' + brownDyn);
  assert.equal(brown.tv.inj && brown.tv.inj.ret, 7);
  assert.match(brown.tv.inj.st + ' ' + brown.tv.inj.body, /IR/);
  assert.match(brown.tv.inj.body, /Ankle/);
  const src = fs.readFileSync(path.join(site, 'trade.js'), 'utf8');
  assert.match(src, /tv\.starter/);
});

test('make it fairer names a role on the side that is behind', () => {
  assert.equal(trade.tierOf('QB', 13), 'QB2');
  assert.equal(trade.tierOf('RB', 24), 'RB2');
  assert.equal(trade.tierOf('WR', 25), 'WR3');
  assert.equal(trade.tierOf('TE', 6), 'TE1');
  const pool = [];
  for (let i = 1; i <= 36; i++) pool.push({ id: 'w' + i, name: 'WR ' + i, pos: 'WR', value: 80 - i, inj: '' });
  for (let i = 1; i <= 12; i++) pool.push({ id: 't' + i, name: 'TE ' + i, pos: 'TE', value: 40 - i, inj: i === 6 ? 'IR · Ankle' : '' });
  const even = trade.fairer(
    [{ id: 'a', name: 'A', pos: 'RB', value: 50 }],
    [{ id: 'b', name: 'B', pos: 'WR', value: 54 }],
    pool
  );
  assert.equal(even.fair, true);
  assert.equal(even.note, 'This looks fair');
  assert.equal(even.suggestions.length, 0);

  const a = [{ id: 'star', name: 'Star', pos: 'WR', value: 100 }];
  const b = [{ id: 'low', name: 'Low', pos: 'RB', value: 40 }];
  const lop = trade.fairer(a, b, pool);
  assert.equal(lop.behind, 'b');
  assert.ok(lop.need >= 55 && lop.need <= 60, 'need ' + lop.need);
  const adds = lop.suggestions.filter(s => s.kind === 'add');
  assert.ok(adds.length >= 2 && adds.length <= 4);
  assert.ok(adds.every(s => s.side === 'b'));
  assert.ok(adds.every(s => !/Side A/.test(s.text)));
  const examples = adds.flatMap(s => s.examples);
  assert.ok(examples.length >= 1);
  assert.ok(examples.every(p => p.id !== 'star' && p.id !== 'low'));
  for (const p of examples) {
    const g = trade.analyze(a, b.concat(p));
    assert.ok(g.pct <= 0.12, p.name + ' ' + g.grade);
    assert.ok(g.grade === 'A+' || g.grade === 'A' || g.grade === 'B');
  }

  const hurtPool = pool.map(p => ({ ...p, inj: 'IR · Knee' }));
  const hurt = trade.fairer(a, b, hurtPool);
  const flagged = hurt.suggestions.flatMap(s => s.examples);
  assert.ok(flagged.length);
  assert.ok(flagged.every(p => p.inj === 'IR · Knee'));

  const full = trade.fairer(a, [1, 2, 3, 4, 5].map(i => ({ id: 'b' + i, name: 'B' + i, pos: 'RB', value: 8 })), pool);
  assert.equal(full.suggestions.filter(s => s.kind === 'add').length, 0);
  assert.match(full.note, /5 players/);
});

test('ADP can raise a hurt player and cannot cut or pass a healthy baseline', () => {
  assert.deepEqual(trade.ADP_WEIGHT.healthy, [0.05, 0.15]);
  assert.deepEqual(trade.ADP_WEIGHT.hurt, [0.30, 0.35]);
  assert.equal(trade.blendValue(14.5, 21.8, 21.4, 0.30), 16.6);
  assert.equal(trade.blendValue(14.5, 21.8, 5, 0.30), 14.5);
  assert.equal(trade.blendValue(14.5, 16, 40, 0.5), 16);
  assert.equal(trade.blendValue(100, 100, 30, 0.05), 100);

  const points = [];
  for (let i = 1; i <= 80; i++) points.push({ adp: i, value: Math.max(1, 90 - i), hurt: false });
  const curve = trade.fitAdpCurve(points);
  assert.ok(curve);
  assert.ok(curve(5) > curve(40), curve(5) + ' vs ' + curve(40));
  assert.ok(curve(40) >= curve(70));

  const brown = data.players.find(p => p.name === 'A.J. Brown');
  const achane = data.players.find(p => p.name === "De'Von Achane");
  const puka = data.players.find(p => p.name === 'Puka Nacua');
  if (brown && brown.adp) {
    assert.ok(brown.adp < 80, 'adp ' + brown.adp);
    assert.ok(brown.tv.v.ppr.qb1[0] > 14.5);
    assert.ok(brown.tv.v.ppr.qb1[0] <= brown.tv.pre.ppr.qb1[0]);
    assert.ok(brown.tv.v.ppr.qb1[1] <= brown.tv.pre.ppr.qb1[1]);
  }
  if (achane && achane.adp) {
    assert.ok(achane.tv.v.ppr.qb1[0] > 0);
    assert.ok(achane.tv.v.ppr.qb1[0] < 12);
    assert.ok(achane.tv.v.ppr.qb1[0] <= achane.tv.pre.ppr.qb1[0]);
  }
  if (puka) assert.equal(puka.tv.v.ppr.qb1[0], 100);
  for (const p of data.players) {
    if (!p.tv || !(p.adp > 0)) continue;
    for (const scoring of ['ppr', 'half', 'std']) {
      for (const mode of ['qb1', 'sflex']) {
        for (let hi = 0; hi < 2; hi++) {
          const v = p.tv.v[scoring][mode][hi];
          const pre = p.tv.pre[scoring][mode][hi];
          assert.ok(v <= pre + 0.05, p.name + ' ' + v + ' above healthy ' + pre);
        }
      }
    }
  }
});

test('an injury never prices a player above his healthy value', () => {
  const scoring = {
    ppr: { rec: 1, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
    half: { rec: 0.5, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
    std: { rec: 0, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
  };
  const comps = { py: 0, ptd: 0, int: 0, ry: 10, rtd: 0.05, rc: 5, rcy: 60, rctd: 0.35, fl: 0, two: 0 };
  const players = [
    { id: 'watson', name: 'Christian Watson', pos: 'WR', team: 'GB', g: 11, last_wk: 12, ppr_pg: 12, w: { tg: 7 }, t: {}, sl_inj: { status: 'Questionable', body: 'Concussion' }, ids: { sl: 'w1' } },
    { id: 'star', name: 'Star Wideout', pos: 'WR', team: 'DAL', g: 12, last_wk: 12, ppr_pg: 22, starter: true, w: { tg: 10 }, t: {}, ids: { sl: 'w2' } },
    { id: 'gone', name: 'Season End', pos: 'WR', team: 'NYG', g: 4, last_wk: 4, ppr_pg: 16, w: { tg: 8 }, t: {}, sl_inj: { status: 'IR', body: 'Knee - ACL' }, ids: { sl: 'w3' } },
  ];
  for (let i = 0; i < 40; i++) {
    players.push({ id: 'w' + i, name: 'WR ' + i, pos: 'WR', team: 'NYJ', g: 8, last_wk: 12, ppr_pg: 4, w: { tg: 4 }, t: {}, ids: { sl: 'f' + i } });
  }
  const pack = {
    meta: { next_week: 13, last_completed_week: 12, season: 2026 },
    team_off: { GB: { pts_pg: 24 }, DAL: { pts_pg: 24 }, NYG: { pts_pg: 18 }, NYJ: { pts_pg: 18 } },
    schedule: { 13: [{ date: '2026-12-06' }] },
    players,
  };
  const market = {
    w1: { qb1: 25, sflex: 30, rank: 25, qb1Value: 7000, sflexValue: 6500 },
    w2: { qb1: 1, sflex: 1, rank: 1, qb1Value: 10000, sflexValue: 10000 },
    w3: { qb1: 40, sflex: 45, rank: 40, qb1Value: 4000, sflexValue: 4000 },
  };
  trade.attachTrade(pack, { project: () => ({ comps }), scoring, market });
  for (const pl of pack.players) {
    if (!pl.tv || !pl.tv.pre) continue;
    for (const key of ['ppr', 'half', 'std']) {
      for (const mode of ['qb1', 'sflex']) {
        for (let hi = 0; hi < 2; hi++) {
          const v = pl.tv.v[key][mode][hi];
          const pre = pl.tv.pre[key][mode][hi];
          if (pl.tv.inj || pl.tv.season) assert.ok(v <= pre + 1e-9, pl.name + ' ' + key + ' ' + mode + ' ' + v + ' > ' + pre);
        }
      }
    }
  }
  const watson = pack.players.find(p => p.id === 'watson').tv;
  assert.ok(watson.v.ppr.qb1[0] < watson.pre.ppr.qb1[0], watson.v.ppr.qb1[0] + ' vs healthy ' + watson.pre.ppr.qb1[0]);
  assert.ok(watson.v.ppr.qb1[0] <= watson.pre.ppr.qb1[0] * watson.share + 0.05);
  const gone = pack.players.find(p => p.id === 'gone').tv;
  assert.equal(gone.season, true);
  assert.equal(gone.v.ppr.qb1[0], 0);
  assert.equal(gone.v.ppr.sflex[0], 0);
  const lifted = { ppr: { qb1: [40, 30], sflex: [40, 30] }, half: { qb1: [40, 30], sflex: [40, 30] }, std: { qb1: [40, 30], sflex: [40, 30] } };
  const healthy = { ppr: { qb1: [20, 18], sflex: [20, 18] }, half: { qb1: [20, 18], sflex: [20, 18] }, std: { qb1: [20, 18], sflex: [20, 18] } };
  const card = { tv: { inj: { st: 'Questionable' }, share: 0.5, season: false, v: JSON.parse(JSON.stringify(lifted)), pre: healthy } };
  trade.capInjuredValues([card]);
  assert.equal(card.tv.v.ppr.qb1[0], 10);
  assert.ok(card.tv.v.ppr.qb1[0] <= card.tv.pre.ppr.qb1[0]);
  const season = { tv: { inj: { st: 'IR', long: true }, season: true, share: 0, v: JSON.parse(JSON.stringify(lifted)), pre: healthy } };
  trade.capInjuredValues([season]);
  assert.equal(season.tv.v.ppr.qb1[0], 0);
  assert.equal(season.tv.v.ppr.sflex[1], 0);
});

test('an established RB1 outranks a committee back who has not played', () => {
  const scoring = {
    ppr: { rec: 1, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
    half: { rec: 0.5, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
    std: { rec: 0, py: 0.04, ptd: 4, int: -2, ry: 0.1, rtd: 6, rcy: 0.1, rctd: 6, fl: -2, two: 2 },
  };
  const star = { py: 0, ptd: 0, int: 0, ry: 70, rtd: 0.45, rc: 3, rcy: 20, rctd: 0.15, fl: 0, two: 0 };
  const bell = { py: 0, ptd: 0, int: 0, ry: 110, rtd: 0.7, rc: 4, rcy: 30, rctd: 0.25, fl: 0, two: 0 };
  const bench = { py: 0, ptd: 0, int: 0, ry: 12, rtd: 0.05, rc: 1, rcy: 6, rctd: 0, fl: 0, two: 0 };
  const players = [
    { id: 'saquon', name: 'Saquon Barkley', pos: 'RB', team: 'PHI', g: 9, last_wk: 12, ppr_pg: 8.1, starter: true, w: { ca: 14, tg: 3 }, t: {} },
    { id: 'pacheco', name: 'Isiah Pacheco', pos: 'RB', team: 'DET', g: 0, last_wk: 0, ppr_pg: 15.5, tradeOnly: true, starter: false, w: {}, t: {}, sl_inj: { status: 'IR', body: 'Back' } },
    { id: 'gibbs', name: 'Jahmyr Gibbs', pos: 'RB', team: 'DET', g: 11, last_wk: 12, ppr_pg: 25, starter: true, w: { ca: 20, tg: 4 }, t: {} },
  ];
  for (let i = 0; i < 40; i++) {
    players.push({ id: 'rb' + i, name: 'Back ' + i, pos: 'RB', team: 'NYJ', g: 8, last_wk: 12, ppr_pg: 3 + i * 0.15, w: { ca: 5, tg: 1 }, t: {} });
  }
  const pack = {
    meta: { next_week: 13, last_completed_week: 12, season: 2026 },
    team_off: { PHI: { pts_pg: 22 }, DET: { pts_pg: 27 }, NYJ: { pts_pg: 18 } },
    schedule: { 13: [{ date: '2026-12-06' }] },
    players,
  };
  const project = pl => {
    if (pl.id === 'saquon') return { comps: star };
    if (pl.id === 'gibbs') return { comps: bell };
    if (pl.tradeOnly) return null;
    return { comps: bench };
  };
  trade.attachTrade(pack, {
    project, scoring,
    baselines: { saquon: { ppr: 20, half: 18, std: 16, year: 2025 }, pacheco: { ppr: 15.5, half: 14, std: 12, year: 2025 } },
    espn: { injuries: [{ injuries: [{
      status: 'IR',
      shortComment: 'Pacheco was a full participant in practice.',
      longComment: '',
      details: { type: 'Back', returnDate: '' },
      athlete: { displayName: 'Isiah Pacheco' },
    }] }] },
  });
  const saq = pack.players.find(p => p.id === 'saquon').tv.v.ppr.qb1[0];
  const pac = pack.players.find(p => p.id === 'pacheco').tv.v.ppr.qb1[0];
  assert.ok(saq > pac, 'Saquon ' + saq + ' vs Pacheco ' + pac);
  assert.ok(saq > pac * 1.5, 'gap ' + saq + ' vs ' + pac);
});

test('the trade tab, prefs, and cache name the new script', () => {
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
  const src = fs.readFileSync(path.join(site, 'trade.js'), 'utf8');
  assert.match(html, /data-view="trade"/);
  assert.match(html, /src="trade\.js/);
  assert.match(src, /ml-trade-scoring/);
  assert.match(src, /ml-trade-qb/);
  assert.match(src, /ml-trade-horizon/);
  assert.match(sw, /trade\.js/);
  assert.match(sw, /data\|market\|news/);
  assert.match(src, /Healthy value/);
  assert.match(src, /Injury-adjusted value/);
  assert.match(src, /Expected games missed/);
  assert.match(src, /A replacement starter covers the weeks he misses/);
});
