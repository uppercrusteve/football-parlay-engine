/**
 * football-data.co.uk —— 免费注册、无需 key 的历史结果 + 赔率 CSV。
 * 这是本引擎默认的训练数据源，也是零成本获取"含赔率的未来赛程"的渠道。
 *
 * URL 规则：
 *   主流联赛  https://football-data.co.uk/mmz4281/{season}/{code}.csv   season 形如 2526
 *   其他联赛  https://football-data.co.uk/new/{code}.csv（部分赛季）
 */
import type { MatchResult, OddsSet, UpcomingMatch } from '../core/types.ts';
import { parseCsv, num } from './csv.ts';
import { HttpError, type HttpClient } from './http.ts';

export const FDC_MAIN_LEAGUES: Record<string, string> = {
  E0: 'England / Premier League', E1: 'England / Championship', E2: 'England / League One', E3: 'England / League Two', E4: 'England / National League',
  SC0: 'Scotland / Premiership', SC1: 'Scotland / Championship', SC2: 'Scotland / League One', SC3: 'Scotland / League Two',
  SP1: 'Spain / La Liga', SP2: 'Spain / Segunda División', D1: 'Germany / Bundesliga', D2: 'Germany / 2. Bundesliga',
  I1: 'Italy / Serie A', I2: 'Italy / Serie B', F1: 'France / Ligue 1', F2: 'France / Ligue 2',
  N0: 'Netherlands / Eredivisie', P1: 'Portugal / Primeira Liga', T1: 'Turkey / Süper Lig', B1: 'Belgium / First Division A', G1: 'Greece / Super League',
};

export const FDC_EXTRA_LEAGUES: Record<string, string> = {
  N0: 'Netherlands / Eredivisie', P1: 'Portugal / Primeira Liga', T1: 'Turkey / Süper Lig', B1: 'Belgium / First Division A', G1: 'Greece / Super League',
  J0: 'Japan / J1 League', CHN: 'China / Super League', RU1: 'Russia / Premier League', ARG: 'Argentina / Primera División', BRA: 'Brazil / Serie A',
  USA: 'USA / MLS', MEX: 'Mexico / Liga MX', AUT: 'Austria / Bundesliga', DEN: 'Denmark / Superliga', FIN: 'Finland / Veikkausliiga',
  IRE: 'Ireland / Premier Division', NOR: 'Norway / Eliteserien', POL: 'Poland / Ekstraklasa', ROU: 'Romania / Liga I', SWE: 'Sweden / Allsvenskan',
  SWZ: 'Switzerland / Super League',
};

export function seasonCode(startYear: number): string {
  return `${String(startYear % 100).padStart(2, '0')}${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function seasonUrl(season: string, league: string): string {
  if (league in FDC_EXTRA_LEAGUES && !(league in FDC_MAIN_LEAGUES)) return `https://football-data.co.uk/new/${league}.csv`;
  return `https://football-data.co.uk/mmz4281/${season}/${league}.csv`;
}

function ddmmyyyyToIso(s: string): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
}

function pick1x2(r: Record<string, string>): { H: number; D: number; A: number } | undefined {
  const groups: [string, string, string, string][] = [
    ['PSCH', 'PSCD', 'PSCA', 'pinnacle-closing'], ['PSH', 'PSD', 'PSA', 'pinnacle'], ['PPH', 'PPD', 'PPA', 'pinnacle'],
    ['B365H', 'B365D', 'B365A', 'bet365'], ['AvgH', 'AvgD', 'AvgA', 'average'], ['MaxH', 'MaxD', 'MaxA', 'max'],
  ];
  for (const [h, d, a] of groups) {
    const H = num(r[h]), D = num(r[d]), A = num(r[a]);
    if (H && D && A && H > 1 && D > 1 && A > 1) return { H, D, A };
  }
  return undefined;
}

