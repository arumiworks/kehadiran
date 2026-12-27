export function rowNumberForIndex(index: number, page = 1, pageSize = 25): number {
  const safePage = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  const safePageSize = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 25;
  const safeIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return (safePage - 1) * safePageSize + safeIndex + 1;
}
