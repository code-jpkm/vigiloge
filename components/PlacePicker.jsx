'use client';
// Pick a place the way a taxi app does: type to search (saved places first, then the map's own search, as you
// type), use where you are standing, or tap the map to drop the pin. Gives back { siteId, name, lat, lon } for
// a saved place, or { lat, lon, name, address } for a new one.
import { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, MapPin, Search, Star, X } from 'lucide-react';
import MapView from '@/components/MapView';
import { api } from '@/components/api';
import { Modal, Field } from '@/components/ui';
import { distM, fmtDist } from '@/lib/geo';

const COLOR = { from: '#1d5fa6', to: '#c4311d' };

export default function PlacePicker({ kind = 'to', title, saved = [], value, other, near, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [pin, setPin] = useState(value?.lat != null ? { lat: value.lat, lon: value.lon } : null);
  const [name, setName] = useState(value?.name || '');
  const [address, setAddress] = useState(value?.address || '');
  const [siteId, setSiteId] = useState(value?.siteId || '');
  const seq = useRef(0);
  const centre = pin || other || near || saved[0] || null;

  const savedHits = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = t ? saved.filter((s) => s.name.toLowerCase().includes(t)) : saved;
    const from = other || near;
    return [...list].sort((a, b) => (from ? distM(from, a) - distM(from, b) : 0)).slice(0, t ? 5 : 8);
  }, [q, saved, other, near]);

  // Search as you type, after a short pause; only the newest answer is shown.
  useEffect(() => {
    const t = q.trim();
    if (t.length < 3) { setHits([]); setNote(''); setBusy(false); return undefined; }
    const my = ++seq.current;
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const c = other || near;
        const r = await api(`/api/geocode?q=${encodeURIComponent(t)}${c ? `&lat=${c.lat}&lon=${c.lon}` : ''}`);
        if (my !== seq.current) return;
        setHits(r.items);
        setNote(r.items.length ? '' : 'Nothing found. Try the town or a landmark, or tap the map.');
      } catch (e) {
        if (my === seq.current) setNote(e.message);
      } finally {
        if (my === seq.current) setBusy(false);
      }
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const dropPin = async (lat, lon, label = '', addr = '') => {
    seq.current += 1;
    setPin({ lat, lon });
    setSiteId('');
    setHits([]);
    setQ('');
    setBusy(false);
    setNote('');
    setName(label);
    setAddress(addr);
    if (label) return;
    try {
      const r = await api(`/api/geocode/reverse?lat=${lat}&lon=${lon}`);
      if (r.item) {
        setName((n) => n || r.item.name);
        setAddress(r.item.address || '');
      }
    } catch {
      /* the name can be typed */
    }
  };
  const chooseSaved = (s) => {
    seq.current += 1;
    setPin({ lat: s.lat, lon: s.lon });
    setSiteId(s._id);
    setName(s.name);
    setAddress('');
    setHits([]);
    setQ('');
    setNote('');
  };
  const here = () => {
    if (!navigator.geolocation) { setNote('This phone cannot give its location. Search or tap the map.'); return; }
    setNote('Finding where you are…');
    navigator.geolocation.getCurrentPosition(
      (p) => dropPin(+p.coords.latitude.toFixed(6), +p.coords.longitude.toFixed(6)),
      () => setNote('Location is off or not allowed. Turn it on, or search or tap the map.'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  };

  const ready = !!pin && (siteId || name.trim().length >= 2);
  const showList = q.trim().length > 0 || !pin;
  const markers = [
    ...(other ? [{ id: 'other', lat: other.lat, lon: other.lon, color: COLOR[kind === 'to' ? 'from' : 'to'], size: 22, label: other.name || (kind === 'to' ? 'Loading place' : 'Destination'), showLabel: true }] : []),
    ...(pin ? [{ id: 'pin', lat: pin.lat, lon: pin.lon, color: COLOR[kind], size: 30, z: 900, label: name || (kind === 'from' ? 'Loading place' : 'Destination'), showLabel: true }] : []),
  ];
  const lines = pin && other ? [{ points: [[other.lat, other.lon], [pin.lat, pin.lon]], color: '#8d897c', weight: 3, dashed: true, opacity: 0.9 }] : [];
  const circles = pin ? [{ lat: pin.lat, lon: pin.lon, radius: siteId ? saved.find((s) => s._id === siteId)?.radiusM || 300 : 300, color: COLOR[kind] }] : [];
  const apart = pin && other ? distM(other, pin) : null;

  return (
    <Modal title={title || (kind === 'from' ? 'Where is the truck loaded?' : 'Where is it going?')} onClose={onClose} wide>
      <div className="col place-picker">
        <div className={`pp-search${busy ? ' busy' : ''}`}>
          <Search size={18} />
          <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === 'from' ? 'Search the loading place: mine, yard, siding, town…' : 'Search the destination: plant, gate, town, landmark…'} aria-label="Search a place" data-testid="pp-search" />
          {q ? <button type="button" className="pp-clear" onClick={() => setQ('')} aria-label="Clear"><X size={16} /></button> : null}
        </div>
        <div className="row gap-s" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost sm" onClick={here} data-testid="pp-here"><LocateFixed size={15} /> Use where I am</button>
          <span className="small muted">or tap the map to drop the pin</span>
        </div>
        {note ? <p className="small muted" style={{ margin: 0 }}>{note}</p> : null}
        {showList && (savedHits.length || hits.length) ? (
          <div className="pp-list" data-testid="pp-list">
            {savedHits.map((s) => (
              <button type="button" key={s._id} className="pp-item" onClick={() => chooseSaved(s)}>
                <Star size={16} />
                <span><b>{s.name}</b><small>Saved place{other ? ` · about ${fmtDist(distM(other, s) * 1.3)} by road` : ''}</small></span>
              </button>
            ))}
            {hits.map((h, i) => (
              <button type="button" key={`${h.lat},${h.lon},${i}`} className="pp-item" onClick={() => dropPin(h.lat, h.lon, h.name, h.address)}>
                <MapPin size={16} />
                <span><b>{h.name}</b><small>{h.address}{other ? `${h.address ? ' · ' : ''}${fmtDist(distM(other, h) * 1.3)}` : ''}</small></span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="pp-map">
          <MapView
            center={centre ? [centre.lat, centre.lon] : undefined}
            onClick={(lat, lon) => dropPin(+lat.toFixed(6), +lon.toFixed(6))}
            markers={markers}
            lines={lines}
            circles={circles}
            fitKey={pin ? `${pin.lat},${pin.lon}` : 'start'}
            style={{ height: '100%' }}
          />
        </div>
        {pin ? (
          siteId ? (
            <p className="small" style={{ margin: 0 }}><Star size={14} style={{ verticalAlign: -2 }} /> Saved place <b>{name}</b>{apart != null ? ` · about ${fmtDist(apart * 1.3)} by road` : ''}</p>
          ) : (
            <>
              <Field label={kind === 'from' ? 'Name of this loading place' : 'Name of this destination'} hint={`${address ? `${address}. ` : ''}${apart != null ? `About ${fmtDist(apart * 1.3)} by road. ` : ''}Tap the map again to move the pin.`}>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'from' ? 'For example: Barbil iron ore mine, Gate 1' : 'For example: ABC Steel, Gate 2'} data-testid="pp-name" />
              </Field>
              {kind === 'from' ? <p className="small muted" style={{ margin: 0 }}>A new place is saved as a loading place, so it shows up next time.</p> : null}
            </>
          )
        ) : null}
        <button type="button" className="btn big" disabled={!ready} onClick={() => onPick(siteId ? { siteId, name, lat: pin.lat, lon: pin.lon } : { lat: pin.lat, lon: pin.lon, name: name.trim(), address })} data-testid="pp-use">
          {kind === 'from' ? 'Load here' : 'Go here'}
        </button>
      </div>
    </Modal>
  );
}
