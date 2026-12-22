/**
 * 领域模型 —— 纯数据结构，无任何平台依赖。
 * 所有类型都可直接 JSON 序列化，方便在移动端（AsyncStorage / MMKV / SQLite）缓存。
 */

/** 已结束的比赛（训练 / 回测用） */
export interface MatchResult {
  id: string;
  /** 联赛代码，例如 'E0'（英超）、'SP1'（西甲）。用于按联赛分别拟合模型 */
  league: string;
  /** 'YYYY-MM-DD' */
  date: string;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
  /** 射正次数 —— 作为 xG 的免费代理指标（football-data.co.uk 的 HST/AST） */
  homeShotsOnTarget?: number;
  awayShotsOnTarget?: number;
  /** 赛前赔率（欧赔/小数赔率） */
  odds?: OddsSet;
}

/** 赔率集合：十进制（欧赔）。字段缺失视为该盘口无赔率 */
export interface OddsSet {
  '1x2'?: { H?: number; D?: number; A?: number };
  ou?: { line: number; over?: number; under?: number }[];
  btts?: { yes?: number; no?: number };
  /** 让球盘：line 为作用于主队的让球线 */
  ah?: { line: number; home?: number; away?: number }[];
  /** 'pinnacle' | 'bet365' | 'average' | 'max' | 'api-football' | ... */
  source?: string;
}

/** 待预测的比赛 */
export interface UpcomingMatch {
  id: string;
  league: string;
  /** 'YYYY-MM-DD' */
  date: string;
  /** ISO 日期时间（可选） */
  kickoff?: string;
  home: string;
  away: string;
  odds?: OddsSet;
}

/** 比分概率矩阵：p[x][y] = P(主队进 x 球 且 客队进 y 球) */
export interface ScoreMatrix {
  maxGoals: number;
  p: number[][];
  /** 归一化之前的总概率（衡量截断损失，应 > 0.99） */
  coverage: number;
}

export interface Prob1x2 {
  H: number;
  D: number;
  A: number;
}

/** 单场预测结果 */
export interface MatchPrediction {
  matchId: string;
  league: string;
  home: string;
  away: string;
  date: string;
  /** 主 / 客队期望进球 */
  lam: number;
  mu: number;
  matrix: ScoreMatrix;
  /** 最终（集成 + 校准后）概率 */
  p: Prob1x2;
  /** 各子模型概率，便于解释 */
  components: {
    poisson: Prob1x2;
    elo?: Prob1x2;
    market?: Prob1x2;
  };
  /** 0..1，综合数据充分性与模型一致性 */
  confidence: number;
  known: { home: boolean; away: boolean };
  topScores: { score: string; p: number }[];
  explanation: string[];
}

/** 可用于串关的盘口类型 */
export type MarketKey = '1x2' | 'double_chance' | 'ou' | 'btts' | 'ah';

export interface Selection {
  market: MarketKey;
  /** 'H' | 'D' | 'A' | 'HD' | 'HA' | 'DA' | 'over' | 'under' | 'yes' | 'no' */
  selection: string;
  /** 让分线 / 大小球线 */
  line?: number;
}

/** 单腿（一个盘口选择）在比分为 (x, y) 时的结果：1 赢、0 走水、-1 输 */
export type LegPredicate = (x: number, y: number) => 1 | 0 | -1;

/** 候选腿：预测 + 赔率 + 价值评估 */
export interface LegCandidate {
  id: string;
  matchId: string;
  league: string;
  home: string;
  away: string;
  date: string;
  kickoff?: string;
  market: MarketKey;
  selection: string;
  line?: number;
  /** 人话标签，如 "主胜"、"大 2.5"、"双方进球-是" */
  label: string;
  /** 十进制赔率；无赔率数据时为 null */
  price: number | null;
  /** 有效胜率 = win / (win + lose)，走水不计 */
  prob: number;
  win: number;
  push: number;
  lose: number;
  /** 期望收益 = p·o − 1（走水按退款计） */
  ev: number | null;
  /** 单注凯利比例 */
  kelly: number | null;
  /** 模型置信度（来自 MatchPrediction.confidence） */
  confidence: number;
  hasOdds: boolean;
}

/** 串关（过关）评估指标 */
export interface ParlayMetrics {
  /** 全部命中的概率 */
  pFullWin: number;
  /** 没有任何一腿输（至少保本/走水）的概率 */
  pSuccess: number;
  pLose: number;
  /** 期望收益（无赔率时为 null） */
  ev: number | null;
  combinedOdds: number | null;
}

export interface ParlayStyle {
  key: 'safe' | 'balanced' | 'aggressive';
  label: string;
  description: string;
  minLegs: number;
  maxLegs: number;
  /** 单腿最低模型概率 */
  minLegProb: number;
  /** 串关最低命中概率 */
  minSuccess: number;
  /** 是否要求有正期望（需要赔率） */
  requireValue: boolean;
  rankBy: 'ev' | 'success';
  /** 单腿最低置信度：无历史数据的联赛（纯市场概率）置信度约 0.45 */
  minConfidence: number;
}

export interface ScoredParlay {
  id: string;
  styleKey: ParlayStyle['key'];
  legs: LegCandidate[];
  metrics: ParlayMetrics;
  /** 用于排序的综合分 */
  score: number;
  /** 建议投注额（占本金比例） */
  stakeFraction: number;
  /** 自然语言解释（规则生成，可选由 LLM 润色） */
  explanation: string[];
}

export interface BankrollPlan {
  bankroll: number;
  currency: string;
  fractionKelly: number;
  /** 单串上限（占本金比例） */
  maxStakePerParlay: number;
  /** 当日总 exposure 上限 */
  maxDailyExposure: number;
  dailyExposureUsed: number;
}
