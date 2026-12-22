/**
 * 回测：用真实数据检验模型与组串策略（样本外、按时间前推）。
 *
 *   node scripts/backtest.ts [数据目录]
 *
 * 数据目录需包含 {season}/{league}.csv（football-data.co.uk 原始文件），默认读取 ../.research/fdcouk。
 * 训练：上一赛季全部；测试：本赛季已赛比赛，逐比赛日前推（只用比赛日之前的数据重新拟合）。
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import type { LegCandidate, MatchResult, OddsSet, Prob1x2, UpcomingMatch } from '../src/core/types.ts';
import { parseFootballDataCsv } from '../src/providers/footballDataCoUk.ts';
import { MatchPredictor, marketProb } from '../src/core/predictor.ts';
import { brierScore, logLoss } from '../src/core/math.ts';
import { buildLegs } from '../src/core/parlay/legs.ts';
import { generateParlays, DEFAULT_STYLES } from '../src/core/parlay/optimizer.ts';
import { evaluateParlay, settleParlay, type PredictionIndex } from '../src/core/parlay/joint.ts';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = process.argv[2] ?? join(here, '..', 'data');
const LEAGUES = ['E0', 'E1', 'SP1', 'D1', 'I1', 'F1'];

interface EvalRow {
  id: string; league: string; date: string;
  p: Prob1x2; poisson: Prob1x2; market: Prob1x2 | null; outcome: 'H' | 'D' | 'A';
  homeGoals: number; awayGoals: number;
}

async function loadSeason(season: string): Promise<MatchResult[]> {
  const out: MatchResult[] = [];
  for (const league of LEAGUES) {
    const file = join(dataDir, season, `${league}.csv`);
    try {
      const text = await readFile(file, 'utf8');
      out.push(...parseFootballDataCsv(text).results);
    } catch {
      console.warn(`  ! 缺少 ${file}`);
    }
  }
  return out;
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

function ll(rows: EvalRow[], pick: (r: EvalRow) => Prob1x2): number {
  return rows.reduce((a, r) => a + logLoss(pick(r)[r.outcome], true), 0) / rows.length;
}
function bs(rows: EvalRow[], pick: (r: EvalRow) => Prob1x2): number {
  return rows.reduce((a, r) => {
    const p = pick(r);
    return a + (brierScore(p.H, r.outcome === 'H') + brierScore(p.D, r.outcome === 'D') + brierScore(p.A, r.outcome === 'A')) / 3;
  }, 0) / rows.length;
}
function acc(rows: EvalRow[], pick: (r: EvalRow) => Prob1x2): number {
  return rows.filter((r) => { const p = pick(r); return p[r.outcome] >= p.H && p[r.outcome] >= p.D && p[r.outcome] >= p.A; }).length / rows.length;
}

async function main(): Promise<void> {
  const seasons = (await readdir(dataDir).catch(() => [] as string[])).filter((s) => /^\d{4}$/.test(s)).sort();
  if (seasons.length < 2) { console.error(`数据目录 ${dataDir} 需要至少两个赛季文件夹（如 2526、2627）`); process.exit(1); }
  const [trainSeason, testSeason] = [seasons[seasons.length - 2], seasons[seasons.length - 1]];
  const train = await loadSeason(trainSeason);
  const testAll = await loadSeason(testSeason);
  console.log(`\n=== 数据 ===\n训练：${trainSeason} 赛季 ${train.length} 场（${LEAGUES.join('/')}）\n测试：${testSeason} 赛季已赛 ${testAll.length} 场`);

  // 1) 在训练集上校准一次集成权重
  const base = new MatchPredictor();
  const report = base.fit(train);
  const cal = report.calibration;
  console.log(`\n=== 自动校准（基于 ${trainSeason} 后 30% 样本）===`);
  if (cal) {
    console.log(`权重：Elo ${cal.params.eloWeight.toFixed(2)} / 市场 ${cal.params.marketWeight.toFixed(2)} / 温度 ${cal.params.temperature}`);
    console.log(`对数损失：集成 ${cal.logLoss.toFixed(4)} | 仅 Poisson ${cal.baselinePoisson.toFixed(4)} | 仅市场 ${cal.baselineMarket?.toFixed(4) ?? 'n/a'}`);
  } else console.log('样本不足，使用默认权重');

  // 2) 逐比赛日前推
  const byDate = new Map<string, MatchResult[]>();
  for (const m of testAll) { const a = byDate.get(m.date); if (a) a.push(m); else byDate.set(m.date, [m]); }
  const dates = [...byDate.keys()].sort();
  const rows: EvalRow[] = [];
  const scores = new Map<string, { homeGoals: number; awayGoals: number }>();
  const legsByDate = new Map<string, LegCandidate[]>();
  const predsByDate = new Map<string, PredictionIndex>();
  const predictor = new MatchPredictor({ ...base.cfg, autoCalibrate: false });
  predictor.params = base.params;

  for (const date of dates) {
    const before = testAll.filter((m) => m.date < date);
    predictor.fit([...train, ...before]);
    const matches: UpcomingMatch[] = byDate.get(date)!.map((m) => ({
      id: m.id, league: m.league, date: m.date, home: m.home, away: m.away, odds: m.odds,
    }));
    const preds = predictor.predictAll(matches);
    const index = new Map(preds.map((p) => [p.matchId, p]));
    predsByDate.set(date, index);
    const oddsMap = new Map<string, OddsSet>();
    for (const m of matches) if (m.odds) oddsMap.set(m.id, m.odds);
    legsByDate.set(date, buildLegs(preds, oddsMap, { minProb: 0.42 }));
    for (const p of preds) {
      const m = byDate.get(date)!.find((x) => x.id === p.matchId)!;
      scores.set(p.matchId, { homeGoals: m.homeGoals, awayGoals: m.awayGoals });
      rows.push({
        id: p.matchId, league: p.league, date, p: p.p, poisson: p.components.poisson, market: p.components.market ?? null,
        outcome: m.homeGoals > m.awayGoals ? 'H' : m.homeGoals === m.awayGoals ? 'D' : 'A', homeGoals: m.homeGoals, awayGoals: m.awayGoals,
      });
    }
  }

  console.log(`\n=== 1X2 概率质量（样本外，${rows.length} 场）===`);
  const fmt = (v: number) => v.toFixed(4);
  console.log('模型            LogLoss↓  Brier↓   Accuracy↑');
  console.log(`集成(最终)       ${fmt(ll(rows, (r) => r.p))}    ${fmt(bs(rows, (r) => r.p))}   ${pct(acc(rows, (r) => r.p))}`);
  console.log(`Poisson 单模型   ${fmt(ll(rows, (r) => r.poisson))}    ${fmt(bs(rows, (r) => r.poisson))}   ${pct(acc(rows, (r) => r.poisson))}`);
  if (rows.some((r) => r.market)) console.log(`市场隐含(基准)   ${fmt(ll(rows, (r) => r.market!))}    ${fmt(bs(rows, (r) => r.market!))}   ${pct(acc(rows, (r) => r.market!))}`);

  console.log('\n=== 校准表（最终概率 → 实际命中率）===');
  const bins = [0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1.01];
  console.log('概率区间     场次   平均预测   实际命中');
  for (let i = 0; i < bins.length - 1; i++) {
    const sel = rows.flatMap((r) => (['H', 'D', 'A'] as const).map((o) => ({ o, p: r.p[o], hit: r.outcome === o })))
      .filter((x) => x.p >= bins[i] && x.p < bins[i + 1]);
    if (sel.length === 0) continue;
    console.log(`${(bins[i] * 100).toFixed(0).padStart(3)}%–${((bins[i + 1]) * 100).toFixed(0).padStart(3)}%   ${String(sel.length).padStart(5)}   ${pct(sel.reduce((a, x) => a + x.p, 0) / sel.length).padStart(8)}   ${pct(sel.filter((x) => x.hit).length / sel.length).padStart(8)}`);
  }

  console.log('\n=== 价值单腿（模型 EV > 3%，对比 CSV 中的 Pinnacle/B365 赔率，平注 1 单位）===');
  const allLegs = [...legsByDate.values()].flat();
  const groups: Record<string, LegCandidate[]> = {};
  for (const l of allLegs.filter((l) => l.ev != null && l.ev > 0.03)) (groups[l.label] ??= []).push(l);
  console.log('盘口          腿数   命中率    ROI');
  for (const [label, legs] of Object.entries(groups).sort((a, b) => b[1].length - a[1].length)) {
    let ret = 0, hits = 0;
    for (const l of legs) {
      const s = settleParlay([l], scores);
      if (s.multiplier == null) continue;
      ret += s.multiplier - 1; if (s.won) hits++;
    }
    console.log(`${label.padEnd(12)} ${String(legs.length).padStart(4)}   ${pct(hits / legs.length).padStart(7)}   ${(ret / legs.length >= 0 ? '+' : '') + ((ret / legs.length) * 100).toFixed(1)}%`);
  }

  console.log('\n=== 串关模拟（每个比赛日、每种风格取排序第 1 串，平注 1 单位）===');
  console.log('风格      串数   预测命中   实际命中   ROI ± 1.96·SE     前半段ROI   后半段ROI');
  const half = Math.floor(dates.length / 2);
  for (const style of DEFAULT_STYLES) {
    const recs: { date: string; predicted: number; ret: number; hit: boolean }[] = [];
    for (const date of dates) {
      const list = generateParlays(legsByDate.get(date)!, predsByDate.get(date)!, style, { limit: 1 });
      if (list.length === 0) continue;
      const s = settleParlay(list[0].legs, scores);
      if (s.multiplier == null) continue;
      recs.push({ date, predicted: list[0].metrics.pSuccess, ret: s.multiplier - 1, hit: !s.lost });
    }
    if (recs.length === 0) { console.log(`${style.label.padEnd(8)}   0`); continue; }
    const n = recs.length;
    const predHit = recs.reduce((a, r) => a + r.predicted, 0) / n;
    const hit = recs.filter((r) => r.hit).length / n;
    const roi = recs.reduce((a, r) => a + r.ret, 0) / n;
    const se = Math.sqrt(recs.reduce((a, r) => a + (r.ret - roi) ** 2, 0) / Math.max(1, n - 1) / n);
    const seg = (f: (d: string) => boolean) => { const s = recs.filter((r) => f(r.date)); return s.length ? `${(s.reduce((a, r) => a + r.ret, 0) / s.length * 100).toFixed(1)}% (${s.length})` : '-'; };
    console.log(`${style.label.padEnd(8)} ${String(n).padStart(4)}   ${pct(predHit).padStart(8)}   ${pct(hit).padStart(8)}    ${(roi >= 0 ? '+' : '') + (roi * 100).toFixed(1)}% ± ${(1.96 * se * 100).toFixed(1)}%   ${seg((d) => d < dates[half]).padStart(9)}   ${seg((d) => d >= dates[half]).padStart(9)}`);
  }
  console.log('注：风格的阈值是在同类数据上设定的，ROI 应视为乐观估计；请以"实际命中 ≈ 预测命中"作为模型可信的主要依据。');
  void evaluateParlay;
}

main().catch((e) => { console.error(e); process.exit(1); });
