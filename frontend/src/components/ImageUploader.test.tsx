// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ImageUploader } from './ImageUploader'

describe('ImageUploader actions', () => {
  let openPicker: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    openPicker = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('offers only the file upload when capture is not available', () => {
    render(<ImageUploader onUpload={() => {}} />)

    expect(screen.queryByRole('button', { name: 'Take photo' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Upload file' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Upload photo' }))
    expect(openPicker).toHaveBeenCalledTimes(1)
  })

  it('offers capture beside the file upload when capture is available', () => {
    const onCaptureRequest = vi.fn()
    render(<ImageUploader onUpload={() => {}} onCaptureRequest={onCaptureRequest} />)

    expect(screen.queryByRole('button', { name: 'Upload photo' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }))
    expect(onCaptureRequest).toHaveBeenCalledTimes(1)
    expect(openPicker).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))
    expect(openPicker).toHaveBeenCalledTimes(1)
  })

  it('does not open the picker or start capture while disabled', () => {
    const onCaptureRequest = vi.fn()
    render(<ImageUploader onUpload={() => {}} onCaptureRequest={onCaptureRequest} disabled />)

    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }))

    expect(onCaptureRequest).not.toHaveBeenCalled()
    expect(openPicker).not.toHaveBeenCalled()
  })
})