function pickOu(r: Record<string, string>): OddsSet['ou'] {
  const groups: [string, string][] = [['P>2.5', 'P<2.5'], ['B365>2.5', 'B365<2.5'], ['Avg>2.5', 'Avg<2.5'], ['Max>2.5', 'Max<2.5']];
  for (const [o, u] of groups) {
    const over = num(r[o]), under = num(r[u]);
    if (over && under && over > 1 && under > 1) return [{ line: 2.5, over, under }];
  }
  return undefined;
}

function pickAh(r: Record<string, string>): OddsSet['ah'] {
  const line = num(r['AHh']);
  if (line == null) return undefined;
  const groups: [string, string][] = [['PAHH', 'PAHA'], ['B365AHH', 'B365AHA'], ['AvgAHH', 'AvgAHA']];
  for (const [h, a] of groups) {
    const home = num(r[h]), away = num(r[a]);
    if (home && away && home > 1 && away > 1) return [{ line, home, away }];
  }
  return undefined;
}

function oddsFromRow(r: Record<string, string>): OddsSet | undefined {
  const one = pick1x2(r);
  if (!one) return undefined;
  const out: OddsSet = { '1x2': one };
  const ou = pickOu(r); if (ou) out.ou = ou;
  const ah = pickAh(r); if (ah) out.ah = ah;
  return out;
}

export function matchId(league: string, date: string, home: string, away: string): string {
  return `${league}|${date}|${home}|${away}`.replace(/\s+/g, '_');
}

/** 解析一份 CSV 文本为：已结束比赛 + 未来赛程 */
export function parseFootballDataCsv(text: string): { results: MatchResult[]; upcoming: UpcomingMatch[] } {
  const { rows } = parseCsv(text);
  const results: MatchResult[] = [], upcoming: UpcomingMatch[] = [];
  for (const r of rows) {
    const league = r['Div'];
    const home = r['HomeTeam'], away = r['AwayTeam'];
    const date = ddmmyyyyToIso(r['Date'] ?? '');
    if (!league || !home || !away || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const odds = oddsFromRow(r);
    const hg = num(r['FTHG']), ag = num(r['FTAG']);
    const id = matchId(league, date, home, away);
    if (hg != null && ag != null) {
      results.push({
        id, league, date, home, away, homeGoals: hg, awayGoals: ag,
        homeShotsOnTarget: num(r['HST']), awayShotsOnTarget: num(r['AST']), odds,
      });
    } else {
      upcoming.push({ id, league, date, home, away, odds });
    }
  }
  return { results, upcoming };
}

export class FootballDataCoUkProvider {
  private cache = new Map<string, { text: string; expires: number }>();
  private http: HttpClient;
  private cacheTtlMs: number;
  constructor(http: HttpClient, cacheTtlMs = 6 * 3600_000) { this.http = http; this.cacheTtlMs = cacheTtlMs; }

  async downloadSeason(season: string, league: string): Promise<string> {
    const url = seasonUrl(season, league);
    const hit = this.cache.get(url);
    if (hit && Date.now() < hit.expires) return hit.text;
    const res = await this.http.get(url, { timeoutMs: 30_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    const text = await res.text();
    this.cache.set(url, { text, expires: Date.now() + this.cacheTtlMs });
    return text;
  }

  async season(season: string, league: string): Promise<{ results: MatchResult[]; upcoming: UpcomingMatch[] }> {
    return parseFootballDataCsv(await this.downloadSeason(season, league));
  }

  /** 周度赛程表（含赔率，无需 key）：https://football-data.co.uk/fixtures.csv —— 通常周五 / 周二更新 */
  async fixtures(): Promise<UpcomingMatch[]> {
    const url = 'https://football-data.co.uk/fixtures.csv';
    const hit = this.cache.get(url);
    if (hit && Date.now() < hit.expires) return parseFootballDataCsv(hit.text).upcoming;
    const res = await this.http.get(url, { timeoutMs: 30_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    const text = await res.text();
    this.cache.set(url, { text, expires: Date.now() + this.cacheTtlMs });
    return parseFootballDataCsv(text).upcoming;
  }
}
