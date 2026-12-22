/**
 * 组串优化器：在候选腿中枚举 2~5 串组合，按风格约束筛选并排序。
 * 带剪枝的 DFS：上界估计（各腿独立假设下的最大命中概率）低于阈值即剪掉。
 */
import type { LegCandidate, ParlayStyle, ScoredParlay } from '../types.ts';
import { evaluateParlay, type PredictionIndex } from './joint.ts';

export const DEFAULT_STYLES: ParlayStyle[] = [
  {
    key: 'safe', label: '稳健', description: '2–3 串，单腿概率 ≥ 60%，串关命中率 ≥ 40%，只用数据充分的联赛',
    minLegs: 2, maxLegs: 3, minLegProb: 0.6, minSuccess: 0.4, requireValue: false, rankBy: 'success', minConfidence: 0.6,
  },
  {
    key: 'balanced', label: '均衡', description: '2–4 串，单腿概率 ≥ 50%，串关命中率 ≥ 25%；按命中率排序，EV 作平手裁决',
    minLegs: 2, maxLegs: 4, minLegProb: 0.5, minSuccess: 0.25, requireValue: false, rankBy: 'success', minConfidence: 0.45,
  },
  {
    key: 'aggressive', label: '进取', description: '3–5 串，只选有正期望的腿，追求高赔率',
    minLegs: 3, maxLegs: 5, minLegProb: 0.42, minSuccess: 0.1, requireValue: true, rankBy: 'ev', minConfidence: 0.3,
  },
];

export interface GenerateOptions {
  /** 参与枚举的候选腿数量上限（按排序取前 K） */
  topK?: number;
  /** 每种风格最多输出几条 */
  limit?: number;
  /** 同一条腿最多出现在几个推荐串里 */
  maxLegReuse?: number;
  /** 是否允许同一场比赛的多腿（同场串关） */
  allowSameMatch?: boolean;
  /** 有赔率时，剔除期望收益低于此值的腿（默认 −12%：过重的抽水 / 不合理赔率） */
  minLegEv?: number;
  /** 剔除期望收益低于此值的串（默认 −15%） */
  minParlayEv?: number;
  /** 只保留正期望的串（需要赔率；没有赔率时该选项无效） */
  requirePositiveEv?: boolean;
}

export function generateParlays(
  legs: LegCandidate[], preds: PredictionIndex, style: ParlayStyle,
  opts: GenerateOptions = {}, stakeFraction: (m: ScoredParlay['metrics']) => number = () => 0,
): ScoredParlay[] {
  const topK = opts.topK ?? 24;
  const limit = opts.limit ?? 5;
  const maxReuse = opts.maxLegReuse ?? 3;
  const allowSame = opts.allowSameMatch ?? false;
  const minLegEv = opts.minLegEv ?? -0.12;
  const minParlayEv = opts.minParlayEv ?? -0.15;

  let pool = legs.filter((l) => l.prob >= style.minLegProb && l.confidence >= style.minConfidence && (l.ev == null || l.ev >= minLegEv));
  let requireValue = style.requireValue;
  if (requireValue && !pool.some((l) => l.ev != null && l.ev > 0)) {
    // 没有赔率数据时退化为按概率排序
    requireValue = false;
    pool = legs.filter((l) => l.prob >= style.minLegProb && l.confidence >= style.minConfidence);
  }
  if (requireValue) pool = pool.filter((l) => l.ev != null && l.ev > 0);
  // 有赔率数据时，无赔率的腿无法定价 / 定注码，不参与推荐；完全没有赔率源时保留纯模型模式
  if (pool.some((l) => l.hasOdds)) pool = pool.filter((l) => l.hasOdds);
  const positiveOnly = (opts.requirePositiveEv ?? false) && pool.some((l) => l.ev != null);

  pool.sort((a, b) => {
    if (style.rankBy === 'ev' && a.ev != null && b.ev != null) return b.ev - a.ev;
    return b.prob - a.prob;
  });
  const cands = pool.slice(0, topK);
  if (cands.length < style.minLegs) return [];

  const n = cands.length;
  // 每个位置之后（含）可用的最大"不输"概率，用于上界剪枝
  const notLose = cands.map((l) => 1 - l.lose);
  const suffixBest: number[] = new Array(n + 1).fill(1);
  for (let i = n - 1; i >= 0; i--) suffixBest[i] = Math.max(suffixBest[i + 1], notLose[i]);

  const results: ScoredParlay[] = [];
  const current: LegCandidate[] = [];
  const perMatch = new Map<string, number>();
  let currentNotLose = 1;

  const flush = () => {
    if (current.length < style.minLegs) return;
    const metrics = evaluateParlay(current, preds);
    if (metrics.pSuccess < style.minSuccess) return;
    if (requireValue && (metrics.ev == null || metrics.ev <= 0)) return;
    if (metrics.ev != null && metrics.ev < minParlayEv) return;
    if (positiveOnly && (metrics.ev == null || metrics.ev <= 0)) return;
    const score = style.rankBy === 'ev' ? (metrics.ev ?? metrics.pSuccess) : metrics.pSuccess;
    results.push({
      id: current.map((l) => l.id).sort().join(' + '),
      styleKey: style.key, legs: [...current], metrics, score, stakeFraction: stakeFraction(metrics),
      explanation: [],
    });
  };

  const dfs = (start: number) => {
    if (current.length >= style.minLegs) flush();
    if (current.length === style.maxLegs) return;
    const remaining = style.maxLegs - current.length;
    for (let i = start; i < n; i++) {
      const leg = cands[i];
      if (!allowSame && perMatch.has(leg.matchId)) continue;
      const slots = Math.min(remaining, n - i);
      if (currentNotLose * notLose[i] * Math.pow(suffixBest[i + 1] ?? 1, slots - 1) < style.minSuccess) continue;
      current.push(leg); perMatch.set(leg.matchId, (perMatch.get(leg.matchId) ?? 0) + 1); currentNotLose *= notLose[i];
      dfs(i + 1);
      current.pop();
      const c = (perMatch.get(leg.matchId) ?? 1) - 1;
      if (c === 0) perMatch.delete(leg.matchId); else perMatch.set(leg.matchId, c);
      currentNotLose /= notLose[i];
    }
  };
  dfs(0);

  results.sort((a, b) => b.score - a.score || (b.metrics.ev ?? -1) - (a.metrics.ev ?? -1));

  // 去重 + 多样性（限制单腿复用）
  const seen = new Set<string>();
  const usage = new Map<string, number>();
  const out: ScoredParlay[] = [];
  for (const r of results) {
    if (seen.has(r.id)) continue;
    if (r.legs.some((l) => (usage.get(l.id) ?? 0) >= maxReuse)) continue;
    seen.add(r.id);
    for (const l of r.legs) usage.set(l.id, (usage.get(l.id) ?? 0) + 1);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}
