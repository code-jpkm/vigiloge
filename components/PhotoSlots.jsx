'use client';
// A fixed set of named photos (front, back, both sides, top …). Each is taken live with CameraShot.
// With `compare`, the photo taken at loading is shown beside the one taken now, slot by slot.
import { useState } from 'react';
import { Camera, Check } from 'lucide-react';
import CameraShot from './CameraShot';
import { photoSrc } from './outbox';

export const SLOT_NAME = { W1: '360° 1 · front', W2: '360° 2 · front-right corner', W3: '360° 3 · right side', W4: '360° 4 · back-right corner', W5: '360° 5 · back', W6: '360° 6 · back-left corner', W7: '360° 7 · left side', W8: '360° 8 · front-left corner', FRONT: 'Front', BACK: 'Back', LEFT: 'Left side', RIGHT: 'Right side', TOP: 'Top of the load', MARK: 'Marking on the load top', MOUNT: 'Tracker fixed on the truck', SEAL: 'Seal', SLIP: 'Weighbridge slip', DRIVER: 'Driver', SELFIE: 'You' };
const HINT = { TOP: 'From above, so the height and shape of the heap show.', MARK: 'The lime or paint pattern sprayed on the heap, and the load-line inside the body.', MOUNT: 'The tracker in its place, with the number plate in the same picture if you can.', DRIVER: 'His face, clearly.', SEAL: 'Close enough to read the number.' };

export default function PhotoSlots({ slots, value = [], onChange, kind = 'LOAD', compare = null, readOnly = false }) {
  const [open, setOpen] = useState(null);
  const idOf = (slot) => value.find((p) => p.slot === slot)?.id;
  const put = (slot, id) => onChange([...value.filter((p) => p.slot !== slot), { slot, id }]);
  return (
    <div className="slots">
      {slots.map(([slot, need]) => {
        const id = idOf(slot);
        const before = compare?.[slot];
        return (
          <div key={slot} className={`slot${id ? ' done' : need ? ' need' : ''}`}>
            <div className="row gap-s" style={{ flexWrap: 'nowrap' }}><b className="small grow">{SLOT_NAME[slot] || slot}</b>{id ? <Check size={16} color="var(--green)" /> : need ? <span className="chip amber">needed</span> : null}</div>
            <div className="pair">
              {compare ? (before ? <a href={`/api/photos/${before}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${before}`} alt={`${SLOT_NAME[slot]} at loading`} /><small>at loading</small></a> : <div className="blank"><small>none at loading</small></div>) : null}
              {id ? <a href={photoSrc(id)} target="_blank" rel="noreferrer"><img src={photoSrc(id)} alt={SLOT_NAME[slot]} />{compare ? <small>now</small> : null}</a> : !readOnly ? <button type="button" className="blank take" onClick={() => setOpen(slot)} data-testid={`slot-${slot}`}><Camera size={20} /><small>Take</small></button> : <div className="blank"><small>not taken</small></div>}
            </div>
            {!id && HINT[slot] && !readOnly ? <small className="muted">{HINT[slot]}</small> : null}
            {id && !readOnly ? <button type="button" className="btn ghost sm" onClick={() => setOpen(slot)}>Take again</button> : null}
          </div>
        );
      })}
      {open ? <CameraShot kind={kind} slot={open} label={SLOT_NAME[open] || open} facing={open === 'SELFIE' ? 'user' : 'environment'} onClose={() => setOpen(null)} onDone={(id) => { put(open, id); setOpen(null); }} /> : null}
    </div>
  );
}
