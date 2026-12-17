import { FunctionsHttpError } from '@supabase/supabase-js'
import { customSpecSchema, type ProjectFormValues } from './schemas'
import { friendlyError, supabase } from './supabase'
import type { CustomRow, FileKind, FileRow, ProjectRow } from './types'

export interface ProjectBundle {
  project: ProjectRow
  files: FileRow[]
  custom: CustomRow | null
}

export async function loadProject(id: string): Promise<ProjectBundle> {
  const { data: project, error } = await supabase.from('projects').select('*').eq('id', id).single()
  if (error) throw new Error(friendlyError(error, 'Project not found.'))
  const { data: files } = await supabase.from('files').select('*').eq('project_id', id)
  const p = project as ProjectRow
  let custom: CustomRow | null = null
  if (p.custom_id) {
    const { data } = await supabase.from('customs').select('id, spec').eq('id', p.custom_id).maybeSingle()
    custom = (data as CustomRow | null) ?? null
  }
  return { project: p, files: (files as FileRow[]) ?? [], custom }
}

const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(-120)

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser()
  if (!data.user) throw new Error('Your session expired. Please log in again.')
  return data.user.id
}

/**
 * Saves the project in the order the spec requires: row → uploads → custom → FKs → password.
 * On failure, objects uploaded in this attempt are removed (best effort) and the error is rethrown.
 */
export async function saveProject(values: ProjectFormValues, existing?: ProjectBundle): Promise<string> {
  const userId = await currentUserId()
  const row = {
    name: values.name.trim(),
    app_url: values.appUrl.trim(),
    app_username: values.appUsername.trim() || null,
    use_requirements: values.useRequirements,
    use_custom: values.useCustom,
    non_production_confirmed: values.nonProductionConfirmed,
  }

  // 1. project row
  let projectId: string
  if (existing) {
    const { error } = await supabase.from('projects').update(row).eq('id', existing.project.id)
    if (error) throw new Error(friendlyError(error))
    projectId = existing.project.id
  } else {
    const { data, error } = await supabase.from('projects').insert(row).select('id').single()
    if (error) throw new Error(friendlyError(error))
    projectId = data.id as string
  }

  const uploadedPaths: string[] = []
  const replacedFiles: FileRow[] = []
  try {
    // 2. uploads
    const upload = async (file: File, kind: FileKind): Promise<string> => {
      const path = `${userId}/${projectId}/${crypto.randomUUID()}-${safeName(file.name)}`
      const { error: upErr } = await supabase.storage.from('uploads').upload(path, file, { contentType: file.type || undefined })
      if (upErr) throw new Error(`Upload of ${file.name} failed: ${upErr.message}`)
      uploadedPaths.push(path)
      const { data, error } = await supabase
        .from('files')
        .insert({ project_id: projectId, kind, storage_path: path, original_name: file.name, mime_type: file.type || 'application/octet-stream', size_bytes: file.size })
        .select('id')
        .single()
      if (error) throw new Error(friendlyError(error))
      return data.id as string
    }

    const stored = existing?.files ?? []
    const fk: Record<string, string | null> = {}
    if (values.requirementFile) {
      fk.requirement_file_id = await upload(values.requirementFile, 'requirement')
      replacedFiles.push(...stored.filter((f) => f.kind === 'requirement'))
    }
    if (values.testCaseFile) {
      fk.testcase_file_id = await upload(values.testCaseFile, 'testcase')
      replacedFiles.push(...stored.filter((f) => f.kind === 'testcase'))
    }
    let imageIds = existing?.custom?.spec.imageFileIds ?? []
    if (values.designImages.length) {
      imageIds = []
      for (const img of values.designImages) imageIds.push(await upload(img, 'design_image'))
      replacedFiles.push(...stored.filter((f) => f.kind === 'design_image'))
    }

    // 3. custom spec
    const text = values.customText.trim()
    if (text || imageIds.length || existing?.custom) {
      const spec = customSpecSchema.parse({ text: text || undefined, imageFileIds: imageIds })
      if (existing?.custom) {
        const { error } = await supabase.from('customs').update({ spec }).eq('id', existing.custom.id)
        if (error) throw new Error(friendlyError(error))
      } else {
        const { data, error } = await supabase.from('customs').insert({ spec }).select('id').single()
        if (error) throw new Error(friendlyError(error))
        fk.custom_id = data.id as string
      }
    }

    // 4. foreign keys
    if (Object.keys(fk).length) {
      const { error } = await supabase.from('projects').update(fk).eq('id', projectId)
      if (error) throw new Error(friendlyError(error))
    }

    // 5. password (Vault). Clearing the username clears the stored password too.
    if (values.appPassword) {
      const { error } = await supabase.rpc('set_project_app_password', { p_project_id: projectId, p_password: values.appPassword })
      if (error) throw new Error(friendlyError(error))
    } else if (!row.app_username && existing?.project.app_password_secret_id) {
      const { error } = await supabase.rpc('set_project_app_password', { p_project_id: projectId, p_password: '' })
      if (error) throw new Error(friendlyError(error))
    }
  } catch (e) {
    if (uploadedPaths.length) await supabase.storage.from('uploads').remove(uploadedPaths)
    throw e
  }

  // Replaced files are no longer referenced; remove them (best effort, never blocks the save).
  if (replacedFiles.length) {
    await supabase.from('files').delete().in('id', replacedFiles.map((f) => f.id))
    await supabase.storage.from('uploads').remove(replacedFiles.map((f) => f.storage_path))
  }
  return projectId
}

/** Queues a run through the Edge Function; returns the run id or throws the function's message. */
export async function startRun(projectId: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ runId: string }>('start-run', { body: { projectId } })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = (await error.context.json().catch(() => null)) as { error?: string } | null
      throw new Error(body?.error ?? 'Could not start the run.')
    }
    throw new Error(error.message)
  }
  if (!data?.runId) throw new Error('Could not start the run.')
  return data.runId
}

/** Lists every object under a prefix (Storage list is one level deep; folders have id === null). */
async function listAll(bucket: string, prefix: string): Promise<string[]> {
  const { data } = await supabase.storage.from(bucket).list(prefix, { limit: 1000 })
  const out: string[] = []
  for (const item of data ?? []) {
    const path = `${prefix}/${item.name}`
    if (item.id === null) out.push(...(await listAll(bucket, path)))
    else out.push(path)
  }
  return out
}

export async function deleteProject(projectId: string): Promise<void> {
  const userId = await currentUserId()
  const { data: runs } = await supabase.from('test_runs').select('id').eq('project_id', projectId)
  const uploads = await listAll('uploads', `${userId}/${projectId}`)
  if (uploads.length) await supabase.storage.from('uploads').remove(uploads)
  for (const run of runs ?? []) {
    const artifacts = await listAll('artifacts', `${userId}/${run.id as string}`)
    if (artifacts.length) await supabase.storage.from('artifacts').remove(artifacts)
  }
  const { error } = await supabase.from('projects').delete().eq('id', projectId)
  if (error) throw new Error(friendlyError(error))
}

export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))]
  if (!unique.length) return {}
  const { data } = await supabase.storage.from('artifacts').createSignedUrls(unique, 3600)
  const map: Record<string, string> = {}
  for (const item of data ?? []) if (item.path && item.signedUrl) map[item.path] = item.signedUrl
  return map
}
