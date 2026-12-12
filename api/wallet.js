// GET /api/wallet?owner=<Solana wallet address>
// "Wallet graveyard": reads every SPL token the wallet holds straight from Solana,
// prices them with CoinGecko onchain data and says which ones are dead.

import { makeClient, tokensMulti } from '../lib/coingecko.js';
import { walletTokens, isValidAddress } from '../lib/solana.js';
import { ACTIVE_VOLUME_USD } from '../lib/lifecycle.js';

const MAX_TOKENS = 300;
const STABLES = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

export default async function handler(req, res) {
  const owner = String(req.query?.owner || '').trim();
  if (!isValidAddress(owner)) return res.status(400).json({ error: 'Invalid Solana wallet address' });
  try {
    const holdings = await walletTokens(owner);
    const truncated = holdings.length > MAX_TOKENS;
    const list = holdings.slice(0, MAX_TOKENS);
    const cg = makeClient({ rpm: 300 });
    const market = await tokensMulti(cg, list.map((h) => h.mint));
    const byMint = Object.fromEntries(market.map((m) => [m.address, m]));

    const tokens = list.map((h) => {
      const m = byMint[h.mint];
      if (!m) return { mint: h.mint, amount: h.amount, status: 'ghost', reason: 'No DEX market on CoinGecko' };
      const price = Number(m.price_usd) || 0;
      const vol = Number(m.volume_usd?.h24) || 0;
      const liq = Number(m.total_reserve_in_usd) || 0;
      let status = 'alive';
      let reason = 'Trading normally';
      if (vol < ACTIVE_VOLUME_USD) { status = 'dead'; reason = `Less than $${ACTIVE_VOLUME_USD} traded in 24h`; }
      else if (liq < 5000) { status = 'dying'; reason = 'Liquidity under $5k'; }
      if (STABLES.has(h.mint)) { status = 'alive'; reason = 'Stablecoin'; }
      return {
        mint: h.mint,
        symbol: m.symbol,
        name: m.name,
        image: m.image_url && m.image_url !== 'missing.png' ? m.image_url : null,
        amount: h.amount,
        priceUsd: price,
        valueUsd: Math.round(h.amount * price * 100) / 100,
        volume24hUsd: Math.round(vol),
        liquidityUsd: Math.round(liq),
        fdvUsd: Number(m.fdv_usd) || null,
        status,
        reason,
      };
    }).sort((a, b) => (b.valueUsd || 0) - (a.valueUsd || 0));

    const count = (s) => tokens.filter((t) => t.status === s).length;
    const value = (s) => Math.round(tokens.filter((t) => t.status === s).reduce((x, t) => x + (t.valueUsd || 0), 0) * 100) / 100;
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({
      owner,
      totals: {
        tokens: tokens.length, alive: count('alive'), dying: count('dying'), dead: count('dead'), ghost: count('ghost'),
        valueAlive: value('alive'), valueDying: value('dying'), valueDead: value('dead'),
      },
      truncated,
      tokens,
      attribution: 'Data provided by CoinGecko (https://www.coingecko.com)',
    });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
}
