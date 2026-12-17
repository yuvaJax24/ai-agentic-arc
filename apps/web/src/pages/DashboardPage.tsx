import { Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { DeleteProjectButton } from '@/components/DeleteProjectButton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { startRun } from '@/lib/projects'
import { friendlyError, supabase } from '@/lib/supabase'
import type { RunRow } from '@/lib/types'

interface Stats {
  total_projects: number
  total_runs: number
  scenarios_passed: number
  scenarios_failed: number
  requirements_not_found: number
  design_mismatches: number
}

interface ProjectListRow {
  id: string
  name: string
  app_url: string | null
  test_runs: Pick<RunRow, 'id' | 'status' | 'totals' | 'created_at'>[]
}

export function StatTile({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="text-sm font-normal text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent className={accent ? 'text-3xl font-semibold text-primary' : 'text-3xl font-semibold'}>{value}</CardContent>
    </Card>
  )
}

export function DashboardPage() {
  const navigate = useNavigate()
  const [stats, setStats] = useState<Stats | null>(null)
  const [projects, setProjects] = useState<ProjectListRow[] | null>(null)
  const [starting, setStarting] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [s, p] = await Promise.all([
      supabase.from('dashboard_stats').select('*').maybeSingle(),
      supabase
        .from('projects')
        .select('id, name, app_url, test_runs(id, status, totals, created_at)')
        .order('created_at', { ascending: false })
        .order('created_at', { referencedTable: 'test_runs', ascending: false })
        .limit(1, { referencedTable: 'test_runs' }),
    ])
    if (s.error || p.error) toast.error(friendlyError(s.error ?? p.error))
    setStats((s.data as Stats | null) ?? null)
    setProjects((p.data as ProjectListRow[] | null) ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const runAgain = async (projectId: string) => {
    setStarting(projectId)
    try {
      navigate(`/runs/${await startRun(projectId)}`)
    } catch (e) {
      toast.error((e as Error).message)
      setStarting(null)
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-semibold">Dashboard</h1>
        <Button asChild>
          <Link to="/projects/new">
            <Plus /> New project
          </Link>
        </Button>
      </div>

      <section aria-label="Summary" className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Total projects" value={stats?.total_projects ?? 0} />
        <StatTile label="Total runs" value={stats?.total_runs ?? 0} />
        <StatTile label="Scenarios passed" value={stats?.scenarios_passed ?? 0} />
        <StatTile label="Scenarios failed" value={stats?.scenarios_failed ?? 0} accent />
        <StatTile label="Requirements not found" value={stats?.requirements_not_found ?? 0} />
        <StatTile label="Design mismatches" value={stats?.design_mismatches ?? 0} />
      </section>
      <p className="-mt-6 text-xs text-muted-foreground">Scenario counts come from the latest finished run of each project.</p>

      <section aria-label="Projects">
        {projects === null ? (
          <p className="text-muted-foreground">Loading projects…</p>
        ) : projects.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center">
              <p className="text-muted-foreground">No projects yet. Create one to start AI testing.</p>
              <Button asChild className="mt-4">
                <Link to="/projects/new">Create your first project</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead>URL</TableHead>
                <TableHead>Latest run</TableHead>
                <TableHead>Passed / Failed</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p) => {
                const run = p.test_runs[0]
                return (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">
                      <Link to={`/projects/${p.id}`} className="hover:underline">
                        {p.name}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-56 truncate text-muted-foreground">{p.app_url}</TableCell>
                    <TableCell>{run ? <StatusBadge status={run.status} /> : <span className="text-muted-foreground">Never run</span>}</TableCell>
                    <TableCell>{run?.totals ? `${run.totals.passed} / ${run.totals.failed}` : '—'}</TableCell>
                    <TableCell className="text-muted-foreground">{run ? new Date(run.created_at).toLocaleString() : '—'}</TableCell>
                    <TableCell className="space-x-1 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" asChild>
                        <Link to={`/projects/${p.id}`}>Open</Link>
                      </Button>
                      <Button size="sm" variant="ghost" disabled={starting === p.id} onClick={() => void runAgain(p.id)}>
                        Run again
                      </Button>
                      <Button size="sm" variant="ghost" asChild>
                        <Link to={`/projects/${p.id}/edit`}>Edit</Link>
                      </Button>
                      <DeleteProjectButton projectId={p.id} name={p.name} onDeleted={load} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  )
}
