/**
 * MatchPredictor：面向移动端的"训练一次、离线预测"入口。
 *
 *   fit(history)      —— 拟合各联赛模型并自动校准集成权重（可放在后端或 App 首次启动时执行）
 *   toJSON()/fromJSON —— 模型可序列化，App 端用 AsyncStorage / MMKV / SQLite 缓存后离线复用
 *   predict(match)    —— 纯函数式预测，毫秒级，可在设备上实时运行
 */
import type { MatchResult, MatchPrediction, UpcomingMatch, Prob1x2 } from './types.ts';
import { fitGoalModel, expectedGoals, scoreMatrix, matrix1x2, type GoalModel } from './models/goalModel.ts';
import { fitElo, eloProbabilities, type EloModel } from './models/elo.ts';
import { formMultipliers } from './models/form.ts';
import {
  calibrateEnsemble, blend1x2, tiltMatrix, DEFAULT_ENSEMBLE,
  type EnsembleParams, type CalibrationResult, type CalibrationSample,
} from './models/calibration.ts';
import { impliedFromOdds, clamp } from './math.ts';

export interface PredictorConfig {
  halfLifeDays?: number;
  /** 对数攻防参数的先验标准差（越小越保守）。默认 0.75 */
  priorSd?: number;
  maxGoals?: number;
  /** Elo 权重（会被自动校准覆盖）。默认 0.25 */
  eloWeight?: number;
  /** 市场隐含概率权重（会被自动校准覆盖）。默认 0.35 */
  marketWeight?: number;
  temperature?: number;
  /** 近期状态修正强度（射正 xG 代理），0 关闭。默认 0.25 */
  formWeight?: number;
  /** fit 时是否用历史数据自动校准权重。默认 true */
  autoCalibrate?: boolean;
  /** 校准时"前 X 比例拟合、其余校准"。默认 0.7 */
  calibrationSplit?: number;
}

export interface FitReport {
  leagues: string[];
  matches: number;
  referenceDate: string;
  calibration: CalibrationResult | null;
  converged: Record<string, boolean>;
}

interface LeagueModels {
  goal: GoalModel;
  elo: EloModel;
}

interface SerializedPredictor {
  version: 1;
  cfg: PredictorConfig;
  params: EnsembleParams;
  leagues: Record<string, { goal: GoalModel; elo: EloModel }>;
  history: MatchResult[];
  referenceDate: string;
}

type ResolvedConfig = Required<PredictorConfig>;

const DEFAULTS: ResolvedConfig = {
  halfLifeDays: 300, priorSd: 0.75, maxGoals: 10, eloWeight: 0.25, marketWeight: 0.35,
  temperature: 1.1, formWeight: 0.25, autoCalibrate: true, calibrationSplit: 0.7,
};

export class MatchPredictor {
  cfg: ResolvedConfig;
  params: EnsembleParams;
  private leagues = new Map<string, LeagueModels>();
  private history: MatchResult[] = [];
  referenceDate = '1970-01-01';

  constructor(cfg: PredictorConfig = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.params = { eloWeight: this.cfg.eloWeight, marketWeight: this.cfg.marketWeight, temperature: this.cfg.temperature };
  }

  fit(matches: MatchResult[], opts: { referenceDate?: string } = {}): FitReport {
    const sorted = [...matches].sort((a, b) => a.date.localeCompare(b.date));
    this.history = sorted;
    const referenceDate = opts.referenceDate ?? sorted[sorted.length - 1]?.date ?? '1970-01-01';
    this.referenceDate = referenceDate;

    let calibration: CalibrationResult | null = null;
    if (this.cfg.autoCalibrate && sorted.length >= 80) {
      calibration = this.calibrate(sorted, referenceDate);
      if (calibration) this.params = calibration.params;
    }

    this.leagues = this.fitLeagues(sorted, referenceDate);
    const converged: Record<string, boolean> = {};
    for (const [code, m] of this.leagues) converged[code] = m.goal.converged;
    return { leagues: [...this.leagues.keys()], matches: sorted.length, referenceDate, calibration, converged };
  }

