/**
 * 进球模型：带时间衰减权重的 Poisson 攻防强度 + Dixon-Coles 低比分修正。
 *
 * 参数（对数空间）：attack_t、defense_t、homeAdv；用解析梯度 + ADAM 做加权极大似然，
 * 高斯先验做收缩（赛季初的小样本更稳定）。纯 TS、无依赖，20 队 × 几百场在手机上几十毫秒收敛。
 */
import type { MatchResult, ScoreMatrix } from '../types.ts';
import { daysBetween, dixonColesTau, logPoissonPmf, poissonPmf } from '../math.ts';

export interface GoalModelFitOptions {
  /** 半衰期（天）：越近的比赛权重越高。默认 300 */
  halfLifeDays?: number;
  /** 先验强度：对数参数的先验标准差。越小越保守（0.5 很保守，1.0 很宽松）。默认 0.75 */
  priorSd?: number;
  maxIter?: number;
  /** 参数最大变化量低于此值即停止 */
  tolerance?: number;
  learningRate?: number;
  /** 参考日期（默认取数据中最新的日期） */
  referenceDate?: string;
}

export interface GoalModel {
  league: string;
  teams: string[];
  /** 进攻倍数（几何均值 = 1） */
  attack: Record<string, number>;
  /** 防守倍数（几何均值 = 1，越大越弱） */
  defense: Record<string, number>;
  /** 主场优势倍数，作用于主队期望进球 */
  homeAdvantage: number;
  /** 联赛基准：场均主队 / 客队进球 */
  baseHome: number;
  baseAway: number;
  /** Dixon-Coles ρ */
  rho: number;
  referenceDate: string;
  weightedMatches: number;
  /** 每支球队的加权比赛数（衡量数据充分度） */
  teamWeight: Record<string, number>;
  iterations: number;
  converged: boolean;
  logLikelihood: number;
}

const DEFAULTS = { halfLifeDays: 300, priorSd: 0.75, maxIter: 600, tolerance: 1e-7, learningRate: 0.1 };

export function emptyGoalModel(league = ''): GoalModel {
  return {
    league, teams: [], attack: {}, defense: {}, homeAdvantage: 1,
    baseHome: 1.5, baseAway: 1.25, rho: 0, referenceDate: '1970-01-01',
    weightedMatches: 0, teamWeight: {}, iterations: 0, converged: false, logLikelihood: 0,
  };
}

