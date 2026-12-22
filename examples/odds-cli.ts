/**
 * 赔率 ⇄ 概率 换算器（命令行）
 *
 *   node examples/odds-cli.ts 2.5                       单个赔率：六种格式 + 隐含概率 + 盈亏平衡
 *   node examples/odds-cli.ts +150                      自动识别美赔 / 英赔（5/2）/ 欧赔
 *   node examples/odds-cli.ts 0.85 --format hongkong    指定格式：decimal|fractional|american|hongkong|malay|indonesian
 *   node examples/odds-cli.ts --market 2.0,3.5,4.0      同一盘口去水（默认 shin），可加 --method proportional|power|logarithmic
 *   node examples/odds-cli.ts --prob 0.55 --odds 2.0    期望收益 / 凯利注码 / 盈亏平衡
 *   node examples/odds-cli.ts --parlay 1.8,2.1,1.6 --probs 0.6,0.5,0.65   串关组合赔率与命中概率
 */
import {
  describeOdds, parseOdds, removeVig, expectedValue, kellyStake, breakEvenProbability,
  parlayOdds, parlayProbability, percent, payout, ODDS_FORMAT_LABELS, type OddsFormat, type VigMethod,
} from '../src/core/odds.ts';

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const list = (s: string | undefined) => (s ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x));

if (args.length === 0 || args.includes('--help')) {
  console.log('用法见文件头部注释；示例：node examples/odds-cli.ts 2.5 | --market 2,3.5,4 | --prob 0.55 --odds 2');
  process.exit(0);
}

if (flag('--market')) {
  const odds = list(flag('--market'));
  const method = (flag('--method') ?? 'shin') as VigMethod;
  const r = removeVig(odds, method);
  console.log(`盘口 ${odds.join(' / ')}  去水方法：${method}`);
  console.log(`抽水 ${percent(r.margin)}  overround ${r.overround.toFixed(4)}  返还率 ${percent(r.payoutRatio)}`);
  console.log('结果       原始隐含     真实概率     公平赔率');
  odds.forEach((o, i) => console.log(`${String(o).padEnd(10)}  ${percent(1 / o).padStart(9)}    ${percent(r.probabilities[i]).padStart(9)}     ${r.fairOdds[i].toFixed(3)}`));
  process.exit(0);
}

if (flag('--prob') && flag('--odds')) {
  const p = Number(flag('--prob')), o = Number(flag('--odds'));
  const ev = expectedValue(p, o), k = kellyStake(p, o);
  console.log(`模型概率 ${percent(p)}  赔率 ${o}  盈亏平衡 ${percent(breakEvenProbability(o))}`);
  console.log(`期望收益 ${ev >= 0 ? '+' : ''}${percent(ev)}  凯利比例 ${k >= 0 ? percent(k) : '（负值：不应下注）'}`);
  if (flag('--stake')) console.log(`注额 ${flag('--stake')} → 赢可得 ${JSON.stringify(payout(Number(flag('--stake')), o))}`);
  process.exit(0);
}

if (flag('--parlay')) {
  const odds = list(flag('--parlay'));
  const probs = list(flag('--probs'));
  const o = parlayOdds(odds);
  console.log(`组合赔率 ${o.toFixed(3)}  (= ${odds.join(' × ')})`);
  if (probs.length === odds.length) {
    const p = parlayProbability(probs);
    console.log(`独立命中概率 ${percent(p)}  期望收益 ${(p * o - 1 >= 0 ? '+' : '') + percent(p * o - 1)}`);
  }
  process.exit(0);
}

const input = args.find((a) => !a.startsWith('--') && !['decimal', 'fractional', 'american', 'hongkong', 'malay', 'indonesian', 'proportional', 'power', 'logarithmic', 'shin'].includes(a) && !/^\d+(\.\d+)?$/.test(flag('--format') ?? '') ) ?? args[0];
const fmt = flag('--format') as OddsFormat | undefined;
const parsed = parseOdds(input, fmt);
const d = describeOdds(parsed.format, input);
console.log(`输入 ${input}（${ODDS_FORMAT_LABELS[parsed.format]}）`);
console.log(`欧赔 ${d.decimal}  英赔 ${d.fractional}  美赔 ${d.american}  港赔 ${d.hongkong.toFixed(3)}  马来 ${d.malay.toFixed(3)}  印尼 ${d.indonesian.toFixed(3)}`);
console.log(`隐含中奖概率 ${percent(d.impliedProbability)}（含抽水；单个赔率无法去水，同一盘口全部赔率请用 --market）`);
console.log(`盈亏平衡：你的估计概率高于 ${percent(d.breakEvenProbability)} 才有正期望；每 1 单位赢 ${d.profitPerUnit.toFixed(3)}`);