  private fitLeagues(matches: MatchResult[], referenceDate: string): Map<string, LeagueModels> {
    const byLeague = new Map<string, MatchResult[]>();
    for (const m of matches) {
      const arr = byLeague.get(m.league);
      if (arr) arr.push(m); else byLeague.set(m.league, [m]);
    }
    const out = new Map<string, LeagueModels>();
    for (const [code, ms] of byLeague) {
      out.set(code, {
        goal: fitGoalModel(ms, {
          halfLifeDays: this.cfg.halfLifeDays, priorSd: this.cfg.priorSd, referenceDate,
        }),
        elo: fitElo(ms),
      });
    }
    return out;
  }

  /** 留出后 30% 做样本外校准，避免过拟合 */
  private calibrate(sorted: MatchResult[], referenceDate: string): CalibrationResult | null {
    const split = Math.max(1, Math.floor(sorted.length * this.cfg.calibrationSplit));
    const train = sorted.slice(0, split);
    const test = sorted.slice(split);
    if (test.length < 30) return null;
    const models = this.fitLeagues(train, train[train.length - 1].date);
    const savedParams = this.params;
    this.params = { eloWeight: 0, marketWeight: 0, temperature: 1 };
    const samples: CalibrationSample[] = [];
    for (const m of test) {
      const c = this.components({ league: m.league, date: m.date, home: m.home, away: m.away }, models, train);
      const market = marketProb(m.odds);
      samples.push({
        poisson: c.poisson, elo: c.elo, market: market ?? undefined,
        outcome: m.homeGoals > m.awayGoals ? 'H' : m.homeGoals === m.awayGoals ? 'D' : 'A',
      });
    }
    this.params = savedParams;
    return calibrateEnsemble(samples);
  }

  private components(
    match: Pick<UpcomingMatch, 'home' | 'away' | 'league' | 'date'>,
    leagues: Map<string, LeagueModels>,
    history: MatchResult[],
  ): { lam: number; mu: number; poisson: Prob1x2; elo: Prob1x2; known: { home: boolean; away: boolean }; dataWeight: number; eloDiff: number } {
    const models = leagues.get(match.league);
    const goal = models?.goal ?? fitGoalModel([]);
    const eg = expectedGoals(goal, match.home, match.away);

    let lam = eg.lam, mu = eg.mu;
    if (this.cfg.formWeight > 0 && history.length) {
      const fh = formMultipliers(history, match.home, match.date, { weight: this.cfg.formWeight });
      const fa = formMultipliers(history, match.away, match.date, { weight: this.cfg.formWeight });
      lam *= fh.attack * fa.defense;
      mu *= fa.attack * fh.defense;
    }
    const matrix = scoreMatrix(lam, mu, goal.rho, this.cfg.maxGoals);
    const poisson = matrix1x2(matrix);
    const elo = models ? eloProbabilities(models.elo, match.home, match.away, poisson.D) : poisson;
    const eloDiff = models ? (models.elo.ratings[match.home] ?? 1500) - (models.elo.ratings[match.away] ?? 1500) : 0;
    const wH = goal.teamWeight[match.home] ?? 0, wA = goal.teamWeight[match.away] ?? 0;
    const dataWeight = Math.min(1, Math.min(wH, wA) / 6);
    return { lam, mu, poisson, elo, known: eg.known, dataWeight, eloDiff };
  }

