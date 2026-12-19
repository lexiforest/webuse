export type PageRequest = { page: number; pageSize: number };
export type PageInfo = PageRequest & { totalItems: number; totalPages: number };

export function pageRequest(params: URLSearchParams, prefix = "", defaultSize = 10): PageRequest {
  const page = Number(params.get(`${prefix}page`) ?? 1);
  const pageSize = Number(params.get(`${prefix}page_size`) ?? defaultSize);
  if (!Number.isSafeInteger(page) || page < 1) throw new Error("Invalid page: expected a positive integer.");
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new Error("Invalid page size: expected an integer from 1 to 100.");
  return { page, pageSize };
}

export function pageInfo(request: PageRequest, totalItems: number): PageInfo {
  const totalPages = Math.max(1, Math.ceil(totalItems / request.pageSize));
  return { ...request, page: Math.min(request.page, totalPages), totalItems, totalPages };
}
