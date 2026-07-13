import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
  throw new Error(
    'Missing Supabase environment variables. Copy .env.example to .env and fill in your project values.'
  );
}

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

// supabase-js's default auth lock (navigator.locks, no timeout) can be left
// orphaned by a crashed/force-closed tab, which then hangs every future
// getSession()/signIn() call forever — see
// https://github.com/supabase/supabase-js/issues/2111. Give up waiting for
// the lock after 10s and proceed unlocked rather than hanging the app;
// losing cross-tab auth serialization in that rare case is far better than
// a permanently stuck loading screen.
const LOCK_TIMEOUT_MS = 10_000;

async function lockWithTimeout<R>(name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> {
  if (typeof navigator === 'undefined' || !navigator.locks) {
    return fn();
  }
  try {
    return await navigator.locks.request(name, { signal: AbortSignal.timeout(LOCK_TIMEOUT_MS) }, () => fn());
  } catch (error) {
    console.warn(`Auth lock "${name}" timed out after ${LOCK_TIMEOUT_MS}ms — proceeding without it.`, error);
    return fn();
  }
}

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
    lock: lockWithTimeout,
  }
});