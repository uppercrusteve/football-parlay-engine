/**
 * 纯数学工具：泊松、Dixon-Coles 修正、赔率换算、日期。
 */

const LOG_FACTORIAL: number[] = [0];
export function logFactorial(k: number): number {
  while (LOG_FACTORIAL.length <= k) {
    const n = LOG_FACTORIAL.length;
    LOG_FACTORIAL.push(LOG_FACTORIAL[n - 1] + Math.log(n));
  }
  return LOG_FACTORIAL[k];
}

export function poissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  return Math.exp(-lambda + k * Math.log(lambda) - logFactorial(k));
}

export function logPoissonPmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 0 : -Infinity;
  return -lambda + k * Math.log(lambda) - logFactorial(k);
}

/**
 * Dixon & Coles (1997) 低比分修正项 τ。
 * ρ < 0 → 提高 0-0 / 1-1，降低 1-0 / 0-1；ρ > 0 反之。
 */
export function dixonColesTau(x: number, y: number, lam: number, mu: number, rho: number): number {
  if (x === 0 && y === 0) return 1 - lam * mu * rho;
  if (x === 0 && y === 1) return 1 + lam * rho;
  if (x === 1 && y === 0) return 1 + mu * rho;
  if (x === 1 && y === 1) return 1 - rho;
  return 1;
}

/** 多项赔率去水（比例法）：隐含概率按比例归一化 */
export function impliedFromOdds(odds: number[]): { p: number[]; overround: number } {
  const inv = odds.map((o) => (o > 1 ? 1 / o : 0));
  const sum = inv.reduce((a, b) => a + b, 0);
  if (sum <= 0) return { p: inv.map(() => 0), overround: 0 };
  return { p: inv.map((v) => v / sum), overround: sum };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function sum(arr: number[]): number {
  let s = 0;
  for (const v of arr) s += v;
  return s;
}

/** 'YYYY-MM-DD' → UTC 毫秒（避免时区漂移） */
export function parseDate(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function daysBetween(a: string, b: string): number {
  return (parseDate(b) - parseDate(a)) / 86_400_000;
}

/** 对数损失（以 e 为底），p 做 epsilon 截断 */
export function logLoss(p: number, outcome: boolean): number {
  const eps = 1e-12;
  const q = clamp(p, eps, 1 - eps);
  return outcome ? -Math.log(q) : -Math.log(1 - q);
}

export function brierScore(p: number, outcome: boolean): number {
  const y = outcome ? 1 : 0;
  return (p - y) * (p - y);
}

export function geometricMean(values: number[]): number {
  let acc = 0;
  for (const v of values) acc += Math.log(Math.max(v, 1e-12));
  return Math.exp(acc / values.length);
}

export function mean(values: number[]): number {
  return values.length ? sum(values) / values.length : 0;
}

/** 样本标准差 */
export function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(sum(values.map((v) => (v - m) * (v - m))) / (values.length - 1));
}
