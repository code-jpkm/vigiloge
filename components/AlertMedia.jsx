'use client';
// Dashcam clips and camera pictures that came with an alert: a small button each, opening a player.
import { useState } from 'react';
import { PlayCircle, Image as ImageIcon, ExternalLink } from 'lucide-react';
import { Modal } from '@/components/ui';
import { dayTime } from '@/lib/format';

export default function AlertMedia({ media }) {
  const [open, setOpen] = useState(null);
  if (!media?.length) return null;
  return (
    <span className="alert-media" onClick={(e) => e.stopPropagation()}>
      {media.map((m, i) => (
        <button key={i} type="button" className="btn ghost sm" onClick={() => setOpen(m)} data-testid="alert-clip">
          {m.kind === 'video' ? <PlayCircle size={15} /> : <ImageIcon size={15} />}{m.kind === 'video' ? 'Dashcam clip' : 'Camera picture'}{media.length > 1 ? ` ${i + 1}` : ''}
        </button>
      ))}
      {open ? (
        <Modal title={`${open.source || 'Camera'}${open.at ? ` · ${dayTime(open.at)}` : ''}`} onClose={() => setOpen(null)} wide>
          {open.kind === 'video'
            ? <video src={open.url} controls autoPlay playsInline className="clip-player" />
            : <img src={open.url} alt="Camera picture" className="clip-player" />}
          <a className="btn ghost sm" style={{ marginTop: 10 }} href={open.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />Open the original</a>
        </Modal>
      ) : null}
    </span>
  );
}
