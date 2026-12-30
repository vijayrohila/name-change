'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** The panel opens on the overview. */
export default function Home() {
  const router = useRouter();
  useEffect(() => router.replace('/dashboard/'), [router]);
  return null;
}
