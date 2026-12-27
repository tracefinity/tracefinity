// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import TracePage from './page'

const mocks = vi.hoisted(() => ({
  getAvailableKeys: vi.fn(),
  getSession: vi.fn(),
  listPhotoStations: vi.fn(),
  listPhotoStationSuggestions: vi.fn(),
  movedCorners: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 93, y: 90 }, { x: 10, y: 90 }],
  push: vi.fn(),
  redetectCorners: vi.fn(),
  reusePhotoStationCorners: vi.fn(),
  saveToolsFromSession: vi.fn(),
  searchParams: new URLSearchParams(),
  setCorners: vi.fn(),
  traceTools: vi.fn(),
  updatePolygons: vi.fn(),
}))

// useRouter hands a component the same object for as long as it stays mounted
const router = { push: mocks.push }

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'session-1' }),
  useRouter: () => router,
  useSearchParams: () => mocks.searchParams,
}))

vi.mock('@/lib/api', () => ({
  getAvailableKeys: mocks.getAvailableKeys,
  getImageUrl: (path: string) => path,
  getSession: mocks.getSession,
  listPhotoStations: mocks.listPhotoStations,
  listPhotoStationSuggestions: mocks.listPhotoStationSuggestions,
  redetectCorners: mocks.redetectCorners,
  reusePhotoStationCorners: mocks.reusePhotoStationCorners,
  saveToolsFromSession: mocks.saveToolsFromSession,
  setCorners: mocks.setCorners,
  traceFromMask: vi.fn(),
  traceTools: mocks.traceTools,
  updatePolygons: mocks.updatePolygons,
  updateSession: vi.fn(),
}))

// the editors draw on the photo; these tests only read the controls around them.
// the corner editor reports a finished drag, which is all the page hears of one
vi.mock('@/components/PaperCornerEditor', () => ({
  PaperCornerEditor: ({ corners, onCornersChange }: {
    corners: { x: number; y: number }[]
    onCornersChange: (corners: { x: number; y: number }[]) => void
  }) => (
    <>
      <button type="button" onClick={() => onCornersChange(mocks.movedCorners)}>drag a corner</button>
      <button type="button" onClick={() => onCornersChange(corners.map((corner) => ({ ...corner })))}>
        press a corner
      </button>
    </>
  ),
}))
vi.mock('@/components/PolygonEditor', () => ({ PolygonEditor: () => null }))

// jsdom has no matchMedia; useTheme needs it during init
window.matchMedia = vi.fn().mockReturnValue({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}) as unknown as typeof window.matchMedia

const stationCorners = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }]

const uploadedSession = {
  id: 'session-1',
  original_image_path: 'default/uploads/session-1.jpg',
  original_image_width: 100,
  original_image_height: 100,
  capture_crop: null,
  corrected_image_path: null,
  mask_image_path: null,
  corners: stationCorners,
  detected_corners: stationCorners,
  station_id: null as string | null,
  paper_size: 'a4',
  photo_warnings: null,
  polygons: null,
}

const tracedSession = {
  ...uploadedSession,
  original_image_path: null,
  corrected_image_path: 'default/processed/session-1.jpg',
  polygons: [{
    id: 'polygon-1',
    label: 'hacksaw',
    points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }],
    finger_holes: [],
    interior_rings: [],
  }],
}

function station(id: string, name: string) {
  return {
    id,
    name,
    image_width: 100,
    image_height: 100,
    image_path: null,
    capture_crop: null,
    paper_size: 'a4',
    corners: stationCorners,
    detected_corners: stationCorners,
    created_at: null,
    updated_at: null,
    last_used_at: null,
  }
}

const desk = station('station-1', 'Desk station')
const bench = station('station-2', 'Bench station')

function suggestion(of: ReturnType<typeof station>, warnings: string[] = []) {
  return {
    station: of,
    match_status: 'exact',
    width_delta_percent: 0,
    height_delta_percent: 0,
    max_corner_drift_px: 0,
    max_corner_drift_percent: 0,
    max_side_change_percent: 0,
    warnings,
  }
}

function keys(photoStations: boolean) {
  return {
    google: true,
    provider: 'isnet',
    provider_label: 'IS-Net',
    photo_stations: photoStations,
    tracers: [{ id: 'isnet', label: 'IS-Net' }],
  }
}

async function renderSaveStep(photoStations: boolean, query: string) {
  mocks.searchParams = new URLSearchParams(query)
  mocks.getAvailableKeys.mockResolvedValue(keys(photoStations))
  mocks.getSession.mockResolvedValue(tracedSession)
  render(<TracePage />)
  await screen.findByRole('heading', { name: 'Select Tools' })
}

