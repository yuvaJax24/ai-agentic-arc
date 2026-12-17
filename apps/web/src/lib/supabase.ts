import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy apps/web/.env.example to apps/web/.env.local.')
}

export const supabase = createClient(url, anonKey)

/** Turns a Supabase/PostgREST error into a sentence a tester can act on. */
export function friendlyError(error: { message?: string; code?: string } | null | undefined, fallback = 'Something went wrong.'): string {
  if (!error) return fallback
  if (error.code === '23505') return 'You already have a project with this name.'
  return error.message || fallback
}
