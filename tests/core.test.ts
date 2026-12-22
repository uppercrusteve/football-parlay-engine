import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poissonPmf, impliedFromOdds, parseDate, daysBetween } from '../src/core/math.ts';
import { fitGoalModel, expectedGoals, scoreMatrix, matrix1x2, serializeGoalModel, deserializeGoalModel } from '../src/core/models/goalModel.ts';
import { fitElo, eloWinProb } from '../src/core/models/elo.ts';
import { blend1x2, applyTemperature, calibrateEnsemble, tiltMatrix, DEFAULT_ENSEMBLE } from '../src/core/models/calibration.ts';
import { legPredicate, outcomeProbs, quoteMarkets, fairPrice } from '../src/core/markets.ts';
import { MatchPredictor, marketProb } from '../src/core/predictor.ts';
import { buildLegs, priceFor, makeLeg, withPrice } from '../src/core/parlay/legs.ts';
import { evaluateParlay, settleParlay } from '../src/core/parlay/joint.ts';
import { generateParlays, DEFAULT_STYLES } from '../src/core/parlay/optimizer.ts';
import { recommend } from '../src/core/parlay/recommender.ts';
import { kellyFraction, buildPlan, stakeFraction, DEFAULT_PLAN } from '../src/core/parlay/staking.ts';
import { parseCsv } from '../src/providers/csv.ts';
import { parseFootballDataCsv } from '../src/providers/footballDataCoUk.ts';
import { normalizeTeamName, TeamNameResolver, diceSimilarity } from '../src/providers/teamNames.ts';
import { syntheticLeague, TRUE_ATTACK, TRUE_DEFENSE } from './helpers.ts';
import type { MatchPrediction, Prob1x2, Selection, UpcomingMatch } from '../src/core/types.ts';

test('math: 泊松分布归一化、赔率去水、日期', () => {
  let s = 0;
  for (let k = 0; k < 30; k++) s += poissonPmf(k, 1.7);
  assert.ok(Math.abs(s - 1) < 1e-9);
  const { p, overround } = impliedFromOdds([2.0, 3.5, 4.0]);
  assert.ok(Math.abs(p[0] + p[1] + p[2] - 1) < 1e-12);
  assert.ok(overround > 1.03);
  assert.equal(daysBetween('2026-01-01', '2026-01-31'), 30);
  assert.equal(parseDate('2026-03-01'), Date.UTC(2026, 2, 1));
});

test('goalModel: 还原合成数据的攻防强度', () => {
  const model = fitGoalModel(syntheticLeague(40));
  const corr = (est: Record<string, number>, truth: Record<string, number>) => {
    const ks = Object.keys(truth);
    const e = ks.map((k) => est[k]), t = ks.map((k) => truth[k]);
    const me = e.reduce((a, b) => a + b, 0) / e.length, mt = t.reduce((a, b) => a + b, 0) / t.length;
    let num = 0, de = 0;
    for (let i = 0; i < ks.length; i++) { num += (e[i] - me) * (t[i] - mt); de += Math.sqrt((e[i] - me) ** 2 * (t[i] - mt) ** 2); }
    return num / de;
  };
  assert.ok(corr(model.attack, TRUE_ATTACK) > 0.9, `进攻相关性 ${corr(model.attack, TRUE_ATTACK)}`);
  assert.ok(corr(model.defense, TRUE_DEFENSE) > 0.9, `防守相关性 ${corr(model.defense, TRUE_DEFENSE)}`);
  assert.ok(model.attack.Alpha > model.attack.Echo);
  assert.ok(model.defense.Echo > model.defense.Alpha);
  assert.ok(model.converged);
  const eg = expectedGoals(model, 'Alpha', 'Echo');
  assert.ok(eg.lam > 2.2 && eg.mu < 0.8, `强打弱期望进球应悬殊，实际 ${eg.lam} - ${eg.mu}`);
  const mx = scoreMatrix(eg.lam, eg.mu, model.rho);
  assert.ok(mx.coverage > 0.99);
  const p = matrix1x2(mx);
  assert.ok(Math.abs(p.H + p.D + p.A - 1) < 1e-12 && p.H > 0.8);
  const round = deserializeGoalModel(serializeGoalModel(model));
  assert.deepEqual(round.attack, model.attack);
});

