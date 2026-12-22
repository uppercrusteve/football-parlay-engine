/**
 * 多源聚合服务：训练数据（football-data.co.uk）+ 赛程（API-Football → football-data.org → football-data.co.uk）
 * + 赔率（API-Football → The Odds API → 自带），统一球队名称，缓存与降级，最终产出一键推荐。
 */
import type { MatchResult, OddsSet, UpcomingMatch } from '../core/types.ts';
import { MatchPredictor } from '../core/predictor.ts';
import { recommend, type RecommendOptions, type RecommendationReport } from '../core/parlay/recommender.ts';
import { createFetchClient, HttpError, TtlCache, type HttpClient } from './http.ts';
import { FootballDataCoUkProvider, seasonCode } from './footballDataCoUk.ts';
import { ApiFootballProvider } from './apiFootball.ts';
import { FootballDataOrgProvider, FDO_COMPETITION_TO_LEAGUE } from './footballDataOrg.ts';
import { OddsApiProvider } from './oddsApi.ts';
import { TeamNameResolver } from './teamNames.ts';

export interface FootballDataServiceConfig {
  http?: HttpClient;
  apiFootballKey?: string;
  footballDataOrgKey?: string;
  oddsApiKey?: string;
  /** 参与建模的联赛（football-data.co.uk 代码） */
  leagues?: string[];
  /** 当前赛季代码（如 '2627'），默认按日期推断 */
  season?: string;
}

export const DEFAULT_LEAGUES = ['E0', 'E1', 'SP1', 'D1', 'I1', 'F1'];

export class FootballDataService {
  readonly cfg: Required<Omit<FootballDataServiceConfig, 'apiFootballKey' | 'footballDataOrgKey' | 'oddsApiKey'>> & FootballDataServiceConfig;
  readonly http: HttpClient;
  readonly fdc: FootballDataCoUkProvider;
  readonly apiFootball?: ApiFootballProvider;
  readonly fdo?: FootballDataOrgProvider;
  readonly oddsApi?: OddsApiProvider;
  history: MatchResult[] = [];
  private predictor: MatchPredictor | null = null;
  private historyLoaded = false;
  private fixturesCache = new TtlCache<UpcomingMatch[]>(5 * 60_000);
  resolver?: TeamNameResolver;

  constructor(cfg: FootballDataServiceConfig = {}) {
    this.http = cfg.http ?? createFetchClient();
    this.cfg = { leagues: DEFAULT_LEAGUES, season: cfg.season ?? currentSeasonCode(), ...cfg, http: this.http };
    this.fdc = new FootballDataCoUkProvider(this.http);
    if (cfg.apiFootballKey) this.apiFootball = new ApiFootballProvider(this.http, cfg.apiFootballKey);
    if (cfg.footballDataOrgKey) this.fdo = new FootballDataOrgProvider(this.http, cfg.footballDataOrgKey);
    if (cfg.oddsApiKey) this.oddsApi = new OddsApiProvider(this.http, cfg.oddsApiKey);
  }

  /** 赛季代码：英欧赛季跨年，7 月起进入新赛季 */
  static currentSeasonCode(now = new Date()): string {
    return currentSeasonCode(now);
  }

  /** 历史数据 = 上一赛季完整 + 本赛季已赛。全部来自 football-data.co.uk，无需 key */
  async loadHistory(opts: { force?: boolean } = {}): Promise<MatchResult[]> {
    if (this.historyLoaded && !opts.force) return this.history;
    const seasons = [previousSeasonCode(this.cfg.season), this.cfg.season];
    const all: MatchResult[] = [];
    await Promise.all(seasons.map(async (season) => {
      await Promise.all(this.cfg.leagues.map(async (league) => {
        try {
          const { results } = await this.fdc.season(season, league);
          all.push(...results);
        } catch (e) {
          console.warn(`[football-data.co.uk] ${season}/${league} 下载失败，跳过：`, (e as Error).message);
        }
      }));
    }));
    this.history = all.sort((a, b) => a.date.localeCompare(b.date));
    this.historyLoaded = true;
    this.resolver = new TeamNameResolver(this.history.map((m) => m.home));
    return this.history;
  }

  async getPredictor(opts: { refit?: boolean } = {}): Promise<MatchPredictor> {
    if (this.predictor && !opts.refit) return this.predictor;
    const history = await this.loadHistory();
    const p = new MatchPredictor();
    const report = p.fit(history);
    this.predictor = p;
    this.lastFitReport = report;
    return p;
  }
  lastFitReport: ReturnType<MatchPredictor['fit']> | null = null;

  /** 把外部来源的球队名映射到训练数据中的名称 */
  canonicalName(name: string): string {
    return this.resolver?.resolve(name).canonical ?? name;
  }

