/** What the design form remembers. */
import { DEFAULTS, reachesOut, type Style } from './holder';
import { BOARDS, type Board, type BoardId } from './pegs';

export type Settings = Omit<typeof DEFAULTS, 'label' | 'bed'> & {
  text: string; boardId: BoardId; custom: Board; thick: Partial<Record<BoardId, number>>; smooth: number; name: string;
  bedX: number; bedY: number; bedZ: number;
};
export const STYLES: Record<Style, { name: string; text: string; icon: string }> = {
  hooks: { name: 'Hooks', text: 'Two arms either side of the handle, or one up between the handles of pliers.',
    icon: '<path class="t" d="M6 6h20v5H6zM14 11h4v18h-4z"/><path class="h" d="M7 13h5v7H7zM20 13h5v7h-5z"/>' },
  loop: { name: 'Loop or cup', text: 'A collar shaped to the tool. Drag it below the tip to close it into a cup.',
    icon: '<path class="t" d="M12 3h8v13h-2v13h-4V16h-2z"/><path class="h" d="M8 11h16v9H8z"/>' },
  sleeve: { name: 'Grip and cup', text: 'A cup under the tip and a grip higher up. For pencils, pens and other straight tools.',
    icon: '<path class="t" d="M14 2h4v23l-2 3-2-3z"/><path class="h" d="M10 10h12v5H10zM10 23h12v7H10z"/>' },
  cradle: { name: 'Shaped cradle', text: 'Follows the outline flat against the board, with lips over the front.',
    icon: '<path class="t" d="M9 3h14l-4 12v14h-6V15z"/><path class="h" d="M7 9h5l2 6v5h-5zM25 9h-5l-2 6v5h5z"/>' },
  tray: { name: 'Open tray', text: 'Follows the whole outline. Magnets hold the tool in.',
    icon: '<path class="h" d="M5 2h22v11h-6v17H11V13H5z"/><path class="t" d="M8 5h16v5h-6v17h-4V10H8z"/>' },
};
const { label: _label, bed: _bed, ...BASE } = DEFAULTS;
export const FRESH: Settings = { ...BASE, text: '', boardId: 'us14', custom: { ...BOARDS.custom.board }, thick: {}, smooth: 0.6, name: '', bedX: 220, bedY: 220, bedZ: 250 };

const ALLOWED: Partial<Record<keyof Settings, readonly string[]>> = {
  boardId: Object.keys(BOARDS), mount: ['separate', 'fused', 'flat'], section: ['round', 'flat'], seat: ['round', 'flat'], hookAt: ['outside', 'inside', 'guarded'],
};
const size = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Settings from an earlier version or a file, brought up to date. Anything that makes no sense falls back to the default. */
export function upgrade(saved: unknown): Settings {
  const s = (typeof saved === 'object' && saved !== null ? saved : {}) as Record<string, unknown>;
  const n: Record<string, unknown> = { ...FRESH, thick: {}, custom: { ...FRESH.custom } };
  for (const [key, usual] of Object.entries(FRESH)) {
    const v = s[key], ok = ALLOWED[key as keyof Settings];
    if (typeof usual === 'object' || typeof v !== typeof usual || (typeof v === 'number' && !Number.isFinite(v)) || (ok && !ok.includes(v as string))) continue;
    n[key] = v;
  }
  const out = n as unknown as Settings;
  if (!(out.style in STYLES)) out.style = 'loop'; // the old closed pocket
  if (reachesOut(out.style)) out.magnets = 0;
  const custom = (s.custom ?? {}) as Record<string, unknown>, thick = (s.thick ?? {}) as Record<string, unknown>;
  for (const k of ['pitch', 'hole', 'slot', 'thickness'] as const) { const v = custom[k]; if (size(v)) out.custom[k] = v; }
  for (const k of Object.keys(BOARDS) as BoardId[]) { const v = thick[k]; if (size(v)) out.thick[k] = v; }
  return out;
}

export function remembered(): Settings {
  try {
    return { ...upgrade(JSON.parse(localStorage.getItem('holder-settings') ?? '{}')), name: '', text: '', count: 1, spacing: 0 };
  } catch {
    return upgrade({});
  }
}
export function remember(s: Settings): void {
  try { localStorage.setItem('holder-settings', JSON.stringify(s)); } catch { /* private mode */ }
}
