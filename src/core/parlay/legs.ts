/**
 * 候选腿生成：把每场预测 + 赔率 转化为可串关的"腿"，并计算价值（EV）与单注凯利。
 */
import type { LegCandidate, MarketKey, MatchPrediction, OddsSet, Selection } from '../types.ts';
import { impliedFromOdds } from '../math.ts';
import { legPredicate, outcomeProbs, selectionLabel } from '../markets.ts';

export interface LegOptions {
  markets: MarketKey[];
  ouLines: number[];
  /** 最低有效概率（走水不计入分母） */
  minProb: number;
  /** 每场最多保留几条腿 */
  maxPerMatch: number;
  /** 没有赔率时是否仍生成腿（无 EV，只能按概率排序） */
  allowNoOdds: boolean;
  /**
   * 有赔率时，把模型概率与市场隐含概率融合的权重（0 = 纯模型）。
   * 回测显示：纯模型的"价值"腿实际 ROI 为负，融合后可避免专挑模型过度自信的腿。默认 0.6
   */
  marketWeight: number;
}

export const DEFAULT_LEG_OPTIONS: LegOptions = {
  markets: ['1x2', 'ou', 'btts'],
  ouLines: [2.5],
  minProb: 0.4,
  maxPerMatch: 3,
  allowNoOdds: true,
  marketWeight: 0.6,
};

/** 从赔率集合中取某个选择的十进制赔率；双赔率盘口可由 1X2 合成 */
export function priceFor(odds: OddsSet | undefined, sel: Selection): number | null {
  if (!odds) return null;
  const valid = (v: number | undefined) => (v != null && v > 1 ? v : null);
  switch (sel.market) {
    case '1x2': return valid(odds['1x2']?.[sel.selection as 'H' | 'D' | 'A']);
    case 'double_chance': {
      const o = odds['1x2'];
      if (!o) return null;
      const parts = sel.selection.split('') as ('H' | 'D' | 'A')[];
      const inv = parts.map((s) => valid(o[s])).filter((v): v is number => v != null);
      if (inv.length !== 2) return null;
      return 1 / (1 / inv[0] + 1 / inv[1]);
    }
    case 'ou': {
      const e = odds.ou?.find((x) => x.line === sel.line);
      return valid(sel.selection === 'over' ? e?.over : e?.under);
    }
    case 'btts': return valid(sel.selection === 'yes' ? odds.btts?.yes : odds.btts?.no);
    case 'ah': {
      const e = odds.ah?.find((x) => x.line === sel.line);
      return valid(sel.selection === 'H' ? e?.home : e?.away);
    }
    default: return null;
  }
}

export function makeLeg(pred: MatchPrediction, sel: Selection, odds?: OddsSet, marketWeight = 0): LegCandidate {
  const o = outcomeProbs(pred.matrix, legPredicate(sel));
  const denom = o.win + o.lose;
  const prob = denom > 0 ? o.win / denom : 0;
  return withPrice(baseLeg(pred, sel, { ...o, prob }), odds, marketWeight);
}

function baseLeg(pred: MatchPrediction, sel: Selection, o: { win: number; push: number; lose: number; prob: number }): LegCandidate {
  return {
    id: `${pred.matchId}|${sel.market}|${sel.selection}|${sel.line ?? ''}`,
    matchId: pred.matchId, league: pred.league, home: pred.home, away: pred.away, date: pred.date,
    market: sel.market, selection: sel.selection, line: sel.line,
    label: selectionLabel(sel), price: null, prob: o.prob, win: o.win, push: o.push, lose: o.lose,
    ev: null, kelly: null, confidence: pred.confidence, hasOdds: false,
  };
}

