/**
 * football-parlay-engine —— 公共 API
 *
 * 移动端复用方式：
 *   React Native / Expo：  import { MatchPredictor, recommend } from 'football-parlay-engine'   （core 无平台依赖）
 *   Flutter / 原生 App：   用 Node 跑同一个包，包一层 HTTP/GRPC 服务，或把 predict 的 JSON 结果下发到端上缓存
 */
export * from './core/types.ts';
export * from './core/math.ts';
export * from './core/odds.ts';
export * from './core/predictor.ts';
export * from './core/markets.ts';
export * from './core/models/goalModel.ts';
export * from './core/models/elo.ts';
export * from './core/models/form.ts';
export * from './core/models/calibration.ts';
export * from './core/parlay/legs.ts';
export * from './core/parlay/joint.ts';
export * from './core/parlay/optimizer.ts';
export * from './core/parlay/staking.ts';
export * from './core/parlay/recommender.ts';
export * from './core/parlay/format.ts';
export * from './providers/http.ts';
export * from './providers/csv.ts';
export * from './providers/teamNames.ts';
export * from './providers/footballDataCoUk.ts';
export * from './providers/apiFootball.ts';
export * from './providers/footballDataOrg.ts';
export * from './providers/oddsApi.ts';
export * from './providers/theSportsDb.ts';
export * from './providers/fotmob.ts';
export * from './providers/aggregate.ts';
