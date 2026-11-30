'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Camera, Crop, Loader2, SkipForward, Upload } from 'lucide-react'
import { Alert } from '@/components/Alert'
import { CaptureAreaOverlay } from '@/components/CaptureAreaOverlay'
import { PHOTO_GUIDE_URL } from '@/components/PhotoWarningsBanner'
import { StepBar } from '@/components/StepBar'
import { deleteSession, getAvailableKeys, getSession, listPhotoStations, setCorners, traceTools, uploadImage } from '@/lib/api'
import { getPreferredTracerId } from '@/lib/tracerPreference'
import type { CaptureCrop, PhotoStation } from '@/types'

const STEPS = ['Capture', 'Corners', 'Trace', 'Save']

export default function CapturePage() {
  return (
    <Suspense fallback={<CaptureFallback />}>
      <CapturePageContent />
    </Suspense>
  )
}

function CaptureFallback() {
  return (
    <div className="h-[calc(100vh-44px)] flex flex-col w-full">
      <StepBar steps={STEPS} current={0} />
      <div className="flex-1 flex items-center justify-center text-text-muted">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    </div>
  )
}

function CapturePageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const stationParam = searchParams.get('station') || null
  const fromSaveAndNewLoop = searchParams.get('loop') === '1'
  const fileInputRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const mediaWrapperRef = useRef<HTMLDivElement>(null)
  const mediaContainerRef = useRef<HTMLDivElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const cameraRequestGenerationRef = useRef(0)
  const mountedRef = useRef(true)
  const captureInFlightRef = useRef(false)
  const availabilityRequestRef = useRef(0)
  const [selectedStationId, setSelectedStationId] = useState<string | null>(stationParam)
  const [stations, setStations] = useState<PhotoStation[]>([])
  const [availability, setAvailability] = useState<'checking' | 'on' | 'failed'>('checking')
  const [stationsStatus, setStationsStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [captureArea, setCaptureArea] = useState<CaptureCrop | null>(null)
  const [editingCaptureArea, setEditingCaptureArea] = useState(false)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [mediaSize, setMediaSize] = useState({ width: 0, height: 0 })
  const [fittedSize, setFittedSize] = useState({ width: 0, height: 0 })
  const [starting, setStarting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [quickProcessing, setQuickProcessing] = useState(false)
  const [quickStatus, setQuickStatus] = useState<string | null>(null)
  const [preferredTracer, setPreferredTracer] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    mountedRef.current = true

    return () => {
      mountedRef.current = false
      cameraRequestGenerationRef.current += 1
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [])

  const stopCamera = useCallback(() => {
    cameraRequestGenerationRef.current += 1
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setStream(null)
    setMediaSize({ width: 0, height: 0 })
    setFittedSize({ width: 0, height: 0 })
  }, [])

  const startCamera = useCallback(async () => {
    setError(null)
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera capture requires localhost or HTTPS in Chrome and Edge.')
      return
    }

    const requestGeneration = ++cameraRequestGenerationRef.current
    setStarting(true)
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })

      if (!mountedRef.current || requestGeneration !== cameraRequestGenerationRef.current) {
        nextStream.getTracks().forEach((track) => track.stop())
        return
      }

      streamRef.current?.getTracks().forEach((track) => track.stop())
      setMediaSize({ width: 0, height: 0 })
      setFittedSize({ width: 0, height: 0 })
      streamRef.current = nextStream
      setStream(nextStream)
    } catch (err) {
      if (mountedRef.current && requestGeneration === cameraRequestGenerationRef.current) {
        setError(err instanceof Error ? err.message : 'Camera could not be opened.')
      }
    } finally {
      if (mountedRef.current && requestGeneration === cameraRequestGenerationRef.current) {
        setStarting(false)
      }
    }
  }, [])
  useEffect(() => {
    if (!stream || !videoRef.current) return
    videoRef.current.srcObject = stream
    videoRef.current.play().catch(() => {
      if (streamRef.current === stream) setError('Camera preview could not start.')
    })
  }, [stream])

  const [prevStationParam, setPrevStationParam] = useState(stationParam)
  if (stationParam !== prevStationParam) {
    setPrevStationParam(stationParam)
    setSelectedStationId(stationParam)
  }

  const loadStations = useCallback(async () => {
    setStationsStatus('loading')
    try {
      const items = await listPhotoStations()
      if (!mountedRef.current) return
      setStations(items)
      setStationsStatus('ready')
    } catch {
      // the selected station is kept: its id is enough for the server to apply it
      if (mountedRef.current) setStationsStatus('failed')
    }
  }, [])

  // capture belongs to photo stations: nothing here runs until the server says they are on
  const checkAvailability = useCallback(() => {
    const request = ++availabilityRequestRef.current
    return getAvailableKeys()
      .then((keys) => {
        if (!mountedRef.current || request !== availabilityRequestRef.current) return
        if (!keys.photo_stations) {
          router.replace('/')
          return
        }
        const tracers = keys.tracers || []
        const remembered = fromSaveAndNewLoop ? getPreferredTracerId(tracers) : null
        // a tracer that wants a key typed into the editor cannot run from here: Skip to Save never opens it
        const needsKey = tracers.some((tracer) => tracer.id === remembered && tracer.needs_key)
        setPreferredTracer(needsKey ? null : remembered)
        setAvailability('on')
        void loadStations()
        void startCamera()
      })
      .catch(() => {
        if (mountedRef.current && request === availabilityRequestRef.current) setAvailability('failed')
      })
  }, [fromSaveAndNewLoop, loadStations, router, startCamera])

  useEffect(() => {
    void checkAvailability()
  }, [checkAvailability])

  function retryAvailability() {
    setAvailability('checking')
    void checkAvailability()
  }

  // an address can outlive the station it names
  const stationGone = stationsStatus === 'ready'
    && selectedStationId !== null
    && !stations.some((station) => station.id === selectedStationId)
  const stationId = stationGone ? null : selectedStationId

  // a station brings the area its corners were saved with; one drawn here applies only without a station
  const selectedStation = stationId ? stations.find((station) => station.id === stationId) ?? null : null
  const shownArea = stationId ? selectedStation?.capture_crop ?? null : captureArea
  const editingArea = editingCaptureArea && !stationId

  useEffect(() => {
    function updateSize() {
      if (!mediaWrapperRef.current || !mediaSize.width || !mediaSize.height) return
      const availW = mediaWrapperRef.current.clientWidth
      const availH = mediaWrapperRef.current.clientHeight
      const aspect = mediaSize.width / mediaSize.height
      let width = availW
      let height = width / aspect
      if (height > availH) {
        height = availH
        width = height * aspect
      }
      setFittedSize({ width: Math.floor(width), height: Math.floor(height) })
    }

    updateSize()
    const observer = typeof ResizeObserver !== 'undefined' && mediaWrapperRef.current
      ? new ResizeObserver(updateSize)
      : null
    if (observer && mediaWrapperRef.current) observer.observe(mediaWrapperRef.current)
    window.addEventListener('resize', updateSize)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updateSize)
    }
  }, [mediaSize])

  function isFullCaptureArea(area: CaptureCrop | null) {
    if (!area) return true
    return area.x <= 0.001 && area.y <= 0.001 && area.width >= 0.999 && area.height >= 0.999
  }

  function beginCaptureAreaEdit() {
    setCaptureArea(current => current || { x: 0.05, y: 0.05, width: 0.9, height: 0.9 })
    setEditingCaptureArea(true)
  }

  const canSkipToSave = fromSaveAndNewLoop && Boolean(stationId && preferredTracer)

  // the editor reads the applied station from the session, so the address only carries the flow
  function editorPath(sessionId: string, skipToSave = false) {
    const params = new URLSearchParams({ capture: '1' })
    if (fromSaveAndNewLoop) params.set('loop', '1')
    if (skipToSave) params.set('skipToSave', '1')
    return `/trace/${sessionId}?${params.toString()}`
  }

  // best effort: a capture nobody can get back to should not stay on the server
  function discardSession(sessionId: string) {
    deleteSession(sessionId).catch(() => {})
  }

  // does what Corners and Trace would for a new capture; false when the page was left on the way
  async function correctAndTrace(sessionId: string): Promise<boolean> {
    if (!preferredTracer) throw new Error('Select a tracer before using Skip to Save.')

    setQuickStatus('Preparing corners...')
    const session = await getSession(sessionId)
    if (!mountedRef.current) return false
    if (!session.corners || session.corners.length !== 4 || !session.paper_size) {
      throw new Error('Station corners were not applied to this photo.')
    }
    setQuickStatus('Correcting photo...')
    await setCorners(sessionId, session.corners, session.paper_size)
    if (!mountedRef.current) return false

    setQuickStatus('Tracing tools...')
    const traced = await traceTools(sessionId, 'google', undefined, preferredTracer)
    if (!mountedRef.current) return false
    if (traced.polygons.length === 0) {
      // Save has nothing to offer; the camera is still live, so say it here
      throw new Error('No tools were found in that photo. Check the sheet and capture again.')
    }
    return true
  }

  async function uploadFile(file: File, skipToSave = false) {
    setUploading(true)
    setQuickProcessing(skipToSave)
    setQuickStatus(skipToSave ? 'Uploading photo...' : null)
    setError(null)
    let sessionId: string | null = null
    try {
      // with a station the server applies the station's own area
      const drawnArea = !stationId && captureArea && !isFullCaptureArea(captureArea) ? captureArea : null
      const result = await uploadImage(file, stationId, drawnArea)
      sessionId = result.session_id
      // someone who has moved on must not be pulled back into the editor
      if (!mountedRef.current) {
        discardSession(sessionId)
        return
      }
      // skipping Corners is only safe when the server found the sheet where the station expects it
      const stationFits = result.corner_source === 'station' && result.station_suggestion?.warnings.length === 0
      if (skipToSave && stationFits) {
        if (!(await correctAndTrace(sessionId))) {
          discardSession(sessionId)
          return
        }
        setQuickStatus('Opening Save...')
        stopCamera()
        router.push(editorPath(sessionId, true))
        return
      }

      stopCamera()
      router.push(editorPath(sessionId))
    } catch (err) {
      // only Skip to Save fails after the upload, and nothing leads back to its capture
      if (sessionId) discardSession(sessionId)
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'upload failed')
    } finally {
      if (mountedRef.current) {
        setUploading(false)
        setQuickProcessing(false)
        setQuickStatus(null)
      }
    }
  }

  async function captureFrame(skipToSave = false) {
    if (captureInFlightRef.current) return
    captureInFlightRef.current = true
    setUploading(true)

    try {
      const video = videoRef.current
      if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
        setError('Camera is not ready yet.')
        return
      }

      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        setError('Could not capture this camera frame.')
        return
      }

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.92)
      })
      if (!blob) {
        setError('Could not encode this camera frame.')
        return
      }

      await uploadFile(new File([blob], `tracefinity-camera-${Date.now()}.jpg`, { type: 'image/jpeg' }), skipToSave)
    } catch {
      setError('Could not capture this camera frame.')
    } finally {
      captureInFlightRef.current = false
      if (mountedRef.current) setUploading(false)
    }
  }

  if (availability === 'checking') return <CaptureFallback />

  if (availability === 'failed') {
    return (
      <div className="h-[calc(100vh-44px)] flex flex-col w-full">
        <StepBar steps={STEPS} current={0} />
        <div className="flex-1 flex items-center justify-center p-3">
          <div className="w-full max-w-xs space-y-2">
            <Alert variant="error">The server settings could not be read, so capture cannot start.</Alert>
            <button
              type="button"
              onClick={retryAvailability}
              className="btn-secondary w-full py-1.5 text-sm inline-flex items-center justify-center"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="h-[calc(100vh-44px)] flex flex-col w-full">
      <StepBar steps={STEPS} current={0} />

      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        <div className="md:w-[240px] md:flex-shrink-0 bg-surface border-b md:border-b-0 md:border-r border-border overflow-y-auto flex flex-col max-h-[40vh] md:max-h-none">
          <div className="p-3 space-y-3">
            <div className="glass rounded-[10px] px-3 py-3">
              <h3 className="text-[10px] font-semibold text-text-muted uppercase tracking-widest mb-2">
                Capture
              </h3>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={startCamera}
                  disabled={starting || uploading}
                  className="btn-secondary w-full py-1.5 text-sm inline-flex items-center justify-center gap-1.5"
                >
                  {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                  {stream ? 'Restart camera' : 'Start camera'}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="btn-secondary w-full py-1.5 text-sm inline-flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-4 h-4" />
                  Upload file
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) uploadFile(file)
                    e.target.value = ''
                  }}
                  className="hidden"
                />
              </div>
              <p className="mt-2 text-[11px] leading-snug text-text-muted">
                A camera frame carries no EXIF, so the camera distance check is skipped. Keep the camera
                60 cm or more above the sheet, or thick tools trace oversized.{' '}
                <a href={PHOTO_GUIDE_URL} target="_blank" rel="noopener noreferrer" className="underline">
                  See the photo guide
                </a>
              </p>
            </div>

            <div className="glass rounded-[10px] px-3 py-3">
              <h3 className="text-[10px] font-semibold text-text-muted uppercase tracking-widest mb-2">
                Photo Station
              </h3>
              <select
                aria-label="Photo station"
                value={stationId || ''}
                onChange={(e) => setSelectedStationId(e.target.value || null)}
                disabled={uploading || stationsStatus !== 'ready'}
                className="w-full h-9 px-2 rounded-[8px] bg-elevated border border-border-subtle text-sm text-text-primary focus:outline-none focus:border-accent"
              >
                <option value="">
                  {stationsStatus === 'loading' ? 'Loading stations...' : 'No station'}
                </option>
                {stationsStatus === 'failed' && stationId && (
                  <option value={stationId}>Station from this link</option>
                )}
                {stationsStatus !== 'failed' && stations.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name}
                  </option>
                ))}
              </select>
              {stationsStatus === 'failed' && (
                <div role="alert" className="mt-2 space-y-2">
                  <Alert variant="warning">
                    Photo stations could not be loaded.
                    {stationId ? ' Captures still use the station from this link.' : ''}
                  </Alert>
                  <button
                    type="button"
                    onClick={loadStations}
                    className="btn-secondary w-full py-1.5 text-sm inline-flex items-center justify-center"
                  >
                    Retry
                  </button>
                </div>
              )}
              {/* always mounted: a status region is only announced when its text changes */}
              <div role="status" className={stationGone ? 'mt-2' : 'sr-only'}>
                {stationGone && <Alert variant="warning">The photo station in this link no longer exists.</Alert>}
              </div>
              {stationId && stationsStatus !== 'failed' && (
                <p className="mt-1.5 text-[11px] text-text-muted">
                  Saved corners and capture area will be reused.
                </p>
              )}
            </div>

            <div className="glass rounded-[10px] px-3 py-3">
              <h3 className="text-[10px] font-semibold text-text-muted uppercase tracking-widest mb-2">
                Capture Area
              </h3>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-text-secondary">
                    {stationId && !selectedStation
                      ? 'From the station'
                      : isFullCaptureArea(shownArea) ? 'Full frame' : editingArea ? 'Editing' : 'Cropped'}
                  </span>
                  {shownArea && !isFullCaptureArea(shownArea) && (
                    <span className="text-text-muted">
                      {Math.round(shownArea.width * 100)}% x {Math.round(shownArea.height * 100)}%
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={beginCaptureAreaEdit}
                  disabled={uploading || !stream || Boolean(stationId)}
                  className="btn-secondary w-full py-1.5 text-sm inline-flex items-center justify-center gap-1.5"
                >
                  <Crop className="w-4 h-4" />
                  {shownArea ? 'Edit area' : 'Set area'}
                </button>
                {stationId ? (
                  <p className="text-[11px] text-text-muted">
                    The area belongs to the station. Pick No station to draw another.
                  </p>
                ) : captureArea && (
                  <button
                    type="button"
                    onClick={() => {
                      setCaptureArea(null)
                      setEditingCaptureArea(false)
                    }}
                    disabled={uploading}
                    className="btn-secondary w-full py-1.5 text-sm inline-flex items-center justify-center"
                  >
                    Full frame
                  </button>
                )}
              </div>
            </div>

            {error && <Alert variant="error">{error}</Alert>}
          </div>

          <div className="p-3 md:mt-auto space-y-2">
            {canSkipToSave && (
              <button
                type="button"
                onClick={() => captureFrame(true)}
                disabled={uploading || !stream}
                className="btn-primary w-full py-2 text-sm inline-flex items-center justify-center gap-1.5"
              >
                {quickProcessing || uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <SkipForward className="w-4 h-4" />}
                {quickProcessing ? quickStatus || 'Processing...' : uploading ? 'Preparing...' : 'Skip to Save'}
              </button>
            )}
            <button
              type="button"
              onClick={() => captureFrame()}
              disabled={!stream || uploading}
              className={`${canSkipToSave ? 'btn-secondary' : 'btn-primary'} w-full py-2 text-sm inline-flex items-center justify-center gap-1.5`}
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
              {uploading ? 'Uploading...' : 'Capture'}
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-base overflow-hidden p-3">
          <div ref={mediaWrapperRef} className="w-full h-full flex items-center justify-center">
            <div
              ref={mediaContainerRef}
              className="relative bg-inset rounded-lg overflow-hidden flex items-center justify-center"
              style={
                fittedSize.width && fittedSize.height
                  ? { width: fittedSize.width, height: fittedSize.height }
                  : { width: '100%', maxWidth: 640, aspectRatio: '4 / 3' }
              }
            >
              {stream ? (
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  autoPlay
                  onLoadedMetadata={(e) => {
                    setMediaSize({
                      width: e.currentTarget.videoWidth,
                      height: e.currentTarget.videoHeight,
                    })
                  }}
                  className="w-full h-full"
                />
              ) : (
                <div className="text-center px-6">
                  <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-elevated flex items-center justify-center">
                    <Camera className="w-6 h-6 text-text-secondary" />
                  </div>
                  <p className="text-sm font-semibold text-text-primary">No camera preview</p>
                  <p className="mt-1 text-xs text-text-muted">Start the camera or upload a photo to continue.</p>
                </div>
              )}
              {shownArea && stream && (
                <CaptureAreaOverlay
                  area={shownArea}
                  editing={editingArea}
                  containerRef={mediaContainerRef}
                  onChange={setCaptureArea}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
