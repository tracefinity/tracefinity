/** @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CapturePage from './page'

const mocks = vi.hoisted(() => ({
  deleteSession: vi.fn(),
  getAvailableKeys: vi.fn(),
  getPreferredTracerId: vi.fn(),
  getSession: vi.fn(),
  getUserMedia: vi.fn(),
  listPhotoStations: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  setCorners: vi.fn(),
  traceTools: vi.fn(),
  uploadImage: vi.fn(),
}))

// useRouter hands a component the same object for as long as it stays mounted
const router = { push: mocks.push, replace: mocks.replace }

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => mocks.searchParams,
}))

vi.mock('@/lib/api', () => ({
  deleteSession: mocks.deleteSession,
  getAvailableKeys: mocks.getAvailableKeys,
  getSession: mocks.getSession,
  listPhotoStations: mocks.listPhotoStations,
  setCorners: mocks.setCorners,
  traceTools: mocks.traceTools,
  uploadImage: mocks.uploadImage,
}))

vi.mock('@/lib/tracerPreference', () => ({
  getPreferredTracerId: mocks.getPreferredTracerId,
}))

const stationsOn = {
  google: true,
  photo_stations: true,
  tracers: [{ id: 'gemini', label: 'Gemini API', needs_key: false }],
}

const deskStation = { id: 'station-1', name: 'Desk station', capture_crop: null }
const benchStation = { id: 'station-2', name: 'Bench station', capture_crop: null }

const stationCorners = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }]

// what /api/upload answers for a capture with the desk station
function stationUpload(warnings: string[] = []) {
  return {
    session_id: 'session-1',
    image_url: '/storage/default/uploads/session-1.jpg',
    detected_corners: stationCorners,
    image_width: 100,
    image_height: 100,
    corner_source: 'station',
    station_id: 'station-1',
    station_suggestion: {
      station: deskStation,
      match_status: 'exact',
      width_delta_percent: 0,
      height_delta_percent: 0,
      max_corner_drift_px: warnings.length ? 11.31 : 0,
      max_corner_drift_percent: warnings.length ? 8 : 0,
      max_side_change_percent: 0,
      warnings,
    },
  }
}

function fakeMediaStream() {
  const stop = vi.fn()
  const stream = {
    getTracks: () => [{ stop }],
  } as unknown as MediaStream
  return { stop, stream }
}

function mockReadyVideo() {
  const video = document.querySelector('video')
  if (!video) throw new Error('camera preview was not rendered')
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 })
  Object.defineProperty(video, 'videoHeight', { configurable: true, value: 480 })
}

function mockCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    drawImage: vi.fn(),
  }) as unknown as CanvasRenderingContext2D)
}

function encodeFramesAtOnce() {
  mockCanvas()
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    callback(new Blob(['image'], { type: 'image/jpeg' }))
  })
}

async function readyButton(name: RegExp) {
  const button = await screen.findByRole('button', { name })
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
  mockReadyVideo()
  return button
}

beforeEach(() => {
  mocks.searchParams = new URLSearchParams()
  mocks.deleteSession.mockReset().mockResolvedValue(undefined)
  mocks.getAvailableKeys.mockReset().mockResolvedValue(stationsOn)
  mocks.getPreferredTracerId.mockReset().mockReturnValue(null)
  mocks.getSession.mockReset()
  mocks.getUserMedia.mockReset().mockImplementation(async () => fakeMediaStream().stream)
  mocks.listPhotoStations.mockReset().mockResolvedValue([])
  mocks.push.mockReset()
  mocks.replace.mockReset()
  mocks.setCorners.mockReset()
  mocks.traceTools.mockReset()
  mocks.uploadImage.mockReset()

  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: mocks.getUserMedia },
  })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('capture workflow races', () => {
  it('stops a camera stream that resolves after unmount', async () => {
    let resolveStream: (stream: MediaStream) => void = () => {}
    mocks.getUserMedia.mockReturnValue(new Promise<MediaStream>((resolve) => {
      resolveStream = resolve
    }))
    const { stop, stream } = fakeMediaStream()

    const view = render(<CapturePage />)
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1))
    view.unmount()

    await act(async () => {
      resolveStream(stream)
      await Promise.resolve()
    })

    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('stops a camera stream that arrives after the camera was handed over', async () => {
    const live = fakeMediaStream()
    const late = fakeMediaStream()
    let deliverLate: (stream: MediaStream) => void = () => {}
    mocks.getUserMedia
      .mockResolvedValueOnce(live.stream)
      .mockReturnValueOnce(new Promise<MediaStream>((resolve) => {
        deliverLate = resolve
      }))
    mocks.uploadImage.mockResolvedValue({
      session_id: 'session-1',
      corner_source: 'detected',
      station_id: null,
      station_suggestion: null,
    })
    encodeFramesAtOnce()

    render(<CapturePage />)
    const capture = await readyButton(/^Capture$/)
    fireEvent.click(screen.getByRole('button', { name: 'Restart camera' }))
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(2))

    // the capture goes to the editor while the restart is still waiting for its stream
    fireEvent.click(capture)
    await waitFor(() => expect(mocks.push).toHaveBeenCalledTimes(1))
    await act(async () => {
      deliverLate(late.stream)
      await Promise.resolve()
    })

    expect(late.stop).toHaveBeenCalledTimes(1)
    expect(document.querySelector('video')).toBeNull()
  })

  it('encodes and uploads only one frame for a double click', async () => {
    mocks.uploadImage.mockResolvedValue({
      session_id: 'session-1',
      corner_source: 'detected',
      station_id: null,
    })
    mockCanvas()
    let finishEncoding: BlobCallback = () => {}
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      finishEncoding = callback
    })

    render(<CapturePage />)
    const capture = await readyButton(/^Capture$/)

    fireEvent.click(capture)
    fireEvent.click(capture)

    expect(toBlob).toHaveBeenCalledTimes(1)
    expect(mocks.uploadImage).not.toHaveBeenCalled()

    await act(async () => {
      finishEncoding(new Blob(['image'], { type: 'image/jpeg' }))
      await Promise.resolve()
    })

    await waitFor(() => expect(mocks.uploadImage).toHaveBeenCalledTimes(1))
  })

  it('keeps the live camera available when Skip to Save fails', async () => {
    mocks.searchParams = new URLSearchParams('station=station-1&loop=1')
    mocks.getPreferredTracerId.mockReturnValue('gemini')
    mocks.listPhotoStations.mockResolvedValue([deskStation])
    mocks.uploadImage.mockResolvedValue(stationUpload())
    mocks.getSession.mockRejectedValue(new Error('quick processing failed'))
    const { stop, stream } = fakeMediaStream()
    mocks.getUserMedia.mockResolvedValue(stream)
    encodeFramesAtOnce()

    render(<CapturePage />)
    const skip = await readyButton(/^Skip to Save$/)

    fireEvent.click(skip)

    await screen.findByText('quick processing failed')
    expect(stop).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: /^Capture$/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('capture page availability', () => {
  it('returns to the dashboard without opening the camera when photo stations are off', async () => {
    mocks.getAvailableKeys.mockResolvedValue({ ...stationsOn, photo_stations: false })

    render(<CapturePage />)

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith('/'))
    expect(mocks.getUserMedia).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /^Capture$/ })).toBeNull()
  })

  it('waits to learn that photo stations are on before opening the camera', async () => {
    let answer: (keys: typeof stationsOn) => void = () => {}
    mocks.getAvailableKeys.mockReturnValue(new Promise((resolve) => {
      answer = resolve
    }))

    render(<CapturePage />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(mocks.getUserMedia).not.toHaveBeenCalled()

    await act(async () => {
      answer(stationsOn)
    })

    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1))
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  it('offers a retry when the server settings cannot be read', async () => {
    mocks.getAvailableKeys.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(stationsOn)

    render(<CapturePage />)
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(mocks.getUserMedia).not.toHaveBeenCalled()

    fireEvent.click(retry)

    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1))
  })

  it('says the camera distance is not checked and links the photo guide', async () => {
    render(<CapturePage />)

    const guide = await screen.findByRole('link', { name: /photo guide/i })
    expect(guide.getAttribute('href')).toMatch(/usage\/uploading-photos\.md$/)
    expect(screen.getByText(/60 cm or more above the sheet/)).toBeTruthy()
  })

  it('names the station select', async () => {
    render(<CapturePage />)

    expect(await screen.findByRole('combobox', { name: 'Photo station' })).toBeTruthy()
  })

  it('keeps the camera running when another station is picked', async () => {
    mocks.listPhotoStations.mockResolvedValue([deskStation, benchStation])

    render(<CapturePage />)
    const select = await screen.findByRole('combobox')
    await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(3))
    await waitFor(() => expect(mocks.getUserMedia).toHaveBeenCalledTimes(1))

    fireEvent.change(select, { target: { value: 'station-2' } })
    await act(async () => {
      await Promise.resolve()
    })

    expect(mocks.getUserMedia).toHaveBeenCalledTimes(1)
  })
})

describe('capture page station list', () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams('station=station-1&loop=1')
    mocks.getPreferredTracerId.mockReturnValue('gemini')
    mocks.uploadImage.mockResolvedValue({ session_id: 'session-1', corner_source: 'detected', station_id: null })
    encodeFramesAtOnce()
  })

  it('says when the station list cannot be loaded and keeps the station from the address', async () => {
    mocks.listPhotoStations.mockRejectedValue(new Error('network down'))

    render(<CapturePage />)
    const capture = await readyButton(/^Capture$/)

    await screen.findByText(/Photo stations could not be loaded\./)
    expect(screen.getByRole('button', { name: /^Skip to Save$/ })).toBeTruthy()

    fireEvent.click(capture)

    await waitFor(() => expect(mocks.uploadImage).toHaveBeenCalledTimes(1))
    expect(mocks.uploadImage.mock.calls[0][1]).toBe('station-1')
  })

  it('loads the station list again on retry', async () => {
    mocks.listPhotoStations.mockRejectedValueOnce(new Error('network down')).mockResolvedValue([deskStation])

    render(<CapturePage />)
    await screen.findByText(/Photo stations could not be loaded\./)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await screen.findByRole('option', { name: 'Desk station' })
    expect(screen.queryByText(/Photo stations could not be loaded\./)).toBeNull()
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('station-1')
  })

  it('stops using a station from the address that no longer exists and says so', async () => {
    mocks.searchParams = new URLSearchParams('station=gone&loop=1')
    mocks.listPhotoStations.mockResolvedValue([deskStation])

    render(<CapturePage />)
    const capture = await readyButton(/^Capture$/)

    await screen.findByText('The photo station in this link no longer exists.')
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('')
    expect(screen.queryByRole('button', { name: /^Skip to Save$/ })).toBeNull()

    fireEvent.click(capture)

    await waitFor(() => expect(mocks.uploadImage).toHaveBeenCalledTimes(1))
    expect(mocks.uploadImage.mock.calls[0][1]).toBeNull()
  })
})

describe('capture area', () => {
  const croppedStation = {
    id: 'station-1',
    name: 'Desk station',
    capture_crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
  }

  beforeEach(() => {
    mocks.uploadImage.mockResolvedValue({ session_id: 'session-1', corner_source: 'detected', station_id: null })
    mocks.listPhotoStations.mockResolvedValue([croppedStation, benchStation])
    encodeFramesAtOnce()
  })

  async function captureOnce() {
    fireEvent.click(await readyButton(/^Capture$/))
    await waitFor(() => expect(mocks.uploadImage).toHaveBeenCalledTimes(1))
    const [, stationId, area] = mocks.uploadImage.mock.calls[0]
    return { stationId, area }
  }

  it('shows the selected station area and leaves applying it to the server', async () => {
    mocks.searchParams = new URLSearchParams('station=station-1')

    render(<CapturePage />)
    await screen.findByText('50% x 50%')

    expect(await captureOnce()).toEqual({ stationId: 'station-1', area: null })
  })

  it('does not let the area be changed while a station is selected', async () => {
    mocks.searchParams = new URLSearchParams('station=station-1')

    render(<CapturePage />)
    await readyButton(/^Capture$/)
    await screen.findByText('50% x 50%')

    expect((screen.getByRole('button', { name: /Edit area/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Full frame' })).toBeNull()
  })

  it('sends the area drawn when no station is selected', async () => {
    render(<CapturePage />)
    await readyButton(/^Capture$/)

    fireEvent.click(screen.getByRole('button', { name: /Set area/ }))

    expect(await captureOnce()).toEqual({
      stationId: null,
      area: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
    })
  })

  it('does not send an area drawn earlier once a station is picked', async () => {
    render(<CapturePage />)
    await readyButton(/^Capture$/)
    fireEvent.click(screen.getByRole('button', { name: /Set area/ }))
    await screen.findByText('90% x 90%')
    await screen.findByRole('option', { name: 'Bench station' })

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'station-2' } })

    expect(await captureOnce()).toEqual({ stationId: 'station-2', area: null })
  })

  it('sends a newly picked station without the previous station area', async () => {
    mocks.searchParams = new URLSearchParams('station=station-1')
    render(<CapturePage />)
    await screen.findByText('50% x 50%')

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'station-2' } })

    expect(await captureOnce()).toEqual({ stationId: 'station-2', area: null })
  })
})

describe('Skip to Save', () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams('station=station-1&loop=1')
    mocks.getPreferredTracerId.mockReturnValue('gemini')
    mocks.listPhotoStations.mockResolvedValue([deskStation])
    mocks.getSession.mockResolvedValue({
      id: 'session-1',
      corrected_image_path: null,
      corners: stationCorners,
      paper_size: 'a4',
      polygons: null,
    })
    mocks.setCorners.mockResolvedValue({ corrected_image_url: '/storage/x.jpg', scale_factor: 1, warnings: [], station: null })
    mocks.traceTools.mockResolvedValue({ polygons: [{ id: 'polygon-1' }], mask_url: null })
    encodeFramesAtOnce()
  })

  it('is not offered when the remembered tracer needs a key typed into the editor', async () => {
    // gemini is listed after a local tracer and the server has no key for it:
    // "google" is still true, because the first tracer needs none
    mocks.getAvailableKeys.mockResolvedValue({
      ...stationsOn,
      tracers: [
        { id: 'isnet', label: 'IS-Net', needs_key: false },
        { id: 'gemini', label: 'Gemini API', needs_key: true },
      ],
    })

    render(<CapturePage />)
    await readyButton(/^Capture$/)
    await screen.findByRole('option', { name: 'Desk station' })

    expect(screen.queryByRole('button', { name: /^Skip to Save$/ })).toBeNull()
  })

  it('corrects, traces and opens Save when the station fits the frame', async () => {
    mocks.uploadImage.mockResolvedValue(stationUpload())

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace/session-1?capture=1&loop=1&skipToSave=1'))
    expect(mocks.setCorners).toHaveBeenCalledWith('session-1', stationCorners, 'a4')
    expect(mocks.traceTools).toHaveBeenCalledTimes(1)
  })

  it('opens Corners instead when the server warns that the station does not fit', async () => {
    mocks.uploadImage.mockResolvedValue(stationUpload(['Detected paper corners differ from this station.']))

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace/session-1?capture=1&loop=1'))
    expect(mocks.setCorners).not.toHaveBeenCalled()
    expect(mocks.traceTools).not.toHaveBeenCalled()
  })

  it('opens Corners instead when the upload carries no check of the station', async () => {
    mocks.uploadImage.mockResolvedValue({ ...stationUpload(), station_suggestion: null })

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace/session-1?capture=1&loop=1'))
    expect(mocks.setCorners).not.toHaveBeenCalled()
  })

  it('stays on the capture page and says so when the trace finds no tools', async () => {
    mocks.uploadImage.mockResolvedValue(stationUpload())
    mocks.traceTools.mockResolvedValue({ polygons: [], mask_url: null })
    const { stop, stream } = fakeMediaStream()
    mocks.getUserMedia.mockResolvedValue(stream)

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await screen.findByText('No tools were found in that photo. Check the sheet and capture again.')
    expect(mocks.push).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: /^Skip to Save$/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('does not open Save once the page has been left', async () => {
    mocks.uploadImage.mockResolvedValue(stationUpload())
    let finishTrace = () => {}
    mocks.traceTools.mockReturnValue(new Promise((resolve) => {
      finishTrace = () => resolve({ polygons: [{ id: 'polygon-1' }], mask_url: null })
    }))

    const view = render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))
    await waitFor(() => expect(mocks.traceTools).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => {
      finishTrace()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('stops working on the capture once the page has been left', async () => {
    mocks.uploadImage.mockResolvedValue(stationUpload())
    let answerSession = () => {}
    mocks.getSession.mockReturnValue(new Promise((resolve) => {
      answerSession = () => resolve({ id: 'session-1', corners: stationCorners, paper_size: 'a4', polygons: null })
    }))

    const view = render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))
    await waitFor(() => expect(mocks.getSession).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => {
      answerSession()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.setCorners).not.toHaveBeenCalled()
    expect(mocks.traceTools).not.toHaveBeenCalled()
  })

  it('does not open the editor for a capture that finishes uploading after the page has been left', async () => {
    let finishUpload = () => {}
    mocks.uploadImage.mockReturnValue(new Promise((resolve) => {
      finishUpload = () => resolve(stationUpload())
    }))

    const view = render(<CapturePage />)
    fireEvent.click(await readyButton(/^Capture$/))
    await waitFor(() => expect(mocks.uploadImage).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => {
      finishUpload()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.push).not.toHaveBeenCalled()
  })
})

describe('a capture nobody can get back to', () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams('station=station-1&loop=1')
    mocks.getPreferredTracerId.mockReturnValue('gemini')
    mocks.listPhotoStations.mockResolvedValue([deskStation])
    mocks.uploadImage.mockResolvedValue(stationUpload())
    mocks.getSession.mockResolvedValue({ id: 'session-1', corners: stationCorners, paper_size: 'a4', polygons: null })
    mocks.setCorners.mockResolvedValue({ corrected_image_url: '/storage/x.jpg', scale_factor: 1, warnings: [], station: null })
    mocks.traceTools.mockResolvedValue({ polygons: [{ id: 'polygon-1' }], mask_url: null })
    encodeFramesAtOnce()
  })

  it('is deleted when Skip to Save fails', async () => {
    mocks.setCorners.mockRejectedValue(new Error('correction failed'))

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await screen.findByText('correction failed')
    expect(mocks.deleteSession).toHaveBeenCalledWith('session-1')
  })

  it('is deleted when the trace finds no tools', async () => {
    mocks.traceTools.mockResolvedValue({ polygons: [], mask_url: null })

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await screen.findByText(/No tools were found/)
    expect(mocks.deleteSession).toHaveBeenCalledWith('session-1')
  })

  it('is deleted when the page is left during Skip to Save', async () => {
    let finishTrace = () => {}
    mocks.traceTools.mockReturnValue(new Promise((resolve) => {
      finishTrace = () => resolve({ polygons: [{ id: 'polygon-1' }], mask_url: null })
    }))

    const view = render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))
    await waitFor(() => expect(mocks.traceTools).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => {
      finishTrace()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.deleteSession).toHaveBeenCalledWith('session-1')
  })

  it('is deleted when its upload finishes after the page is left', async () => {
    let finishUpload = () => {}
    mocks.uploadImage.mockReturnValue(new Promise((resolve) => {
      finishUpload = () => resolve(stationUpload())
    }))

    const view = render(<CapturePage />)
    fireEvent.click(await readyButton(/^Capture$/))
    await waitFor(() => expect(mocks.uploadImage).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => {
      finishUpload()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mocks.deleteSession).toHaveBeenCalledWith('session-1')
  })

  it('still shows the failure when the capture cannot be deleted either', async () => {
    mocks.setCorners.mockRejectedValue(new Error('correction failed'))
    mocks.deleteSession.mockRejectedValue(new Error('offline'))

    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    expect(await screen.findByText('correction failed')).toBeTruthy()
  })

  it('is kept when it is handed to the editor', async () => {
    render(<CapturePage />)
    fireEvent.click(await readyButton(/^Skip to Save$/))

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/trace/session-1?capture=1&loop=1&skipToSave=1'))
    expect(mocks.deleteSession).not.toHaveBeenCalled()
  })
})
