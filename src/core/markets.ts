/**
 * 盘口层：从比分概率矩阵推导任意盘口的赢 / 走水 / 输概率。
 * 每个盘口选择被表达为一个谓词 (x, y) => 1 | 0 | -1，串关联合概率由此精确计算。
 */
import type { LegPredicate, MarketKey, MatchPrediction, ScoreMatrix, Selection } from './types.ts';

export interface OutcomeProbs {
  win: number;
  push: number;
  lose: number;
}

export interface MarketQuote {
  selection: Selection;
  label: string;
  win: number;
  push: number;
  lose: number;
  /** 公平赔率（含走水折算） */
  fairPrice: number;
}

export function legPredicate(sel: Selection): LegPredicate {
  const { market, selection, line } = sel;
  switch (market) {
    case '1x2':
      if (selection === 'H') return (x, y) => (x > y ? 1 : -1);
      if (selection === 'D') return (x, y) => (x === y ? 1 : -1);
      return (x, y) => (x < y ? 1 : -1);
    case 'double_chance':
      if (selection === 'HD') return (x, y) => (x >= y ? 1 : -1);
      if (selection === 'HA') return (x, y) => (x !== y ? 1 : -1);
      return (x, y) => (x <= y ? 1 : -1);
    case 'ou': {
      const l = line ?? 2.5;
      if (selection === 'over') return (x, y) => (x + y > l ? 1 : x + y === l ? 0 : -1);
      return (x, y) => (x + y < l ? 1 : x + y === l ? 0 : -1);
    }
    case 'btts':
      if (selection === 'yes') return (x, y) => (x > 0 && y > 0 ? 1 : -1);
      return (x, y) => (x > 0 && y > 0 ? -1 : 1);
    case 'ah': {
      // line 为作用于主队的让球线（负数 = 主队让球）
      const l = line ?? 0;
      if (selection === 'H') {
        return (x, y) => { const m = x - y + l; return m > 0 ? 1 : m === 0 ? 0 : -1; };
      }
      return (x, y) => { const m = y - x - l; return m > 0 ? 1 : m === 0 ? 0 : -1; };
    }
    default:
      return () => -1;
  }
}

export function selectionLabel(sel: Selection): string {
  const { market, selection, line } = sel;
  switch (market) {
    case '1x2': return selection === 'H' ? '主胜' : selection === 'D' ? '平局' : '客胜';
    case 'double_chance': return selection === 'HD' ? '主胜或平' : selection === 'HA' ? '主胜或客胜' : '平或客胜';
    case 'ou': return `${selection === 'over' ? '大' : '小'} ${line ?? 2.5}`;
    case 'btts': return `双方进球-${selection === 'yes' ? '是' : '否'}`;
    case 'ah': return `${selection === 'H' ? '主队' : '客队'} ${line != null && line > 0 ? '+' : ''}${line ?? 0}`;
    default: return `${market}:${selection}`;
  }
}

export function outcomeProbs(matrix: ScoreMatrix, pred: LegPredicate): OutcomeProbs {
  let win = 0, push = 0, lose = 0;
  for (let x = 0; x <= matrix.maxGoals; x++) {
    for (let y = 0; y <= matrix.maxGoals; y++) {
      const r = pred(x, y);
      const v = matrix.p[x][y];
      if (r === 1) win += v; else if (r === 0) push += v; else lose += v;
    }
  }
  return { win, push, lose };
}

/** 含走水的公平赔率：win → (o−1)，push → 0，lose → −1，期望为 0 */
export function fairPrice(o: OutcomeProbs): number {
  return o.win > 0 ? 1 + o.lose / o.win : Infinity;
}

export function quoteMarkets(matrix: ScoreMatrix, markets: MarketKey[], ouLines: number[] = [2.5]): MarketQuote[] {
  const out: MarketQuote[] = [];
  const push = (sel: Selection) => {
    const o = outcomeProbs(matrix, legPredicate(sel));
    out.push({ selection: sel, label: selectionLabel(sel), ...o, fairPrice: fairPrice(o) });
  };
  for (const m of markets) {
    if (m === '1x2') for (const s of ['H', 'D', 'A']) push({ market: m, selection: s });
    else if (m === 'double_chance') for (const s of ['HD', 'HA', 'DA']) push({ market: m, selection: s });
    else if (m === 'ou') for (const l of ouLines) for (const s of ['over', 'under']) push({ market: m, selection: s, line: l });
    else if (m === 'btts') for (const s of ['yes', 'no']) push({ market: m, selection: s });
    else if (m === 'ah') for (const l of [-1, -0.5, 0, 0.5, 1]) for (const s of ['H', 'A']) push({ market: m, selection: s, line: l });
  }
  return out;
}

export function quoteFor(matrix: ScoreMatrix, sel: Selection): MarketQuote {
  const o = outcomeProbs(matrix, legPredicate(sel));
  return { selection: sel, label: selectionLabel(sel), ...o, fairPrice: fairPrice(o) };
}

/** 判断一场预测是否覆盖了给定盘口（目前所有盘口均可由比分矩阵推导） */
export function supportsMarket(_pred: MatchPrediction, _market: MarketKey): boolean {
  return true;
}
