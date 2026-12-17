'use client';
// Tap-to-verify seals: an NFC tag fixed across the tarpaulin or tailgate. At loading the phone reads the
// tag's serial; at unloading it is read again and must be the same tag. Works in Chrome on Android phones
// with NFC switched on; on other phones the button does not show.
import { useEffect, useState } from 'react';
import { Nfc } from 'lucide-react';
import { toast } from './Toaster';

export const nfcSupported = () => typeof window !== 'undefined' && 'NDEFReader' in window;

export default function NfcSeal({ label = 'Tap the NFC seal', onRead, testid }) {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setOk(nfcSupported()), []);
  if (!ok) return null;
  const read = async () => {
    setBusy(true);
    try {
      const reader = new window.NDEFReader();
      const ctl = new AbortController();
      const done = new Promise((resolve, reject) => {
        reader.onreading = (e) => resolve(e.serialNumber);
        reader.onreadingerror = () => reject(new Error('The tag could not be read. Hold the phone flat on it.'));
        setTimeout(() => reject(new Error('No tag was found in 20 seconds.')), 20000);
      });
      await reader.scan({ signal: ctl.signal });
      toast('Hold the back of the phone on the seal…', 'warn');
      const serial = await done.finally(() => ctl.abort());
      if (!serial) throw new Error('This tag has no serial number.');
      onRead(String(serial).toUpperCase());
      toast(`Seal read: ${String(serial).toUpperCase()}`);
    } catch (e) {
      toast(e.message || 'NFC did not start.', 'error');
    } finally { setBusy(false); }
  };
  return <button type="button" className="btn ghost" disabled={busy} onClick={read} data-testid={testid}><Nfc size={16} />{busy ? 'Waiting for the seal…' : label}</button>;
}
