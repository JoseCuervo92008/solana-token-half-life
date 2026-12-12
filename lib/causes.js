// Cause of death for a dead token, from its hourly lifecycle and, where CoinGecko tracks them,
// its liquidity events. Shared by the daily analysis and the live token checker.
//
// stillborn: never had a single hour with $500 of trading
// rug:       liquidity was removed (>= $1k) from 1h before to 1h after the last real trading hour
//            (only detectable on PumpSwap and Meteora DAMM v2, where CoinGecko tracks liquidity events)
// crash:     fell 70% or more within a single hour in its last 6 hours of trading
// bled:      no final crash, but ended 90%+ below its peak
// faded:     trading dried up before the price fell 90%

import { LIQUIDITY_EVENT_DEXES } from './coingecko.js';

const H = 3600;

export const CAUSES = [
  ['stillborn', 'Stillborn', 'Never had an hour with $500 of trading'],
  ['rug', 'Liquidity pulled', 'Liquidity removed around the last trade'],
  ['crash', 'Crashed', 'Fell 70%+ within one hour in its final hours'],
  ['bled', 'Bled out', 'Ended 90%+ below its peak, with no single crash'],
  ['faded', 'Faded away', 'Trading dried up before the price fell 90%'],
];

/** True when CoinGecko tracks liquidity events for this venue, so a pulled pool can be seen. */
export const tracksLiquidity = (dex) => LIQUIDITY_EVENT_DEXES.has(dex);

/**
 * @param {object} life lifecycle() result
 * @param {{dex?: string, liqRemovals?: Array<[number, number]>|null}} opts
 *   liqRemovals: [[unixSeconds, usd], ...], or null when liquidity events were not checked
 * @returns {null|'stillborn'|'rug'|'crash'|'bled'|'faded'} null while the token is alive
 */
export function causeOfDeath(life, { dex, liqRemovals = null } = {}) {
  if (!life || life.event !== 1) return null;
  if (life.activeHours === 0) return 'stillborn';
  const died = life.diedAt;
  if (tracksLiquidity(dex) && Array.isArray(liqRemovals) && died
    && liqRemovals.some(([t, usd]) => usd >= 1000 && t >= died - 2 * H && t <= died + H)) return 'rug';
  const crash = life.endCrash !== undefined ? life.endCrash : (life.crashInLife ?? life.worstHourChange);
  if (crash != null && crash <= -0.7) return 'crash';
  if ((life.drawdownFromPeak ?? 0) >= 0.9) return 'bled';
  return 'faded';
}
