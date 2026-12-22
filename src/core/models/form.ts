/**
 * 近期状态：用"射正次数"作为 xG 的免费代理（football-data.co.uk 提供 HST/AST）。
 * 输出对期望进球的乘法修正，带收缩，避免小样本过度反应。
 */
import type { MatchResult } from '../types.ts';
import { clamp, daysBetween } from '../math.ts';

export interface FormOptions {
  /** 半衰期（天），默认 120 —— 比主帅模型更看重近期 */
  halfLifeDays?: number;
  /** 修正强度 0..1，默认 0.25 */
  weight?: number;
  /** 修正倍数上下限 */
  minMult?: number;
  maxMult?: number;
}

export interface FormMultipliers {
  attack: number;
  defense: number;
  /** 参与估计的加权比赛数，用于判断可信度 */
  weight: number;
}

const DEFAULTS: Required<FormOptions> = { halfLifeDays: 120, weight: 0.25, minMult: 0.8, maxMult: 1.25 };

export function formMultipliers(
  history: MatchResult[], team: string, referenceDate: string, opts: FormOptions = {},
): FormMultipliers {
  const o = { ...DEFAULTS, ...opts };
  const league = history.find((h) => h.home === team || h.away === team)?.league;
  const sameLeague = league ? history.filter((h) => h.league === league) : history;

  // 联赛加权场均射正（每队每场）
  let wTotal = 0, sotTotal = 0;
  for (const m of sameLeague) {
    if (m.homeShotsOnTarget == null || m.awayShotsOnTarget == null) continue;
    const w = Math.pow(0.5, Math.max(0, daysBetween(m.date, referenceDate)) / o.halfLifeDays);
    wTotal += w;
    sotTotal += w * (m.homeShotsOnTarget + m.awayShotsOnTarget);
  }
  if (wTotal === 0) return { attack: 1, defense: 1, weight: 0 };
  const leagueAvg = sotTotal / (2 * wTotal);

  let wTeam = 0, sotFor = 0, sotAgainst = 0;
  for (const m of sameLeague) {
    const isHome = m.home === team, isAway = m.away === team;
    if (!isHome && !isAway) continue;
    if (m.homeShotsOnTarget == null || m.awayShotsOnTarget == null) continue;
    const w = Math.pow(0.5, Math.max(0, daysBetween(m.date, referenceDate)) / o.halfLifeDays);
    wTeam += w;
    sotFor += w * (isHome ? m.homeShotsOnTarget : m.awayShotsOnTarget);
    sotAgainst += w * (isHome ? m.awayShotsOnTarget : m.homeShotsOnTarget);
  }
  if (wTeam === 0) return { attack: 1, defense: 1, weight: 0 };

  const shrink = wTeam / (wTeam + 2);
  const attack = clamp(1 + o.weight * shrink * (sotFor / wTeam / leagueAvg - 1), o.minMult, o.maxMult);
  const defense = clamp(1 + o.weight * shrink * (sotAgainst / wTeam / leagueAvg - 1), o.minMult, o.maxMult);
  return { attack, defense, weight: wTeam };
}
