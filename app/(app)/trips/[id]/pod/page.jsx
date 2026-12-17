'use client';
import { use } from 'react';
import { ProofOfDelivery } from '@/components/TripDocs';

export default function Page({ params }) {
  const { id } = use(params);
  return <ProofOfDelivery id={id} />;
}