test('goalModel: 空数据不崩溃', () => {
  const m = fitGoalModel([]);
  assert.equal(m.teams.length, 0);
  const eg = expectedGoals(m, 'X', 'Y');
  assert.equal(eg.known.home, false);
});

test('elo: 全胜球队评分最高，按时间顺序处理', () => {
  const matches = syntheticLeague(10).map((m, i) => (i % 3 === 0 ? { ...m, homeGoals: 9, awayGoals: 0 } : m));
  const elo = fitElo(matches);
  assert.equal(typeof elo.ratings.Alpha, 'number');
  const w = eloWinProb(elo, 'Alpha', 'Echo');
  assert.ok(w > 0 && w < 1);
  const strong = fitElo([{ id: '1', league: 'L', date: '2026-01-01', home: 'S', away: 'W', homeGoals: 5, awayGoals: 0 }]);
  assert.ok(strong.ratings.S > strong.ratings.W);
});

test('calibration: 权重 1 即市场；温度 1 恒等；能学出"市场更准"', () => {
  const poisson: Prob1x2 = { H: 0.5, D: 0.3, A: 0.2 };
  const market: Prob1x2 = { H: 0.7, D: 0.2, A: 0.1 };
  const full = blend1x2(poisson, undefined, market, { eloWeight: 0, marketWeight: 1, temperature: 1 });
  assert.ok(Math.abs(full.H - market.H) < 1e-9 && Math.abs(full.D - market.D) < 1e-9 && Math.abs(full.A - market.A) < 1e-9);
  const id = blend1x2(poisson, undefined, undefined, { eloWeight: 0, marketWeight: 0, temperature: 1 });
  assert.ok(Math.abs(id.H - poisson.H) < 1e-12);
  const sharp = applyTemperature({ H: 0.6, D: 0.25, A: 0.15 }, 0.5);
  assert.ok(sharp.H > 0.6);
  const samples = Array.from({ length: 200 }, (_, i) => {
    const r = i % 10;
    const outcome = (r < 7 ? 'H' : r < 9 ? 'D' : 'A') as 'H' | 'D' | 'A';
    return { poisson, market, outcome };
  });
  const cal = calibrateEnsemble(samples);
  assert.ok(cal.params.marketWeight > 0.5, `市场应占主导，实际 ${cal.params.marketWeight}`);
  assert.ok(cal.logLoss <= cal.baselinePoisson);
  const tilted = tiltMatrix(scoreMatrix(1.5, 1.2, 0), { H: 0.6, D: 0.25, A: 0.15 });
  const t = matrix1x2(tilted);
  assert.ok(Math.abs(t.H - 0.6) < 1e-9 && Math.abs(t.D - 0.25) < 1e-9);
});

test('markets: 谓词与公平赔率', () => {
  const h = legPredicate({ market: '1x2', selection: 'H' });
  assert.equal(h(2, 1), 1); assert.equal(h(1, 2), -1); assert.equal(h(1, 1), -1);
  const under = legPredicate({ market: 'ou', selection: 'under', line: 2 });
  assert.equal(under(1, 1), 0); assert.equal(under(1, 0), 1); assert.equal(under(2, 1), -1);
  const btts = legPredicate({ market: 'btts', selection: 'yes' });
  assert.equal(btts(1, 1), 1); assert.equal(btts(2, 0), -1);
  const mx = scoreMatrix(1.4, 1.1, -0.1);
  const o = outcomeProbs(mx, h);
  assert.ok(Math.abs(o.win + o.lose + o.push - 1) < 1e-12);
  assert.ok(Math.abs(fairPrice(o) - 1 / o.win) < 1e-9);
  const quotes = quoteMarkets(mx, ['1x2', 'ou', 'btts', 'double_chance']);
  assert.equal(quotes.length, 3 + 2 + 2 + 3);
  const sum = quotes.filter((q) => q.selection.market === '1x2').reduce((a, q) => a + q.win, 0);
  assert.ok(Math.abs(sum - 1) < 1e-12);
});

