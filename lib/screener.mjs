// Finviz's current screener pages render a `data-ssr-props` JSON island with
// typed rows. Parsing that is far more stable than the HTML cards around it.
import { ToolError } from './http.mjs';

export function screenerProps(html) {
  for (const m of String(html).matchAll(/<script[^>]*data-ssr-props="[^"]*"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const d = JSON.parse(m[1]);
      if (d && d.data && Array.isArray(d.data.rows)) return d;
    } catch {
      // not the island we want; keep looking
    }
  }
  throw new ToolError('upstream_invalid', 'screener data island not found');
}

export function stockRows(props) {
  const profiles = props.blocks?.profiles || {};
  const rows = props.data?.rows || [];
  const items = rows.map((r) => {
    const t = r.text || {};
    const n = r.numbers || {};
    // marketCap is in millions on this page (49,819.70 for a ~$49.8B company).
    const mc = typeof n.marketCap === 'number' ? Math.round(n.marketCap * 1e6) : null;
    return {
      ticker: t.ticker ?? null,
      company: t.company ?? null,
      sector: t.sector ?? profiles[t.ticker]?.sector ?? null,
      industry: t.industry ?? profiles[t.ticker]?.industry ?? null,
      exchange: t.exchange ?? profiles[t.ticker]?.exchange ?? null,
      market_cap: mc,
      pe: typeof n.PE === 'number' ? n.PE : null,
      price: typeof n.price === 'number' ? n.price : null,
      change_pct: typeof n.change === 'number' ? n.change : null,
      volume: typeof n.volume === 'number' ? n.volume : null,
    };
  });
  return { total: props.data?.totalCount ?? items.length, items };
}

const MOVER_ALIASES = {
  gainer: 'topgainers', gainers: 'topgainers', top_gainers: 'topgainers', topgainers: 'topgainers',
  loser: 'toplosers', losers: 'toplosers', top_losers: 'toplosers', toplosers: 'toplosers',
  active: 'mostactive', most_active: 'mostactive', mostactive: 'mostactive', volume: 'mostactive',
  unusual: 'unusualvolume', unusual_volume: 'unusualvolume', unusualvolume: 'unusualvolume',
  volatile: 'mostvolatile', most_volatile: 'mostvolatile', mostvolatile: 'mostvolatile',
};

export function moverPreset(raw) {
  const key = String(raw ?? 'gainers').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return MOVER_ALIASES[key] ?? null;
}