  /** 可推荐的赛程日期（升序）：来自周度赛程表；fromDate 之后的优先 */
  async fixtureDates(fromDate = new Date().toISOString().slice(0, 10)): Promise<string[]> {
    const all = (await this.fdc.fixtures()).map((m) => m.date);
    const future = [...new Set(all.filter((d) => d >= fromDate))].sort();
    if (future.length) return future;
    return [...new Set(all)].sort();
  }

  /** 未来赛程：按"有 key 的优先"顺序降级 */
  async upcoming(date: string): Promise<{ matches: UpcomingMatch[]; source: string }> {
    const hit = this.fixturesCache.get(date);
    if (hit) return { matches: hit, source: 'cache' };
    await this.loadHistory();
    let matches: UpcomingMatch[] = [], source = 'none';
    if (this.apiFootball) {
      try { matches = await this.apiFootball.fixturesByDate(date); source = 'api-football'; } catch (e) { console.warn('[api-football] 失败，降级：', (e as Error).message); }
    }
    if (matches.length === 0 && this.fdo) {
      try {
        const comps = Object.keys(FDO_COMPETITION_TO_LEAGUE).filter((c) => this.cfg.leagues.includes(FDO_COMPETITION_TO_LEAGUE[c]));
        const parts = await Promise.all(comps.map((c) => this.fdo!.matches(c, date, date)));
        matches = parts.flatMap((p) => p.upcoming); source = 'football-data.org';
      } catch (e) { console.warn('[football-data.org] 失败，降级：', (e as Error).message); }
    }
    if (matches.length === 0) {
      // 免费兜底：football-data.co.uk 周度赛程表（含赔率，无需 key）
      try {
        matches = (await this.fdc.fixtures()).filter((m) => m.date === date);
        source = 'football-data.co.uk:fixtures';
      } catch (e) { console.warn('[football-data.co.uk fixtures] 失败：', (e as Error).message); }
    }
    matches = matches.map((m) => ({ ...m, home: this.canonicalName(m.home), away: this.canonicalName(m.away) }));
    this.fixturesCache.set(date, matches);
    return { matches, source };
  }

  /** 为赛程补赔率：优先 API-Football（按 fixture），其次 The Odds API（按球队名），最多 maxCalls 次付费请求 */
  async attachOdds(matches: UpcomingMatch[], maxCalls = 15): Promise<UpcomingMatch[]> {
    const out = [...matches];
    let calls = 0;
    if (this.oddsApi && calls < maxCalls) {
      for (const league of this.cfg.leagues) {
        const sport = ODDS_API_SPORT_KEYS[league];
        if (!sport) continue;
        try {
          const list = await this.oddsApi.odds(sport); calls++;
          for (const e of list) {
            const idx = out.findIndex((m) => m.home === this.canonicalName(e.home) && m.away === this.canonicalName(e.away) && m.date === e.date);
            if (idx >= 0 && !out[idx].odds) out[idx] = { ...out[idx], odds: e.odds };
          }
        } catch (e) { console.warn('[the-odds-api] 失败：', (e as Error).message); }
        if (calls >= maxCalls) break;
      }
    }
    if (this.apiFootball) {
      for (let i = 0; i < out.length && calls < maxCalls; i++) {
        if (out[i].odds || !out[i].id.startsWith('AF-')) continue;
        try { const o = await this.apiFootball.odds(out[i].id); calls++; if (o) out[i] = { ...out[i], odds: o }; } catch { /* 降级 */ }
      }
    }
    return out;
  }

  /** 一键：训练 → 赛程 → 赔率 → 推荐 */
  async recommend(date: string, opts: RecommendOptions & { maxOddsCalls?: number } = {}): Promise<RecommendationReport & { source: string }> {
    const predictor = await this.getPredictor();
    const { matches, source } = await this.upcoming(date);
    const withOdds = await this.attachOdds(matches, opts.maxOddsCalls ?? 15);
    return { ...recommend(predictor, withOdds, opts), source };
  }
}

export const ODDS_API_SPORT_KEYS: Record<string, string> = {
  E0: 'soccer_epl', E1: 'soccer_england_league_championship', SP1: 'soccer_spain_la_liga', D1: 'soccer_germany_bundesliga',
  I1: 'soccer_italy_serie_a', F1: 'soccer_france_ligue_one', UCL: 'soccer_uefa_champions_league',
};

export function currentSeasonCode(now = new Date()): string {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? seasonCode(y) : seasonCode(y - 1);
}

export function previousSeasonCode(season: string): string {
  const start = Number(season.slice(0, 2));
  return seasonCode(start - 1 < 0 ? 99 : start - 1);
}

export { HttpError };
export type { OddsSet };
