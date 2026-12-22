# football-parlay-engine

[![CI](https://github.com/uppercrusteve/football-parlay-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/uppercrusteve/football-parlay-engine/actions/workflows/ci.yml)

**免费数据 + 自研模型 + 自动组串的足球串关推荐引擎，内置赔率 ⇄ 中奖概率换算器。纯 TypeScript 核心，零平台依赖，可直接在 React Native / Expo / Node / 浏览器复用；Flutter、原生 App 通过附带的零依赖 HTTP 服务调用。**

> 一句话结论：免费公开数据训练出的模型，其概率**校准良好、接近市场水平**，但**无法稳定战胜博彩公司抽水**。本引擎的定位是"高命中率的组串 + 理性注码 + 透明解释"，而不是"稳赚"。回测数据见下文，请如实呈现给你的用户。

---

## 1. 能做什么

| 功能 | 说明 |
|---|---|
| 单场预测 | 期望进球、1X2 概率、比分矩阵、大小球 / BTTS / 让球 / 双胜彩概率、最可能比分、置信度 |
| 自动组串 | 三种风格（稳健 / 均衡 / 进取），2–5 串，自动去重、每场最多一腿、联合命中率精确计算 |
| 价值与注码 | 与市场隐含概率融合后的 EV、分数凯利注码、每日总敞口上限 |
| 可解释 | 每场 / 每串生成中文解释；可选接入 LLM 润色（LLM 不参与选腿） |
| 离线复用 | 模型 `toJSON()` 序列化后存本地，App 端毫秒级预测，无需每次联网 |
| 多源降级 | 有 API key 用 API-Football / football-data.org / The Odds API；没有 key 用 football-data.co.uk（零配置可跑） |
| **赔率换算器** | 任一格式赔率 → 中奖概率百分比；六种赔率格式互转；同一盘口去水（比例 / 幂 / 对数 / Shin）；EV、凯利、串关 |

## 2. 目录结构

```
src/
  core/                 ← 纯 TS、零依赖，可整体复制进任何移动端项目
    types.ts            领域模型（全部可 JSON 序列化）
    math.ts             泊松、Dixon-Coles τ、赔率去水、日期
    odds.ts             赔率 ⇄ 概率换算器（六种格式、去水、EV、凯利）
    models/goalModel.ts 时间衰减 Poisson 攻防强度（ADAM 极大似然 + 高斯先验）+ DC ρ
    models/elo.ts       自研 Elo（替代不可达的 ClubElo）
    models/form.ts      近期状态（射正数作 xG 代理）
    models/calibration.ts 集成权重 / 温度的自动校准，比分矩阵倾斜
    predictor.ts        MatchPredictor：fit → predict → toJSON/fromJSON
    markets.ts          任意盘口 → (x, y) => 赢/走/输 谓词，概率与公平赔率
    parlay/legs.ts      候选腿、赔率映射、市场融合、EV / 凯利
    parlay/joint.ts     联合概率（同场相关 + IPF 校准）、结算
    parlay/optimizer.ts 带剪枝的组合枚举、风格约束、多样性
    parlay/staking.ts   分数凯利、注码上限、每日敞口
    parlay/recommender.ts 一键推荐 + LLM 解释钩子
    parlay/format.ts    报告文本格式化
  providers/            ← 数据源适配器（可插拔，全部可选）
    http.ts             HttpClient 抽象（默认 fetch）、限流、TTL 缓存
    csv.ts / teamNames.ts
    footballDataCoUk.ts 零 key：历史 + 周度赛程（含赔率）
    apiFootball.ts / footballDataOrg.ts / oddsApi.ts / theSportsDb.ts / fotmob.ts
    aggregate.ts        FootballDataService：多源聚合、名称归一、降级、一键推荐
scripts/backtest.ts     样本外前推回测
examples/               demo.ts（零 key 端到端）/ odds-cli.ts（换算器命令行）/ node-server.ts（HTTP 服务）/ react-native.tsx（RN Hook）
tests/                  17 个单元测试（node:test 测试运行器，由 tsx 加载 TypeScript；运行时零依赖）
docs/resources.md       免费预测网站与数据源汇总（含本机验证状态）
```

## 3. 快速开始

```bash
cd football-parlay-engine
npm install                 # 仅 devDependencies（typescript / @types/node / tsx）
npm test                    # 17 个单元测试（tsx --test；Node 20/22/24 均可）
npm run demo -- 2026-12-06  # 零 key 端到端：下载历史 → 拟合 → 赛程 → 推荐
npm run backtest            # 用 data/ 下的两个赛季做样本外回测
npm run typecheck
```

CI 在 Ubuntu 上用 Node 20、22、24 三个版本执行 `npm ci`、`npm test`、`npm run typecheck`、`npm run build`。测试通过 `tsx` 加载 TypeScript，因此 Node 20 也能运行；Node ≥ 22.6 仍可直接用 `node --test "tests/**/*.test.ts"` 运行测试。

零 key 示例（Node）：

```ts
import { FootballDataService } from 'football-parlay-engine';

const service = new FootballDataService();            // 全部免费源，无需配置
const predictor = await service.getPredictor();       // 下载两个赛季 × 六大联赛，拟合并自动校准
const { matches } = await service.upcoming('2026-12-09');
const report = await service.recommend('2026-12-09', { bankroll: 1000 });

for (const [style, list] of Object.entries(report.parlays))
  for (const p of list)
    console.log(style, p.legs.map((l) => `${l.home} vs ${l.away} ${l.label} @${l.price}`).join(' + '),
      `命中 ${(p.metrics.pSuccess * 100).toFixed(1)}%`, `EV ${((p.metrics.ev ?? 0) * 100).toFixed(1)}%`);
```

## 4. 移动端接入

### React Native / Expo —— 直接 import

```ts
import { MatchPredictor, recommend, FootballDataService } from 'football-parlay-engine';
import AsyncStorage from '@react-native-async-storage/async-storage';

// 训练一次（或由后端下发 JSON），本地缓存，离线预测
const predictor = await new FootballDataService().getPredictor();
await AsyncStorage.setItem('model', predictor.toJSON());
const restored = MatchPredictor.fromJSON(await AsyncStorage.getItem('model')!);
const report = recommend(restored, upcomingMatches, { bankroll: 1000 });
```

完整 Hook 示例见 `examples/react-native.tsx`。`core/` 不依赖 Node API，`fetch` 走全局对象；模型 JSON 约 300 KB / 六大联赛，适合 MMKV / SQLite。

### Flutter / 原生 App —— HTTP 服务

```bash
API_FOOTBALL_KEY=xxx node examples/node-server.ts 8787
curl 'http://localhost:8787/recommend?date=2026-12-09&bankroll=1000'
curl 'http://localhost:8787/dates'
```

返回的 `RecommendationReport` 是纯 JSON，端上直接渲染。建议后端每日定时拟合一次并缓存模型，端上只做预测与展示。

### 数据源配置（全部可选）

| Key | 免费额度 | 申请 |
|---|---|---|
| `apiFootballKey` | 100 请求 / 天 | https://www.api-football.com（免费注册）|
| `footballDataOrgKey` | 10 请求 / 分钟 | https://www.football-data.org（免费注册）|
| `oddsApiKey` | 500 credits / 月 | https://the-odds-api.com |
| （无 key）| 历史数据不限、周度赛程含赔率 | football-data.co.uk，开箱即用 |

```ts
new FootballDataService({ apiFootballKey, footballDataOrgKey, oddsApiKey, leagues: ['E0','SP1','D1'] })
```

## 5. 算法说明

1. **进球模型**：`λ = 基准主场进球 · e^h · e^{attack_home} · e^{defense_away}`，按比赛距今天数做半衰期 300 天的指数加权，ADAM 做加权极大似然，对数参数加高斯先验（σ=0.75）稳定赛季初估计；Dixon-Coles ρ 一维网格搜索修正低比分。
2. **Elo**：K=20、主场 +60、净胜球放大，提供独立于 Poisson 的第二路胜负估计。
3. **近期状态**：射正数（HST/AST）作为 xG 的免费代理，半衰期 120 天，带收缩的乘法修正。
4. **集成与校准**：`最终概率 = 温度( (1−wE−wM)·Poisson + wE·Elo + wM·市场隐含 )`。权重与温度在训练集后 30% 上最小化对数损失自动学习；大小球 / BTTS 等盘口同样与市场融合。比分矩阵按目标 1X2 "倾斜"，使所有盘口口径一致。
5. **候选腿**：每场生成 1X2 / 大小球 / BTTS / 双胜彩 / 让球腿，计算 EV、单注凯利；每场按概率保留 top-N。
6. **组串**：带剪枝的 DFS 枚举 2–5 串，每场最多一腿（可开同场串关），风格约束（单腿概率、串命中率、置信度、最低 EV），按命中率（稳健 / 均衡）或 EV（进取）排序，并限制单腿复用次数保证多样性。
7. **联合概率**：跨场独立相乘；同场多腿回到比分矩阵逐格枚举捕捉相关性（如"平局 + 小球"正相关，"主胜 + 小球"负相关），再用 IPF 把每腿边际校准到融合后的概率。
8. **资金管理**：分数凯利（1/4），单串 ≤ 2% 本金，每日总敞口 ≤ 5%；负期望的串只给 0.5% "娱乐小额"并在解释中标注。

## 6. 回测结果（样本外、按比赛日前推）

数据：football-data.co.uk，训练 25/26 赛季 2304 场，测试 26/27 赛季已赛 824 场（英超 / 英冠 / 西甲 / 德甲 / 意甲 / 法甲）。

| 模型 | LogLoss ↓ | Brier ↓ | Accuracy ↑ |
|---|---|---|---|
| 集成（最终） | 0.9795 | 0.1940 | 54.0% |
| Poisson 单模型 | 1.0007 | 0.1984 | 51.6% |
| 市场隐含（Pinnacle，基准） | 0.9760 | 0.1934 | 54.1% |

自动校准学到：Elo 权重 0，市场权重 0.8，温度 1.1 —— **市场是极强的预测器，自研模型的价值在于补全没有盘口的比赛、给出比分 / 大小球等结构化概率，以及组串**。

校准表（节选）：预测 60–70% 的结果实际命中 73.5%，70–85% 实际 89.6% —— 概率略偏保守、无系统性高估。

串关模拟（每比赛日每风格取第 1 串，平注）：

| 风格 | 串数 | 预测命中 | 实际命中 | ROI ± 1.96·SE |
|---|---|---|---|---|
| 稳健 | 43 | 53.5% | 72.1% | +22.6% ± 24.2% |
| 均衡 | 66 | 48.3% | 60.6% | +14.6% ± 24.2% |
| 进取 | 37 | 14.4% | 10.8% | −42.7% ± 54.4% |

**如何解读**：
- 置信区间跨零，且阈值是在同类数据上设定的（前半段 ROI 明显高于后半段），ROI 应视为乐观估计，不要对外宣传盈利。
- 可信的结论是：**实际命中 ≥ 预测命中**，模型是保守的；"稳健"2 串的命中率约 55–70%。
- "价值单腿"（模型 EV > 3%）实际 ROI 为负（小 2.5 −17%），这是免费模型面对锐利盘口的常态，引擎因此默认不按 EV 排序。

## 7. 限制与路线图

- 当前只建模俱乐部联赛（不含杯赛 / 国家队），同一场比赛的伤停、轮换、天气未建模。
- 无赔率时只能按模型概率排序，无法计算 EV 与凯利。
- FotMob / Understat 的非官方接口不稳定，默认不启用。
- 下一步：xG 真实数据替代射正代理、联赛间升班马映射、泊松-二项比分修正、后端定时拟合并下发模型、LLM 解释接入。

## 8. 合规

模型输出仅为统计估计，不构成投注建议，不保证盈利。请遵守所在地法律法规，理性投注，未成年人不得参与。使用各数据源时请遵守其条款并注明来源（如 ClubElo 要求署名）。

## 9. 赔率 ⇄ 中奖概率换算器（`src/core/odds.ts`）

纯函数、零依赖、无 IO，输入赔率即得概率百分比，可在任何端上直接调用。

**给一个赔率 → 中奖概率：**

```ts
import { describeOdds, removeVig, expectedValue, kellyStake } from 'football-parlay-engine';

describeOdds('decimal', 2.5);
// { decimal: 2.5, fractional: '3/2', american: '+150', hongkong: 1.5, malay: -0.667, indonesian: 1.5,
//   impliedProbability: 0.4, breakEvenProbability: 0.4, profitPerUnit: 1.5 }
```

- `impliedProbability = 1 / 欧赔`，是**含抽水**的隐含概率；单个赔率无法去水。
- 要得到"真实概率"，需提供同一盘口的全部赔率并用 `removeVig` 去水：

```ts
removeVig([2.0, 3.5, 4.0], 'shin');
// { probabilities: [0.4908, 0.2728, 0.2365], fairOdds: [2.038, 3.666, 4.229],
//   overround: 1.0357, margin: 0.0357, payoutRatio: 0.9645 }
```

| 方法 | 特点 |
|---|---|
| `proportional` | 比例法，抽水按比例分摊，最简单 |
| `power` | 幂法，介于比例法与 Shin 之间 |
| `shin`（默认） | 考虑内幕交易，把更多抽水归因于冷门，学术上最常用 |
| `logarithmic` | 对冷门折扣最重 |

去水后热门概率：proportional < power < shin < logarithmic。

**六种格式互转**：`toDecimal(format, value)`、`fromDecimal(decimal, format)`、`formatOdds()`、`parseOdds('5/2' | '+150' | '1.85')`（自动识别）。
支持 `decimal` 欧赔、`fractional` 英赔、`american` 美赔、`hongkong` 港赔、`malay` 马来、`indonesian` 印尼。

**其他工具**：`expectedValue(p, o)`、`kellyStake(p, o)`、`breakEvenProbability(o, pushProb?)`、`parlayOdds()`、`parlayProbability()`、`payout()`、`oddsWithMargin()`、`toFraction()`。

**命令行 / HTTP：**

```bash
npm run odds -- 2.5                      # 所有格式 + 隐含概率
npm run odds -- --market 2.0,3.5,4.0     # 去水（默认 shin）
npm run odds -- --prob 0.55 --odds 2.0   # EV / 凯利
curl 'localhost:8787/odds?value=2.5'
curl 'localhost:8787/implied?odds=2,3.5,4&method=shin'
curl 'localhost:8787/ev?prob=0.55&odds=2'
```

## 10. 安装与打包

```bash
npm pack                       # 生成 football-parlay-engine-0.2.0.tgz（自动先 build）
npm install ./football-parlay-engine-0.2.0.tgz   # 在其他项目中安装
```

- 包内含 `dist/`（ESM JS + `.d.ts`，Node ≥ 22.6 / RN / 打包器直接可用）和 `src/`（TS 源码，可通过 `football-parlay-engine/src` 引用）。
- 运行时**零依赖**；`typescript`、`@types/node`、`tsx` 仅为开发期依赖。
- 不想装包也可以直接复制 `src/core/` 到任何 TS 项目（它不依赖 Node API）。

## 11. 许可

本项目原创代码以 MIT License 发布，见 [LICENSE](LICENSE)。`data/` 下的历史数据、可选数据源、开发依赖与商标的第三方条款见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
