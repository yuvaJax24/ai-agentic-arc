import { LogOut, Settings } from 'lucide-react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'

export function FullPageSpinner() {
  return (
    <div className="grid min-h-svh place-items-center text-muted-foreground" role="status">
      Loading…
    </div>
  )
}

/** Signed out → /login. Signed in without LLM settings → /settings/llm. */
export function RequireAuth({ needsLlm = true }: { needsLlm?: boolean }) {
  const { session, profile, loading } = useAuth()
  const location = useLocation()
  if (loading) return <FullPageSpinner />
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (needsLlm && !profile?.llm_key_last4) return <Navigate to="/settings/llm" replace />
  return <Outlet />
}

export function AppLayout() {
  const { session } = useAuth()
  return (
    <div className="min-h-svh">
      <header className="no-print border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
          <Link to="/dashboard" className="font-heading text-lg font-semibold tracking-tight">
            Agentic<span className="text-primary">QA</span>
          </Link>
          <nav className="flex gap-4 text-sm">
            {[
              ['/dashboard', 'Dashboard'],
              ['/projects/new', 'New project'],
            ].map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => cn('rounded-sm py-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', isActive && 'text-primary')}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label="User menu">
                  {session?.user.email}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{session?.user.email}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/settings/llm">
                    <Settings /> LLM settings
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void supabase.auth.signOut()}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  )
}

export function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh place-items-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <div className="font-heading text-2xl font-semibold">
            Agentic<span className="text-primary">QA</span>
          </div>
          <h1 className="mt-2 text-muted-foreground">{title}</h1>
        </div>
        {children}
      </div>
    </div>
  )
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}
