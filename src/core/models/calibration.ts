/**
 * 集成与校准：
 *   最终概率 = 温度( (1−wE−wM)·Poisson + wE·Elo + wM·市场隐含 )
 * 权重与温度通过在历史数据上最小化对数损失自动学习（前 70% 拟合、后 30% 校准）。
 */
import type { Prob1x2, ScoreMatrix } from '../types.ts';
import { logLoss, clamp } from '../math.ts';

export interface EnsembleParams {
  eloWeight: number;
  marketWeight: number;
  temperature: number;
}

export interface CalibrationSample {
  poisson: Prob1x2;
  elo?: Prob1x2;
  market?: Prob1x2;
  outcome: 'H' | 'D' | 'A';
}

export interface CalibrationResult {
  params: EnsembleParams;
  logLoss: number;
  /** 对比基线：仅 Poisson / 仅市场 */
  baselinePoisson: number;
  baselineMarket: number | null;
  samples: number;
}

export const DEFAULT_ENSEMBLE: EnsembleParams = { eloWeight: 0.25, marketWeight: 0.35, temperature: 1.1 };

function normalize1x2(p: Prob1x2): Prob1x2 {
  const s = p.H + p.D + p.A;
  return s > 0 ? { H: p.H / s, D: p.D / s, A: p.A / s } : { H: 1 / 3, D: 1 / 3, A: 1 / 3 };
}

export function blend1x2(poisson: Prob1x2, elo: Prob1x2 | undefined, market: Prob1x2 | undefined, params: EnsembleParams): Prob1x2 {
  let wE = params.eloWeight, wM = params.marketWeight;
  if (!elo) wE = 0;
  if (!market) wM = 0;
  const wP = 1 - wE - wM;
  const blended: Prob1x2 = {
    H: wP * poisson.H + wE * (elo?.H ?? 0) + wM * (market?.H ?? 0),
    D: wP * poisson.D + wE * (elo?.D ?? 0) + wM * (market?.D ?? 0),
    A: wP * poisson.A + wE * (elo?.A ?? 0) + wM * (market?.A ?? 0),
  };
  return applyTemperature(normalize1x2(blended), params.temperature);
}

export function applyTemperature(p: Prob1x2, t: number): Prob1x2 {
  if (Math.abs(t - 1) < 1e-9) return normalize1x2(p);
  return normalize1x2({ H: Math.pow(p.H, 1 / t), D: Math.pow(p.D, 1 / t), A: Math.pow(p.A, 1 / t) });
}

function evalParams(samples: CalibrationSample[], params: EnsembleParams): number {
  let ll = 0;
  for (const s of samples) {
    const p = blend1x2(s.poisson, s.elo, s.market, params);
    ll += logLoss(p[s.outcome], true);
  }
  return ll / Math.max(1, samples.length);
}

export interface CalibrationGrid {
  elo: number[];
  market: number[];
  temperature: number[];
}

export const DEFAULT_GRID: CalibrationGrid = {
  elo: [0, 0.15, 0.3, 0.45],
  market: [0, 0.2, 0.4, 0.6, 0.8],
  temperature: [0.8, 0.9, 1.0, 1.1, 1.25, 1.5],
};

/** 网格搜索最小化对数损失 */
export function calibrateEnsemble(samples: CalibrationSample[], grid: CalibrationGrid = DEFAULT_GRID): CalibrationResult {
  let best = { ...DEFAULT_ENSEMBLE };
  let bestLL = Infinity;
  for (const e of grid.elo) {
    for (const m of grid.market) {
      if (e + m > 0.9) continue;
      for (const t of grid.temperature) {
        const params: EnsembleParams = { eloWeight: e, marketWeight: m, temperature: t };
        const ll = evalParams(samples, params);
        if (ll < bestLL) { bestLL = ll; best = params; }
      }
    }
  }
  const baselinePoisson = evalParams(samples, { eloWeight: 0, marketWeight: 0, temperature: 1 });
  const hasMarket = samples.some((s) => s.market);
  const baselineMarket = hasMarket ? evalParams(samples, { eloWeight: 0, marketWeight: 1, temperature: 1 }) : null;
  return { params: best, logLoss: bestLL, baselinePoisson, baselineMarket, samples: samples.length };
}

/**
 * 把比分矩阵"倾斜"到目标 1X2 概率：对主胜/平/客胜三类比分分别乘以比例因子。
 * 保持每类内部的比分分布不变，使大小球 / BTTS / 让球盘口与最终 1X2 保持一致。
 */
export function tiltMatrix(matrix: ScoreMatrix, target: Prob1x2): ScoreMatrix {
  let H = 0, D = 0, A = 0;
  const { maxGoals, p } = matrix;
  for (let x = 0; x <= maxGoals; x++) for (let y = 0; y <= maxGoals; y++) {
    if (x > y) H += p[x][y]; else if (x === y) D += p[x][y]; else A += p[x][y];
  }
  const fH = H > 0 ? target.H / H : 1, fD = D > 0 ? target.D / D : 1, fA = A > 0 ? target.A / A : 1;
  const out: number[][] = [];
  let total = 0;
  for (let x = 0; x <= maxGoals; x++) {
    const row: number[] = [];
    for (let y = 0; y <= maxGoals; y++) {
      const f = x > y ? fH : x === y ? fD : fA;
      const v = p[x][y] * f;
      row.push(v); total += v;
    }
    out.push(row);
  }
  for (let x = 0; x <= maxGoals; x++) for (let y = 0; y <= maxGoals; y++) out[x][y] /= total;
  return { maxGoals, p: out, coverage: matrix.coverage };
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}
