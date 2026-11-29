// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ToolPage from './page'

const mocks = vi.hoisted(() => ({
  getTool: vi.fn(),
  updateTool: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'tool-1' }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/api', () => ({
  autoRotateTool: vi.fn(),
  getImageUrl: (path: string) => path,
  getTool: mocks.getTool,
  getToolSvgUrl: (id: string) => `/api/tools/${id}/svg`,
  listProjects: () => Promise.resolve([]),
  updateTool: mocks.updateTool,
}))

// jsdom has no matchMedia; useTheme needs it during init
window.matchMedia = vi.fn().mockReturnValue({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}) as unknown as typeof window.matchMedia

const tool = {
  id: 'tool-1',
  name: 'Spanner',
  points: [{ x: -40, y: -15 }, { x: 40, y: -15 }, { x: 40, y: 15 }, { x: -40, y: 15 }],
  finger_holes: [],
  interior_rings: [],
  smoothed: false,
  smooth_level: 0.5,
  source_session_id: 'session-1',
  image_context: {
    image_url: '/storage/photo.jpg',
    image_width: 1000,
    image_height: 600,
    origin_x_mm: 0,
    origin_y_mm: 0,
    scale_factor: 0.1,
    transform: [0.1, 0, 0, 0.1, -50, -30],
  },
  category: null,
  drawer: null,
  tags: [],
  project_ids: [],
  review_status: null,
  needs_cleanup: false,
  created_at: null,
}

function resizeOutline(width: string) {
  const field = screen.getByTitle(/^Outline width /) as HTMLInputElement
  field.focus()
  fireEvent.change(field, { target: { value: width } })
  fireEvent.keyDown(field, { key: 'Enter' })
}

describe('tool page source photo', () => {
  beforeEach(() => {
    mocks.getTool.mockReset().mockResolvedValue(tool)
    mocks.updateTool.mockReset().mockResolvedValue(tool)
  })

  afterEach(cleanup)

  it('shows the photo the tool was traced from', async () => {
    render(<ToolPage />)

    expect(await screen.findByTitle('Hide source photo')).toBeTruthy()
  })

  it('keeps the photo hidden when a resize moves it with the outline', async () => {
    render(<ToolPage />)
    fireEvent.click(await screen.findByTitle('Hide source photo'))

    resizeOutline('60')

    expect(screen.getByTitle('Show source photo')).toBeTruthy()
  })
})
