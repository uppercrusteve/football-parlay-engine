/**
 * React Native / Expo 接入示例。
 * core 包没有任何平台依赖，直接 import 即可；HTTP 走全局 fetch。
 *
 *   npm i football-parlay-engine   （或直接把 src/ 复制进项目）
 */
import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  FootballDataService, MatchPredictor, recommend,
  type RecommendationReport, type RecommendOptions,
} from 'football-parlay-engine';

const MODEL_CACHE_KEY = 'parlay-model-v1';

/** 服务单例：key 可在构建时注入（全部可选，没有 key 也能跑） */
export const footballService = new FootballDataService({
  apiFootballKey: process.env.EXPO_PUBLIC_API_FOOTBALL_KEY,
  footballDataOrgKey: process.env.EXPO_PUBLIC_FOOTBALL_DATA_ORG_KEY,
  oddsApiKey: process.env.EXPO_PUBLIC_ODDS_API_KEY,
});

/** 取模型：优先用本地缓存，离线也能预测；缓存超过 12 小时则后台刷新 */
export async function getPredictorCached(): Promise<MatchPredictor> {
  const cached = await AsyncStorage.getItem(MODEL_CACHE_KEY);
  if (cached) {
    const { savedAt, json } = JSON.parse(cached) as { savedAt: number; json: string };
    if (Date.now() - savedAt < 12 * 3600_000) return MatchPredictor.fromJSON(json);
  }
  const predictor = await footballService.getPredictor({ refit: true });
  await AsyncStorage.setItem(MODEL_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), json: predictor.toJSON() }));
  return predictor;
}

/** Hook：某一天的串关推荐 */
export function useParlayRecommendations(date: string, options: RecommendOptions & { maxOddsCalls?: number } = {}) {
  const [report, setReport] = useState<RecommendationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    const id = ++requestId.current;
    setLoading(true); setError(null);
    (async () => {
      const predictor = await getPredictorCached();
      const { matches } = await footballService.upcoming(date);
      const withOdds = await footballService.attachOdds(matches, options.maxOddsCalls ?? 10);
      const r = recommend(predictor, withOdds, { bankroll: 1000, ...options });
      if (id === requestId.current) setReport(r);
    })()
      .catch((e) => { if (id === requestId.current) setError((e as Error).message); })
      .finally(() => { if (id === requestId.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  return { report, error, loading };
}

/*
// 组件里的用法：
const { report, loading } = useParlayRecommendations('2026-12-09');
report.parlays.safe.map((p) => (
  <View key={p.id}>
    <Text>{p.legs.map((l) => l.label).join(' + ')}</Text>
    <Text>命中概率 {(p.metrics.pSuccess * 100).toFixed(1)}% ｜ 建议 {(p.stakeFraction * 100).toFixed(2)}% 本金</Text>
    {p.explanation.map((line) => <Text key={line}>{line}</Text>)}
  </View>
))
*/
void footballService;
