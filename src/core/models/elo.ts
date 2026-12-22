/**
 * Elo 评分（自研实现，无需依赖 ClubElo 等外部服务）。
 * 作为独立于 Poisson 进球模型的第二路概率估计，供集成学习使用。
 */
import type { MatchResult, Prob1x2 } from '../types.ts';

export interface EloOptions {
  /** K 因子，默认 20 */
  k?: number;
  /** 主场优势（Elo 分），默认 60 */
  homeAdvantage?: number;
  /** 初始评分，默认 1500 */
  initial?: number;
}

export interface EloModel {
  league: string;
  ratings: Record<string, number>;
  games: Record<string, number>;
  k: number;
  homeAdvantage: number;
  referenceDate: string;
}

/** 按时间顺序回放比赛，得到最新 Elo */
export function fitElo(matches: MatchResult[], opts: EloOptions = {}): EloModel {
  const k = opts.k ?? 20;
  const homeAdv = opts.homeAdvantage ?? 60;
  const initial = opts.initial ?? 1500;
  const model: EloModel = {
    league: matches[0]?.league ?? '', ratings: {}, games: {}, k, homeAdvantage: homeAdv,
    referenceDate: matches[0]?.date ?? '1970-01-01',
  };
  const sorted = [...matches].sort((a, b) => a.date.localeCompare(b.date));
  for (const m of sorted) {
    if (!(m.home in model.ratings)) model.ratings[m.home] = initial;
    if (!(m.away in model.ratings)) model.ratings[m.away] = initial;
    const diff = model.ratings[m.home] + homeAdv - model.ratings[m.away];
    const we = 1 / (1 + Math.pow(10, -diff / 400));
    const w = m.homeGoals > m.awayGoals ? 1 : m.homeGoals === m.awayGoals ? 0.5 : 0;
    const gd = Math.abs(m.homeGoals - m.awayGoals);
    const mult = gd <= 1 ? 1 : gd === 2 ? 1.5 : (11 + gd) / 8;
    const delta = k * mult * (w - we);
    model.ratings[m.home] += delta;
    model.ratings[m.away] -= delta;
    model.games[m.home] = (model.games[m.home] ?? 0) + 1;
    model.games[m.away] = (model.games[m.away] ?? 0) + 1;
    model.referenceDate = m.date;
  }
  return model;
}

/** 在"不是平局"的条件下，主队获胜的概率（Elo 直接给出的是含平局的非负分期望，这里做近似拆分） */
export function eloWinProb(model: EloModel, home: string, away: string): number {
  const diff = (model.ratings[home] ?? 1500) + model.homeAdvantage - (model.ratings[away] ?? 1500);
  return 1 / (1 + Math.pow(10, -diff / 400));
}

/** 用 Elo 的胜负倾向 + 外部给定的平局概率，拼成 1X2 */
export function eloProbabilities(model: EloModel, home: string, away: string, pDraw: number): Prob1x2 {
  const pw = eloWinProb(model, home, away);
  const rest = Math.max(0, 1 - pDraw);
  return { H: rest * pw, D: pDraw, A: rest * (1 - pw) };
}

export function serializeElo(model: EloModel): string {
  return JSON.stringify(model);
}

export function deserializeElo(json: string): EloModel {
  return JSON.parse(json) as EloModel;
}
