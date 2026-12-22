/**
 * 球队名称归一化：不同数据源对同一球队的命名不同（"Man City" / "Manchester City" / "Man City FC"）。
 * 流程：去重音符 → 小写 → 去标点 → 常见别名表 → 去 "fc/cf/..." 后缀 → 与已知名称做模糊匹配（Dice 二元组 + 词元包含）。
 */
const ALIASES: Record<string, string> = {
  // 英格兰
  'man city': 'manchester city', 'manchester city fc': 'manchester city', 'manchester city f.c.': 'manchester city',
  'man utd': 'manchester united', 'man united': 'manchester united', 'manchester united fc': 'manchester united', 'manchester utd': 'manchester united',
  'wolves': 'wolverhampton wanderers', 'wolverhampton': 'wolverhampton wanderers',
  'nottm forest': 'nottingham forest', "nott'm forest": 'nottingham forest', 'nottingham forest fc': 'nottingham forest',
  'spurs': 'tottenham hotspur', 'tottenham': 'tottenham hotspur', 'tottenham hotspur fc': 'tottenham hotspur',
  'newcastle': 'newcastle united', 'newcastle utd': 'newcastle united', 'newcastle united fc': 'newcastle united',
  'west ham': 'west ham united', 'west ham utd': 'west ham united', 'west ham united fc': 'west ham united',
  'brighton': 'brighton hove albion', 'brighton and hove albion': 'brighton hove albion', 'brighton & hove albion': 'brighton hove albion',
  'leeds': 'leeds united', 'leeds utd': 'leeds united', 'leicester': 'leicester city', 'leicester city fc': 'leicester city',
  'sheffield utd': 'sheffield united', 'sheffield united fc': 'sheffield united',
  'norwich': 'norwich city', 'norwich city fc': 'norwich city', 'aston villa fc': 'aston villa',
  'crystal palace fc': 'crystal palace', 'everton fc': 'everton', 'chelsea fc': 'chelsea', 'liverpool fc': 'liverpool',
  'arsenal fc': 'arsenal', 'fulham fc': 'fulham', 'brentford fc': 'brentford', 'bournemouth': 'afc bournemouth', 'bournemouth fc': 'afc bournemouth',
  'burnley fc': 'burnley', 'sunderland afc': 'sunderland', 'sunderland fc': 'sunderland', 'hull city': 'hull', 'hull city afc': 'hull',
  'qpr': 'queens park rangers', 'blackburn': 'blackburn rovers', 'blackburn rovers fc': 'blackburn rovers',
  'charlton': 'charlton athletic', 'charlton athletic fc': 'charlton athletic', 'sheffield wed': 'sheffield wednesday', 'sheffield wednesday fc': 'sheffield wednesday',
  'west brom': 'west bromwich albion', 'west bromwich albion fc': 'west bromwich albion', 'wigan': 'wigan athletic', 'wigan athletic fc': 'wigan athletic',
  'derby': 'derby county', 'derby county fc': 'derby county', 'portsmouth fc': 'portsmouth', 'plymouth': 'plymouth argyle',
  'millwall fc': 'millwall', 'preston': 'preston north end', 'preston north end fc': 'preston north end',
  'bristol city fc': 'bristol city', 'coventry': 'coventry city', 'coventry city fc': 'coventry city', 'stoke city fc': 'stoke city', 'stoke': 'stoke city',
  'swansea': 'swansea city', 'swansea city fc': 'swansea city', 'cardiff': 'cardiff city', 'cardiff city fc': 'cardiff city',
  'middlesbrough fc': 'middlesbrough', 'luton': 'luton town', 'luton town fc': 'luton town', 'watford fc': 'watford', 'ipswich': 'ipswich town', 'ipswich town fc': 'ipswich town',
  // 西班牙
  'barcelona': 'fc barcelona', 'fc barcelona': 'fc barcelona', 'barca': 'fc barcelona',
  'real madrid cf': 'real madrid', 'real madrid fc': 'real madrid',
  'atletico madrid': 'atletico madrid', 'atletico de madrid': 'atletico madrid', 'atletico madrid cf': 'atletico madrid',
  'athletic club': 'athletic bilbao', 'athletic bilbao': 'athletic bilbao', 'athletic club bilbao': 'athletic bilbao',
  'real sociedad': 'real sociedad', 'real sociedad cf': 'real sociedad',
  'espanyol': 'espanyol barcelona', 'rcd espanyol': 'espanyol barcelona',
  'betis': 'real betis', 'real betis balompie': 'real betis', 'celta vigo': 'celta vigo', 'rc celta de vigo': 'celta vigo', 'celta': 'celta vigo',
  'las palmas': 'ud las palmas', 'ud las palmas': 'ud las palmas', 'getafe cf': 'getafe', 'getafe': 'getafe',
  'osasuna': 'ca osasuna', 'ca osasuna': 'ca osasuna', 'villarreal cf': 'villarreal', 'villarreal': 'villarreal',
  'valencia cf': 'valencia', 'valencia': 'valencia', 'sevilla fc': 'sevilla', 'sevilla': 'sevilla', 'girona fc': 'girona', 'girona': 'girona',
  'almere': 'almere city', 'mallorca': 'rcd mallorca', 'rcd mallorca': 'rcd mallorca', 'rayo vallecano': 'rayo vallecano',
  'leganes': 'cd leganes', 'cd leganes': 'cd leganes', 'valladolid': 'real valladolid', 'real valladolid cf': 'real valladolid',
  // 德国
  'bayern munich': 'bayern munchen', 'bayern munchen': 'bayern munchen', 'bayern muenchen': 'bayern munchen', 'fc bayern munchen': 'bayern munchen', 'bayern': 'bayern munchen',
  'dortmund': 'borussia dortmund', 'borussia dortmund': 'borussia dortmund', 'bvb': 'borussia dortmund',
  'leverkusen': 'bayer leverkusen', 'bayer leverkusen': 'bayer leverkusen', 'bayer 04 leverkusen': 'bayer leverkusen',
  'gladbach': 'borussia monchengladbach', 'monchengladbach': 'borussia monchengladbach', 'borussia monchengladbach': 'borussia monchengladbach', 'borussia monchengladbach fc': 'borussia monchengladbach',
  'stuttgart': 'vfb stuttgart', 'vfb stuttgart': 'vfb stuttgart', 'frankfurt': 'eintracht frankfurt', 'eintracht frankfurt': 'eintracht frankfurt',
  'koln': 'fc koln', 'fc koln': 'fc koln', 'koeln': 'fc koln', '1 fc koln': 'fc koln',
  'mainz': 'mainz 05', 'mainz 05': 'mainz 05', 'mainz 05 fc': 'mainz 05',
  'freiburg': 'sc freiburg', 'sc freiburg': 'sc freiburg', 'hoffenheim': '1899 hoffenheim', 'tsg 1899 hoffenheim': '1899 hoffenheim', '1899 hoffenheim': '1899 hoffenheim',
  'augsburg': 'fc augsburg', 'fc augsburg': 'fc augsburg', 'werder bremen': 'werder bremen', 'sv werder bremen': 'werder bremen',
  'hamburg': 'hamburger sv', 'hamburger sv': 'hamburger sv', 'hsv': 'hamburger sv',
  'bochum': 'vfl bochum', 'vfl bochum': 'vfl bochum', 'heidenheim': '1 fc heidenheim', '1 fc heidenheim': '1 fc heidenheim',
  'st pauli': 'fc st pauli', 'fc st pauli': 'fc st pauli', 'darmstadt': 'sv darmstadt 98', 'sv darmstadt 98': 'sv darmstadt 98',
  'holstein kiel': 'holstein kiel', 'leipzig': 'rb leipzig', 'rb leipzig': 'rb leipzig', 'rasenballsport leipzig': 'rb leipzig',
  'union berlin': 'fc union berlin', 'fc union berlin': 'fc union berlin', 'schalke': 'schalke 04', 'schalke 04': 'schalke 04', 'fc schalke 04': 'schalke 04',
  // 意大利
  'inter': 'inter milan', 'internazionale': 'inter milan', 'inter milan': 'inter milan', 'fc internazionale': 'inter milan', 'inter milan fc': 'inter milan', 'fc internazionale milano': 'inter milan',
  'ac milan': 'milan', 'milan': 'milan', 'milan fc': 'milan', 'a.c. milan': 'milan',
  'juventus fc': 'juventus', 'juventus': 'juventus', 'juve': 'juventus',
  'napoli': 'napoli', 'ssc napoli': 'napoli', 'napoli fc': 'napoli',
  'roma': 'as roma', 'as roma': 'as roma', 'roma fc': 'as roma', 'associazione sportiva roma': 'as roma',
  'lazio': 'lazio roma', 'lazio roma': 'lazio roma', 'ss lazio': 'lazio roma',
  'atalanta': 'atalanta', 'atalanta bc': 'atalanta', 'atalanta bergamasca': 'atalanta',
  'fiorentina': 'acf fiorentina', 'acf fiorentina': 'acf fiorentina', 'fiorentina fc': 'acf fiorentina',
  'bologna': 'bologna fc', 'bologna fc': 'bologna fc', 'bologna fc 1909': 'bologna fc',
  'torino': 'torino fc', 'torino fc': 'torino fc', 'torino f.c.': 'torino fc',
  'udinese': 'udinese', 'udinese calcio': 'udinese', 'udinese fc': 'udinese',
  'genoa': 'genoa', 'genoa cfc': 'genoa', 'genoa fc': 'genoa', 'cagliari': 'cagliari', 'cagliari calcio': 'cagliari',
  'hellas verona': 'hellas verona', 'verona': 'hellas verona', 'empoli': 'empoli fc', 'empoli fc': 'empoli fc',
  'lecce': 'us lecce', 'us lecce': 'us lecce', 'salernitana': 'salernitana', 'us salernitana': 'salernitana',
  'parma': 'parma calcio', 'parma calcio': 'parma calcio', 'como': 'como 1907', 'como 1907': 'como 1907', 'venezia': 'venezia fc', 'venezia fc': 'venezia fc',
  'monza': 'ac monza', 'ac monza': 'ac monza', 'frosinone': 'frosinone calcio', 'frosinone calcio': 'frosinone calcio', 'sassuolo': 'us sassuolo calcio', 'us sassuolo calcio': 'us sassuolo calcio',
  // 法国
  'psg': 'paris saint germain', 'paris sg': 'paris saint germain', 'paris saint germain': 'paris saint germain', 'paris saint-germain': 'paris saint germain', 'paris saint germain fc': 'paris saint germain',
  'marseille': 'olympique marseille', 'olympique marseille': 'olympique marseille', 'olympique de marseille': 'olympique marseille', 'om': 'olympique marseille',
  'lyon': 'olympique lyonnais', 'olympique lyonnais': 'olympique lyonnais', 'ol': 'olympique lyonnais',
  'monaco': 'as monaco', 'as monaco': 'as monaco', 'as monaco fc': 'as monaco',
  'lille': 'lille osc', 'lille osc': 'lille osc', 'lille osc fc': 'lille osc', 'losc': 'lille osc',
  'nice': 'ogc nice', 'ogc nice': 'ogc nice', 'nantes': 'fc nantes', 'fc nantes': 'fc nantes',
  'lens': 'rc lens', 'rc lens': 'rc lens', 'rennes': 'stade rennais', 'stade rennais': 'stade rennais', 'stade rennais fc': 'stade rennais',
  'strasbourg': 'rc strasbourg', 'rc strasbourg': 'rc strasbourg', 'racing strasbourg': 'rc strasbourg', 'strasbourg alsace': 'rc strasbourg',
  'toulouse': 'toulouse fc', 'toulouse fc': 'toulouse fc', 'montpellier': 'montpellier hsc', 'montpellier hsc': 'montpellier hsc', 'mhsc': 'montpellier hsc',
  'reims': 'stade de reims', 'stade de reims': 'stade de reims', 'brest': 'stade brestois', 'stade brestois': 'stade brestois', 'stade brestois 29': 'stade brestois',
  'le havre': 'le havre ac', 'le havre ac': 'le havre ac', 'metz': 'fc metz', 'fc metz': 'fc metz',
  'saint etienne': 'saint etienne', 'as saint etienne': 'saint etienne', 'asse': 'saint etienne', 'saint-etienne': 'saint etienne',
  'auxerre': 'aj auxerre', 'aj auxerre': 'aj auxerre', 'angers': 'angers sco', 'angers sco': 'angers sco',
  'nantes fc': 'fc nantes', 'paris fc': 'paris fc', 'lorient': 'fc lorient', 'fc lorient': 'fc lorient', 'clermont': 'clermont foot', 'clermont foot': 'clermont foot',
};

