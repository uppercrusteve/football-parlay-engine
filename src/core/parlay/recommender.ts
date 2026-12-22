/**
 * 推荐器：预测 → 候选腿 → 三种风格组串 → 资金分配 → 报告。
 */
import type { LegCandidate, MatchPrediction, ParlayStyle, ScoredParlay, UpcomingMatch } from '../types.ts';
import type { MatchPredictor } from '../predictor.ts';
import { buildLegs, DEFAULT_LEG_OPTIONS, type LegOptions } from './legs.ts';
import { generateParlays, DEFAULT_STYLES } from './optimizer.ts';
import { buildPlan, stakeFraction, allocateDaily, DEFAULT_PLAN, type PlanOptions } from './staking.ts';

export interface RecommendOptions {
  bankroll?: number;
  currency?: string;
  styles?: ParlayStyle[];
  legOptions?: Partial<LegOptions>;
  topK?: number;
  limit?: number;
  plan?: PlanOptions;
  /** 只推荐正期望的串（默认 false：串关因抽水通常为负 EV，设为 true 可能导致无推荐） */
  onlyPositiveEv?: boolean;
}

export interface RecommendationReport {
  generatedAt: string;
  referenceDate: string;
  predictions: MatchPrediction[];
  legs: LegCandidate[];
  parlays: Record<string, ScoredParlay[]>;
  plan: ReturnType<typeof buildPlan>;
  warnings: string[];
  disclaimer: string;
}

export const DISCLAIMER = '模型概率仅为统计估计，不保证盈利；请理性投注，遵守当地法律法规，未成年人不得参与。';

export function recommend(predictor: MatchPredictor, matches: UpcomingMatch[], opts: RecommendOptions = {}): RecommendationReport {
  const warnings: string[] = [];
  const predictions = predictor.predictAll(matches);
  const legOpts = { ...DEFAULT_LEG_OPTIONS, marketWeight: predictor.params.marketWeight, ...opts.legOptions };
  const oddsByMatch = new Map(matches.filter((m) => m.odds).map((m) => [m.id, m.odds as NonNullable<typeof m.odds>]));
  let legs = buildLegs(predictions, oddsByMatch, legOpts);
  if (!legOpts.allowNoOdds) legs = legs.filter((l) => l.hasOdds);
  if (!legs.some((l) => l.hasOdds)) warnings.push('未提供赔率：无法计算期望收益(EV)，推荐将按模型概率排序，建议接入赔率数据源以启用价值投注模式。');
  if (predictions.some((p) => !p.known.home || !p.known.away)) warnings.push('存在缺少历史数据的球队（升班马 / 新球队），其估计以联赛均值为先验，置信度较低。');
  if (predictions.some((p) => p.confidence < 0.5)) warnings.push('部分比赛置信度低于 50%，建议减小注码或跳过。');

  const plan = buildPlan(opts.bankroll ?? 1000, opts.currency ?? 'CNY', opts.plan);
  const planOpts = { ...DEFAULT_PLAN, ...opts.plan };
  const styles = opts.styles ?? DEFAULT_STYLES;
  const preds = new Map(predictions.map((p) => [p.matchId, p]));
  const parlays: Record<string, ScoredParlay[]> = {};
  for (const s of styles) {
    const list = generateParlays(legs, preds, s, {
      topK: opts.topK, limit: opts.limit, requirePositiveEv: opts.onlyPositiveEv,
    }, (m) => stakeFraction(m, plan, planOpts));
    for (const p of list) p.explanation = explainParlay(p);
    parlays[s.key] = list;
    if (list.length === 0) warnings.push(`「${s.label}」风格下没有满足约束的组合，请放宽条件或增加比赛数量。`);
  }
  const finalPlan = allocateDaily({ parlays, plan });
  return {
    generatedAt: new Date().toISOString(), referenceDate: predictor.referenceDate,
    predictions, legs, parlays, plan: finalPlan, warnings, disclaimer: DISCLAIMER,
  };
}

export function explainParlay(p: ScoredParlay): string[] {
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const lines = [`${p.legs.length} 串 1 · 命中概率 ${pct(p.metrics.pSuccess)} · 全胜概率 ${pct(p.metrics.pFullWin)}`];
  if (p.metrics.combinedOdds != null) lines.push(`组合赔率 ${p.metrics.combinedOdds.toFixed(2)}${p.metrics.ev != null ? ` · 期望收益 ${p.metrics.ev >= 0 ? '+' : ''}${(p.metrics.ev * 100).toFixed(1)}%` : ''}`);
  lines.push(`建议注码：本金的 ${(p.stakeFraction * 100).toFixed(2)}%${p.metrics.ev != null && p.metrics.ev < 0 ? '（娱乐小额：期望收益为负，无统计优势）' : ''}`);
  for (const l of p.legs) lines.push(`· ${l.home} vs ${l.away}：${l.label}（模型 ${pct(l.prob)}${l.price ? `，赔率 ${l.price.toFixed(2)}` : '，无赔率'}）`);
  return lines;
}

/** 可选：接入 LLM 对推荐进行自然语言润色。LLM 只负责"解释"，不参与选腿与概率计算。 */
export type ParlayExplainer = (input: { parlay: ScoredParlay; predictions: MatchPrediction[] }) => Promise<string[]>;

export async function applyExplainer(report: RecommendationReport, explainer: ParlayExplainer): Promise<RecommendationReport> {
  const preds = report.predictions;
  for (const key of Object.keys(report.parlays)) {
    const list = report.parlays[key];
    for (let i = 0; i < list.length; i++) {
      try {
        list[i].explanation = await explainer({ parlay: list[i], predictions: preds });
      } catch {
        // LLM 失败时保留规则生成的解释
      }
    }
  }
  return report;
}
