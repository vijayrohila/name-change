'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** The panel opens on the orders list. */
export default function Home() {
  const router = useRouter();
  useEffect(() => router.replace('/orders/'), [router]);
  return null;
}
