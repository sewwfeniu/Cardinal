/** 666666666 → «666 666 666» */
export function formatPublicId(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === '') return ''
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}