export function fitGoalModel(matches: MatchResult[], opts: GoalModelFitOptions = {}): GoalModel {
  const halfLife = opts.halfLifeDays ?? DEFAULTS.halfLifeDays;
  const priorSd = opts.priorSd ?? DEFAULTS.priorSd;
  const maxIter = opts.maxIter ?? DEFAULTS.maxIter;
  const tol = opts.tolerance ?? DEFAULTS.tolerance;
  const lr = opts.learningRate ?? DEFAULTS.learningRate;
  const league = matches[0]?.league ?? '';

  if (matches.length === 0) return emptyGoalModel(league);

  const referenceDate = opts.referenceDate ?? matches.reduce((m, x) => (x.date > m ? x.date : m), '0000-00-00');
  const teams = Array.from(new Set(matches.flatMap((m) => [m.home, m.away]))).sort();
  const N = teams.length;
  const idx = new Map(teams.map((t, i) => [t, i]));

  const n = matches.length;
  const w = new Float64Array(n), hi = new Int32Array(n), ai = new Int32Array(n), xg = new Float64Array(n), yg = new Float64Array(n);
  let totalW = 0, wHome = 0, wAway = 0;
  const teamWeight: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const m = matches[i];
    w[i] = Math.pow(0.5, Math.max(0, daysBetween(m.date, referenceDate)) / halfLife);
    hi[i] = idx.get(m.home)!; ai[i] = idx.get(m.away)!;
    xg[i] = m.homeGoals; yg[i] = m.awayGoals;
    totalW += w[i]; wHome += w[i] * m.homeGoals; wAway += w[i] * m.awayGoals;
    teamWeight[m.home] = (teamWeight[m.home] ?? 0) + w[i];
    teamWeight[m.away] = (teamWeight[m.away] ?? 0) + w[i];
  }
  const baseHome = wHome / totalW, baseAway = wAway / totalW;
  const logBH = Math.log(baseHome), logBA = Math.log(baseAway);

  // 对数参数
  const a = new Float64Array(N), d = new Float64Array(N);
  let h = 0;
  const ga = new Float64Array(N), gd = new Float64Array(N);
  const ma = new Float64Array(N), va = new Float64Array(N), md = new Float64Array(N), vd = new Float64Array(N);
  let mh = 0, vh = 0;
  const b1 = 0.9, b2 = 0.999, eps = 1e-8, pen = 1 / (priorSd * priorSd);
  const lamArr = new Float64Array(n), muArr = new Float64Array(n);

  let iterations = 0, converged = false;
  for (let it = 1; it <= maxIter; it++) {
    ga.fill(0); gd.fill(0); let gh = 0;
    for (let i = 0; i < n; i++) {
      const lam = Math.exp(logBH + h + a[hi[i]] + d[ai[i]]);
      const mu = Math.exp(logBA + a[ai[i]] + d[hi[i]]);
      lamArr[i] = lam; muArr[i] = mu;
      // λ = BH·e^h·e^{a_H}·e^{d_A}，μ = BA·e^{a_A}·e^{d_H}
      // ∂(x log λ − λ)/∂(线性预测) = x − λ；d_A 只出现在 λ 中，d_H 只出现在 μ 中，符号与进攻参数相同
      const dx = w[i] * (xg[i] - lam), dy = w[i] * (yg[i] - mu);
      ga[hi[i]] += dx; ga[ai[i]] += dy;
      gd[ai[i]] += dx; gd[hi[i]] += dy;
      gh += dx;
    }
    // 高斯先验（梯度）
    for (let t = 0; t < N; t++) { ga[t] -= pen * a[t]; gd[t] -= pen * d[t]; }
    gh -= pen * h;

    let maxDelta = 0;
    const step = (g: number, m: number, v: number): [number, number, number] => {
      const m2 = b1 * m + (1 - b1) * g, v2 = b2 * v + (1 - b2) * g * g;
      const mHat = m2 / (1 - Math.pow(b1, it)), vHat = v2 / (1 - Math.pow(b2, it));
      return [m2, v2, lr * mHat / (Math.sqrt(vHat) + eps)];
    };
    for (let t = 0; t < N; t++) {
      const [m2, v2, s] = step(ga[t], ma[t], va[t]); ma[t] = m2; va[t] = v2; a[t] += s; maxDelta = Math.max(maxDelta, Math.abs(s));
      const [m3, v3, s2] = step(gd[t], md[t], vd[t]); md[t] = m3; vd[t] = v3; d[t] += s2; maxDelta = Math.max(maxDelta, Math.abs(s2));
    }
    { const [m2, v2, s] = step(gh, mh, vh); mh = m2; vh = v2; h += s; maxDelta = Math.max(maxDelta, Math.abs(s)); }
    iterations = it;
    if (maxDelta < tol) { converged = true; break; }
  }

  // 重新中心化（可读性）：mean(a)=0, mean(d)=0，偏移折算进基准
  let ma0 = 0, md0 = 0;
  for (let t = 0; t < N; t++) { ma0 += a[t]; md0 += d[t]; }
  ma0 /= N; md0 /= N;
  const attack: Record<string, number> = {}, defense: Record<string, number> = {};
  for (let t = 0; t < N; t++) { attack[teams[t]] = Math.exp(a[t] - ma0); defense[teams[t]] = Math.exp(d[t] - md0); }
  const model: GoalModel = {
    league, teams, attack, defense, homeAdvantage: Math.exp(h),
    baseHome: baseHome * Math.exp(ma0 + md0), baseAway: baseAway * Math.exp(ma0 + md0), rho: 0,
    referenceDate, weightedMatches: totalW, teamWeight, iterations, converged, logLikelihood: 0,
  };
  model.rho = estimateRho(matches, w, model);
  model.logLikelihood = goalModelLogLik(model, matches, w);
  return model;
}

