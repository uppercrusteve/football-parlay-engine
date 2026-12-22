/**
 * 端到端示例（无需任何 API key）：
 *   1. 从 football-data.co.uk 下载两个赛季、六大联赛的历史与未来赛程
 *   2. 拟合模型并自动校准
 *   3. 选最近的一个有比赛的日期，生成三种风格的串关推荐
 *
 *   node examples/demo.ts [YYYY-MM-DD]
 */
import { FootballDataService } from '../src/providers/aggregate.ts';
import { recommend } from '../src/core/parlay/recommender.ts';
import { formatReport } from '../src/core/parlay/format.ts';

async function main(): Promise<void> {
  const service = new FootballDataService(); // 零配置：所有数据源免费
  console.log('下载历史数据（football-data.co.uk）…');
  const history = await service.loadHistory();
  console.log(`  共 ${history.length} 场，联赛：${[...new Set(history.map((m) => m.league))].join(', ')}`);

  const predictor = await service.getPredictor();
  const fit = service.lastFitReport;
  if (fit?.calibration) {
    console.log(`模型校准：Elo 权重 ${fit.calibration.params.eloWeight}，市场权重 ${fit.calibration.params.marketWeight}，温度 ${fit.calibration.params.temperature}`);
  }

  const date = process.argv[2] ?? (await service.fixtureDates())[0];
  if (!date) { console.log('当前赛季文件里没有未来赛程'); return; }
  const { matches, source } = await service.upcoming(date);
  console.log(`\n${date} 赛程 ${matches.length} 场（来源：${source}），含赔率 ${matches.filter((m) => m.odds).length} 场\n`);

  const report = recommend(predictor, matches, { bankroll: 1000, currency: 'CNY' });
  console.log(formatReport(report));
}

main().catch((e) => { console.error(e); process.exit(1); });
