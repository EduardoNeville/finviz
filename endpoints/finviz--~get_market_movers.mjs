// Market movers = one of Finviz's allowed preset screener lists.
import { fetchHtml, screenerPath, ToolError } from '../lib/http.mjs';
import { screenerProps, stockRows, moverPreset } from '../lib/screener.mjs';

export const id = 'finviz--~get_market_movers';

const MOVER_TYPES = ['gainers', 'losers', 'most_active', 'unusual_volume', 'most_volatile'];

export async function run({ mover_type } = {}) {
  const preset = moverPreset(mover_type);
  if (!preset) {
    throw new ToolError('invalid_input', `unsupported mover_type '${mover_type}'; supported: ${MOVER_TYPES.join(', ')}`, {
      supported: MOVER_TYPES,
    });
  }
  const { total, items } = stockRows(screenerProps(await fetchHtml(screenerPath(preset))));
  return { mover_type: preset, count: items.length, total, items };
}
