# Agent 交接文档（AGENT_HANDOFF）

> 给在另一台电脑上继续本项目的 agent。先读这份，再读 `README.md`（功能/算法/回测）与 `docs/resources.md`（数据源清单）。

## 1. 项目是什么

用户需求（原话要点）：找免费高精度足球预测网站 → 汇总所有可用"轮子"→ 做 AI 自动组串推荐 → 代码要能在手机 App 里复用；追加：做一个赔率 ⇄ 中奖概率换算器，可复用；整体打包可复用。

当前实现：`football-parlay-engine` v0.2.0 —— 纯 TypeScript 核心引擎（预测 + 组串 + 换算器）+ 可插拔免费数据源 + 回测脚本 + 零依赖 HTTP 服务。

## 2. 当前状态（2026-12-07 验收通过）

| 检查项 | 命令 | 期望 |
|---|---|---|
| 单元测试 | `node --test "tests/**/*.test.ts"` | 17 pass / 0 fail |
| 类型检查 | `npx tsc --noEmit` | 无输出，退出码 0（需先 `npm install`，仅装 typescript）|
| 端到端（零 key，联网）| `node examples/demo.ts 2026-12-06` | 下载历史 → 拟合 → 46 场预测 → 三种风格串关 |
| 回测（离线，用 `data/`）| `node scripts/backtest.ts` | 训练 2304 场 / 测试 824 场，输出概率质量、校准表、串关模拟 |
| 换算器 CLI | `node examples/odds-cli.ts 2.5` / `--market 2,3.5,4` | 见 README 第 9 节 |
| HTTP 服务 | `node examples/node-server.ts 8787` | `/health` `/dates` `/recommend` `/odds` `/implied` `/ev` `/parlay` |
| 构建与打包 | `npm run build` → `dist/`；`npm pack` → tgz | 已验证 dist 可被 `import()` |

运行引擎**不需要 npm install**（Node ≥ 22.6，直接用类型剥离跑 `.ts`）；只有 `tsc` 类型检查 / `build` 需要 typescript。

## 3. 目录地图

```
src/core/            纯 TS 核心（可整体复制进移动端项目）
  odds.ts            ★ 赔率 ⇄ 概率换算器
  predictor.ts       MatchPredictor：fit → predict → toJSON/fromJSON
  models/            goalModel（Poisson+DC，ADAM）/ elo / form / calibration
  parlay/            legs → joint（联合概率）→ optimizer → staking → recommender
  markets.ts         盘口谓词与概率
src/providers/       数据源适配器；aggregate.ts = FootballDataService（多源聚合）
scripts/backtest.ts  回测
examples/            demo / odds-cli / node-server / react-native(Hook 示例)
tests/               core.test.ts（引擎）odds.test.ts（换算器）
data/{2526,2627}/    回测数据（football-data.co.uk 原始 CSV，1.6MB）
dist/                构建产物（已构建）
docs/resources.md    免费预测网站与数据源汇总
```

## 4. 关键设计决策（改之前先看）

1. **按命中率而不是 EV 组串**。回测显示"模型 EV > 3%"的腿实际 ROI 为负（小 2.5 −17%）：免费模型找不到真实的市场错误定价。因此默认 `rankBy: 'success'`，EV 只做过滤（腿 EV ≥ −12%，串 EV ≥ −15%）和平手裁决；进取风格才按 EV。
2. **所有概率与市场融合**。1X2 在 `predictor` 层融合（权重由校准学出，当前数据上学到市场权重 0.8、Elo 0）；大小球 / BTTS 在 `withPrice()` 融合（`marketWeight` 默认取 `predictor.params.marketWeight`）。联合概率用 IPF 把同场相关结构校准到融合后的边际（`joint.ts`）。改任何一处都要保持口径一致，否则会出现"腿概率 53% 而串概率 64%"这类矛盾（修过一次）。
3. **有赔率时剔除无赔率腿**，否则无赔率腿绕过 EV 过滤霸榜。
4. **无历史数据的联赛**（如希超、德乙）走空模型，概率几乎全来自市场，置信度 ≈ 0.45；稳健风格要求置信度 ≥ 0.6。
5. **自研 Elo 而非 ClubElo**：ClubElo 在本网络不可达；内置实现不依赖外网。
6. **进球模型用 ADAM + 解析梯度**：最早的乘法迭代会发散（主场优势塌缩）。注意防守参数的梯度符号与进攻相同（`x − λ`），曾写反过。
7. 回测里的风格阈值是在同一份 26/27 数据上设定的，存在调优偏差（前半段 ROI 远高于后半段）。**对外只宣传"实际命中 ≈ 预测命中、模型保守"，不要宣传 ROI。**

## 5. 环境坑（本机实测，换机后可能不同）

- npm 全局代理可能指向失效端口（本机 `127.0.0.1:7890` 已死，可用的是 `127.0.0.1:8964`）：安装失败时用 `npm install --proxy http://127.0.0.1:8964 --https-proxy http://127.0.0.1:8964`，不要改用户全局配置。
- Windows curl：`--ssl-no-revoke`（吊销服务器连不上会报 `CRYPT_E_REVOCATION_OFFLINE`）、`-L`（football-data.co.uk 会重定向到无 www 域名）。
- 数据源可达性（2026-12-07）：football-data.co.uk ✅、football-data.org ✅、api-sports ✅、the-odds-api ✅、thesportsdb ✅（测试 key `123`，旧 `3` 已停用）；ClubElo ❌、OpenLigaDB ❌；Forebet/PredictZ/FBref/SoccerStats 403 反爬；FotMob `/api/*` 404。
- football-data.co.uk 当前赛季文件**不含未来赛程**，赛程用 `https://football-data.co.uk/fixtures.csv`（周更，含 Pinnacle/B365/大小球/让球赔率，列名用 `PPH/PPD/PPA`）。
- Node 类型剥离模式不支持构造函数参数属性（`constructor(private x)`）和 `enum`，源码里请避免。

## 6. 下一步（按价值排序）

1. **真实 xG**：用 Understat 页面内嵌 JSON 或 FotMob 的 xG 替代"射正数代理"（`models/form.ts`），预计能提升 Poisson 单模型的准确度。
2. **升班马映射**：当前升班马没有上赛季数据，置信度低；可用下级联赛历史 + 联赛强度系数做映射。
3. **后端定时拟合 + 模型下发**：`predictor.toJSON()` 已支持，缺一个定时任务和缓存层。
4. **杯赛 / 国家队**：当前只建模联赛。
5. **LLM 解释接入**：`applyExplainer(report, explainer)` 钩子已留，LLM 只负责润色，不参与选腿。
6. **更多去水方法对比 / UI 组件**：换算器已有四种去水方法；可补一个 React Native 的换算器 UI 组件。

## 7. 约束

- 对用户如实披露：模型校准良好但无法稳定战胜抽水；串关 ROI 置信区间跨零。
- 合规：输出仅为统计估计，不构成投注建议；未成年人不得参与；使用数据源遵守其条款（ClubElo 要求署名）。
- 不要为了"更好看的回测"而在同一份数据上反复调阈值；若要调，请留出另一段数据验证。
