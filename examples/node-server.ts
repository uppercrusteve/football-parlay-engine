/**
 * 极简 HTTP 服务（Node，零依赖）：给 Flutter / 原生 App 调用。
 *
 *   node examples/node-server.ts [port]
 *   GET /health
 *   GET /dates
 *   GET /recommend?date=2026-12-09&bankroll=1000
 *   GET /odds?value=2.5[&format=decimal|fractional|american|hongkong|malay|indonesian]   赔率 → 概率 / 各格式
 *   GET /implied?odds=2,3.5,4[&method=shin|proportional|power|logarithmic]              去水 → 真实概率
 *   GET /ev?prob=0.55&odds=2                                                           期望收益 / 凯利
 */
import { createServer } from 'node:http';
import { FootballDataService } from '../src/providers/aggregate.ts';
import { recommend } from '../src/core/parlay/recommender.ts';
import { describeOdds, parseOdds, removeVig, expectedValue, kellyStake, breakEvenProbability, parlayOdds, parlayProbability, type OddsFormat, type VigMethod } from '../src/core/odds.ts';

const port = Number(process.argv[2] ?? 8787);
const service = new FootballDataService({
  apiFootballKey: process.env.API_FOOTBALL_KEY,
  footballDataOrgKey: process.env.FOOTBALL_DATA_ORG_KEY,
  oddsApiKey: process.env.ODDS_API_KEY,
});
const json = (res: import('node:http').ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (url.pathname === '/recommend') {
      const date = url.searchParams.get('date');
      if (!date) return json(res, 400, { error: 'date required (YYYY-MM-DD)' });
      const predictor = await service.getPredictor();
      const { matches, source } = await service.upcoming(date);
      const withOdds = await service.attachOdds(matches, 15);
      const report = recommend(predictor, withOdds, { bankroll: Number(url.searchParams.get('bankroll') ?? 1000) });
      return json(res, 200, { source, ...report });
    }
    if (url.pathname === '/dates') return json(res, 200, await service.fixtureDates());
    // ---- 赔率 ⇄ 概率换算（纯计算，不联网）----
    if (url.pathname === '/odds') {
      const value = url.searchParams.get('value');
      if (!value) return json(res, 400, { error: 'value required' });
      const format = url.searchParams.get('format') as OddsFormat | null;
      const parsed = parseOdds(value, format ?? undefined);
      return json(res, 200, { input: value, ...describeOdds(parsed.format, value) });
    }
    if (url.pathname === '/implied') {
      const odds = (url.searchParams.get('odds') ?? '').split(',').map((x) => Number(x)).filter((x) => Number.isFinite(x));
      if (odds.length < 2) return json(res, 400, { error: 'odds required: at least 2 comma-separated decimal odds' });
      return json(res, 200, { odds, rawImplied: odds.map((o) => 1 / o), ...removeVig(odds, (url.searchParams.get('method') ?? 'shin') as VigMethod) });
    }
    if (url.pathname === '/ev') {
      const prob = Number(url.searchParams.get('prob')), odds = Number(url.searchParams.get('odds'));
      if (!(prob >= 0 && prob <= 1) || !(odds > 1)) return json(res, 400, { error: 'prob in [0,1] and odds > 1 required' });
      const ev = expectedValue(prob, odds), k = kellyStake(prob, odds);
      return json(res, 200, { prob, odds, breakEven: breakEvenProbability(odds), ev, kelly: k, shouldBet: k > 0 });
    }
    if (url.pathname === '/parlay') {
      const odds = (url.searchParams.get('odds') ?? '').split(',').map(Number).filter(Number.isFinite);
      const probs = (url.searchParams.get('probs') ?? '').split(',').map(Number).filter(Number.isFinite);
      if (odds.length < 2) return json(res, 400, { error: 'odds required' });
      const combined = parlayOdds(odds);
      const p = probs.length === odds.length ? parlayProbability(probs) : null;
      return json(res, 200, { legs: odds.length, combinedOdds: combined, probability: p, ev: p == null ? null : p * combined - 1 });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 500, { error: (e as Error).message });
  }
}).listen(port, () => console.log(`parlay engine listening on http://localhost:${port}`));
