// A city link has a narrower meaning than a search for the same words.
// Keep that distinction on record, pagination and redirect URLs.
export function directoryQuery(query: { q?: unknown; city?: unknown; page?: unknown }) {
  const q = typeof query.q === "string" ? query.q.trim() : "";
  const city = !q && typeof query.city === "string" ? query.city.trim() : "";
  const page =
    typeof query.page === "string" && /^[1-9]\d{0,5}$/.test(query.page) ? Number(query.page) : 1;
  return { q, city, page };
}

export type DirectoryQuery = Partial<ReturnType<typeof directoryQuery>>;

export function directorySuffix({ q, city, page = 1 }: DirectoryQuery): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  else if (city) params.set("city", city);
  if (page > 1) params.set("page", String(page));
  return params.size ? "?" + params : "";
}