function fakePred(home = 'A', away = 'B', lam = 1.6, mu = 1.0): MatchPrediction {
  const matrix = scoreMatrix(lam, mu, -0.1);
  return {
    matchId: `${home}-${away}`, league: 'T', home, away, date: '2026-12-09', lam, mu, matrix, p: matrix1x2(matrix),
    components: { poisson: matrix1x2(matrix) }, confidence: 0.8, known: { home: true, away: true }, topScores: [], explanation: [],
  };
}

test('legs: 赔率映射、EV、市场融合', () => {
  const odds = { '1x2': { H: 2.0, D: 3.5, A: 4.0 }, ou: [{ line: 2.5, over: 1.9, under: 1.95 }], btts: { yes: 1.8, no: 2.1 }, ah: [{ line: -1, home: 3.0, away: 1.4 }] };
  assert.equal(priceFor(odds, { market: '1x2', selection: 'H' }), 2.0);
  assert.equal(priceFor(odds, { market: 'double_chance', selection: 'HD' }), 1 / (1 / 2 + 1 / 3.5));
  assert.equal(priceFor(odds, { market: 'ou', selection: 'over', line: 2.5 }), 1.9);
  assert.equal(priceFor(odds, { market: 'ah', selection: 'A', line: -1 }), 1.4);
  assert.equal(priceFor(odds, { market: 'ou', selection: 'over', line: 3.5 }), null);

  const pred = fakePred();
  const leg = makeLeg(pred, { market: '1x2', selection: 'H' }, odds);
  assert.ok(leg.hasOdds && leg.ev != null);
  assert.ok(Math.abs(leg.ev - (leg.win * 1 - leg.lose)) < 1e-12);
  // 市场概率（去水后 0.4828）与模型概率不同：权重 1 应完全等于市场有效概率
  const pure = makeLeg(pred, { market: '1x2', selection: 'H' }, undefined);
  const marketPH = impliedFromOdds([2.0, 3.5, 4.0]).p[0];
  const blended = withPrice(pure, odds, 1);
  assert.ok(Math.abs(blended.prob - marketPH) < 1e-9, `权重 1 应完全等于市场有效概率，实际 ${blended.prob}`);
  const half = withPrice(pure, odds, 0.5);
  assert.ok(half.prob < pure.prob && half.prob > marketPH);

  const legs = buildLegs([pred], new Map([[pred.matchId, odds]]), { minProb: 0.4 });
  assert.ok(legs.length >= 1 && legs.length <= 3);
  assert.ok(legs.every((l) => l.prob >= 0.4));
});

