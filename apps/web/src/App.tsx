import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AppLayout, RequireAuth } from '@/components/AppLayout'
import { Toaster } from '@/components/ui/sonner'
import { AuthProvider } from '@/lib/auth'
import { LoginPage, ResetPasswordPage, SignupPage } from '@/pages/AuthPages'
import { DashboardPage } from '@/pages/DashboardPage'
import { LlmSettingsPage } from '@/pages/LlmSettingsPage'
import { ProjectDetailPage } from '@/pages/ProjectDetailPage'
import { ProjectFormPage } from '@/pages/ProjectFormPage'
import { RunPage } from '@/pages/RunPage'

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route element={<RequireAuth needsLlm={false} />}>
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/settings/llm" element={<LlmSettingsPage />} />
          </Route>
          <Route element={<RequireAuth />}>
            <Route element={<AppLayout />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/projects/new" element={<ProjectFormPage />} />
              <Route path="/projects/:id" element={<ProjectDetailPage />} />
              <Route path="/projects/:id/edit" element={<ProjectFormPage />} />
              <Route path="/runs/:id" element={<RunPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster richColors position="top-right" />
    </AuthProvider>
  )
}
