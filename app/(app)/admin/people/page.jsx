'use client';
// Everyone who signs in to Vigilode: add, change, switch off, remove, new passwords, unlock.
import { useMe } from '@/components/api';
import { PeopleLoader } from '@/components/People';

export default function People() {
  const me = useMe();
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>People</h1>
          <p className="page-sub">Everyone who signs in: owner, office, managers, control room, supervisors, gate staff, patrol, transporters and auditors.{['OWNER', 'ADMIN'].includes(me.user.role) ? ' Add, change, switch off or remove them here.' : ''}</p>
        </div>
      </div>
      <PeopleLoader />
    </main>
  );
}
