export const META_CLICK_COOKIE_MAX_AGE = 90 * 24 * 60 * 60;
export const FIRST_TOUCH_COOKIE = "tcr_first_touch";

export type FirstTouch = {
  landingPath: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  fbc?: string;
  capturedAt: number;
};

export function fbcFromFbclid(fbclid: string | null | undefined, now = Date.now()) {
  const click = fbclid;
  if (!click || click.length > 500 || !/^[A-Za-z0-9._-]+$/.test(click)) return null;
  return `fb.1.${now}.${click}`;
}

export function isTcrPublicHost(host: string) {
  return host === "tcringressos.com.br" || host === "www.tcringressos.com.br";
}

export function firstTouchFromUrl(url: URL, now = Date.now()): FirstTouch | null {
  const fbc = fbcFromFbclid(url.searchParams.get("fbclid"), now);
  const clean = (key: string) => url.searchParams.get(key)?.trim().slice(0, 240) || undefined;
  const utmSource = clean("utm_source");
  const utmMedium = clean("utm_medium");
  const utmCampaign = clean("utm_campaign");
  const utmContent = clean("utm_content");
  if (!fbc && !utmSource && !utmMedium && !utmCampaign && !utmContent) return null;
  const selected = new URLSearchParams();
  for (const key of ["fbclid", "utm_source", "utm_medium", "utm_campaign", "utm_content"]) {
    const value = clean(key);
    if (value) selected.set(key, value);
  }
  return {
    landingPath: `${url.pathname}${selected.size ? `?${selected}` : ""}`.slice(0, 1500),
    utmSource,
    utmMedium,
    utmCampaign,
    utmContent,
    fbc: fbc || undefined,
    capturedAt: now
  };
}

export function parseFirstTouchCookie(value: string | undefined): FirstTouch | null {
  if (!value || value.length > 3000) return null;
  try {
    const parsed = JSON.parse(value) as Partial<FirstTouch>;
    if (!parsed || typeof parsed.landingPath !== "string" || !parsed.landingPath.startsWith("/") ||
      typeof parsed.capturedAt !== "number" || !Number.isFinite(parsed.capturedAt) ||
      parsed.capturedAt < 1_500_000_000_000 || parsed.capturedAt > Date.now() + 5 * 60_000) return null;
    const optional = (field: keyof FirstTouch) => typeof parsed[field] === "string" ? String(parsed[field]).slice(0, 240) : undefined;
    return {
      landingPath: parsed.landingPath.slice(0, 1500),
      utmSource: optional("utmSource"),
      utmMedium: optional("utmMedium"),
      utmCampaign: optional("utmCampaign"),
      utmContent: optional("utmContent"),
      fbc: typeof parsed.fbc === "string" && /^fb\.1\.\d{10,15}\.[A-Za-z0-9._-]+$/.test(parsed.fbc) ? parsed.fbc : undefined,
      capturedAt: parsed.capturedAt
    };
  } catch {
    return null;
  }
}
