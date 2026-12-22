import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toDecimal, fromDecimal, formatOdds, parseOdds, describeOdds, removeVig, fairOdds, oddsWithMargin,
  expectedValue, kellyStake, breakEvenProbability, parlayOdds, parlayProbability, payout, toFraction, payoutRatio, settle,
} from '../src/core/odds.ts';

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('odds: 六种格式互转（以欧赔 2.50 为基准）', () => {
  close(toDecimal('decimal', 2.5), 2.5);
  close(toDecimal('fractional', '3/2'), 2.5);
  close(toDecimal('american', '+150'), 2.5);
  close(toDecimal('american', -150), 1 + 100 / 150);
  close(toDecimal('hongkong', 1.5), 2.5);
  close(toDecimal('indonesian', 1.5), 2.5);
  close(toDecimal('indonesian', -1.5), 1 + 1 / 1.5);
  close(toDecimal('malay', -1 / 1.5), 2.5);
  close(toDecimal('malay', 0.5), 1.5);
  assert.equal(formatOdds(2.5, 'fractional'), '3/2');
  assert.equal(formatOdds(2.5, 'american'), '+150');
  assert.equal(formatOdds(1.5, 'american'), '-200');
  assert.equal(formatOdds(1.5, 'malay'), '0.5');
  close(Number(fromDecimal(1.5, 'indonesian')), -2);
  assert.equal(formatOdds(1.5, 'hongkong'), '0.5');
  // 往返
  for (const d of [1.01, 1.25, 1.5, 1.91, 2.0, 2.5, 3.4, 8, 101]) {
    close(toDecimal('american', fromDecimal(d, 'american')), d, 0.01);
    close(toDecimal('malay', fromDecimal(d, 'malay')), d, 1e-9);
    close(toDecimal('indonesian', fromDecimal(d, 'indonesian')), d, 1e-9);
    close(toDecimal('hongkong', fromDecimal(d, 'hongkong')), d, 1e-9);
  }
  // 常见英赔表
  assert.equal(formatOdds(1.5, 'fractional'), '1/2');
  assert.equal(formatOdds(3.0, 'fractional'), '2/1');
  assert.equal(formatOdds(1.1, 'fractional'), '1/10');
  assert.equal(formatOdds(1.4, 'fractional'), '2/5');
});

test('odds: 自动解析与描述', () => {
  assert.deepEqual(parseOdds('5/2'), { format: 'fractional', decimal: 3.5 });
  assert.equal(parseOdds('+120').format, 'american');
  assert.equal(parseOdds('-120').decimal, 1 + 100 / 120);
  assert.equal(parseOdds('1,85').decimal, 1.85);
  assert.throws(() => parseOdds('0.85')); // 0.85 不是合法欧赔，需显式指定格式
  close(parseOdds('0.85', 'hongkong').decimal, 1.85);
  const d = describeOdds('decimal', 2.0);
  close(d.impliedProbability, 0.5);
  close(d.breakEvenProbability, 0.5);
  assert.equal(d.american, '+100');
  close(d.profitPerUnit, 1);
  assert.throws(() => toDecimal('decimal', 1), RangeError);
  assert.throws(() => toDecimal('malay', 1.5), RangeError);
});

test('odds: 去水 —— 均等盘口应为 50/50', () => {
  for (const m of ['proportional', 'power', 'logarithmic', 'shin'] as const) {
    const r = removeVig([1.95, 1.95], m);
    close(r.probabilities[0], 0.5); close(r.probabilities[1], 0.5);
    close(r.overround, 2 / 1.95);
    close(r.margin, 2 / 1.95 - 1);
    close(r.payoutRatio, 1.95 / 2);
    close(r.fairOdds[0], 2);
  }
  // 三项盘口：概率和为 1；去水后热门概率：proportional < power < shin < logarithmic（抽水更多归因于冷门）
  const odds = [2.0, 3.5, 4.0];
  const prop = removeVig(odds, 'proportional');
  const power = removeVig(odds, 'power');
  const shin = removeVig(odds, 'shin');
  const log = removeVig(odds, 'logarithmic');
  for (const r of [prop, power, shin, log]) close(r.probabilities.reduce((a, b) => a + b, 0), 1);
  assert.ok(prop.probabilities[0] < power.probabilities[0] && power.probabilities[0] < shin.probabilities[0] && shin.probabilities[0] < log.probabilities[0],
    `热门概率顺序错误：${[prop, power, shin, log].map((r) => r.probabilities[0].toFixed(4)).join(' < ')}`);
  assert.ok(shin.probabilities[2] < prop.probabilities[2]);
  assert.ok(shin.probabilities[0] > shin.probabilities[1] && shin.probabilities[1] > shin.probabilities[2]);
  assert.ok(log.probabilities[0] > log.probabilities[1] && log.probabilities[1] > log.probabilities[2]);
  close(payoutRatio(odds), 1 / (0.5 + 1 / 3.5 + 0.25));
  // 无抽水盘口：原样返回
  const fair = removeVig([2, 4, 4]);
  close(fair.probabilities[0], 0.5); close(fair.probabilities[1], 0.25);
});

test('odds: 概率 → 赔率、抽水、EV、凯利、盈亏平衡', () => {
  close(fairOdds(0.25), 4);
  const withMargin = oddsWithMargin([0.5, 0.5], 0.05);
  close(withMargin[0], 1 / (0.5 * 1.05));
  close(expectedValue(0.55, 2.0), 0.1);
  close(kellyStake(0.55, 2.0), 0.1);
  close(kellyStake(0.5, 2.0), 0);
  assert.ok(kellyStake(0.45, 2.0) < 0);
  close(breakEvenProbability(2.0), 0.5);
  close(breakEvenProbability(2.0, 0.1), 0.45);
  close(parlayOdds([2, 1.5, 3]), 9);
  close(parlayProbability([0.5, 0.6, 0.3]), 0.09);
  assert.deepEqual(payout(100, 2.5), { stake: 100, profit: 150, total: 250 });
  assert.deepEqual(settle(1000, 0.01, 2, true), { bankroll: 1010, pnl: 10 });
  assert.deepEqual(settle(1000, 0.01, 2, false), { bankroll: 990, pnl: -10 });
  assert.deepEqual(settle(1000, 0.01, 2, false, true), { bankroll: 1000, pnl: 0 });
  assert.deepEqual(toFraction(1.5), { numerator: 3, denominator: 2, error: 0 });
});