/** 某个选择的市场隐含概率（在同一盘口内去水） */
export function marketOutcomeFor(odds: OddsSet | undefined, sel: Selection): { pWin: number; pLose: number } | null {
  if (!odds) return null;
  const pair = (a?: number, b?: number) => (a && b && a > 1 && b > 1 ? impliedFromOdds([a, b]).p : null);
  switch (sel.market) {
    case '1x2': {
      const o = odds['1x2'];
      if (!o?.H || !o.D || !o.A) return null;
      const { p } = impliedFromOdds([o.H, o.D, o.A]);
      const i = sel.selection === 'H' ? 0 : sel.selection === 'D' ? 1 : 2;
      return { pWin: p[i], pLose: 1 - p[i] };
    }
    case 'double_chance': {
      const o = odds['1x2'];
      if (!o?.H || !o.D || !o.A) return null;
      const { p } = impliedFromOdds([o.H, o.D, o.A]);
      const idx = { H: 0, D: 1, A: 2 } as Record<string, number>;
      const parts = sel.selection.split('');
      const pw = parts.reduce((s, c) => s + p[idx[c]], 0);
      return { pWin: pw, pLose: 1 - pw };
    }
    case 'ou': {
      const e = odds.ou?.find((x) => x.line === sel.line);
      const pr = pair(sel.selection === 'over' ? e?.over : e?.under, sel.selection === 'over' ? e?.under : e?.over);
      return pr ? { pWin: pr[0], pLose: pr[1] } : null;
    }
    case 'btts': {
      const pr = pair(sel.selection === 'yes' ? odds.btts?.yes : odds.btts?.no, sel.selection === 'yes' ? odds.btts?.no : odds.btts?.yes);
      return pr ? { pWin: pr[0], pLose: pr[1] } : null;
    }
    case 'ah': {
      const e = odds.ah?.find((x) => x.line === sel.line);
      const pr = pair(sel.selection === 'H' ? e?.home : e?.away, sel.selection === 'H' ? e?.away : e?.home);
      return pr ? { pWin: pr[0], pLose: pr[1] } : null;
    }
    default: return null;
  }
}

/** 为腿补上赔率、融合市场概率并计算 EV / 凯利 */
export function withPrice(leg: LegCandidate, odds?: OddsSet, marketWeight = 0): LegCandidate {
  const price = priceFor(odds, { market: leg.market, selection: leg.selection, line: leg.line });
  if (price == null) return leg;
  let win = leg.win, lose = leg.lose;
  const mo = marketWeight > 0 ? marketOutcomeFor(odds, { market: leg.market, selection: leg.selection, line: leg.line }) : null;
  if (mo) {
    const push = leg.push;
    const denom = leg.win + leg.lose;
    const eff = denom > 0 ? leg.win / denom : 0;
    const adj = (1 - marketWeight) * eff + marketWeight * mo.pWin;
    win = adj * (1 - push); lose = (1 - adj) * (1 - push);
  }
  const ev = win * (price - 1) - lose;
  const kelly = ev / (price - 1);
  const denom = win + lose;
  return { ...leg, price, ev, kelly, hasOdds: true, win, lose, prob: denom > 0 ? win / denom : 0 };
}

export function buildLegs(preds: MatchPrediction[], oddsByMatch?: Map<string, OddsSet>, opts: Partial<LegOptions> = {}): LegCandidate[] {
  const o: LegOptions = { ...DEFAULT_LEG_OPTIONS, ...opts };
  const out: LegCandidate[] = [];
  for (const pred of preds) {
    const sels: Selection[] = [];
    for (const m of o.markets) {
      if (m === '1x2') for (const s of ['H', 'D', 'A']) sels.push({ market: m, selection: s });
      else if (m === 'double_chance') for (const s of ['HD', 'HA', 'DA']) sels.push({ market: m, selection: s });
      else if (m === 'ou') for (const l of o.ouLines) for (const s of ['over', 'under']) sels.push({ market: m, selection: s, line: l });
      else if (m === 'btts') for (const s of ['yes', 'no']) sels.push({ market: m, selection: s });
      else if (m === 'ah') for (const l of [-1, -0.5, 0, 0.5, 1]) for (const s of ['H', 'A']) sels.push({ market: m, selection: s, line: l });
    }
    const odds = oddsByMatch?.get(pred.matchId);
    const legs = sels
      .map((s) => {
        const q = outcomeProbs(pred.matrix, legPredicate(s));
        const d = q.win + q.lose;
        return withPrice(baseLeg(pred, s, { ...q, prob: d > 0 ? q.win / d : 0 }), odds, o.marketWeight);
      })
      .filter((l) => l.prob >= o.minProb);
    // 每场按概率排序保留 top-N，避免单场冗余
    legs.sort((a, b) => b.prob - a.prob);
    out.push(...legs.slice(0, o.maxPerMatch));
  }
  return out;
}

/** 为已有腿补上赔率信息（赔率可能来自不同的数据源） */
export function attachPrices(legs: LegCandidate[], oddsByMatch: Map<string, OddsSet>, marketWeight = 0): LegCandidate[] {
  return legs.map((l) => withPrice(l, oddsByMatch.get(l.matchId), marketWeight));
}
