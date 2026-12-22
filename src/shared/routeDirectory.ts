import { escapeHtml, formatINR } from '../core/format.ts';

export interface DirectoryStopItem {
  id: string;
  day: number;
  slot: string;
  time: string;
  title: string;
  mapQuery: string;
  est: number;
  actual: number | null;
  checked: boolean;
}

export function renderRouteDirectoryHtml(
  stops: DirectoryStopItem[],
  options?: { interactive?: boolean }
): string {
  if (!stops.length) {
    return '<p class="map-list-empty">No stops in this selection.</p>';
  }

  const interactive = Boolean(options?.interactive);
  let html = '';
  for (let idx = 0; idx < stops.length; idx++) {
    const s = stops[idx];
    const navUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.mapQuery)}`;
    const price = formatINR(s.actual !== null ? s.actual : s.est);
    const inner =
      `<span class="map-stop-num tabular">${s.checked ? '✓' : idx + 1}</span>` +
      '<span class="map-stop-copy">' +
        `<span class="map-stop-title">${escapeHtml(s.title)}</span>` +
        `<span class="map-stop-sub">Day ${s.day} · ${escapeHtml(s.slot)} · ${escapeHtml(s.time)} · ${escapeHtml(price)}</span>` +
      '</span>';

    html +=
      `<div class="map-stop-row${s.checked ? ' is-done' : ''}">` +
        (interactive
          ? `<button type="button" class="map-stop-row-main" data-upgrade-action="map-focus-stop" data-stop-id="${escapeHtml(s.id)}">${inner}</button>`
          : `<div class="map-stop-row-main">${inner}</div>`) +
        `<a class="btn btn-sm" href="${escapeHtml(navUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${escapeHtml(s.title)} in Google Maps">Maps</a>` +
      '</div>';
  }
  return html;
}
