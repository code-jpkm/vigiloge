'use client';
import { use } from 'react';
import { TripPass } from '@/components/TripDocs';

export default function Page({ params }) {
  const { id } = use(params);
  return <TripPass id={id} />;
}
