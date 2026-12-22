/**
 * TheSportsDB —— 免费测试 key "123"（重度限速），主要用于球队 / 联赛元数据。
 * 注意：旧的免费 key "3" 已永久停用。
 */
import { HttpError, type HttpClient } from './http.ts';

export const TSDB_LEAGUE_IDS: Record<string, number> = {
  E0: 4328, E1: 4329, SP1: 4335, D1: 4331, I1: 4332, F1: 4334, N0: 4333, P1: 4344, T1: 4340, CL: 4480,
};

interface TeamsResponse { teams: { idTeam: string; strTeam: string; strAlternate?: string; strBadge?: string }[] | null }

export class TheSportsDbProvider {
  private http: HttpClient;
  private apiKey: string;
  constructor(http: HttpClient, apiKey = '123') { this.http = http; this.apiKey = apiKey; }

  async teams(league: string): Promise<{ id: string; name: string; badge?: string }[]> {
    const id = TSDB_LEAGUE_IDS[league];
    if (!id) return [];
    const url = `https://www.thesportsdb.com/api/v1/json/${this.apiKey}/lookup_all_teams.php?id=${id}`;
    const res = await this.http.get(url, { timeoutMs: 20_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    const data = await res.json<TeamsResponse>();
    return (data.teams ?? []).map((t) => ({ id: t.idTeam, name: t.strTeam, badge: t.strBadge }));
  }
}
