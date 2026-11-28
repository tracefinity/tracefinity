// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import TracePage from './page'

const mocks = vi.hoisted(() => ({
  getAvailableKeys: vi.fn(),
  getSession: vi.fn(),
  listPhotoStations: vi.fn(),
  listPhotoStationSuggestions: vi.fn(),
  searchParams: new URLSearchParams(),
}))

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'session-1' }),
  useRouter: () => ({ push: vi.fn() }),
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
  saveToolsFromSession: vi.fn(),
  setCorners: vi.fn(),
  traceFromMask: vi.fn(),
  traceTools: vi.fn(),
  updatePolygons: vi.fn(),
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

const tracedSession = {
  id: 'session-1',
  original_image_path: null,
  corrected_image_path: 'default/processed/session-1.jpg',
  mask_image_path: null,
  corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
  paper_size: 'a4',
  photo_warnings: null,
  polygons: [{
    id: 'polygon-1',
    label: 'hacksaw',
    points: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }],
    finger_holes: [],
    interior_rings: [],
  }],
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
  render(<TracePage />)
  await screen.findByRole('heading', { name: 'Select Tools' })
}

describe('trace editor capture controls', () => {
  beforeEach(() => {
    mocks.getSession.mockReset().mockResolvedValue(tracedSession)
    mocks.getAvailableKeys.mockReset()
    mocks.listPhotoStations.mockReset().mockResolvedValue([])
    mocks.listPhotoStationSuggestions.mockReset().mockResolvedValue({ suggestions: [], station_count: 0 })
  })

  afterEach(cleanup)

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
