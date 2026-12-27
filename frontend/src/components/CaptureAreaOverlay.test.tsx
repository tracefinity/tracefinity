// @vitest-environment jsdom
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CaptureAreaOverlay } from './CaptureAreaOverlay'
import type { CaptureCrop } from '@/types'

// an 800 x 600 frame, so 80 px across or 60 px down is a tenth of it
const FRAME = { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}) }
const MIDDLE: CaptureCrop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }

function Frame({ editing, onChange }: { editing: boolean; onChange: (area: CaptureCrop) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} data-testid="frame">
      <CaptureAreaOverlay area={MIDDLE} editing={editing} containerRef={ref} onChange={onChange} />
    </div>
  )
}

function renderOverlay(editing = true) {
  const onChange = vi.fn()
  const view = render(<Frame editing={editing} onChange={onChange} />)
  screen.getByTestId('frame').getBoundingClientRect = () => FRAME as DOMRect
  const box = view.container.querySelector('.border-accent') as HTMLElement
  return { box, onChange }
}

function pointer(type: string, [clientX, clientY]: [number, number]) {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY })
}

function drag(target: Element, from: [number, number], to: [number, number]) {
  fireEvent(target, pointer('pointerdown', from))
  fireEvent(window, pointer('pointermove', to))
  fireEvent(window, pointer('pointerup', to))
}

function lastArea(onChange: ReturnType<typeof vi.fn>): CaptureCrop {
  return onChange.mock.calls[onChange.mock.calls.length - 1][0]
}

function expectArea(area: CaptureCrop, want: CaptureCrop) {
  expect(area.x).toBeCloseTo(want.x, 6)
  expect(area.y).toBeCloseTo(want.y, 6)
  expect(area.width).toBeCloseTo(want.width, 6)
  expect(area.height).toBeCloseTo(want.height, 6)
}

describe('CaptureAreaOverlay', () => {
  afterEach(cleanup)

  it('moves the area by the distance it is dragged', () => {
    const { box, onChange } = renderOverlay()

    drag(box, [400, 300], [480, 360])

    expectArea(lastArea(onChange), { x: 0.35, y: 0.35, width: 0.5, height: 0.5 })
  })

  it('stops at the edge of the frame when dragged past it', () => {
    const { box, onChange } = renderOverlay()

    drag(box, [400, 300], [800, 600])

    expectArea(lastArea(onChange), { x: 0.5, y: 0.5, width: 0.5, height: 0.5 })
  })

  it('resizes from the bottom-right handle and keeps the top-left corner', () => {
    const { onChange } = renderOverlay()

    drag(screen.getByRole('button', { name: 'Resize capture area se' }), [600, 450], [680, 510])

    expectArea(lastArea(onChange), { x: 0.25, y: 0.25, width: 0.6, height: 0.6 })
  })

  it('resizes from the top-left handle and keeps the bottom-right corner', () => {
    const { onChange } = renderOverlay()

    drag(screen.getByRole('button', { name: 'Resize capture area nw' }), [200, 150], [160, 120])

    expectArea(lastArea(onChange), { x: 0.2, y: 0.2, width: 0.55, height: 0.55 })
  })

  it('does not shrink below the smallest area', () => {
    const { onChange } = renderOverlay()

    drag(screen.getByRole('button', { name: 'Resize capture area se' }), [600, 450], [200, 150])

    expectArea(lastArea(onChange), { x: 0.25, y: 0.25, width: 0.08, height: 0.08 })
  })

  it('cannot be dragged or resized while it is only shown', () => {
    const { box, onChange } = renderOverlay(false)

    drag(box, [400, 300], [480, 360])

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Resize capture area/ })).toBeNull()
  })
})
