// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import BinPage from './page'
import { buildBinConfig } from '@/lib/binDefaults'
import { DISPLAY_SCALE } from '@/lib/constants'
import { polygonPathData } from '@/lib/svg'
import type { BinData, PlacedTool, Point, ToolSummary } from '@/types'

const mocks = vi.hoisted(() => ({
  getBin: vi.fn(),
  listTools: vi.fn(),
  updateBin: vi.fn(),
  generateBinStl: vi.fn(),
}))

const router = { push: vi.fn(), replace: vi.fn() }

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'bin-1' }),
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/api', () => ({
  generateBinStl: mocks.generateBinStl,
  getBinPartUrl: vi.fn(),
  getBinStepUrl: (id: string, insert = false) => `/api/files/bins/${id}/${insert ? "insert" : "bin"}.step`,
  getBin: mocks.getBin,
  getBinInsertUrl: (id: string) => `/api/files/bins/${id}/insert.stl`,
  getBinStlUrl: (id: string) => `/api/files/bins/${id}/bin.stl`,
  getBinThreemfUrl: (id: string) => `/api/files/bins/${id}/bin.3mf`,
  getBinZipUrl: (id: string) => `/api/files/bins/${id}/bin_parts.zip`,
  getImageUrl: (path: string) => path,
  getProject: vi.fn(),
  getTool: vi.fn(),
  listTools: mocks.listTools,
  updateBin: mocks.updateBin,
  updateTool: vi.fn(),
}))

// webgl is not available in jsdom
vi.mock('@/components/BinPreview3D', () => ({ BinPreview3D: () => null }))

// jsdom has no matchMedia; useTheme needs it during init
window.matchMedia = vi.fn().mockReturnValue({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}) as unknown as typeof window.matchMedia

const shift = (points: Point[], dx: number, dy: number) => points.map(p => ({ x: p.x + dx, y: p.y + dy }))

// library outlines are centred on their bounding box. this bar carries most of
// its vertices on the right end, like a toothed jaw, so the vertex mean sits
// 25 mm right of that centre
const libraryPoints: Point[] = [
  { x: -40, y: -10 },
  ...Array.from({ length: 9 }, (_, i) => ({ x: 40, y: -10 + i * 2.5 })),
  { x: -40, y: 10 },
]
const libraryHole: Point[] = [{ x: -33, y: -3 }, { x: -27, y: -3 }, { x: -27, y: 3 }, { x: -33, y: 3 }]

const libraryTool: ToolSummary = {
  id: 'tool-1',
  name: 'Wrench',
  created_at: null,
  point_count: libraryPoints.length,
  points: libraryPoints,
  interior_rings: [libraryHole],
  smoothed: false,
  smooth_level: 0.5,
  thumbnail_url: null,
  image_transform: null,
  image_context: null,
  category: null,
  drawer: null,
  tags: [],
  project_ids: [],
  review_status: null,
  needs_cleanup: false,
}

// the server has already synced this placement with the library tool
const placed: PlacedTool = {
  id: 'placement-1',
  tool_id: 'tool-1',
  name: 'Wrench',
  points: shift(libraryPoints, 63, 42),
  finger_holes: [],
  interior_rings: [shift(libraryHole, 63, 42)],
  rotation: 0,
}

const bin: BinData = {
  id: 'bin-1',
  name: 'Spanners',
  project_id: null,
  auto_size: false,
  bin_config: buildBinConfig({ grid_x: 3, grid_y: 2 }),
  placed_tools: [placed],
  text_labels: [],
  stl_path: null,
  created_at: null,
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe('bin page load', () => {
  beforeEach(() => {
    mocks.getBin.mockReset().mockResolvedValue(structuredClone(bin))
    mocks.listTools.mockReset().mockResolvedValue([structuredClone(libraryTool)])
    mocks.updateBin.mockReset().mockResolvedValue(undefined)
    mocks.generateBinStl.mockReset().mockResolvedValue({ stl_url: '/bins/bin-1/bin.stl', split_count: 1 })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('draws placed tool holes where the server returned them', async () => {
    const { container } = render(<BinPage />)

    await waitFor(() => expect(container.querySelector('path.cursor-move')).not.toBeNull())
    expect(container.querySelector('path.cursor-move')!.getAttribute('d'))
      .toBe(polygonPathData(placed.points, placed.interior_rings, DISPLAY_SCALE))
  })

  it('saves placed tools unchanged before the first generation', async () => {
    // setImmediate stays real: react's act() resolves on it
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    render(<BinPage />)

    // act holds renders and effects until it ends, so let the load land first,
    // then pass both generation triggers: the 100ms load timer and the 1s debounce
    await advance(0)
    await advance(1000)
    expect(mocks.generateBinStl).toHaveBeenCalled()
    expect(mocks.updateBin).toHaveBeenCalled()
    expect(mocks.updateBin.mock.calls[0][1].placed_tools).toEqual([placed])
  })

  it('labels the export menu of an unsplit bin with an insert', async () => {
    mocks.generateBinStl.mockResolvedValue({
      stl_url: '/bins/bin-1/bin.stl',
      stl_urls: [],
      split_count: 1,
      zip_url: '/bins/bin-1/bin_parts.zip',
      insert_stl_url: '/bins/bin-1/bin_insert.stl',
      step_available: true,
      insert_step_available: true,
    })
    // setImmediate stays real: react's act() resolves on it
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    render(<BinPage />)

    // act holds renders and effects until it ends, so let the load land first,
    // then pass both generation triggers: the 100ms load timer and the 1s debounce
    await advance(0)
    await advance(1000)
    fireEvent.click(screen.getByRole('button', { name: 'Export' }))
    const menu = screen.getByRole('button', { name: 'Insert STL' }).parentElement!
    expect(within(menu).getAllByRole('button').map(item => item.textContent))
      .toEqual(['STL', 'ZIP (bin + insert)', 'STEP', 'Insert STL', 'Insert STEP'])
  })
})
