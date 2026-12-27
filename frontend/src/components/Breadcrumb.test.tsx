// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Breadcrumb } from './Breadcrumb'

function renderName(label: string, onEdit = vi.fn()) {
  const view = render(<Breadcrumb segments={[{ label, editable: true, onEdit }]} />)
  return {
    onEdit,
    rerender: (next: string) => view.rerender(<Breadcrumb segments={[{ label: next, editable: true, onEdit }]} />),
  }
}

describe('Breadcrumb rename', () => {
  afterEach(cleanup)

  it('starts from the current name after the name changes', () => {
    const { rerender } = renderName('Spanner')
    rerender('Socket set')

    fireEvent.click(screen.getByTitle('Click to rename'))

    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Socket set')
  })

  it('renames on Enter', () => {
    const { onEdit } = renderName('Spanner')

    fireEvent.click(screen.getByTitle('Click to rename'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Torque wrench ' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })

    expect(onEdit).toHaveBeenCalledWith('Torque wrench')
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('discards the typed name on Escape and starts from the name next time', () => {
    const { onEdit } = renderName('Spanner')

    fireEvent.click(screen.getByTitle('Click to rename'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Torque wrench' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    fireEvent.click(screen.getByTitle('Click to rename'))

    expect(onEdit).not.toHaveBeenCalled()
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Spanner')
  })
})
