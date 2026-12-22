/**
 * football-data.org v4 —— 免费版 10 请求/分钟，覆盖主流联赛，需免费注册 key。
 */
import type { MatchResult, UpcomingMatch } from '../core/types.ts';
import { HttpError, RateLimiter, type HttpClient } from './http.ts';

export const FDO_COMPETITION_TO_LEAGUE: Record<string, string> = {
  EPL: 'E0', ELC: 'E1', BL1: 'D1', FL1: 'F1', I1: 'I1', PD: 'SP1', CL: 'UCL', WC: 'WC', EC: 'EC',
};

interface MatchesResponse {
  matches: {
    id: number; utcDate: string; status: string;
    competition: { code: string };
    homeTeam: { name: string }; awayTeam: { name: string };
    score: { fullTime: { home: number | null; away: number | null } };
  }[];
}

export class FootballDataOrgProvider {
  private limiter = new RateLimiter(6_200);
  private http: HttpClient;
  private apiKey: string;
  constructor(http: HttpClient, apiKey: string) { this.http = http; this.apiKey = apiKey; }

  private async get<T>(path: string): Promise<T> {
    await this.limiter.wait();
    const url = `https://api.football-data.org/v4${path}`;
    const res = await this.http.get(url, { headers: { 'X-Auth-Token': this.apiKey }, timeoutMs: 20_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    return res.json<T>();
  }

  async matches(competition: string, dateFrom: string, dateTo: string): Promise<{ results: MatchResult[]; upcoming: UpcomingMatch[] }> {
    const data = await this.get<MatchesResponse>(`/competitions/${competition}/matches?dateFrom=${dateFrom}&dateTo=${dateTo}`);
    const league = FDO_COMPETITION_TO_LEAGUE[competition] ?? competition;
    const results: MatchResult[] = [], upcoming: UpcomingMatch[] = [];
    for (const m of data.matches) {
      const date = m.utcDate.slice(0, 10);
      const base = { id: `FDO-${m.id}`, league, date, kickoff: m.utcDate, home: m.homeTeam.name, away: m.awayTeam.name };
      const h = m.score.fullTime.home, a = m.score.fullTime.away;
      if (h != null && a != null && m.status === 'FINISHED') results.push({ ...base, homeGoals: h, awayGoals: a });
      else upcoming.push(base);
    }
    return { results, upcoming };
  }
}
