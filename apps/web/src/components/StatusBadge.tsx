import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const styles: Record<string, string> = {
  passed: 'bg-success/15 text-success border-success/40',
  completed: 'bg-success/15 text-success border-success/40',
  failed: 'bg-destructive/15 text-destructive border-destructive/40',
  blocked: 'bg-foreground/10 text-muted-foreground border-border',
  skipped: 'bg-foreground/10 text-muted-foreground border-border',
  not_found: 'bg-destructive/10 text-destructive border-destructive/30',
  pending: 'bg-foreground/10 text-muted-foreground border-border',
  queued: 'bg-foreground/10 text-muted-foreground border-border',
  running: 'bg-primary/15 text-primary border-primary/40',
  review: 'bg-transparent text-primary border-primary',
  healed: 'bg-primary/15 text-primary border-primary/40',
}

const labels: Record<string, string> = { not_found: 'not found', review: 'needs review' }

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn('capitalize', styles[status] ?? styles.pending, className)}>
      {labels[status] ?? status}
    </Badge>
  )
}
