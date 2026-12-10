/**
 * FahrrAdam — Curated SF-Symbols-inspired SVG icon library.
 * Zero emojis, uniform stroke geometry, accessible by default (aria-hidden).
 */

export type IconName =
  | 'navigation'
  | 'compass'
  | 'north'
  | 'layers'
  | 'traffic-light'
  | 'fit-bounds'
  | 'locate'
  | 'swap'
  | 'plus'
  | 'close'
  | 'search'
  | 'help'
  | 'trash'
  | 'share'
  | 'download'
  | 'code'
  | 'star'
  | 'star-filled'
  | 'sliders'
  | 'route'
  | 'gauge'
  | 'volume-on'
  | 'volume-off'
  | 'sun'
  | 'play'
  | 'pause'
  | 'chevron-left'
  | 'chevron-right'
  | 'chevron-down'
  | 'list'
  | 'alert'
  | 'check'
  | 'mountain'
  | 'pin'
  | 'refresh'
  | 'bike'
  | 'walk'
  | 'moon'
  | 'monitor'
  | 'repeat'
  | 'radar'
  | 'recenter'
  | 'arrow-up-right'
  | 'clock';

const ICON_PATHS: Record<IconName, string> = {
  navigation:
    '<polygon points="3 11 22 2 13 21 11 13 3 11" fill="currentColor" stroke="currentColor" stroke-width="1.6"/>',
  compass:
    '<circle cx="12" cy="12" r="9.25"/><polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" fill="currentColor" stroke="none"/>',
  north:
    '<path d="M12 19V5"/><path d="M6.5 10.5L12 5l5.5 5.5"/>',
  layers:
    '<polygon points="12 3 2.75 8 12 13 21.25 8 12 3"/><polyline points="2.75 12.5 12 17.5 21.25 12.5"/><polyline points="2.75 16.75 12 21.75 21.25 16.75"/>',
  'traffic-light':
    '<rect x="7.5" y="2.5" width="9" height="19" rx="4.5"/><circle cx="12" cy="7.2" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="16.8" r="1.4" fill="currentColor" stroke="none"/>',
  'fit-bounds':
    '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  locate:
    '<circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7"/><line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/>',
  swap:
    '<path d="M8 4v16"/><path d="M4.5 7.5L8 4l3.5 3.5"/><path d="M16 20V4"/><path d="M12.5 16.5L16 20l3.5-3.5"/>',
  plus:
    '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  close:
    '<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/>',
  search:
    '<circle cx="10.75" cy="10.75" r="6.75"/><line x1="20.25" y1="20.25" x2="15.65" y2="15.65"/>',
  help:
    '<circle cx="12" cy="12" r="9.25"/><path d="M9.4 9.3a2.7 2.7 0 0 1 5.2.9c0 1.8-2.6 2.3-2.6 3.8"/><circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none"/>',
  trash:
    '<polyline points="4 7 20 7"/><path d="M9 7V4.75A1.75 1.75 0 0 1 10.75 3h2.5A1.75 1.75 0 0 1 15 4.75V7"/><path d="M6.5 7l.9 12.2A2 2 0 0 0 9.4 21h5.2a2 2 0 0 0 2-1.8L17.5 7"/>',
  share:
    '<path d="M12 3v12"/><polyline points="7.5 7.5 12 3 16.5 7.5"/><path d="M5 13v5.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V13"/>',
  download:
    '<path d="M12 4v11"/><polyline points="7.5 10.5 12 15 16.5 10.5"/><path d="M4.5 19.5h15"/>',
  code:
    '<polyline points="8.5 7 3.5 12 8.5 17"/><polyline points="15.5 7 20.5 12 15.5 17"/>',
  star:
    '<polygon points="12 3 14.85 8.75 21.2 9.68 16.6 14.15 17.68 20.5 12 17.5 6.32 20.5 7.4 14.15 2.8 9.68 9.15 8.75 12 3"/>',
  'star-filled':
    '<polygon points="12 3 14.85 8.75 21.2 9.68 16.6 14.15 17.68 20.5 12 17.5 6.32 20.5 7.4 14.15 2.8 9.68 9.15 8.75 12 3" fill="currentColor"/>',
  sliders:
    '<line x1="4" y1="6.5" x2="20" y2="6.5"/><circle cx="9" cy="6.5" r="2.2" fill="var(--bg-card, #fff)"/><line x1="4" y1="12" x2="20" y2="12"/><circle cx="15.5" cy="12" r="2.2" fill="var(--bg-card, #fff)"/><line x1="4" y1="17.5" x2="20" y2="17.5"/><circle cx="10.5" cy="17.5" r="2.2" fill="var(--bg-card, #fff)"/>',
  route:
    '<circle cx="6.25" cy="18.25" r="2.5"/><circle cx="17.75" cy="5.75" r="2.5"/><path d="M8.75 18.25h4.5a3.5 3.5 0 0 0 0-7h-2.5a3.5 3.5 0 0 1 0-7h4.5"/>',
  gauge:
    '<path d="M4.8 17.5a8.5 8.5 0 1 1 14.4 0"/><path d="M12 13.5l4-4"/><circle cx="12" cy="14" r="1.35" fill="currentColor" stroke="none"/>',
  'volume-on':
    '<polygon points="11 5.5 6.2 9.3 3 9.3 3 14.7 6.2 14.7 11 18.5 11 5.5" fill="currentColor" stroke="currentColor" stroke-width="1.5"/><path d="M15.2 8.8a4.6 4.6 0 0 1 0 6.4"/><path d="M18.2 6.2a8.2 8.2 0 0 1 0 11.6"/>',
  'volume-off':
    '<polygon points="11 5.5 6.2 9.3 3 9.3 3 14.7 6.2 14.7 11 18.5 11 5.5" fill="currentColor" stroke="currentColor" stroke-width="1.5"/><line x1="15.5" y1="9" x2="21" y2="15"/><line x1="21" y1="9" x2="15.5" y2="15"/>',
  sun:
    '<circle cx="12" cy="12" r="4"/><line x1="12" y1="2.5" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="21.5"/><line x1="4.8" y1="4.8" x2="6.6" y2="6.6"/><line x1="17.4" y1="17.4" x2="19.2" y2="19.2"/><line x1="2.5" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="21.5" y2="12"/><line x1="4.8" y1="19.2" x2="6.6" y2="17.4"/><line x1="17.4" y1="6.6" x2="19.2" y2="4.8"/>',
  play:
    '<polygon points="6.5 4.5 19.5 12 6.5 19.5 6.5 4.5" fill="currentColor" stroke="currentColor" stroke-width="1.6"/>',
  pause:
    '<rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/>',
  'chevron-left':
    '<polyline points="15 5 8 12 15 19"/>',
  'chevron-right':
    '<polyline points="9 5 16 12 9 19"/>',
  'chevron-down':
    '<polyline points="6 9 12 15 18 9"/>',
  list:
    '<line x1="8.5" y1="6.5" x2="20" y2="6.5"/><line x1="8.5" y1="12" x2="20" y2="12"/><line x1="8.5" y1="17.5" x2="20" y2="17.5"/><circle cx="4.5" cy="6.5" r="1.15" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17.5" r="1.15" fill="currentColor" stroke="none"/>',
  alert:
    '<path d="M10.4 4.1 2.7 17.5a1.85 1.85 0 0 0 1.6 2.75h15.4a1.85 1.85 0 0 0 1.6-2.75L13.6 4.1a1.85 1.85 0 0 0-3.2 0Z"/><line x1="12" y1="9.5" x2="12" y2="13.8"/><circle cx="12" cy="16.9" r="0.95" fill="currentColor" stroke="none"/>',
  check:
    '<polyline points="4.5 12.5 9.5 17.5 19.5 6.5"/>',
  mountain:
    '<path d="M3 19l6.2-10.8a1 1 0 0 1 1.72 0L14.5 14l2.1-3.2a1 1 0 0 1 1.68 0L21 19H3Z"/>',
  pin:
    '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 1 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.2"/>',
  refresh:
    '<path d="M20 12a8 8 0 1 1-2.35-5.65L20 8.5"/><polyline points="20 3.5 20 8.5 15 8.5"/>',
  bike:
    '<circle cx="6" cy="16.5" r="3.5"/><circle cx="18" cy="16.5" r="3.5"/><path d="M6 16.5l4.2-7.5h4.3l3.5 7.5"/><path d="M10.2 9l1.8 7.5h6"/><path d="M13.5 6.5h2.8"/>',
  walk:
    '<circle cx="13" cy="4.5" r="1.8" fill="currentColor" stroke="none"/><path d="M9.5 11.2 12.2 8.5l2.6 2.2 2.7 1"/><path d="M12.2 8.5 11 14.2l3.8 2.8.7 4"/><path d="M11 14.2 8.2 21"/>',
  moon:
    '<path d="M20.4 14.6A8.4 8.4 0 0 1 9.4 3.6a8.6 8.6 0 1 0 11 11Z"/>',
  monitor:
    '<rect x="3" y="4" width="18" height="12.5" rx="2"/><line x1="8.5" y1="20" x2="15.5" y2="20"/><line x1="12" y1="16.5" x2="12" y2="20"/>',
  repeat:
    '<polyline points="17 2.5 20.5 6 17 9.5"/><path d="M3.5 11V9a3 3 0 0 1 3-3h14"/><polyline points="7 21.5 3.5 18 7 14.5"/><path d="M20.5 13v2a3 3 0 0 1-3 3h-14"/>',
  radar:
    '<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4"/><path d="M19.1 4.9a10 10 0 0 1 0 14.2"/><path d="M4.9 19.1a10 10 0 0 1 0-14.2"/>',
  recenter:
    '<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22"/>',
  'arrow-up-right':
    '<line x1="7" y1="17" x2="17" y2="7"/><polyline points="8.5 7 17 7 17 15.5"/>',
  clock:
    '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
};

export function iconSvg(
  name: IconName,
  size = 18,
  extraClass = '',
): string {
  const cls = extraClass ? `fahrr-icon ${extraClass}` : 'fahrr-icon';
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name]}</svg>`;
}
