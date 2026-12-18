// mirrors the zip _generate_uncached (backend/app/api/routes.py) writes: the
// split parts, or the whole bin, plus the insert when one was generated
export function binExportLabels({ splitCount, hasInsert }: {
  splitCount: number
  hasInsert: boolean
}): { stl: string; zip: string } {
  const split = splitCount > 1
  const contents = split ? `${splitCount} parts` : 'bin'
  return {
    stl: split ? 'Full STL' : 'STL',
    zip: `ZIP (${contents}${hasInsert ? ' + insert' : ''})`,
  }
}
