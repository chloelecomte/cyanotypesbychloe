import { Suspense } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { BouquetStudio } from './bouquet-studio';
// Shares Negative Studio's dark theme.
import '../negative-studio/studio.css';

export const metadata: Metadata = { title: 'Cyanotype Bouquet Studio' };

export default function BouquetStudioPage() {
  return (
    <Suspense fallback={<div className="studio grid h-screen place-items-center text-sm text-muted-foreground">Loading Bouquet Studio…</div>}>
      <Studio />
    </Suspense>
  );
}

// Reads the session, so it renders per request behind the Suspense boundary. The garden itself
// loads in the browser, which keeps a copy of its images.
async function Studio() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // The proxy already redirects signed-out visitors; this is the authoritative check.
  if (!user) redirect('/login?next=/tools/bouquet-studio');
  const meta = user.user_metadata ?? {};
  const name = meta.user_name || meta.preferred_username || meta.full_name || meta.name || user.email || 'Signed in';
  return <BouquetStudio user={{ id: user.id, name, avatarUrl: meta.avatar_url ?? null }} />;
}
