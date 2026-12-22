/**
 * 赔率 ⇄ 中奖概率 换算器（纯函数、零依赖，任何平台可用）。
 *
 * 支持六种赔率格式：欧赔 decimal、英赔 fractional、美赔 american、港赔 hongkong、马来 malay、印尼 indonesian。
 * 去水（去抽水）方法：比例 proportional、幂 power、对数 logarithmic、Shin。
 */

export type OddsFormat = 'decimal' | 'fractional' | 'american' | 'hongkong' | 'malay' | 'indonesian';
export type VigMethod = 'proportional' | 'power' | 'logarithmic' | 'shin';

export const ODDS_FORMAT_LABELS: Record<OddsFormat, string> = {
  decimal: '欧赔', fractional: '英赔', american: '美赔', hongkong: '港赔', malay: '马来赔率', indonesian: '印尼赔率',
};

function fail(msg: string): never { throw new RangeError(msg); }

/** 把任意格式的赔率换算为欧赔（十进制） */
export function toDecimal(format: OddsFormat, value: number | string): number {
  switch (format) {
    case 'decimal': {
      const d = Number(value);
      if (!(d > 1) || !Number.isFinite(d)) return fail(`欧赔必须大于 1，收到 ${value}`);
      return d;
    }
    case 'fractional': {
      const parts = String(value).split('/').map(Number);
      const n = parts[0], d = parts.length > 1 ? parts[1] : 1;
      if (!(n > 0) || !(d > 0)) return fail(`英赔格式应为 "分子/分母"，收到 ${value}`);
      return 1 + n / d;
    }
    case 'american': {
      const a = Number(value);
      if (a === 0 || !Number.isFinite(a)) return fail(`美赔不能为 0，收到 ${value}`);
      return a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a);
    }
    case 'hongkong': {
      const h = Number(value);
      if (!(h > 0)) return fail(`港赔必须大于 0，收到 ${value}`);
      return 1 + h;
    }
    case 'malay': {
      const m = Number(value);
      if (m === 0 || Math.abs(m) > 1 || !Number.isFinite(m)) return fail(`马来赔率应在 (-1, 1) 内且不为 0，收到 ${value}`);
      return m > 0 ? 1 + m : 1 + 1 / Math.abs(m);
    }
    case 'indonesian': {
      const i = Number(value);
      if (i === 0 || !Number.isFinite(i)) return fail(`印尼赔率不能为 0，收到 ${value}`);
      return i > 0 ? 1 + i : 1 + 1 / Math.abs(i);
    }
    default:
      return fail(`未知赔率格式 ${String(format)}`);
  }
}

/** 最简分数逼近（连分数，分母上限内取最接近的） */
export function toFraction(value: number, maxDenominator = 100): { numerator: number; denominator: number; error: number } {
  let bestN = Math.round(value), bestD = 1, bestErr = Math.abs(value - bestN);
  for (let d = 2; d <= maxDenominator; d++) {
    const n = Math.round(value * d);
    const err = Math.abs(value - n / d);
    if (err < bestErr - 1e-12) { bestN = n; bestD = d; bestErr = err; }
  }
  return { numerator: bestN, denominator: bestD, error: bestErr };
}

/** 欧赔换算为指定格式（英赔返回 "n/d" 字符串，其余返回数字） */
export function fromDecimal(decimal: number, format: OddsFormat): number | string {
  if (!(decimal > 1) || !Number.isFinite(decimal)) return fail(`欧赔必须大于 1，收到 ${decimal}`);
  switch (format) {
    case 'decimal': return decimal;
    case 'fractional': {
      const f = toFraction(decimal - 1);
      return f.error < 0.004 ? `${f.numerator}/${f.denominator}` : (decimal - 1).toFixed(3);
    }
    case 'american': return decimal >= 2 ? Math.round((decimal - 1) * 100) : Math.round(-100 / (decimal - 1));
    case 'hongkong': return decimal - 1;
    case 'malay': return decimal <= 2 ? decimal - 1 : -1 / (decimal - 1);
    case 'indonesian': return decimal >= 2 ? decimal - 1 : -1 / (decimal - 1);
    default: return fail(`未知赔率格式 ${String(format)}`);
  }
}

/** 美赔的字符串形式（带正负号） */
export function formatOdds(decimal: number, format: OddsFormat, digits = 3): string {
  const v = fromDecimal(decimal, format);
  if (typeof v === 'string') return v;
  if (format === 'american') return v > 0 ? `+${v}` : `${v}`;
  return Number(v).toFixed(digits).replace(/\.?0+$/, '');
}

/** 自动识别常见写法："5/2" 英赔、"+150"/"-120" 美赔、其余按欧赔 */
export function parseOdds(text: string | number, format?: OddsFormat): { format: OddsFormat; decimal: number } {
  if (format) return { format, decimal: toDecimal(format, text) };
  const s = String(text).trim().replace(',', '.');
  if (s.includes('/')) return { format: 'fractional', decimal: toDecimal('fractional', s) };
  if (/^[+-]\d/.test(s)) return { format: 'american', decimal: toDecimal('american', s) };
  return { format: 'decimal', decimal: toDecimal('decimal', s) };
}

export interface OddsDescription {
  decimal: number;
  fractional: string;
  american: string;
  hongkong: number;
  malay: number;
  indonesian: number;
  /** 原始隐含概率 = 1 / 欧赔（含抽水，单个赔率无法去水） */
  impliedProbability: number;
  /** 盈亏平衡概率：模型概率高于它才有正期望（与 impliedProbability 相同） */
  breakEvenProbability: number;
  /** 1 单位注额的收益（赢） */
  profitPerUnit: number;
}

