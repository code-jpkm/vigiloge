'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const homeFor = (role) => ({ LOADER: '/load', RECEIVER: '/receive', TRANSPORTER: '/portal', PATROL: '/patrol' }[role] || '/home');

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => router.replace(d?.user ? homeFor(d.user.role) : '/login'))
      .catch(() => router.replace('/login'));
  }, [router]);
  return <div className="empty">Opening Vigilode…</div>;
}
