// Screener results: only Finviz's robots.txt-allowed preset lists are fetchable,
// so arbitrary filter codes are a documented gap rather than a silent fallback.
import { fetchHtml, screenerPath, PRESETS, PRESET_NAMES, ToolError } from '../lib/http.mjs';
import { screenerProps, stockRows } from '../lib/screener.mjs';

export const id = 'finviz--~get_screener_results';

// Accept a preset by name ('topgainers'), with the `s=` prefix ('s=ta_topgainers')
// or by its raw code ('ta_topgainers'). Anything else is an arbitrary filter.
function presetFrom(raw) {
  const q = String(raw).trim().toLowerCase().replace(/^s=/, '');
  if (!q) return null;
  return PRESET_NAMES.includes(q) ? q : PRESET_NAMES.find((n) => PRESETS[n].s === q) ?? null;
}

export async function run({ filters } = {}) {
  const raw = String(filters ?? '').trim();
  const preset = raw ? presetFrom(raw) : null;
  if (raw && !preset) {
    throw new ToolError('unsupported_filter', `finviz robots.txt disallows arbitrary /screener?* queries; supported presets: ${PRESET_NAMES.join(', ')}`, {
      supported: PRESET_NAMES,
    });
  }
  const { total, items } = stockRows(screenerProps(await fetchHtml(preset ? screenerPath(preset) : '/screener/stocks')));
  return { filters: preset, count: items.length, total, items };
}
