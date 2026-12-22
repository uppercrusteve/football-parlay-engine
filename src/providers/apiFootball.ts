/**
 * API-Football (api-sports.io) —— 免费版 100 请求/天，提供赛程、赔率、伤停、统计与其自带预测。
 */
import type { OddsSet, UpcomingMatch } from '../core/types.ts';
import { HttpError, RateLimiter, type HttpClient } from './http.ts';

const API_FOOTBALL_LEAGUE_IDS: Record<number, string> = {
  39: 'E0', 40: 'E1', 140: 'SP1', 141: 'SP2', 135: 'I1', 136: 'I2', 78: 'D1', 79: 'D2', 61: 'F1', 62: 'F2', 886: 'N0', 94: 'P1', 203: 'T1', 144: 'B1', 197: 'G1',
};

interface FixtureResponse {
  response: {
    fixture: { id: number; date: string };
    league: { id: number; name: string; country: string; season: number };
    teams: { home: { name: string }; away: { name: string } };
  }[];
}

interface OddsResponse {
  response: {
    fixture: { id: number };
    bookmakers: { name: string; bets: { id: number; name: string; values: { value: string; odd: string }[] }[] }[];
  }[];
}

interface PredictionResponse {
  response: { predictions: { winner: { name: string | null }; percent: { home: string; draw: string; away: string }; advice?: string } }[];
}

export class ApiFootballProvider {
  private limiter = new RateLimiter(1100);
  private http: HttpClient;
  private apiKey: string;
  constructor(http: HttpClient, apiKey: string) { this.http = http; this.apiKey = apiKey; }

  private headers(): Record<string, string> {
    return { 'x-apisports-key': this.apiKey };
  }

  private async get<T>(path: string): Promise<T> {
    await this.limiter.wait();
    const url = `https://v3.football.api-sports.io${path}`;
    const res = await this.http.get(url, { headers: this.headers(), timeoutMs: 20_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    return res.json<T>();
  }

  /** 某天的全部赛程（消耗 1 次请求） */
  async fixturesByDate(date: string): Promise<UpcomingMatch[]> {
    const data = await this.get<FixtureResponse>(`/fixtures?date=${date}&timezone=UTC`);
    return data.response.map((f) => ({
      id: `AF-${f.fixture.id}`,
      league: API_FOOTBALL_LEAGUE_IDS[f.league.id] ?? leagueFromName(f.league.name, f.league.country),
      date: f.fixture.date.slice(0, 10),
      kickoff: f.fixture.date,
      home: f.teams.home.name,
      away: f.teams.away.name,
    }));
  }

  /** 单场赔率（消耗 1 次请求） */
  async odds(fixtureId: string | number): Promise<OddsSet | undefined> {
    const id = typeof fixtureId === 'string' ? fixtureId.replace(/^AF-/, '') : fixtureId;
    const data = await this.get<OddsResponse>(`/odds?fixture=${id}`);
    const book = data.response[0]?.bookmakers?.[0];
    if (!book) return undefined;
    const odds: OddsSet = { source: `api-football:${book.name}` };
    for (const bet of book.bets) {
      const vals = Object.fromEntries(bet.values.map((v) => [v.value, Number(v.odd)]));
      if (bet.name === 'Match Winner') odds['1x2'] = { H: vals['Home'], D: vals['Draw'], A: vals['Away'] };
      if (bet.name === 'Goals Over/Under') {
        odds.ou = bet.values.filter((v) => /^Over/.test(v.value)).map((v) => {
          const m = /(\d+(?:\.\d+)?)/.exec(v.value);
          const line = m ? Number(m[1]) : NaN;
          const under = bet.values.find((u) => u.value === `Under ${m?.[1]}`);
          return { line, over: Number(v.odd), under: under ? Number(under.odd) : undefined };
        }).filter((x) => Number.isFinite(x.line));
      }
      if (bet.name === 'Both Teams Score') odds.btts = { yes: vals['Yes'], no: vals['No'] };
    }
    return odds['1x2'] || odds.ou || odds.btts ? odds : undefined;
  }

  /** 官方"预测"（基于赔率的百分比），可作为集成的一路外部信号 */
  async prediction(fixtureId: string | number): Promise<{ H: number; D: number; A: number; advice?: string } | undefined> {
    const id = typeof fixtureId === 'string' ? fixtureId.replace(/^AF-/, '') : fixtureId;
    const data = await this.get<PredictionResponse>(`/predictions?fixture=${id}`);
    const p = data.response[0]?.predictions;
    if (!p) return undefined;
    return {
      H: Number(p.percent.home) / 100, D: Number(p.percent.draw) / 100, A: Number(p.percent.away) / 100, advice: p.advice,
    };
  }
}

function leagueFromName(name: string, country: string): string {
  const key = `${country}/${name}`;
  const table: Record<string, string> = {
    'England/Premier League': 'E0', 'England/Championship': 'E1', 'Spain/La Liga': 'SP1', 'Italy/Serie A': 'I1',
    'Germany/Bundesliga': 'D1', 'France/Ligue 1': 'F1', 'Netherlands/Eredivisie': 'N0', 'Portugal/Primeira Liga': 'P1',
    'Turkey/Süper Lig': 'T1', 'Belgium/Jupiler Pro League': 'B1', 'Greece/Super League': 'G1',
  };
  return table[key] ?? name.slice(0, 8).toUpperCase();
}