async function renderCornersStep(session: typeof uploadedSession, query = 'capture=1', options = 3) {
  mocks.searchParams = new URLSearchParams(query)
  mocks.getSession.mockResolvedValue(session)
  render(<TracePage />)
  await screen.findByRole('heading', { name: 'Adjust Corners' })
  const select = await screen.findByRole('combobox')
  await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(options))
  return select as HTMLSelectElement
}

beforeEach(() => {
  mocks.searchParams = new URLSearchParams()
  mocks.getAvailableKeys.mockReset().mockResolvedValue(keys(true))
  mocks.getSession.mockReset().mockResolvedValue(tracedSession)
  mocks.listPhotoStations.mockReset().mockResolvedValue([])
  mocks.listPhotoStationSuggestions.mockReset().mockResolvedValue({ suggestions: [], station_count: 0 })
  mocks.push.mockReset()
  mocks.redetectCorners.mockReset()
  mocks.reusePhotoStationCorners.mockReset()
  mocks.saveToolsFromSession.mockReset().mockResolvedValue({})
  mocks.setCorners.mockReset().mockResolvedValue({
    corrected_image_url: '/storage/default/processed/session-1.jpg',
    scale_factor: 1,
    warnings: [],
    station: null,
  })
  mocks.traceTools.mockReset().mockResolvedValue({ polygons: tracedSession.polygons, mask_url: null })
  mocks.updatePolygons.mockReset().mockResolvedValue({})
})

afterEach(cleanup)