  predict(match: UpcomingMatch): MatchPrediction {
    const c = this.components(match, this.leagues, this.history);
    const market = marketProb(match.odds);
    const p = blend1x2(c.poisson, c.elo, market ?? undefined, this.params);
    const matrix = tiltMatrix(scoreMatrix(c.lam, c.mu, this.leagues.get(match.league)?.goal.rho ?? 0, this.cfg.maxGoals), p);

    const agreeElo = 1 - 0.5 * (Math.abs(p.H - c.elo.H) + Math.abs(p.A - c.elo.A));
    const agreeMarket = market ? 1 - 0.5 * (Math.abs(p.H - market.H) + Math.abs(p.A - market.A)) : 0.75;
    const confidence = clamp(0.5 * c.dataWeight + 0.25 * agreeElo + 0.25 * agreeMarket, 0, 1);

    const topScores = topScoreCells(matrix, 3);
    const explanation = this.explain(match, c, p, market, confidence);

    return {
      matchId: match.id, league: match.league, home: match.home, away: match.away, date: match.date,
      lam: c.lam, mu: c.mu, matrix, p,
      components: { poisson: c.poisson, elo: c.elo, market: market ?? undefined },      confidence, known: c.known, topScores, explanation,
    };
  }

  predictAll(matches: UpcomingMatch[]): MatchPrediction[] {
    return matches.map((m) => this.predict(m));
  }

  private explain(match: UpcomingMatch, c: ReturnType<MatchPredictor['components']>, p: Prob1x2, market: Prob1x2 | null, confidence: number): string[] {
    const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
    const lines: string[] = [];
    lines.push(`期望进球：${match.home} ${c.lam.toFixed(2)} — ${c.mu.toFixed(2)} ${match.away}`);
    lines.push(`模型概率：主胜 ${pct(p.H)} / 平 ${pct(p.D)} / 客胜 ${pct(p.A)}`);
    if (c.eloDiff !== 0) lines.push(`Elo 差值 ${c.eloDiff > 0 ? '+' : ''}${c.eloDiff.toFixed(0)}（含主场优势已折算）`);
    if (market) lines.push(`市场隐含：主胜 ${pct(market.H)} / 平 ${pct(market.D)} / 客胜 ${pct(market.A)}${market && p.H > market.H + 0.03 ? '，模型高估主胜' : ''}`);
    if (!c.known.home || !c.known.away) lines.push('注意：有球队缺少历史数据（升班马或新球队），估计以联赛均值为先验');
    lines.push(`置信度 ${pct(confidence)}${confidence < 0.5 ? '（数据不足，建议降低权重或跳过）' : ''}`);
    return lines;
  }

  toJSON(): string {
    const leagues: Record<string, { goal: GoalModel; elo: EloModel }> = {};
    for (const [code, m] of this.leagues) leagues[code] = m;
    const payload: SerializedPredictor = {
      version: 1, cfg: this.cfg, params: this.params, leagues, history: this.history, referenceDate: this.referenceDate,
    };
    return JSON.stringify(payload);
  }

  static fromJSON(json: string): MatchPredictor {
    const payload = JSON.parse(json) as SerializedPredictor;
    const p = new MatchPredictor(payload.cfg);
    p.params = payload.params;
    p.history = payload.history;
    p.referenceDate = payload.referenceDate;
    p.leagues = new Map(Object.entries(payload.leagues));
    return p;
  }
}

/** 从赔率集合提取去水后的 1X2 隐含概率 */
export function marketProb(odds?: UpcomingMatch['odds']): Prob1x2 | null {
  const o = odds?.['1x2'];
  if (!o || !o.H || !o.D || !o.A) return null;
  if (o.H <= 1 || o.D <= 1 || o.A <= 1) return null;
  const { p } = impliedFromOdds([o.H, o.D, o.A]);
  return { H: p[0], D: p[1], A: p[2] };
}

function topScoreCells(matrix: MatchPrediction['matrix'], n: number): { score: string; p: number }[] {
  const cells: { score: string; p: number }[] = [];
  for (let x = 0; x <= matrix.maxGoals; x++) for (let y = 0; y <= matrix.maxGoals; y++) cells.push({ score: `${x}-${y}`, p: matrix.p[x][y] });
  cells.sort((a, b) => b.p - a.p);
  return cells.slice(0, n);
}
