import { Check, Download, Printer, Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { StatusBadge } from '@/components/StatusBadge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { download, testCaseCsv } from '@/lib/csv'
import { signedUrls, startRun } from '@/lib/projects'
import { supabase } from '@/lib/supabase'
import { STAGES, type ResultRow, type RunRow } from '@/lib/types'
import { cn } from '@/lib/utils'
import { StatTile } from './DashboardPage'

const stageLabel = (s: string) => s.replace(/_/g, ' ')
const ALL = 'all'

export function RunPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [run, setRun] = useState<RunRow | null>(null)
  const [projectName, setProjectName] = useState('')
  const [appUrl, setAppUrl] = useState('')
  const [results, setResults] = useState<ResultRow[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  const loadRun = useCallback(async () => {
    const { data, error: e } = await supabase.from('test_runs').select('*, projects(name, app_url)').eq('id', id).single()
    if (e) return setError('Run not found.')
    const { projects, ...r } = data as RunRow & { projects: { name: string; app_url: string } | null }
    setRun(r)
    setProjectName(projects?.name ?? '')
    setAppUrl(projects?.app_url ?? '')
  }, [id])

  const loadResults = useCallback(async () => {
    const { data } = await supabase.from('test_results').select('*').eq('run_id', id).order('scenario_id')
    setResults((data as ResultRow[]) ?? [])
  }, [id])

  useEffect(() => {
    void loadRun()
    void loadResults()
    const channel = supabase
      .channel(`run-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'test_runs', filter: `id=eq.${id}` }, () => void loadRun())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'test_results', filter: `run_id=eq.${id}` }, () => void loadResults())
      .subscribe()
    return () => void supabase.removeChannel(channel)
  }, [id, loadRun, loadResults])

  const finished = run && ['completed', 'blocked', 'failed', 'cancelled'].includes(run.status)
  useEffect(() => {
    if (!finished) return
    const paths = results.flatMap((r) => [r.screenshot_path, r.trace_path]).filter((p): p is string => !!p)
    void signedUrls(paths).then(setUrls)
  }, [finished, results])

  const livePath = run?.live?.screenshotPath
  const [liveShot, setLiveShot] = useState<string | null>(null)
  useEffect(() => {
    if (livePath) void signedUrls([livePath]).then((m) => m[livePath] && setLiveShot(m[livePath]))
  }, [livePath])

  if (error) return <p className="text-destructive">{error}</p>
  if (!run) return <p className="text-muted-foreground">Loading run…</p>

  const runAgain = async () => {
    try {
      navigate(`/runs/${await startRun(run.project_id)}`)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const cancelRun = async () => {
    if (!window.confirm('Cancel this run? Tests that already finished keep their results.')) return
    const { error: e } = await supabase.rpc('cancel_run', { p_run_id: run.id })
    if (e) toast.error(e.message)
    else void loadRun()
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start gap-4">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link to={`/projects/${run.project_id}`} className="hover:underline">
              {projectName}
            </Link>{' '}
            · {appUrl}
          </p>
          <h1 className="font-heading text-2xl font-semibold">Test run report</h1>
          <p className="text-sm text-muted-foreground">
            {run.mode?.provider && `${run.mode.provider} / ${run.mode.model} · `}
            {run.mode?.label && `${run.mode.label} · `}
            Started {new Date(run.started_at ?? run.created_at).toLocaleString()}
            {run.finished_at && ` · Finished ${new Date(run.finished_at).toLocaleString()} · ${duration(run.started_at ?? run.created_at, run.finished_at)}`}
          </p>
        </div>
        <StatusBadge status={run.status} className="text-sm" />
        {!finished && (
          <Button variant="destructive" className="no-print ml-auto" disabled={run.cancel_requested} onClick={() => void cancelRun()}>
            <Square /> {run.cancel_requested ? 'Cancelling…' : 'Cancel run'}
          </Button>
        )}
        {finished && (
          <div className="no-print ml-auto flex gap-2">
            <Button variant="outline" onClick={() => download(`test-cases-${projectName || run.id}.csv`, testCaseCsv(results))}>
              <Download /> Test case document (CSV)
            </Button>
            <Button variant="outline" onClick={() => window.print()}>
              <Printer /> Print / Save as PDF
            </Button>
          </div>
        )}
      </header>

      {!!run.mode?.notes?.length && (
        <Alert>
          <AlertTitle>Input notes</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-5">
              {run.mode.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {!finished && <Progress run={run} results={results} liveShot={liveShot} />}

      {(run.status === 'failed' || run.status === 'blocked' || run.status === 'cancelled') && (
        <Alert variant={run.status === 'cancelled' ? 'default' : 'destructive'}>
          <AlertTitle>Run {run.status}</AlertTitle>
          <AlertDescription>
            <p>{run.error ?? run.gate?.blockingReasons?.join('; ') ?? 'No reason recorded.'}</p>
            <Button size="sm" className="no-print mt-3" onClick={() => void runAgain()}>
              Run again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {finished && <Report run={run} results={results} urls={urls} />}
    </div>
  )
}

function duration(from: string, to: string) {
  const s = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000)
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

function Progress({ run, results, liveShot }: { run: RunRow; results: ResultRow[]; liveShot: string | null }) {
  const current = STAGES.indexOf(run.stage as (typeof STAGES)[number])
  const count = (s: string) => results.filter((r) => r.status === s).length
  return (
    <Card>
      <CardHeader>
        <CardTitle>In progress: {stageLabel(run.stage)}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ol className="flex flex-wrap gap-2" aria-label="Pipeline stages">
          {STAGES.map((s, i) => (
            <li
              key={s}
              aria-current={i === current ? 'step' : undefined}
              className={cn(
                'flex items-center gap-1 rounded-full border px-3 py-1 text-xs capitalize',
                i < current && 'border-success/40 text-success',
                i === current && 'border-primary bg-primary/15 text-primary',
                i > current && 'text-muted-foreground',
              )}
            >
              {i < current && <Check className="size-3" />}
              {stageLabel(s)}
            </li>
          ))}
        </ol>
        {run.stage === 'queued' && (
          <p className="text-sm text-muted-foreground">Waiting for the test runner to start. Setup (install + browser) takes 2–4 minutes.</p>
        )}
        {run.github_run_url && (
          <a href={run.github_run_url} target="_blank" rel="noreferrer" className="text-sm text-primary underline">
            View live runner logs on GitHub
          </a>
        )}
        {run.live?.message && (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm" aria-live="polite">
              <span className="font-medium">Now:</span> {run.live.message}
              {run.live.at && <span className="text-muted-foreground"> · {new Date(run.live.at).toLocaleTimeString()}</span>}
            </p>
            {run.live.url && <p className="truncate text-xs text-muted-foreground">Page: {run.live.url}</p>}
            {liveShot && <img src={liveShot} alt={`Screenshot of ${run.live.url ?? 'the current page'}`} className="max-h-96 rounded border" />}
          </div>
        )}
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {results.length} scenarios · {count('passed')} passed · {count('failed')} failed · {count('pending')} pending
        </p>
      </CardContent>
    </Card>
  )
}

function Report({ run, results, urls }: { run: RunRow; results: ResultRow[]; urls: Record<string, string> }) {
  const scenarios = results.filter((r) => r.source !== 'design' && r.status !== 'not_found')
  const notFound = results.filter((r) => r.source !== 'design' && r.status === 'not_found')
  const design = results.filter((r) => r.source === 'design')
  const t = run.totals
  const [zoom, setZoom] = useState<string | null>(null)

  const coverage = useMemo(() => {
    const map = new Map<string, ResultRow[]>()
    for (const r of results.filter((x) => x.req_id && x.source !== 'design')) map.set(r.req_id!, [...(map.get(r.req_id!) ?? []), r])
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
  }, [results])

  return (
    <div className="space-y-8">
      <section aria-label="Summary" className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-7">
        <StatTile label="Scenarios" value={scenarios.length} />
        <StatTile label="Passed" value={t?.passed ?? 0} />
        <StatTile label="Failed" value={t?.failed ?? 0} accent />
        <StatTile label="Skipped" value={t?.skipped ?? 0} />
        <StatTile label="Healed" value={t?.healed ?? 0} />
        <StatTile label="Requirements not found" value={t?.not_found ?? 0} />
        <StatTile label="Design mismatches" value={t?.design_mismatch ?? 0} />
      </section>

      {run.gate && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-3">
              Readiness gate <StatusBadge status={run.gate.decision === 'READY' ? 'passed' : run.gate.decision === 'BLOCKED' ? 'blocked' : 'review'} />
              <span className="text-sm font-normal text-muted-foreground">{run.gate.decision.replace('_', ' ')}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p>{run.gate.summary}</p>
            <ListBlock title="Clarification questions for PM / BA / Dev" items={run.gate.clarificationQuestions} ordered />
            <ListBlock title="Assumptions" items={run.gate.assumptions} />
            <ListBlock title="Excluded as untestable" items={run.gate.untestableItems?.map((u) => `${u.itemId}: ${u.reason}`)} />
          </CardContent>
        </Card>
      )}

      {coverage.length > 0 && (
        <section aria-label="Requirement coverage" className="space-y-3">
          <h2 className="font-heading text-lg font-semibold">Requirement coverage</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Requirement</TableHead>
                <TableHead>Scenarios</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {coverage.map(([req, rows]) => (
                <TableRow key={req}>
                  <TableCell className="font-medium">{req}</TableCell>
                  <TableCell className="flex flex-wrap gap-2">
                    {rows.map((r) => (
                      <span key={r.id} className="inline-flex items-center gap-1 text-xs">
                        {r.scenario_id} <StatusBadge status={r.status} />
                      </span>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      <ScenarioTable rows={scenarios} urls={urls} onZoom={setZoom} />

      {notFound.length > 0 && (
        <section aria-label="Requirements not found" className="space-y-3">
          <h2 className="font-heading text-lg font-semibold">Requirements not found in the app</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {notFound.map((r) => (
              <Card key={r.id}>
                <CardHeader>
                  <CardTitle className="text-base">
                    {r.req_id} · {r.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p>
                    <span className="text-muted-foreground">Expected:</span> {r.expected}
                  </p>
                  <Shot path={r.screenshot_path} urls={urls} onZoom={setZoom} alt={`Screen where ${r.req_id} was expected`} />
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}

      {design.length > 0 && (
        <section aria-label="Design check" className="space-y-3">
          <h2 className="font-heading text-lg font-semibold">Design check</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Spec item</TableHead>
                <TableHead>Expected</TableHead>
                <TableHead>Actual</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Element</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {design.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="max-w-64 whitespace-normal">{r.title}</TableCell>
                  <TableCell>{r.expected}</TableCell>
                  <TableCell>{r.actual ?? '—'}</TableCell>
                  <TableCell>
                    <StatusBadge status={r.status === 'failed' ? 'failed' : r.status} />
                  </TableCell>
                  <TableCell>
                    <Shot path={r.screenshot_path} urls={urls} onZoom={setZoom} alt={`Element for ${r.title}`} small />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      <Dialog open={!!zoom} onOpenChange={(o) => !o && setZoom(null)}>
        <DialogContent className="max-w-5xl sm:max-w-5xl">
          <DialogTitle className="sr-only">Screenshot</DialogTitle>
          {zoom && <img src={zoom} alt="Screenshot, enlarged" className="w-full" />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ListBlock({ title, items, ordered }: { title: string; items?: string[]; ordered?: boolean }) {
  if (!items?.length) return null
  const List = ordered ? 'ol' : 'ul'
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      <List className={cn('mt-1 space-y-1 pl-5', ordered ? 'list-decimal' : 'list-disc')}>
        {items.map((q, i) => (
          <li key={i}>{q}</li>
        ))}
      </List>
    </div>
  )
}

function Shot({ path, urls, onZoom, alt, small }: { path: string | null; urls: Record<string, string>; onZoom: (u: string) => void; alt: string; small?: boolean }) {
  const url = path ? urls[path] : undefined
  if (!url) return <span className="text-muted-foreground">—</span>
  return (
    <button type="button" onClick={() => onZoom(url)} className="block rounded-md border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label={`Enlarge: ${alt}`}>
      <img src={url} alt={alt} className={cn('rounded-md', small ? 'max-h-12' : 'max-h-64 w-full object-cover object-top')} />
    </button>
  )
}

function ScenarioTable({ rows, urls, onZoom }: { rows: ResultRow[]; urls: Record<string, string>; onZoom: (u: string) => void }) {
  const [filters, setFilters] = useState({ status: ALL, category: ALL, source: ALL, tier: ALL })
  const options = (key: 'status' | 'category' | 'source' | 'tier') => [...new Set(rows.map((r) => r[key]).filter(Boolean) as string[])]
  const visible = rows.filter((r) => (Object.keys(filters) as (keyof typeof filters)[]).every((k) => filters[k] === ALL || r[k] === filters[k]))

  return (
    <section aria-label="Scenarios" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-heading text-lg font-semibold">Scenarios ({visible.length})</h2>
        <div className="no-print ml-auto flex flex-wrap gap-2">
          {(['status', 'category', 'source', 'tier'] as const).map((key) => (
            <Select key={key} value={filters[key]} onValueChange={(v) => setFilters((f) => ({ ...f, [key]: v }))}>
              <SelectTrigger size="sm" aria-label={`Filter by ${key}`} className="capitalize">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All {key === 'status' ? 'statuses' : `${key}s`}</SelectItem>
                {options(key).map((o) => (
                  <SelectItem key={o} value={o} className="capitalize">
                    {o.replace('_', ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="text-muted-foreground">No scenarios match.</p>
      ) : (
        <div className="divide-y rounded-lg border">
          {visible.map((r) => (
            <details key={r.id} className="group p-3" open={false}>
              <summary className="flex cursor-pointer flex-wrap items-center gap-3 rounded-sm text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="w-16 font-mono text-xs text-muted-foreground">{r.scenario_id}</span>
                <span className="w-16 text-xs text-muted-foreground">{r.req_id ?? '—'}</span>
                <span className="min-w-48 flex-1">{r.title}</span>
                <span className="text-xs text-muted-foreground capitalize">{r.category}</span>
                <span className="text-xs text-muted-foreground">{r.tier}</span>
                {r.needs_review && <StatusBadge status="review" />}
                {r.analysis?.healing?.healed && <StatusBadge status="healed" />}
                <StatusBadge status={r.status} />
              </summary>
              <ScenarioDetail r={r} urls={urls} onZoom={onZoom} />
            </details>
          ))}
        </div>
      )}
    </section>
  )
}

function ScenarioDetail({ r, urls, onZoom }: { r: ResultRow; urls: Record<string, string>; onZoom: (u: string) => void }) {
  const a = r.analysis
  return (
    <div className="mt-3 grid gap-4 pl-2 text-sm md:grid-cols-2">
      <div className="space-y-3">
        <ListBlock title="Preconditions" items={r.preconditions ?? undefined} />
        <ListBlock title="Steps" items={r.steps ?? undefined} ordered />
        <p>
          <span className="text-muted-foreground">Expected:</span> {r.expected}
        </p>
        {r.actual && (
          <p>
            <span className="text-muted-foreground">Actual:</span> {r.actual}
          </p>
        )}
        {r.failure_type && (
          <p>
            <span className="text-muted-foreground">Failure type:</span> {r.failure_type.replace(/_/g, ' ')}
            {r.confidence != null && ` · confidence ${Math.round(r.confidence * 100)}%`}
          </p>
        )}
        {a?.summary && <p>{a.summary}</p>}
        <ListBlock title="Evidence" items={a?.evidence} />
        {a?.healing && (
          <div className="rounded-md border border-primary/40 p-3">
            <p className="font-medium">
              Self-Healer: {a.healing.healed ? 'healed (re-run passed)' : 'could not heal'}
            </p>
            {a.healing.prTitle && <p className="text-muted-foreground">{a.healing.prTitle}</p>}
            {a.healing.oldLocator && (
              <p className="mt-1 font-mono text-xs">
                {a.healing.oldLocator} → {a.healing.newLocator}
              </p>
            )}
            {a.healing.diff && <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs">{a.healing.diff}</pre>}
            {a.healing.prDescription && <p className="mt-2 text-xs">{a.healing.prDescription}</p>}
            {!a.healing.healed && a.healing.reason && <p className="mt-2 text-xs text-muted-foreground">{a.healing.reason}</p>}
          </div>
        )}
      </div>
      <div className="space-y-2">
        <Shot path={r.screenshot_path} urls={urls} onZoom={onZoom} alt={`Failure screenshot for ${r.scenario_id}`} />
        {r.trace_path && urls[r.trace_path] && (
          <a className="no-print text-xs underline underline-offset-4" href={urls[r.trace_path]} download>
            Download Playwright trace
          </a>
        )}
      </div>
    </div>
  )
}