test('joint: 跨场独立相乘；同场相关性；结算', () => {
  const p1 = fakePred('A', 'B', 1.8, 0.8), p2 = fakePred('C', 'D', 1.0, 1.0);
  const preds = new Map([p1, p2].map((p) => [p.matchId, p]));
  const l1 = makeLeg(p1, { market: '1x2', selection: 'H' }), l2 = makeLeg(p2, { market: 'ou', selection: 'under', line: 2.5 });
  const m = evaluateParlay([l1, l2], preds);
  assert.ok(Math.abs(m.pFullWin - l1.win * l2.win) < 1e-9);
  assert.ok(m.ev == null);
  // 同场：主胜 + 小 2.5 —— 强队主胜常伴随大比分，二者负相关
  const under = makeLeg(p1, { market: 'ou', selection: 'under', line: 2.5 });
  const same = evaluateParlay([l1, under], preds);
  assert.ok(same.pFullWin <= Math.min(l1.win, under.win) + 1e-12);
  assert.ok(same.pFullWin < l1.win * under.win, '主胜与小球负相关，联合概率应低于独立乘积');
  // 同场：平局 + 小 2.5 —— 0-0 / 1-1 同时满足，正相关
  const draw = makeLeg(p1, { market: '1x2', selection: 'D' });
  const sd = evaluateParlay([draw, under], preds);
  assert.ok(sd.pFullWin > draw.win * under.win, '平局与小球正相关，联合概率应高于独立乘积');
  // 结算
  const scores = new Map([[p1.matchId, { homeGoals: 1, awayGoals: 0 }], [p2.matchId, { homeGoals: 0, awayGoals: 0 }]]);
  const s1 = settleParlay([{ ...l1, price: 2.0 }, { ...l2, price: 1.9 }], scores);
  assert.equal(s1.multiplier, 3.8); assert.equal(s1.won, true);
  const s2 = settleParlay([{ ...l1, price: 2.0 }, { ...makeLeg(p2, { market: '1x2', selection: 'H' }), price: 3.0 }], scores);
  assert.equal(s2.multiplier, 0); assert.equal(s2.lost, true);
});

test('optimizer: 风格约束、每场最多一腿、数量限制', () => {
  const preds = [fakePred('A', 'B', 2.0, 0.7), fakePred('C', 'D', 1.9, 0.8), fakePred('E', 'F', 1.8, 0.9), fakePred('G', 'H', 1.7, 1.0), fakePred('I', 'J', 1.6, 1.0)];
  const index = new Map(preds.map((p) => [p.matchId, p]));
  const legs = buildLegs(preds, undefined, { minProb: 0.42 });
  const safe = generateParlays(legs, index, DEFAULT_STYLES[0], { limit: 3 });
  assert.ok(safe.length > 0 && safe.length <= 3);
  for (const r of safe) {
    assert.ok(r.legs.length >= 2 && r.legs.length <= 3);
    assert.equal(new Set(r.legs.map((l) => l.matchId)).size, r.legs.length);
    assert.ok(r.metrics.pSuccess >= DEFAULT_STYLES[0].minSuccess);
    assert.ok(r.legs.every((l) => l.prob >= DEFAULT_STYLES[0].minLegProb));
  }
  for (let i = 1; i < safe.length; i++) assert.ok(safe[i - 1].score >= safe[i].score);
  const aggressive = generateParlays(legs, index, DEFAULT_STYLES[2], { limit: 3 });
  for (const r of aggressive) assert.ok(r.metrics.ev == null || r.metrics.ev > 0);
});

test('staking: 凯利与上限', () => {
  const k = kellyFraction({ pFullWin: 0.4, pSuccess: 0.4, pLose: 0.6, ev: 0.2, combinedOdds: 3 });
  assert.ok(Math.abs((k ?? 0) - (0.4 * 3 - 1) / 2) < 1e-12);
  const neg = kellyFraction({ pFullWin: 0.2, pSuccess: 0.2, pLose: 0.8, ev: -0.4, combinedOdds: 3 });
  assert.ok(neg != null && neg < 0);
  assert.equal(kellyFraction({ pFullWin: 0.4, pSuccess: 0.4, pLose: 0.6, ev: null, combinedOdds: null }), null);
  const plan = buildPlan(1000);
  // 负期望：不给凯利注码，只给"娱乐小额"
  assert.equal(stakeFraction({ pFullWin: 0.2, pSuccess: 0.2, pLose: 0.8, ev: -0.4, combinedOdds: 3 }, plan), DEFAULT_PLAN.entertainmentStake);
  const big = stakeFraction({ pFullWin: 0.6, pSuccess: 0.6, pLose: 0.4, ev: 0.8, combinedOdds: 3 }, plan);
  assert.equal(big, plan.maxStakePerParlay);
});

