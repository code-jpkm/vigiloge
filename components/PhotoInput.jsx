'use client';
import { useRef, useState } from 'react';
import { shrinkImage, uploadPhoto } from './api';
import { photoSrc } from './outbox';

/** Take photos with the phone camera. `value` is the list of stored photo ids. */
export default function PhotoInput({ value = [], onChange, kind = 'OTHER', label = 'Add photo', max = 6 }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const { dataUrl } = await shrinkImage(file, 1400, 0.78);
      const id = await uploadPhoto(dataUrl, kind);
      onChange([...value, id]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="col gap-s">
      <div className="thumbs">
        {value.map((id) => (
          <div key={id} style={{ position: 'relative' }}>
            <img src={photoSrc(id)} alt="Photo" />
            <button type="button" className="btn sm red" style={{ position: 'absolute', top: -6, right: -6, minHeight: 24, padding: '2px 7px' }} onClick={() => onChange(value.filter((x) => x !== id))} aria-label="Remove photo">×</button>
          </div>
        ))}
      </div>
      <input ref={input} type="file" accept="image/*" capture="environment" className="hide" onChange={onFile} data-testid={`photo-${kind}`} />
      {value.length < max ? <button type="button" className="btn ghost" disabled={busy} onClick={() => input.current.click()}>{busy ? 'Uploading…' : label}</button> : null}
      {error ? <p className="err small">{error}</p> : null}
    </div>
  );
}
