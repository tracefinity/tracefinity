import { describe, expect, it } from 'vitest'
import { binExportLabels } from './binExports'

describe('bin export labels', () => {
  it('offers an unsplit bin as STL', () => {
    expect(binExportLabels({ splitCount: 1, hasInsert: false }).stl).toBe('STL')
  })

  it('names the bin and its insert in the zip of an unsplit bin', () => {
    expect(binExportLabels({ splitCount: 1, hasInsert: true })).toEqual({ stl: 'STL', zip: 'ZIP (bin + insert)' })
  })

  it.each([
    { splitCount: 2, hasInsert: false, zip: 'ZIP (2 parts)' },
    { splitCount: 4, hasInsert: false, zip: 'ZIP (4 parts)' },
    { splitCount: 2, hasInsert: true, zip: 'ZIP (2 parts + insert)' },
    { splitCount: 4, hasInsert: true, zip: 'ZIP (4 parts + insert)' },
  ])('offers a bin split in $splitCount as Full STL and $zip', ({ splitCount, hasInsert, zip }) => {
    expect(binExportLabels({ splitCount, hasInsert })).toEqual({ stl: 'Full STL', zip })
  })
})
