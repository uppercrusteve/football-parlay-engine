/**
 * FotMob 非官方接口：提供 xG 与赔率。无文档、可能随时变动 —— 仅作增强，失败自动降级。
 * 实测（2026-12）：站点可达，接口路径会变，使用前请先用 http 探测。
 */
import { HttpError, type HttpClient } from './http.ts';

interface MatchesResponse { leagues: { name: string; matches: { id: number; home: { name: string }; away: { name: string }; status: { utcTime: string } }[] }[] }

interface DetailsResponse {
  content: {
    matchFacts?: { stats?: { Periods?: { All?: { stats?: { title: string; stats: { label: string; value: string }[] }[] } } } };
    odds?: { odds?: [{ sportsbook: { id: number } }] };
  };
}

export class FotMobProvider {
  private http: HttpClient;
  constructor(http: HttpClient) { this.http = http; }

  async matchesByDate(date: string): Promise<{ id: number; league: string; home: string; away: string; kickoff: string }[]> {
    const url = `https://www.fotmob.com/api/matches?date=${date.replace(/-/g, '')}`;
    const res = await this.http.get(url, { timeoutMs: 15_000, headers: { 'x-mas': 'eyJib2R5LXJlZiI6Imh0dHBzOi8vd3d3LmZvdG1vYi5jb20vIn0=' } });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    const data = await res.json<MatchesResponse>();
    return data.leagues.flatMap((l) => l.matches.map((m) => ({
      id: m.id, league: l.name, home: m.home.name, away: m.away.name, kickoff: m.status.utcTime,
    })));
  }

  /** 赛后 xG（用于把真实 xG 喂给状态模型，比射正数更准） */
  async expectedGoals(matchId: number): Promise<{ home: number; away: number } | undefined> {
    const url = `https://www.fotmob.com/api/matchDetails?matchId=${matchId}`;
    const res = await this.http.get(url, { timeoutMs: 15_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    const data = await res.json<DetailsResponse>();
    const groups = data.content?.matchFacts?.stats?.Periods?.All?.stats ?? [];
    const xg = groups.find((g) => g.title === 'Expected goals');
    if (!xg) return undefined;
    const v = xg.stats.map((s) => Number.parseFloat(s.value));
    if (v.length < 2 || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) return undefined;
    return { home: v[0], away: v[1] };
  }
}
