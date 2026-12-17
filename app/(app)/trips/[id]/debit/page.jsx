'use client';
import { use } from 'react';
import { DebitNote } from '@/components/TripDocs';

export default function Page({ params }) {
  const { id } = use(params);
  return <DebitNote id={id} />;
}
