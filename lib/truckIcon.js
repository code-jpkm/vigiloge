// A truck seen from above, nose up, for the maps. The caller turns it to the truck's heading.
// Colour by state: moving green, standing amber, flagged red, replay or patrol blue.
export const TRUCK_COLOR = { ok: '#1fae69', stop: '#f2a100', flag: '#e0412c', crit: '#ff2442', sel: '#ec5a2e', replay: '#4b7bff' };

export function truckSvg(color = TRUCK_COLOR.ok, height = 34) {
  const w = Math.round(height * 0.6);
  return `<svg viewBox="0 0 28 47" width="${w}" height="${height}" aria-hidden="true" focusable="false">`
    + '<ellipse cx="14" cy="26" rx="12" ry="20" fill="rgba(0,0,0,0.28)" filter="blur(2px)"/>'
    + `<rect x="3.5" y="15" width="21" height="30" rx="3.2" fill="${color}" stroke="#fff" stroke-width="2"/>`
    + '<rect x="7" y="18.5" width="14" height="23" rx="1.6" fill="rgba(0,0,0,0.24)"/>'
    + '<path d="M7 24h14M7 29.5h14M7 35h14" stroke="rgba(255,255,255,0.22)" stroke-width="1.1"/>'
    + `<rect x="11.5" y="12" width="5" height="4" fill="${color}"/>`
    + `<rect x="5" y="2" width="18" height="11.5" rx="4.2" fill="${color}" stroke="#fff" stroke-width="2"/>`
    + '<rect x="8" y="4.6" width="12" height="3.4" rx="1.3" fill="rgba(255,255,255,0.92)"/>'
    + '</svg>';
}

/** The marker HTML: the truck turned to its heading, with the plate in a small tag underneath. */
export function truckMarkerHtml({ color, course = 0, tag = '', pulse = false, height = 34 }) {
  return `<div class="mk-truck${pulse ? ' pulse' : ''}" style="--tc:${color}">`
    + `<span class="mk-truck-rot" style="transform:rotate(${Math.round(course || 0)}deg)">${truckSvg(color, height)}</span>`
    + `${tag ? `<em>${String(tag).replace(/[<>&"]/g, '')}</em>` : ''}</div>`;
}
