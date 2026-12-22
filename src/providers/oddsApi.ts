/**
 * The Odds API —— 免费版 500 credits/月。返回多家博彩公司的赔率；这里优先取 Pinnacle（市场效率最高的"锐利"盘口）。
 */
import type { OddsSet } from '../core/types.ts';
import { HttpError, type HttpClient } from './http.ts';

interface OddsApiResponse {
  data: {
    id: string; sport_key: string; commence_time: string; home_team: string; away_team: string;
    bookmakers: { key: string; title: string; markets: { key: string; last_update?: string; outcomes: { name: string; price: number; point?: number }[] }[] }[];
  }[];
}

export class OddsApiProvider {
  private http: HttpClient;
  private apiKey: string;
  constructor(http: HttpClient, apiKey: string) { this.http = http; this.apiKey = apiKey; }

  async odds(sportKey: string, regions = 'eu', markets = 'h2h,totals'): Promise<{ home: string; away: string; date: string; odds: OddsSet }[]> {
    const url = `https://api.the-odds-api.com/v4/sports/${sportKey}/odds/?apiKey=${encodeURIComponent(this.apiKey)}&regions=${regions}&markets=${markets}&oddsFormat=decimal`;
    const res = await this.http.get(url, { timeoutMs: 20_000 });
    if (!res.ok) throw new HttpError(res.status, url, await res.text());
    const data = await res.json<OddsApiResponse>();
    return data.data.map((e) => {
      // 偏好 Pinnacle → 其余按顺序
      const books = [...e.bookmakers].sort((a, b) => (a.key === 'pinnacle' ? -1 : b.key === 'pinnacle' ? 1 : 0));
      const odds: OddsSet = { source: 'the-odds-api' };
      for (const b of books) {
        if (!odds['1x2']) {
          const h2h = b.markets.find((m) => m.key === 'h2h')?.outcomes ?? [];
          const get = (n: string) => h2h.find((o) => o.name === n)?.price;
          const H = get(e.home_team), A = get(e.away_team), D = get('Draw');
          if (H && D && A) { odds['1x2'] = { H, D, A }; odds.source = `the-odds-api:${b.key}`; }
        }
        if (!odds.ou) {
          const totals = b.markets.find((m) => m.key === 'totals')?.outcomes ?? [];
          const over = totals.find((o) => o.name === 'Over'), under = totals.find((o) => o.name === 'Under');
          if (over && under && over.point != null) odds.ou = [{ line: over.point, over: over.price, under: under.price }];
        }
      }
      return { home: e.home_team, away: e.away_team, date: e.commence_time.slice(0, 10), odds };
    });
  }
}
