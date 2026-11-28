// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import TracePage from './page'

const mocks = vi.hoisted(() => ({
  getAvailableKeys: vi.fn(),
  getSession: vi.fn(),
  listPhotoStations: vi.fn(),
  listPhotoStationSuggestions: vi.fn(),
  push: vi.fn(),
  saveToolsFromSession: vi.fn(),
  searchParams: new URLSearchParams(),
  updatePolygons: vi.fn(),
}))

// the real router is one object for the life of the app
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
  redetectCorners: vi.fn(),
  reusePhotoStationCorners: vi.fn(),
  saveToolsFromSession: mocks.saveToolsFromSession,
  setCorners: vi.fn(),
  traceFromMask: vi.fn(),
  traceTools: vi.fn(),
  updatePolygons: mocks.updatePolygons,
  updateSession: vi.fn(),
}))

// the editors draw on the photo; these tests only read the controls around them
vi.mock('@/components/PaperCornerEditor', () => ({ PaperCornerEditor: () => null }))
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

async function renderCornersStep(session: typeof uploadedSession, query = 'capture=1') {
  mocks.searchParams = new URLSearchParams(query)
  mocks.getSession.mockResolvedValue(session)
  render(<TracePage />)
  await screen.findByRole('heading', { name: 'Adjust Corners' })
  const select = await screen.findByRole('combobox')
  await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(3))
  return select as HTMLSelectElement
}

beforeEach(() => {
  mocks.searchParams = new URLSearchParams()
  mocks.getAvailableKeys.mockReset().mockResolvedValue(keys(true))
  mocks.getSession.mockReset().mockResolvedValue(tracedSession)
  mocks.listPhotoStations.mockReset().mockResolvedValue([])
  mocks.listPhotoStationSuggestions.mockReset().mockResolvedValue({ suggestions: [], station_count: 0 })
  mocks.push.mockReset()
  mocks.saveToolsFromSession.mockReset().mockResolvedValue({})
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
