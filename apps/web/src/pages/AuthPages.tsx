import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { AuthShell, FieldError } from '@/components/AppLayout'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/lib/auth'
import { loginSchema, passwordSchema, type LoginValues } from '@/lib/schemas'
import { supabase } from '@/lib/supabase'

function plainAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Wrong email or password.'
  if (/email not confirmed/i.test(message)) return 'Please confirm your email first. Check your inbox for the link.'
  if (/already registered/i.test(message)) return 'An account with this email already exists. Log in instead.'
  return message
}

function EmailPasswordForm({ submitLabel, onSubmit, extra }: { submitLabel: string; onSubmit: (v: LoginValues) => Promise<void>; extra?: (email: string) => React.ReactNode }) {
  const { register, handleSubmit, watch, formState } = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } })
  const { errors, isSubmitting } = formState
  return (
    <Card>
      <CardContent>
        <form noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} aria-describedby="email-error" {...register('email')} />
            <FieldError id="email-error" message={errors.email?.message} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} aria-describedby="password-error" {...register('password')} />
            <FieldError id="password-error" message={errors.password?.message} />
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Please wait…' : submitLabel}
          </Button>
          {extra?.(watch('email'))}
        </form>
      </CardContent>
    </Card>
  )
}

export function LoginPage() {
  const { session } = useAuth()
  const navigate = useNavigate()
  if (session) return <Navigate to="/dashboard" replace />

  const forgot = async (email: string) => {
    if (!loginSchema.shape.email.safeParse(email).success) return toast.error('Enter your email above first.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}${import.meta.env.BASE_URL}reset-password` })
    if (error) toast.error(error.message)
    else toast.success('If that email has an account, a reset link is on its way.')
  }

  return (
    <AuthShell title="Log in to your account">
      <EmailPasswordForm
        submitLabel="Log in"
        onSubmit={async (v) => {
          const { error } = await supabase.auth.signInWithPassword(v)
          if (error) toast.error(plainAuthError(error.message))
          else navigate('/dashboard')
        }}
        extra={(email) => (
          <button type="button" className="w-full text-center text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={() => void forgot(email)}>
            Forgot password?
          </button>
        )}
      />
      <p className="text-center text-sm text-muted-foreground">
        No account?{' '}
        <Link to="/signup" className="text-foreground underline underline-offset-4">
          Sign up
        </Link>
      </p>
    </AuthShell>
  )
}

export function SignupPage() {
  const { session } = useAuth()
  const [sentTo, setSentTo] = useState<string | null>(null)
  if (session) return <Navigate to="/dashboard" replace />
  if (sentTo)
    return (
      <AuthShell title="Check your inbox">
        <p className="text-center text-sm text-muted-foreground">We sent a confirmation link to {sentTo}. Open it, then log in.</p>
        <Button asChild variant="outline" className="w-full">
          <Link to="/login">Back to log in</Link>
        </Button>
      </AuthShell>
    )
  return (
    <AuthShell title="Create your account">
      <EmailPasswordForm
        submitLabel="Sign up"
        onSubmit={async (v) => {
          const { data, error } = await supabase.auth.signUp({ ...v, options: { emailRedirectTo: `${window.location.origin}${import.meta.env.BASE_URL}login` } })
          if (error) toast.error(plainAuthError(error.message))
          else if (!data.session) setSentTo(v.email) // email confirmation is on
        }}
      />
      <p className="text-center text-sm text-muted-foreground">
        Have an account?{' '}
        <Link to="/login" className="text-foreground underline underline-offset-4">
          Log in
        </Link>
      </p>
    </AuthShell>
  )
}

export function ResetPasswordPage() {
  const navigate = useNavigate()
  const { register, handleSubmit, formState } = useForm<{ password: string }>({ resolver: zodResolver(passwordSchema), defaultValues: { password: '' } })
  return (
    <AuthShell title="Choose a new password">
      <Card>
        <CardContent>
          <form
            noValidate
            className="space-y-4"
            onSubmit={handleSubmit(async ({ password }) => {
              const { error } = await supabase.auth.updateUser({ password })
              if (error) return void toast.error(error.message)
              toast.success('Password updated.')
              navigate('/dashboard')
            })}
          >
            <div className="space-y-2">
              <Label htmlFor="new-password">New password</Label>
              <Input id="new-password" type="password" autoComplete="new-password" aria-describedby="new-password-error" {...register('password')} />
              <FieldError id="new-password-error" message={formState.errors.password?.message} />
            </div>
            <Button type="submit" className="w-full" disabled={formState.isSubmitting}>
              Save password
            </Button>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  )
}
