import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { generateBinStl, getBinInsertUrl, getBinPartUrl, getBinStlUrl, getImageUrl } from '@/lib/api'
import { downloadExport } from '@/lib/download'
import type { GenerateResponse } from '@/types'

type Preview = { key: string; binId: string; result: GenerateResponse }

export function useBinGeneration(
  binId: string, key: string, enabled: boolean,
  flushSave: (options: { force: boolean }) => Promise<void>,
  setError: (message: string | null) => void,
) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [generating, setGenerating] = useState(false)
  const active = useRef<AbortController | null>(null)
  const generate = useCallback(async () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setGenerating(true)
    setError(null)
    try {
      await flushSave({ force: true })
      if (controller.signal.aborted) return
      const result = await generateBinStl(binId, controller.signal)
      if (!controller.signal.aborted) setPreview({ key, binId, result })
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Generation failed')
    } finally {
      if (active.current === controller) {
        setGenerating(false)
        active.current = null
      }
    }
  }, [binId, key, flushSave, setError])

  const current = enabled && preview?.binId === binId ? preview : null
  const ready = current?.key === key
  useEffect(() => {
    if (!enabled || ready) return
    const timer = setTimeout(generate, current ? 1000 : 100)
    return () => {
      clearTimeout(timer)
      active.current?.abort()
    }
  }, [enabled, ready, current, generate])

  useEffect(() => () => active.current?.abort(), [generate])
  const result = current?.result
  const revision = result?.geometry_revision
  const revisionUrl = useCallback((url: string) =>
    revision ? `${url}?revision=${encodeURIComponent(revision)}` : url, [revision])
  const splitUrlsWithVersion = useMemo(() => result?.stl_urls?.map((url, index) =>
    revision ? revisionUrl(getBinPartUrl(binId, index + 1)) : getImageUrl(url)
  ), [binId, result, revision, revisionUrl])

  async function handleExport(url: string) {
    try {
      await downloadExport(url, generate)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Export download failed')
    }
  }

  return {
    generating: enabled && generating, generatedKey: current?.key,
    warning: result?.warning, splitCount: result?.split_count ?? 1,
    stepAvailable: result?.step_available, insertStepAvailable: result?.insert_step_available,
    stlUrl: result && (revision ? revisionUrl(getBinStlUrl(binId)) : getImageUrl(result.stl_url)),
    insertStlUrl: result?.insert_stl_url
      ? revision ? revisionUrl(getBinInsertUrl(binId)) : getImageUrl(result.insert_stl_url)
      : null,
    zipUrl: result?.zip_url, threemfUrl: result?.threemf_url,
    splitUrlsWithVersion, revisionUrl, handleExport,
  }
}
