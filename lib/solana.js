// Tiny Solana JSON-RPC helper (no dependencies).

const DEFAULT_RPC = 'https://api.mainnet-beta.solana.com';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export function rpcUrl() {
  return process.env.SOLANA_RPC_URL || DEFAULT_RPC;
}

export async function rpc(method, params, { retries = 4 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`RPC ${res.status}`);
      const j = await res.json();
      if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      if (attempt >= retries) throw e;
      await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
    }
  }
}

/**
 * Read SPL mint accounts straight from Solana: mint authority, freeze authority,
 * supply, decimals and which token program owns the mint (classic vs Token-2022).
 */
export async function getMints(mints) {
  const out = {};
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100);
    const r = await rpc('getMultipleAccounts', [chunk, { encoding: 'jsonParsed' }]);
    r.value.forEach((acc, idx) => {
      const mint = chunk[idx];
      const info = acc?.data?.parsed?.info;
      if (!acc || !info) { out[mint] = null; return; }
      const exts = info.extensions?.map((e) => e.extension) || [];
      out[mint] = {
        program: acc.owner === TOKEN_2022_PROGRAM ? 'token-2022' : acc.owner === TOKEN_PROGRAM ? 'spl-token' : acc.owner,
        mintAuthority: info.mintAuthority || null,
        freezeAuthority: info.freezeAuthority || null,
        decimals: info.decimals,
        supply: info.supply,
        extensions: exts,
      };
    });
  }
  return out;
}

/** All fungible token balances of a wallet (both token programs). */
export async function walletTokens(owner) {
  const byMint = {};
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const r = await rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }]);
    for (const a of r.value || []) {
      const info = a.account?.data?.parsed?.info;
      const amt = info?.tokenAmount;
      if (!info || !amt) continue;
      if (amt.decimals === 0 && amt.amount === '1') continue; // skip NFTs
      const ui = Number(amt.uiAmountString ?? amt.uiAmount ?? 0);
      if (!(ui > 0)) continue;
      byMint[info.mint] = (byMint[info.mint] || 0) + ui;
    }
  }
  return Object.entries(byMint).map(([mint, amount]) => ({ mint, amount }));
}

export function isValidAddress(s) {
  return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}