/** 在给定攻防参数下，对 ρ 做一维网格搜索（τ 只影响 0-0/1-0/0-1/1-1） */
function estimateRho(matches: MatchResult[], weights: Float64Array | number[], model: GoalModel): number {
  let best = 0, bestLL = -Infinity;
  for (let r = -20; r <= 20; r++) {
    const rho = r / 100;
    let ll = 0;
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (m.homeGoals > 1 || m.awayGoals > 1) continue;
      const { lam, mu } = expectedGoals(model, m.home, m.away);
      ll += weights[i] * Math.log(Math.max(dixonColesTau(m.homeGoals, m.awayGoals, lam, mu, rho), 1e-9));
    }
    if (ll > bestLL) { bestLL = ll; best = rho; }
  }
  return best;
}

export function goalModelLogLik(model: GoalModel, matches: MatchResult[], weights?: number[] | Float64Array): number {
  let ll = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const { lam, mu } = expectedGoals(model, m.home, m.away);
    const wi = weights ? weights[i] : 1;
    ll += wi * (Math.log(Math.max(dixonColesTau(m.homeGoals, m.awayGoals, lam, mu, model.rho), 1e-9))
      + logPoissonPmf(m.homeGoals, lam) + logPoissonPmf(m.awayGoals, mu));
  }
  return ll;
}

export interface ExpectedGoals {
  lam: number;
  mu: number;
  known: { home: boolean; away: boolean };
}

/** 某场比赛的期望进球。未知球队（升班马 / 新球队）取联赛平均 */
export function expectedGoals(model: GoalModel, home: string, away: string): ExpectedGoals {
  const ah = model.attack[home] ?? 1, da = model.defense[away] ?? 1;
  const aa = model.attack[away] ?? 1, dh = model.defense[home] ?? 1;
  return {
    lam: model.baseHome * model.homeAdvantage * ah * da,
    mu: model.baseAway * aa * dh,
    known: { home: home in model.attack, away: away in model.attack },
  };
}

export function scoreMatrix(lam: number, mu: number, rho: number, maxGoals = 10): ScoreMatrix {
  const p: number[][] = [];
  let total = 0;
  for (let x = 0; x <= maxGoals; x++) {
    const row: number[] = [];
    for (let y = 0; y <= maxGoals; y++) {
      const v = Math.max(dixonColesTau(x, y, lam, mu, rho), 0) * poissonPmf(x, lam) * poissonPmf(y, mu);
      row.push(v);
      total += v;
    }
    p.push(row);
  }
  for (let x = 0; x <= maxGoals; x++) for (let y = 0; y <= maxGoals; y++) p[x][y] /= total;
  return { maxGoals, p, coverage: total };
}

export function matrix1x2(matrix: ScoreMatrix): { H: number; D: number; A: number } {
  let H = 0, D = 0, A = 0;
  for (let x = 0; x <= matrix.maxGoals; x++) {
    for (let y = 0; y <= matrix.maxGoals; y++) {
      const v = matrix.p[x][y];
      if (x > y) H += v; else if (x === y) D += v; else A += v;
    }
  }
  return { H, D, A };
}

/** 序列化 / 反序列化（移动端本地缓存用） */
export function serializeGoalModel(model: GoalModel): string {
  return JSON.stringify(model);
}

export function deserializeGoalModel(json: string): GoalModel {
  return JSON.parse(json) as GoalModel;
}