const STRIP_TOKENS = new Set(['fc', 'cf', 'sc', 'afc', 'ac', 'as', 'ssc', 'us', 'usv', 'cd', 'ca', 'bk', 'if', 'sk', 'fk', 'af', 'sv', 'vfl', 'vfb', 'tsg', 'rb', 'fussball', 'club', 'de', 'calcio', 'football', 'fotbal', 'futbol']);

/** 去除变音符：正则范围为 U+0300–U+036F（组合附加符号），文件中为字面字符 */
export function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

export function normalizeTeamName(name: string): string {
  let s = stripAccents(name).toLowerCase().replace(/&/g, ' and ').replace(/['’'.]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = ALIASES[s] ?? s;
  const tokens = s.split(' ');
  // 只去掉"结尾处"的俱乐部通称，避免误伤 "Aston Villa" 等
  while (tokens.length > 1 && STRIP_TOKENS.has(tokens[tokens.length - 1])) tokens.pop();
  while (tokens.length > 1 && STRIP_TOKENS.has(tokens[0])) tokens.shift();
  s = tokens.join(' ');
  return ALIASES[s] ?? s;
}

function bigrams(s: string): Set<string> {
  const t = ` ${s} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

export function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const A = bigrams(a), B = bigrams(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size);
}

function tokenSubset(a: string, b: string): boolean {
  const ta = new Set(a.split(' ')), tb = new Set(b.split(' '));
  if (ta.size === tb.size) return false;
  const [small, large] = ta.size < tb.size ? [ta, tb] : [tb, ta];
  for (const t of small) if (!large.has(t)) return false;
  return small.size >= 1;
}

/** 把任意来源的球队名解析为"已知名称"（通常是历史数据里的名称） */
export class TeamNameResolver {
  private known: string[];
  private normalized: Map<string, string>;
  constructor(knownNames: Iterable<string>) {
    this.known = [...new Set([...knownNames])];
    this.normalized = new Map(this.known.map((k) => [normalizeTeamName(k), k]));
  }
  resolve(name: string): { canonical: string; exact: boolean; score: number } {
    const n = normalizeTeamName(name);
    const exact = this.normalized.get(n);
    if (exact) return { canonical: exact, exact: true, score: 1 };
    let best = name, bestScore = 0;
    for (const [nk, orig] of this.normalized) {
      let s = diceSimilarity(n, nk);
      if (tokenSubset(n, nk)) s = Math.max(s, 0.9);
      if (s > bestScore) { bestScore = s; best = orig; }
    }
    return { canonical: bestScore >= 0.82 ? best : name, exact: false, score: bestScore };
  }
}
