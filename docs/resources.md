# 免费足球预测与数据资源汇总（"轮子"清单）

验证日期：2026-12-07，验证环境：本机（Windows，直连 + 本地代理）。"本机状态"一栏仅代表当天从本机网络的可达性，不代表站点本身是否正常。

## 一、预测网站（人工参考 / 半自动）

这类站点有成熟的模型和概率展示，但都有 Cloudflare 级反爬，**不适合作为 App 的自动化数据源**，适合做人工对照与模型校验。若确需采集，需要无头浏览器并评估其服务条款。

| 站点 | 免费程度 | 提供内容 | 本机状态 | 建议用法 |
|---|---|---|---|---|
| Forebet | 免费（有付费去广告） | 1X2 概率、预测比分、场均进球、天气、Kelly | 403 反爬 | 人工对照；其"概率"可作校准参考 |
| PredictZ | 免费 | 1X2 概率、比分、BTTS、150+ 联赛 | 403 反爬 | 人工对照 |
| Infogol | 免费版有限，付费完整 | xG 模型、价值投注发现、Bet tracking | 未验证 | 方法论参考（xG 去运气化）|
| KickForm | 免费 | 基于统计模型的概率与比分 | 未验证 | 人工对照 |
| Soccervista | 免费 | 概率与预测 | 未验证 | 人工对照 |
| WinDrawWin | 免费 | 概率、统计、比分预测 | 未验证 | 人工对照 |
| Betegy | 免费预测页 | 可视化预测 | 未验证 | 人工对照 |
| FotMob | 免费 | xG、赔率、联赛统计（Web / App） | 网页 200，`/api/*` 404 | 人工参考；API 非官方、路径常变 |
| Understat | 免费 | 五大联赛 xG / xGA / xPTS（2014 至今） | 网页 200 | 页面内嵌 JSON 可解析（非官方）|
| FBref | 免费 | StatsBomb/Opta 级详细数据 | 403 反爬 | 人工参考 |
| SoccerStats | 免费 | 联赛统计、主客场分拆 | 403 反爬 | 人工参考 |
| FiveThirtyEight SPI | 已停更（2023） | 开源的 SPI 方法论 | — | 方法参考 |

## 二、数据 API / 数据文件（自动化管线）

| 源 | 免费额度 | 需要 key | 本机状态 | 引擎适配器 | 用途 |
|---|---|---|---|---|---|
| **football-data.co.uk** | 不限（CSV） | 否 | ✅ 200 | `FootballDataCoUkProvider` | **主力训练数据**：20+ 联赛历史结果 + 赔率（Pinnacle / B365 / 均值 / 大小球 / 让球），`fixtures.csv` 提供含赔率的周度赛程 |
| API-Football (api-sports.io) | 100 请求 / 天 | 免费注册 | ✅ 可达（无 key 返回 403）| `ApiFootballProvider` | 赛程、赔率、伤停、统计、官方预测 |
| football-data.org | 10 请求 / 分钟 | 免费注册 | ✅ 200 | `FootballDataOrgProvider` | 赛程、比分、积分榜 |
| The Odds API | 500 credits / 月 | 免费注册 | ✅ 可达（无 key 返回 401）| `OddsApiProvider` | 多家博彩公司赔率（优先 Pinnacle）|
| TheSportsDB | 测试 key `123`（限速） | `123` | ✅ 200 | `TheSportsDbProvider` | 球队 / 联赛元数据、队徽（旧 key `3` 已停用）|
| ClubElo | 免费 CSV（需署名） | 否 | ❌ 本网络不可达（直连超时，代理 502）| 内置 `elo.ts` 替代 | Elo 评分；可达时可作外部对照 |
| OpenLigaDB | 免费 | 否 | ❌ 不可达 | — | 德甲 / 德乙赛程与结果 |
| football-data.co.uk "new" 联赛页 | 免费 | 否 | ✅ `new/Latest_Results.csv` | — | 荷甲 / 葡超 / 土超 等小联赛的最新结果 |

URL 速查：
- 赛季文件：`https://football-data.co.uk/mmz4281/{season}/{league}.csv`（season 如 `2526`；league 如 `E0` `E1` `SP1` `D1` `I1` `F1`）
- 周度赛程（含赔率）：`https://football-data.co.uk/fixtures.csv`
- 最新结果（小联赛）：`https://football-data.co.uk/new/Latest_Results.csv`
- ClubElo（可达时）：`http://api.clubelo.com/YYYY-MM-DD`

## 三、开源轮子（模型实现参考）

| 项目 | 语言 | 内容 | 备注 |
|---|---|---|---|
| opisthokonta/goalmodels | Python | Dixon-Coles 等进球模型 | 本引擎的 ρ 修正思路同源 |
| penaltyblog | Python | Poisson / Dixon-Coles / Elo / 凯利 | 文档完善，适合做交叉验证 |
| clubelo (CRAN) | R | 读取 ClubElo 数据 | — |
| openfootball / football.json | JSON | 开放联赛数据 | 可作额外训练数据 |
| Dixon & Coles (1997)、Maher (1982)、Kelly (1956)、Shin (1993) | 论文 | 模型 / 资金 / 去水 | 本引擎分别实现了前两者与 Kelly，去水用比例法 |

## 四、接入建议

1. **零成本起步**：只用 football-data.co.uk。训练数据充足，`fixtures.csv` 自带赔率，周五 / 周二更新；缺点是赛程只覆盖未来一周左右。
2. **需要更早的赛程**：注册 API-Football 免费 key（100 次 / 天足够：1 次拉全天赛程 + 若干次拉赔率）。
3. **需要多家赔率对比**：加 The Odds API（500 credits / 月，按需调用）。
4. **预测网站**：只做人工对照，不进自动化管线。