/** 一次换算：给出任一格式赔率，返回所有格式与隐含概率 */
export function describeOdds(format: OddsFormat, value: number | string): OddsDescription {
  const d = toDecimal(format, value);
  const p = 1 / d;
  return {
    decimal: d,
    fractional: formatOdds(d, 'fractional'),
    american: formatOdds(d, 'american'),
    hongkong: Number(fromDecimal(d, 'hongkong')),
    malay: Number(fromDecimal(d, 'malay')),
    indonesian: Number(fromDecimal(d, 'indonesian')),
    impliedProbability: p,
    breakEvenProbability: p,
    profitPerUnit: d - 1,
  };
}

export function percent(p: number, digits = 2): string {
  return `${(p * 100).toFixed(digits)}%`;
}

/** 原始隐含概率向量（未去水） */
export function rawImplied(decimals: number[]): number[] {
  return decimals.map((o) => {
    if (!(o > 1)) return fail(`赔率必须大于 1，收到 ${o}`);
    return 1 / o;
  });
}

/** 返还率 = 1 / overround */
export function payoutRatio(decimals: number[]): number {
  return 1 / rawImplied(decimals).reduce((a, b) => a + b, 0);
}

export interface FairMarket {
  method: VigMethod;
  /** 去水后的真实概率估计 */
  probabilities: number[];
  /** 去水后的公平赔率 = 1 / p */
  fairOdds: number[];
  /** Σ 1/o，例如 1.05 表示 5% 抽水 */
  overround: number;
  /** 抽水 = overround − 1 */
  margin: number;
  payoutRatio: number;
}

function sum(a: number[]): number { let s = 0; for (const v of a) s += v; return s; }
function normalize(a: number[]): number[] { const s = sum(a); return a.map((v) => v / s); }

function shinProbs(inv: number[]): number[] {
  const booksum = sum(inv);
  if (booksum <= 1 + 1e-12) return inv.map((v) => v / booksum);
  const probs = (z: number) => inv.map((pi) => (Math.sqrt(z * z + 4 * (1 - z) * pi * pi) - z) / (2 * (1 - z)));
  const f = (z: number) => sum(probs(z)) - 1;
  let lo = 0, hi = 1 - 1e-10;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  return normalize(probs(lo));
}

function powerProbs(inv: number[]): number[] {
  const f = (k: number) => sum(inv.map((v) => Math.pow(v, k))) - 1;
  let lo = 1, hi = 2;
  while (f(hi) > 0 && hi < 64) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  return normalize(inv.map((v) => Math.pow(v, lo)));
}

/**
 * 去水：由一组赔率（同一盘口的所有结果）反推真实概率。
 * proportional 比例法最简单（抽水按比例分摊）；shin 考虑"内幕交易"，把更多抽水归因于冷门（推荐）；
 * power 介于两者之间；logarithmic 对冷门的折扣最重。四者对热门的概率估计：proportional < power < shin < logarithmic。
 */
export function removeVig(decimals: number[], method: VigMethod = 'shin'): FairMarket {
  const inv = rawImplied(decimals);
  const overround = sum(inv);
  let probabilities: number[];
  switch (method) {
    case 'proportional': probabilities = normalize(inv); break;
    case 'power': probabilities = powerProbs(inv); break;
    case 'logarithmic': probabilities = normalize(decimals.map((o) => Math.log(o / (o - 1)))); break;
    case 'shin': default: probabilities = shinProbs(inv); break;
  }
  return {
    method, probabilities,
    fairOdds: probabilities.map((p) => 1 / p),
    overround, margin: overround - 1, payoutRatio: 1 / overround,
  };
}

/** 公平赔率（无抽水） */
export function fairOdds(probability: number): number {
  if (!(probability > 0 && probability < 1)) return fail(`概率应在 (0, 1) 内，收到 ${probability}`);
  return 1 / probability;
}

/** 由真实概率生成含抽水的赔率：o = 1 / (p · (1 + margin)) */
export function oddsWithMargin(probabilities: number[], margin: number): number[] {
  const p = normalize(probabilities);
  if (margin < 0) return fail('抽水不能为负');
  return p.map((v) => 1 / (v * (1 + margin)));
}

/** 期望收益：p·o − 1（每 1 单位注额） */
export function expectedValue(probability: number, decimal: number): number {
  return probability * decimal - 1;
}

/** 盈亏平衡概率：有走水时的形式 p_win = (1 − q) / o */
export function breakEvenProbability(decimal: number, pushProbability = 0): number {
  return (1 - pushProbability) / decimal;
}

/** 单注凯利比例 f* = (p·o − 1) / (o − 1)；负值表示不该下注 */
export function kellyStake(probability: number, decimal: number): number {
  return (probability * decimal - 1) / (decimal - 1);
}

/** 多注串关的组合赔率（独立事件） */
export function parlayOdds(decimals: number[]): number {
  return decimals.reduce((a, o) => a * o, 1);
}

/** 多注串关的命中概率（独立事件） */
export function parlayProbability(probabilities: number[]): number {
  return probabilities.reduce((a, p) => a * p, 0 + 1);
}

/** 收益计算 */
export function payout(stake: number, decimal: number): { stake: number; profit: number; total: number } {
  if (!(stake >= 0)) return fail('注额不能为负');
  return { stake, profit: stake * (decimal - 1), total: stake * decimal };
}

/** 现金投影：给定本金、注额比例、赔率与结果 */
export function settle(bankroll: number, stakeFraction: number, decimal: number, won: boolean, pushed = false): { bankroll: number; pnl: number } {
  const stake = bankroll * stakeFraction;
  const pnl = pushed ? 0 : won ? stake * (decimal - 1) : -stake;
  return { bankroll: bankroll + pnl, pnl };
}
