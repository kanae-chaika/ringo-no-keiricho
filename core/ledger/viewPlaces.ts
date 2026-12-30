type Book = { folder: string; fileName: string }
export type ViewPlace = Book & { kind: 'split' | 'window' }

export function takenPlaceOf(places: readonly ViewPlace[], book: Book): ViewPlace['kind'] | null {
  const matches = places.filter(place => place.folder === book.folder && place.fileName === book.fileName)
  if (matches.some(place => place.kind === 'window')) return 'window'
  return matches.length ? 'split' : null
}
