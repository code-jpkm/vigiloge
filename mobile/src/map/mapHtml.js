// The map page shown inside the app: Leaflet with the company's places, the trucks as truck icons turned to their
// heading, and a trip's trace. The app talks to it through window.vgl; the page answers with taps.
import { LEAFLET_JS, LEAFLET_CSS } from './leaflet';

const CSS = `
html,body,#map{margin:0;padding:0;width:100%;height:100%;background:#1d1e1a}
.leaflet-container{background:#22231e;font-family:Poppins,system-ui,sans-serif}
.leaflet-control-attribution{background:rgba(29,30,26,.7)!important;color:rgba(243,240,234,.55)!important;font-size:9px}
.leaflet-control-attribution a{color:rgba(243,240,234,.7)!important}
.leaflet-tile-pane{filter:brightness(.78) contrast(1.05) saturate(.85)}
.mk{position:relative;display:flex;flex-direction:column;align-items:center}
.mk .rot{display:block;transition:transform .4s}
.mk em{margin-top:2px;font-style:normal;font:600 10px/1.2 system-ui,sans-serif;color:#111;background:#ffd21f;border:1.5px solid #111;border-radius:4px;padding:1px 4px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.4)}
.mk.sel em{background:#ec5a2e;color:#fff;border-color:#fff}
.mk.pulse:before{content:"";position:absolute;top:2px;left:50%;width:44px;height:44px;margin-left:-22px;border-radius:50%;background:rgba(255,64,48,.35);animation:p 1.6s infinite}
@keyframes p{0%{transform:scale(.4);opacity:1}100%{transform:scale(1.4);opacity:0}}
.site{font:600 10.5px/1.2 system-ui,sans-serif;color:#fff;background:rgba(236,90,46,.92);border-radius:999px;padding:3px 8px;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.45)}
.pin{width:14px;height:14px;border-radius:50%;border:2.5px solid #fff;box-shadow:0 1px 6px rgba(0,0,0,.5)}
.note{position:absolute;left:10px;right:10px;bottom:22px;z-index:900;display:none;font:500 12px/1.4 system-ui,sans-serif;color:#f3f0ea;background:rgba(29,30,26,.86);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:8px 10px}
`;