test('predictor: 拟合 → 预测 → 序列化往返 → 推荐', () => {
  const history = syntheticLeague(15);
  const predictor = new MatchPredictor();
  const report = predictor.fit(history);
  assert.equal(report.leagues.length, 1);
  const matches: UpcomingMatch[] = [
    { id: 'u1', league: 'T1', date: '2026-06-01', home: 'Alpha', away: 'Echo', odds: { '1x2': { H: 1.3, D: 5.5, A: 9 } } },
    { id: 'u2', league: 'T1', date: '2026-06-01', home: 'Charlie', away: 'Delta' },
    { id: 'u3', league: 'T1', date: '2026-06-01', home: 'Newcomer', away: 'Bravo' },
  ];
  const preds = predictor.predictAll(matches);
  assert.ok(preds[0].p.H > 0.65);
  assert.ok(preds[0].components.market != null);
  assert.ok(Math.abs(preds[0].components.market!.H - marketProb(matches[0].odds)!.H) < 1e-12);
  assert.equal(preds[2].known.home, false);
  assert.ok(preds[2].confidence < preds[0].confidence);
  for (const p of preds) assert.ok(Math.abs(p.p.H + p.p.D + p.p.A - 1) < 1e-12);
  const restored = MatchPredictor.fromJSON(predictor.toJSON());
  const again = restored.predict(matches[0]);
  assert.ok(Math.abs(again.p.H - preds[0].p.H) < 1e-9);
  const rec = recommend(predictor, matches, { bankroll: 500 });
  assert.ok(rec.predictions.length === 3);
  assert.ok(rec.disclaimer.length > 0);
  assert.ok(rec.plan.dailyExposureUsed <= rec.plan.maxDailyExposure + 1e-12);
  for (const list of Object.values(rec.parlays)) for (const r of list) assert.ok(r.stakeFraction >= 0 && r.explanation.length > 0);
});

test('csv: BOM、引号、 football-data.co.uk 列映射', () => {
  const text = '﻿Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,HST,AST,B365H,B365D,B365A,PSH,PSD,PSA,P>2.5,P<2.5,AHh,PAHH,PAHA\n' +
    'E0,15/08/2025,"Arsenal""s",Chelsea,2,1,7,3,1.5,4.2,6.0,1.48,4.3,6.2,1.9,1.95,-1.5,1.9,2.0\n' +
    'E0,20/08/2025,Man City,Everton,,,,,1.3,6,9.5,1.29,6.5,9.5,1.7,2.2,-1.5,1.8,2.1\n';
  const { results, upcoming } = parseFootballDataCsv(text);
  assert.equal(results.length, 1);
  assert.equal(results[0].home, 'Arsenal"s');
  assert.equal(results[0].date, '2025-08-15');
  assert.equal(results[0].odds?.['1x2']?.H, 1.48);
  assert.equal(results[0].odds?.ou?.[0].line, 2.5);
  assert.equal(results[0].odds?.ah?.[0].line, -1.5);
  assert.equal(upcoming.length, 1);
  assert.equal(upcoming[0].odds?.['1x2']?.A, 9.5);
  const parsed = parseCsv('a,b\n"x,y",2\n');
  assert.equal(parsed.rows[0].a, 'x,y');
});

test('teamNames: 归一化与解析', () => {
  assert.equal(normalizeTeamName('Man City'), 'manchester city');
  assert.equal(normalizeTeamName('Manchester City FC'), 'manchester city');
  assert.equal(normalizeTeamName('FC Bayern München'), 'bayern munchen');
  assert.equal(normalizeTeamName('Atlético Madrid'), 'atletico madrid');
  assert.equal(normalizeTeamName('Paris Saint-Germain'), 'paris saint germain');
  assert.ok(diceSimilarity('manchester city', 'manchester city') === 1);
  const resolver = new TeamNameResolver(['Man City', 'Wolves', "Nott'm Forest"]);
  assert.equal(resolver.resolve('Manchester City').canonical, 'Man City');
  assert.equal(resolver.resolve('Wolverhampton Wanderers').canonical, 'Wolves');
  assert.equal(resolver.resolve('Nottingham Forest').canonical, "Nott'm Forest");
});
