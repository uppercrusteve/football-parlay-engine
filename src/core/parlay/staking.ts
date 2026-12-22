/**
 * 资金管理：分数凯利 + 单串上限 + 每日总敞口上限。
 */
import type { BankrollPlan, ParlayMetrics, ScoredParlay } from '../types.ts';
import { clamp } from '../math.ts';

export interface PlanOptions {
  fractionKelly?: number;
  maxStakePerParlay?: number;
  maxDailyExposure?: number;
  /** 无赔率时的固定注码（占本金比例） */
  fixedStakeWithoutOdds?: number;
  /** 负期望（但未被过滤掉）时的"娱乐小额"注码（占本金比例）。默认 0.005 */
  entertainmentStake?: number;
}

export const DEFAULT_PLAN: Required<PlanOptions> = {
  fractionKelly: 0.25,
  maxStakePerParlay: 0.02,
  maxDailyExposure: 0.05,
  fixedStakeWithoutOdds: 0.005,
  entertainmentStake: 0.005,
};

export function kellyFraction(m: ParlayMetrics): number | null {
  if (m.combinedOdds == null || m.pFullWin <= 0 || m.combinedOdds <= 1) return null;
  const o = m.combinedOdds;
  return (m.pFullWin * o - 1) / (o - 1);
}

export function buildPlan(bankroll: number, currency = 'CNY', opts: PlanOptions = {}): BankrollPlan {
  const o = { ...DEFAULT_PLAN, ...opts };
  return {
    bankroll, currency, fractionKelly: o.fractionKelly,
    maxStakePerParlay: o.maxStakePerParlay, maxDailyExposure: o.maxDailyExposure, dailyExposureUsed: 0,
  };
}

/** 返回占本金的比例；正期望用分数凯利，负期望给娱乐小额，无赔率给固定小额 */
export function stakeFraction(m: ParlayMetrics, plan: BankrollPlan, opts: PlanOptions = {}): number {
  const o = { ...DEFAULT_PLAN, ...opts };
  if (m.ev == null || m.combinedOdds == null) return o.fixedStakeWithoutOdds;
  const k = kellyFraction(m);
  if (k == null || k <= 0) return o.entertainmentStake;
  return clamp(o.fractionKelly * k, 0, plan.maxStakePerParlay);
}

export function allocateDaily(report: { parlays: Record<string, ScoredParlay[]>; plan: BankrollPlan }): BankrollPlan {
  const plan = { ...report.plan, dailyExposureUsed: 0 };
  const styles = Object.keys(report.parlays).sort();
  for (const s of styles) {
    for (const p of report.parlays[s]) {
      if (plan.dailyExposureUsed >= plan.maxDailyExposure) { p.stakeFraction = 0; continue; }
      const room = plan.maxDailyExposure - plan.dailyExposureUsed;
      if (p.stakeFraction > room) p.stakeFraction = room;
      plan.dailyExposureUsed += p.stakeFraction;
    }
  }
  return plan;
}