const APP = `
(function(){
  var map = L.map('map', { zoomControl: false, attributionControl: true, tap: true }).setView([22.9, 87.6], 8);
  map.attributionControl.setPrefix('');
  var failed = 0, shown = false, note = document.getElementById('note');
  L.tileLayer(TILE, { maxZoom: 19, attribution: '© OpenStreetMap' })
    .on('tileerror', function(){ failed++; if (failed > 6 && !shown) { shown = true; note.style.display = 'block'; } })
    .on('tileload', function(){ if (shown) { shown = false; failed = 0; note.style.display = 'none'; } })
    .addTo(map);
  var places = L.layerGroup().addTo(map), trace = L.layerGroup().addTo(map), trucks = L.layerGroup().addTo(map);
  var fitted = false, placeBounds = null;
  function send(m){ var s = JSON.stringify(m); if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s); else if (window.parent !== window) window.parent.postMessage(s, '*'); }
  function esc(t){ return String(t == null ? '' : t).replace(/[<>&"]/g, ''); }
  function truckSvg(c, h){ var w = Math.round(h * 0.6); return '<svg viewBox="0 0 28 47" width="' + w + '" height="' + h + '">'
    + '<ellipse cx="14" cy="26" rx="12" ry="20" fill="rgba(0,0,0,0.3)"/>'
    + '<rect x="3.5" y="15" width="21" height="30" rx="3.2" fill="' + c + '" stroke="#fff" stroke-width="2"/>'
    + '<rect x="7" y="18.5" width="14" height="23" rx="1.6" fill="rgba(0,0,0,0.24)"/>'
    + '<path d="M7 24h14M7 29.5h14M7 35h14" stroke="rgba(255,255,255,0.22)" stroke-width="1.1"/>'
    + '<rect x="11.5" y="12" width="5" height="4" fill="' + c + '"/>'
    + '<rect x="5" y="2" width="18" height="11.5" rx="4.2" fill="' + c + '" stroke="#fff" stroke-width="2"/>'
    + '<rect x="8" y="4.6" width="12" height="3.4" rx="1.3" fill="rgba(255,255,255,0.92)"/></svg>'; }
  var ZONE = { RED: '#ff4d42', REST: '#4fd585', CHECKPOST: '#7aabff', WEIGH: '#b896ff', DEADZONE: '#9aa0a6', NOENTRY: '#f5a83a', ALLOWED: '#4fd585' };
  function fitTo(b){ if (b && b.isValid()) map.fitBounds(b.pad(0.12), { animate: false, maxZoom: 15 }); }
  window.vgl = {
    places: function(p){
      places.clearLayers();
      var b = L.latLngBounds([]);
      (p.routes || []).forEach(function(r){ if (r.points && r.points.length > 1) { L.polyline(r.points, { color: '#ffffff', weight: 4, opacity: 0.28 }).addTo(places); r.points.forEach(function(x){ b.extend(x); }); } });
      (p.zones || []).forEach(function(z){ var c = ZONE[z.kind] || '#9aa0a6'; L.circle([z.lat, z.lon], { radius: z.radiusM || 200, color: c, weight: 1.5, fillColor: c, fillOpacity: z.kind === 'RED' ? 0.2 : 0.12, dashArray: z.kind === 'DEADZONE' ? '5 5' : null }).bindTooltip(esc(z.name), { direction: 'top' }).addTo(places); });
      (p.sites || []).forEach(function(s){ L.circle([s.lat, s.lon], { radius: s.radiusM || 300, color: '#ec5a2e', weight: 1.5, fillColor: '#ec5a2e', fillOpacity: 0.14 }).addTo(places);
        L.marker([s.lat, s.lon], { icon: L.divIcon({ className: '', html: '<div class="site">' + esc(s.name) + '</div>', iconSize: null, iconAnchor: [0, -6] }), interactive: false }).addTo(places); b.extend([s.lat, s.lon]); });
      placeBounds = b;
      if (!fitted && b.isValid()) { fitTo(b); fitted = true; }
    },
    trucks: function(list){
      trucks.clearLayers();
      (list || []).forEach(function(t){
        if (t.lat == null) return;
        var html = '<div class="mk' + (t.sel ? ' sel' : '') + (t.pulse ? ' pulse' : '') + '"><span class="rot" style="transform:rotate(' + Math.round(t.course || 0) + 'deg)">' + truckSvg(t.color, t.sel ? 40 : 34) + '</span>' + (t.tag ? '<em>' + esc(t.tag) + '</em>' : '') + '</div>';
        L.marker([t.lat, t.lon], { icon: L.divIcon({ className: '', html: html, iconSize: [60, 56], iconAnchor: [30, 20] }), zIndexOffset: t.sel ? 1000 : (t.pulse ? 500 : 0) })
          .on('click', function(e){ L.DomEvent.stopPropagation(e); send({ type: 'truck', id: t.id }); }).addTo(trucks);
      });
    },
    trace: function(d){
      trace.clearLayers();
      var b = L.latLngBounds([]);
      if (d.route && d.route.length > 1) L.polyline(d.route, { color: '#ffffff', weight: 5, opacity: 0.25 }).addTo(trace);
      if (d.track && d.track.length > 1) { var pts = d.track.map(function(p){ return [p[0], p[1]]; }); L.polyline(pts, { color: '#ec5a2e', weight: 4, opacity: 0.95 }).addTo(trace); pts.forEach(function(x){ b.extend(x); }); }
      (d.stops || []).forEach(function(s){ var c = s.color || '#f5a83a'; L.marker([s.lat, s.lon], { icon: L.divIcon({ className: '', html: '<div class="pin" style="background:' + c + '"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) }).bindTooltip(esc(s.label), { direction: 'top' }).addTo(trace); b.extend([s.lat, s.lon]); });
      [['from', '#4fd585'], ['to', '#ec5a2e']].forEach(function(x){ var p = d[x[0]]; if (p && p.lat != null) { L.circle([p.lat, p.lon], { radius: p.radiusM || 300, color: x[1], weight: 1.5, fillColor: x[1], fillOpacity: 0.12 }).addTo(trace); b.extend([p.lat, p.lon]); } });
      if (d.here && d.here.lat != null) b.extend([d.here.lat, d.here.lon]);
      fitTo(b);
    },
    focus: function(lat, lon, z){ map.setView([lat, lon], z || 14, { animate: true }); },
    fit: function(){ fitTo(placeBounds); }
  };
  map.on('click', function(){ send({ type: 'map' }); });
  send({ type: 'ready' });
})();
`;

/** The whole map page as one piece of HTML (Leaflet is inside it, so it needs the internet only for the map picture). */
export function mapHtml(tileUrl) {
  const tile = JSON.stringify(tileUrl || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
  const safe = (js) => js.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style>${LEAFLET_CSS}${CSS}</style></head>`
    + `<body><div id="map"></div><div id="note" class="note">The map picture is not loading. Check the internet. Trucks and places are still shown in the right positions.</div>`
    + `<script>${safe(LEAFLET_JS)}</script><script>var TILE = ${tile};${safe(APP)}</script></body></html>`;
}

/** Truck colours, as on the web app: moving green, standing amber, flagged red. */
export const TRUCK = { ok: '#1fae69', stop: '#f2a100', flag: '#e0412c', crit: '#ff2442', sel: '#ec5a2e' };
