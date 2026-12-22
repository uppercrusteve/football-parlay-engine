/**
 * 串关联合概率：精确处理"同一场比赛的多个盘口"之间的相关性。
 *
 * 不同比赛之间假设独立（直接相乘）；同场多腿则回到比分矩阵逐格枚举，
 * 例如"主胜 + 小 2.5"的真实联合概率远低于二者相乘。
 */
import type { LegCandidate, MatchPrediction, ParlayMetrics } from '../types.ts';
import { legPredicate } from '../markets.ts';

export type PredictionIndex = Map<string, MatchPrediction>;

interface GroupDist {
  /** key: "1,0,-1" 每腿结果 */
  dist: Map<string, number>;
}

const groupCache = new Map<string, GroupDist>();

function groupDistribution(legs: LegCandidate[], matchId: string, pred: MatchPrediction | undefined): GroupDist {
  // 缓存键包含矩阵特征与各腿边际概率：模型重拟合或赔率更新后不能复用旧结果
  const sig = pred ? `${pred.lam.toFixed(6)}|${pred.mu.toFixed(6)}|${pred.matrix.coverage.toFixed(6)}` : 'nomatrix';
  const marg = legs.map((l) => `${l.id}=${l.win.toFixed(6)}/${l.push.toFixed(6)}/${l.lose.toFixed(6)}`).sort().join('&');
  const key = matchId + '@' + sig + '@' + marg;
  const hit = groupCache.get(key);
  if (hit) return hit;
  if (groupCache.size > 2000) groupCache.clear();
  const dist = new Map<string, number>();
  const preds = legs.map((l) => legPredicate({ market: l.market, selection: l.selection, line: l.line }));

  // 单腿：直接用（已融合市场的）腿概率
  if (legs.length === 1 || !pred) {
    const push = (tuple: number[], p: number) => { if (p > 0) dist.set(tuple.join(','), (dist.get(tuple.join(',')) ?? 0) + p); };
    if (legs.length === 1) { push([1], legs[0].win); push([0], legs[0].push); push([-1], legs[0].lose); }
    else {
      // 无矩阵：按独立近似枚举
      const n = legs.length;
      for (let code = 0; code < Math.pow(3, n); code++) {
        let c = code, p = 1; const tuple: number[] = [];
        for (let i = 0; i < n; i++) { const o = [1, 0, -1][c % 3]; c = Math.floor(c / 3); tuple.push(o); p *= o === 1 ? legs[i].win : o === 0 ? legs[i].push : legs[i].lose; }
        push(tuple, p);
      }
    }
    const g = { dist }; groupCache.set(key, g); return g;
  }

  // 多腿同场：从比分矩阵取相关结构，再用 IPF 把每条腿的边际校准到融合后的 (win, push, lose)
  const { maxGoals, p } = pred.matrix;
  const cells: { tuple: number[]; p: number }[] = [];
  const tuple = new Array<number>(legs.length);
  for (let x = 0; x <= maxGoals; x++) {
    for (let y = 0; y <= maxGoals; y++) {
      if (p[x][y] < 1e-15) continue;
      for (let i = 0; i < legs.length; i++) tuple[i] = preds[i](x, y);
      cells.push({ tuple: [...tuple], p: p[x][y] });
    }
  }
  const target = legs.map((l) => ({ 1: l.win, 0: l.push, [-1]: l.lose } as Record<number, number>));
  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < legs.length; i++) {
      for (const o of [1, 0, -1]) {
        let cur = 0;
        for (const c of cells) if (c.tuple[i] === o) cur += c.p;
        if (cur <= 0) continue;
        const f = target[i][o] / cur;
        for (const c of cells) if (c.tuple[i] === o) c.p *= f;
      }
    }
    let total = 0;
    for (const c of cells) total += c.p;
    if (total > 0) for (const c of cells) c.p /= total;
  }
  for (const c of cells) { if (c.p <= 0) continue; const k = c.tuple.join(','); dist.set(k, (dist.get(k) ?? 0) + c.p); }
  const g = { dist };
  groupCache.set(key, g);
  return g;
}

export interface Settlement {
  /** 实际回报倍数（含本金）；无赔率时为 null */
  multiplier: number | null;
  won: boolean;
  lost: boolean;
  pushed: boolean;
}

/** 用真实比分结算一串：任一腿输即归零，走水腿按 1.0 计 */
export function settleParlay(legs: LegCandidate[], scores: Map<string, { homeGoals: number; awayGoals: number }>): Settlement {
  let multiplier: number | null = 1;
  let pushed = false, lost = false, allWin = true;
  for (const l of legs) {
    const s = scores.get(l.matchId);
    if (!s) return { multiplier: null, won: false, lost: false, pushed: false };
    const r = legPredicate({ market: l.market, selection: l.selection, line: l.line })(s.homeGoals, s.awayGoals);
    if (r === -1) { lost = true; allWin = false; break; }
    if (r === 0) { pushed = true; allWin = false; } else if (l.price != null) multiplier = (multiplier ?? 1) * l.price;
    if (l.price == null) multiplier = null;
  }
  return { multiplier: lost ? 0 : multiplier, won: !lost && allWin, lost, pushed };
}

export function evaluateParlay(legs: LegCandidate[], preds: PredictionIndex): ParlayMetrics {
  const groups = new Map<string, LegCandidate[]>();
  for (const l of legs) {
    const arr = groups.get(l.matchId);
    if (arr) arr.push(l); else groups.set(l.matchId, [l]);
  }
  const allHavePrice = legs.every((l) => l.price != null && l.price > 1);

  // 状态：key = `${loseFlag}${allWinFlag}|${multiplier}`；初始：未输、（真空）全胜、倍数 1
  let states = new Map<string, number>([['01|1', 1]]);
  for (const [matchId, g] of groups) {
    const gd = groupDistribution(g, matchId, preds.get(matchId));
    const next = new Map<string, number>();
    for (const [sk, sp] of states) {
      const [flags, multStr] = sk.split('|');
      const lose = flags[0] === '1', allWin = flags[1] === '1';
      const mult = Number(multStr);
      for (const [tk, tp] of gd.dist) {
        const outcomes = tk.split(',');
        let l2 = lose, w2 = allWin, m2 = mult;
        outcomes.forEach((o, i) => {
          if (o === '1') { if (allHavePrice) m2 *= g[i].price as number; }
          else if (o === '-1') { l2 = true; w2 = false; }
          else { w2 = false; }
        });
        const key = `${l2 ? '1' : '0'}${w2 ? '1' : '0'}|${m2}`;
        next.set(key, (next.get(key) ?? 0) + sp * tp);
      }
    }
    states = next;
  }

  let pLose = 0, pFullWin = 0, ev = 0;
  for (const [sk, p] of states) {
    const [flags, multStr] = sk.split('|');
    if (flags[0] === '1') { pLose += p; if (allHavePrice) ev -= p; }
    else {
      if (flags[1] === '1') pFullWin += p;
      if (allHavePrice) ev += p * (Number(multStr) - 1);
    }
  }
  const combinedOdds = allHavePrice ? legs.reduce((a, l) => a * (l.price as number), 1) : null;
  return { pFullWin, pSuccess: 1 - pLose, pLose, ev: allHavePrice ? ev : null, combinedOdds };
}