describe('trace editor capture controls', () => {
  it('has no capture step or save-and-new loop while photo stations are off', async () => {
    await renderSaveStep(false, 'capture=1')

    expect(screen.queryByText('Capture')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save and New' })).toBeNull()
    expect(screen.getByText('Corners')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Select tools to save' })).toBeTruthy()
  })

  it('shows the capture step and save-and-new loop when photo stations are on', async () => {
    await renderSaveStep(true, 'capture=1')

    expect(screen.getByText('Capture')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save and New' })).toBeTruthy()
  })

  it('leaves the capture step out for a session that was not opened from capture', async () => {
    await renderSaveStep(true, '')

    expect(screen.queryByText('Capture')).toBeNull()
    expect(screen.getByRole('button', { name: 'Save and New' })).toBeTruthy()
  })
})

describe('trace editor applied station', () => {
  beforeEach(() => {
    mocks.listPhotoStations.mockResolvedValue([desk, bench])
    mocks.listPhotoStationSuggestions.mockResolvedValue({
      suggestions: [suggestion(desk), suggestion(bench)],
      station_count: 2,
    })
  })

  it('selects the station the session holds, whatever the address names', async () => {
    const select = await renderCornersStep(
      { ...uploadedSession, station_id: 'station-1' },
      'capture=1&station=station-2&stationApplied=1',
    )

    await waitFor(() => expect(select.value).toBe('station-1'))
    expect(await screen.findByText('Station reused.')).toBeTruthy()
  })

  it('selects no station when the session holds none, whatever the address names', async () => {
    const select = await renderCornersStep(uploadedSession, 'capture=1&station=station-1&stationApplied=1')

    expect(select.value).toBe('')
    expect(screen.queryByText('Station reused.')).toBeNull()
  })

  it('shows what the server found wrong with the applied station', async () => {
    mocks.listPhotoStationSuggestions.mockResolvedValue({
      suggestions: [suggestion(desk, ['Detected paper corners differ from this station.']), suggestion(bench)],
      station_count: 2,
    })

    await renderCornersStep({ ...uploadedSession, station_id: 'station-1' })

    expect(await screen.findByText('Detected paper corners differ from this station.')).toBeTruthy()
    expect(screen.queryByText('Station reused.')).toBeNull()
  })

  it('returns to capture with the station the session holds after Save and New', async () => {
    mocks.getSession.mockResolvedValue({ ...tracedSession, station_id: 'station-1' })
    mocks.searchParams = new URLSearchParams('capture=1&skipToSave=1&station=station-2&stationApplied=1')
    render(<TracePage />)
    const saveAndNew = await screen.findByRole('button', { name: 'Save and New' })
    await waitFor(() => expect((saveAndNew as HTMLButtonElement).disabled).toBe(false))

    fireEvent.click(saveAndNew)

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace?station=station-1&loop=1'))
  })
})

describe('trace editor corners changed by hand', () => {
  beforeEach(() => {
    mocks.listPhotoStations.mockResolvedValue([desk, bench])
    mocks.listPhotoStationSuggestions.mockResolvedValue({
      suggestions: [suggestion(desk), suggestion(bench)],
      station_count: 2,
    })
  })

  async function renderOnDeskStation() {
    const select = await renderCornersStep({ ...uploadedSession, station_id: 'station-1' })
    await waitFor(() => expect(select.value).toBe('station-1'))
    return select
  }

  async function continueThenSaveAndNew() {
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.click(await screen.findByRole('button', { name: 'All' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save and New' }))
    await waitFor(() => expect(mocks.push).toHaveBeenCalledTimes(1))
    return mocks.push.mock.calls[0][0]
  }

  it('lets go of the station and says so when a corner is moved', async () => {
    const select = await renderOnDeskStation()

    fireEvent.click(screen.getByRole('button', { name: 'drag a corner' }))

    await waitFor(() => expect(select.value).toBe(''))
    expect(screen.getByText(/the station no longer applies/)).toBeTruthy()
    expect(screen.queryByText('Station reused.')).toBeNull()
  })

  it('keeps the station when a handle is pressed without being moved', async () => {
    const select = await renderOnDeskStation()

    fireEvent.click(screen.getByRole('button', { name: 'press a corner' }))

    expect(select.value).toBe('station-1')
    expect(screen.queryByText(/the station no longer applies/)).toBeNull()
  })

  it('lets go of the station when another paper size is picked', async () => {
    const select = await renderOnDeskStation()

    fireEvent.click(screen.getByRole('button', { name: 'Letter' }))

    await waitFor(() => expect(select.value).toBe(''))
    expect(screen.getByText(/the station no longer applies/)).toBeTruthy()
  })

  it('returns to capture without the station once its corners were changed', async () => {
    await renderOnDeskStation()
    fireEvent.click(screen.getByRole('button', { name: 'drag a corner' }))

    expect(await continueThenSaveAndNew()).toBe('/trace')
    expect(mocks.setCorners).toHaveBeenCalledWith('session-1', mocks.movedCorners, 'a4', null)
  })

  it('returns to capture with the station when its corners were left alone', async () => {
    await renderOnDeskStation()

    expect(await continueThenSaveAndNew()).toBe('/trace?station=station-1&loop=1')
  })
})

describe('trace editor station list failures', () => {
  it('says the stations could not be loaded, not that none are saved', async () => {
    mocks.listPhotoStations.mockRejectedValue(new Error('offline'))
    mocks.listPhotoStationSuggestions.mockRejectedValue(new Error('offline'))

    await renderCornersStep(uploadedSession, 'capture=1', 1)

    expect(await screen.findByText('Photo stations could not be loaded.')).toBeTruthy()
    expect(screen.queryByText('No stations saved')).toBeNull()
    expect(screen.queryByText(/Confirm the first setup/)).toBeNull()
  })

  it('loads the stations again on retry', async () => {
    mocks.listPhotoStations.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([desk])
    mocks.listPhotoStationSuggestions.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      suggestions: [suggestion(desk)],
      station_count: 1,
    })
    await renderCornersStep(uploadedSession, 'capture=1', 1)

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('option', { name: /Desk station/ })).toBeTruthy()
    expect(screen.queryByText('Photo stations could not be loaded.')).toBeNull()
  })

  it('keeps the stations that did load when only their match with the photo fails', async () => {
    mocks.listPhotoStations.mockResolvedValue([desk, bench])
    mocks.listPhotoStationSuggestions.mockRejectedValue(new Error('offline'))

    await renderCornersStep(uploadedSession, 'capture=1', 3)

    expect(await screen.findByText('Photo stations could not be loaded.')).toBeTruthy()
    expect(screen.getByRole('option', { name: /Desk station/ })).toBeTruthy()
  })

  it('still returns to capture with the station the session holds', async () => {
    mocks.listPhotoStations.mockRejectedValue(new Error('offline'))
    mocks.listPhotoStationSuggestions.mockRejectedValue(new Error('offline'))
    mocks.getSession.mockResolvedValue({ ...tracedSession, station_id: 'station-1' })
    mocks.searchParams = new URLSearchParams('capture=1&skipToSave=1')
    render(<TracePage />)
    const saveAndNew = await screen.findByRole('button', { name: 'Save and New' })
    await waitFor(() => expect((saveAndNew as HTMLButtonElement).disabled).toBe(false))

    fireEvent.click(saveAndNew)

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace?station=station-1&loop=1'))
  })
})

describe('trace editor station accessibility', () => {
  beforeEach(() => {
    mocks.listPhotoStations.mockResolvedValue([desk, bench])
    mocks.listPhotoStationSuggestions.mockResolvedValue({
      suggestions: [suggestion(desk), suggestion(bench)],
      station_count: 2,
    })
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
  })

  it('names the station select and announces the station notice', async () => {
    await renderCornersStep({ ...uploadedSession, station_id: 'station-1' })

    expect(screen.getByRole('combobox', { name: 'Photo station' })).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Station reused.'))
  })

  it('changes the text of one status region, so a new notice is announced', async () => {
    mocks.redetectCorners.mockResolvedValue({ corners: mocks.movedCorners })
    await renderCornersStep({ ...uploadedSession, station_id: 'station-1' })
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Station reused.'))
    const region = screen.getByRole('status')

    fireEvent.click(screen.getByRole('button', { name: 'Redetect Corners' }))

    await waitFor(() => expect(region.textContent).toBe('Corners redetected.'))
    expect(screen.getByRole('status')).toBe(region)
  })

  it.each([
    ['light', 'text-green-700'],
    ['dark', 'text-green-400'],
  ])('colours the reuse notice for the %s theme', async (theme, colour) => {
    document.documentElement.setAttribute('data-theme', theme)

    await renderCornersStep({ ...uploadedSession, station_id: 'station-1' })

    const notice = await screen.findByText('Station reused.')
    expect(notice.className).toContain(colour)
  })
})

describe('trace editor station controls', () => {
  const benchCorners = [{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }]
  const benchReuse = {
    corners: benchCorners,
    paper_size: 'letter',
    suggestion: suggestion(bench, ['Detected paper corners differ from this station.']),
  }

  beforeEach(() => {
    mocks.listPhotoStations.mockResolvedValue([desk, bench])
    mocks.listPhotoStationSuggestions.mockResolvedValue({
      suggestions: [suggestion(desk), suggestion(bench)],
      station_count: 2,
    })
  })

  it('applies the picked station, shows what the server says about it and submits its corners', async () => {
    mocks.reusePhotoStationCorners.mockResolvedValue(benchReuse)
    const select = await renderCornersStep(uploadedSession)

    fireEvent.change(select, { target: { value: 'station-2' } })

    expect(await screen.findByText('Detected paper corners differ from this station.')).toBeTruthy()
    expect(mocks.reusePhotoStationCorners).toHaveBeenCalledWith('session-1', 'station-2')
    expect(select.value).toBe('station-2')

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(mocks.setCorners).toHaveBeenCalledWith('session-1', benchCorners, 'letter', null))
  })

  it('redetects the corners and lets go of the station', async () => {
    mocks.redetectCorners.mockResolvedValue({ corners: mocks.movedCorners })
    const select = await renderCornersStep({ ...uploadedSession, station_id: 'station-1' })
    await waitFor(() => expect(select.value).toBe('station-1'))

    fireEvent.click(screen.getByRole('button', { name: 'Redetect Corners' }))

    expect(await screen.findByText('Corners redetected.')).toBeTruthy()
    expect(select.value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(mocks.setCorners).toHaveBeenCalledWith('session-1', mocks.movedCorners, 'a4', null))
  })

  it('saves the confirmed setup as a station and takes it to the next capture', async () => {
    mocks.setCorners.mockResolvedValue({
      corrected_image_url: '/storage/default/processed/session-1.jpg',
      scale_factor: 1,
      warnings: [],
      station: station('station-3', 'Bench two'),
    })
    await renderCornersStep(uploadedSession)

    fireEvent.click(screen.getByLabelText('Save Station'))
    fireEvent.change(screen.getByLabelText('Station name'), { target: { value: 'Bench two' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    fireEvent.click(await screen.findByRole('button', { name: 'All' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save and New' }))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace?station=station-3&loop=1'))
    expect(mocks.setCorners).toHaveBeenCalledWith('session-1', stationCorners, 'a4', 'Bench two')
  })

  it('holds Redetect, the station select and Continue while a station is being applied', async () => {
    let finishReuse: (result: typeof benchReuse) => void = () => {}
    mocks.reusePhotoStationCorners.mockReturnValue(new Promise((resolve) => {
      finishReuse = resolve
    }))
    const select = await renderCornersStep(uploadedSession)
    const redetect = screen.getByRole('button', { name: 'Redetect Corners' }) as HTMLButtonElement
    const proceed = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement

    fireEvent.change(select, { target: { value: 'station-2' } })

    await screen.findByText('Reusing station...')
    expect([redetect.disabled, select.disabled, proceed.disabled]).toEqual([true, true, true])

    await act(async () => {
      finishReuse(benchReuse)
    })

    await waitFor(() => expect([redetect.disabled, select.disabled, proceed.disabled]).toEqual([false, false, false]))
  })
})
