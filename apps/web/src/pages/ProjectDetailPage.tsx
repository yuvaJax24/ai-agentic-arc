import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { DeleteProjectButton } from '@/components/DeleteProjectButton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { loadProject, startRun, type ProjectBundle } from '@/lib/projects'
import { supabase } from '@/lib/supabase'
import type { RunRow } from '@/lib/types'

export function ProjectDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [bundle, setBundle] = useState<ProjectBundle | null>(null)
  const [runs, setRuns] = useState<RunRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  const load = useCallback(async () => {
    try {
      setBundle(await loadProject(id))
      const { data } = await supabase.from('test_runs').select('*').eq('project_id', id).order('created_at', { ascending: false })
      setRuns((data as RunRow[]) ?? [])
    } catch (e) {
      setError((e as Error).message)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  if (error) return <p className="text-destructive">{error}</p>
  if (!bundle) return <p className="text-muted-foreground">Loading…</p>
  const { project, files, custom } = bundle

  const runAgain = async () => {
    setStarting(true)
    try {
      navigate(`/runs/${await startRun(project.id)}`)
    } catch (e) {
      toast.error((e as Error).message)
      setStarting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-2xl font-semibold">{project.name}</h1>
        <div className="ml-auto flex gap-2">
          <Button onClick={() => void runAgain()} disabled={starting}>
            {starting ? 'Starting…' : 'Run again'}
          </Button>
          <Button variant="outline" asChild>
            <Link to={`/projects/${project.id}/edit`}>Edit</Link>
          </Button>
          <DeleteProjectButton projectId={project.id} name={project.name} onDeleted={() => navigate('/dashboard')} />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">URL</dt>
              <dd className="break-all">{project.app_url}</dd>
              <dt className="text-muted-foreground">Login</dt>
              <dd>{project.app_username ? `${project.app_username} · password ${project.app_password_secret_id ? 'saved' : 'missing'}` : 'None'}</dd>
              <dt className="text-muted-foreground">AI + requirements</dt>
              <dd>{project.use_requirements ? 'On' : 'Off'}</dd>
              <dt className="text-muted-foreground">AI + custom</dt>
              <dd>{project.use_custom ? 'On' : 'Off'}</dd>
              <dt className="text-muted-foreground">Mode</dt>
              <dd>{!project.use_requirements && !project.use_custom ? 'Exploratory smoke test' : 'Guided'}</dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Inputs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {files.length === 0 && !custom?.spec.text && <p className="text-muted-foreground">No files or design specs.</p>}
            <ul className="space-y-1">
              {files.map((f) => (
                <li key={f.id}>
                  <span className="text-muted-foreground">{f.kind.replace('_', ' ')}:</span> {f.original_name}
                </li>
              ))}
            </ul>
            {custom?.spec.text && <pre className="rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{custom.spec.text}</pre>}
          </CardContent>
        </Card>
      </div>

      <section aria-label="Run history" className="space-y-3">
        <h2 className="font-heading text-lg font-semibold">Run history</h2>
        {runs.length === 0 ? (
          <p className="text-muted-foreground">No runs yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Started</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Passed</TableHead>
                <TableHead>Failed</TableHead>
                <TableHead>Not found</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{new Date(r.created_at).toLocaleString()}</TableCell>
                  <TableCell>
                    <StatusBadge status={r.status} />
                  </TableCell>
                  <TableCell>{r.totals?.passed ?? '—'}</TableCell>
                  <TableCell>{r.totals?.failed ?? '—'}</TableCell>
                  <TableCell>{r.totals?.not_found ?? '—'}</TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" asChild>
                      <Link to={`/runs/${r.id}`}>Report</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  )
}
