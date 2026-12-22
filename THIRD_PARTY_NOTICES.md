# Third-Party Notices

本项目原创代码以 MIT License 发布（见 `LICENSE`）。以下第三方材料**不适用** MIT 许可，仍然受其各自条款约束：

- **历史比赛与赔率数据**：`data/2526/*.csv`、`data/2627/*.csv` 来自 [football-data.co.uk](https://www.football-data.co.uk/)，作为回测/离线示例数据随仓库附带；数据版权与再分发条款归原站点所有。
- **可选数据源**：代码适配并可访问 football-data.co.uk、API-Football（API-Sports）、football-data.org、The Odds API、TheSportsDB、FotMob、ClubElo 等第三方服务。其名称、接口与数据受各自服务条款约束；仓库不包含任何私有 API key。`src/providers/theSportsDb.ts` 中的 `123` 是该服务公开文档中的测试用 key，不是私有凭据。
- **开发依赖**（未随仓库打包，版本见 `package-lock.json`）：TypeScript（Apache-2.0）、@types/node（MIT）、tsx（MIT，含 esbuild 等传递依赖，详见 lockfile）。
- 球队、联赛及数据源名称为识别与说明之用，相关商标归其各自权利人所有。
