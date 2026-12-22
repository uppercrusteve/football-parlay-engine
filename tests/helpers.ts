/** 测试用合成联赛：已知真实攻防强度 */
import type { MatchResult } from '../src/core/types.ts';

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function poissonDraw(l: number, r: () => number): number {
  const L = Math.exp(-l);
  let k = 0, p = 1;
  do { k++; p *= r(); } while (p > L);
  return k - 1;
}

export const TRUE_ATTACK: Record<string, number> = { Alpha: 1.6, Bravo: 1.2, Charlie: 1.0, Delta: 0.85, Echo: 0.65 };
export const TRUE_DEFENSE: Record<string, number> = { Alpha: 0.7, Bravo: 0.9, Charlie: 1.0, Delta: 1.15, Echo: 1.35 };

export function syntheticLeague(rounds = 20, seed = 42): MatchResult[] {
  const r = rng(seed);
  const teams = Object.keys(TRUE_ATTACK);
  const out: MatchResult[] = [];
  let day = 1;
  for (let i = 0; i < rounds; i++) {
    for (const h of teams) for (const a of teams) {
      if (h === a) continue;
      const date = new Date(Date.UTC(2026, 0, 1) + day * 86_400_000).toISOString().slice(0, 10);
      out.push({
        id: `${i}-${h}-${a}`, league: 'T1', date, home: h, away: a,
        homeGoals: poissonDraw(1.5 * 1.15 * TRUE_ATTACK[h] * TRUE_DEFENSE[a], r),
        awayGoals: poissonDraw(1.2 * TRUE_ATTACK[a] * TRUE_DEFENSE[h], r),
      });
    }
    day += 3;
  }
  return out;
}
