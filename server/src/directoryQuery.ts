// Only the fields below can travel in search links and record breadcrumbs.
export const filterOptions = {
  age: { infant: "Infant", toddler: "Toddler", "pre-k": "Pre-K", school: "School age" },
  type: {
    center: "Licensed center",
    licensed: "Licensed home",
    registered: "Registered home",
    listed: "Listed family home",
  },
  hours: {
    early: "Opens by 7 am",
    evening: "Closes at 6 pm or later",
    weekend: "Saturday or Sunday",
    overnight: "Overnight",
    custom: "Custom times",
  },
  grade: { A: "A", B: "B", C: "C", D: "D", F: "F", none: "No score" },
};
export const radii = [2, 5, 10, 25, 50] as const;
export const defaultRadius = 5;
export const defaultTimes = { dropoff: "07:30", pickup: "17:30" };

type SearchField = "q" | "city" | "page" | "near" | "origin" | "radius"
  | keyof typeof filterOptions | keyof typeof defaultTimes;

function select(value: unknown, options: Record<string, string>) {
  return typeof value === "string" && Object.hasOwn(options, value) ? value : "";
}

export type Point = [longitude: number, latitude: number];

// Device and address searches use a coarse point. Never echo an arbitrary
// address or a higher precision location into record links.
export function roundedPoint(value?: string): Point | null {
  if (!value || !/^\d{2}\.\d{2},-\d{2,3}\.\d{2}$/.test(value)) return null;
  const [lat, lng] = value.split(",").map(Number);
  return lat >= 25.8 && lat <= 36.51 && lng >= -106.7 && lng <= -93.45 ? [lng, lat] : null;
}

export function directoryQuery(query: Partial<Record<SearchField, unknown>>) {
  const text = typeof query.q === "string" ? query.q.trim() : "";
  const exact = typeof query.city === "string" ? query.city.trim() : "";
  // Submitting new filters on a city page should keep the exact city match.
  const city = query.q == null || text === exact ? exact : "";
  const q = city ? "" : text;
  const page =
    typeof query.page === "string" && /^[1-9]\d{0,5}$/.test(query.page) ? Number(query.page) : 1;
  const entered = typeof query.near === "string" ? query.near.trim() : "";
  const location = entered || (typeof query.origin === "string" ? query.origin : "");
  const near = /^\d{5}$/.test(location) || roundedPoint(location) ? location : "";
  const radius = radii.find((n) => String(n) === query.radius) ?? defaultRadius;
  const hours = select(query.hours, filterOptions.hours);
  const time = (field: keyof typeof defaultTimes) => {
    if (hours !== "custom") return "";
    const value = query[field];
    return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : defaultTimes[field];
  };
  return {
    q, city, page, near, radius, invalidNear: !!location && !near,
    age: select(query.age, filterOptions.age),
    hours, dropoff: time("dropoff"), pickup: time("pickup"),
    grade: select(query.grade, filterOptions.grade),
    type: select(query.type, filterOptions.type),
  };
}

export type DirectoryQuery = Partial<ReturnType<typeof directoryQuery>>;

export function hasDirectoryFilters(d: DirectoryQuery) {
  return !!(d.near || d.invalidNear || d.age || d.hours || d.grade || d.type);
}

export function directorySuffix(d: DirectoryQuery): string {
  const params = new URLSearchParams();
  if (d.q) params.set("q", d.q);
  else if (d.city) params.set("city", d.city);
  if (d.near) {
    params.set("near", d.near);
    params.set("radius", String(d.radius ?? defaultRadius));
  }
  for (const key of ["age", "type", "hours", "grade"] as const) {
    if (d[key]) params.set(key, d[key]);
  }
  if (d.hours === "custom") {
    params.set("dropoff", d.dropoff || defaultTimes.dropoff);
    params.set("pickup", d.pickup || defaultTimes.pickup);
  }
  if (d.page && d.page > 1) params.set("page", String(d.page));
  return params.size ? "?" + params : "";
}
