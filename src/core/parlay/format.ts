/**
 * 报告格式化（纯函数）：控制台 / 日志 / 调试面板共用。
 */
import type { MatchPrediction } from '../types.ts';
import type { RecommendationReport } from './recommender.ts';

const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;

export function formatReport(report: RecommendationReport): string {
  const lines: string[] = [];
  lines.push(`生成时间 ${report.generatedAt}｜模型参考日期 ${report.referenceDate}｜比赛 ${report.predictions.length} 场｜候选腿 ${report.legs.length} 条`);
  lines.push('');
  lines.push('【单场预测】');
  for (const p of report.predictions.slice(0, 30)) {
    lines.push(`${p.date} ${p.league}  ${p.home} vs ${p.away}`);
    lines.push(`  期望进球 ${p.lam.toFixed(2)}-${p.mu.toFixed(2)}｜主胜 ${pct(p.p.H)} 平 ${pct(p.p.D)} 客胜 ${pct(p.p.A)}｜最可能比分 ${p.topScores.map((s) => `${s.score}(${pct(s.p)})`).join(' ')}`);
    lines.push(`  置信度 ${pct(p.confidence)}${p.components.market ? `｜市场 主胜 ${pct(p.components.market.H)} 平 ${pct(p.components.market.D)} 客胜 ${pct(p.components.market.A)}` : '｜无赔率'}`);
  }
  lines.push('');
  lines.push('【推荐串关】');
  for (const [style, list] of Object.entries(report.parlays)) {
    lines.push(`■ ${style}`);
    if (list.length === 0) { lines.push('  （无满足约束的组合）'); continue; }
    for (const r of list) {
      lines.push(`  ${r.legs.length} 串 1｜命中概率 ${pct(r.metrics.pSuccess, 1)}｜组合赔率 ${r.metrics.combinedOdds?.toFixed(2) ?? '-'}｜EV ${r.metrics.ev != null ? `${r.metrics.ev >= 0 ? '+' : ''}${(r.metrics.ev * 100).toFixed(1)}%` : '-'}`);
      lines.push(`  建议注码 本金 ${pct(r.stakeFraction, 2)}`);
      for (const l of r.legs) lines.push(`    · ${l.home} vs ${l.away}：${l.label}（${pct(l.prob)}${l.price ? ` @${l.price.toFixed(2)}` : ''}）`);
    }
  }
  if (report.warnings.length) {
    lines.push('');
    lines.push('【提示】');
    for (const w of report.warnings) lines.push(`  ! ${w}`);
  }
  lines.push('');
  lines.push(report.disclaimer);
  return lines.join('\n');
}

export function formatPrediction(p: MatchPrediction): string {
  return `${p.home} vs ${p.away}: ${pct(p.p.H)} / ${pct(p.p.D)} / ${pct(p.p.A)}`;
}
