// mirrors the zip _generate_uncached (backend/app/api/routes.py) writes when a
// bin is split or has an insert: the parts, or else the whole bin, plus the insert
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
