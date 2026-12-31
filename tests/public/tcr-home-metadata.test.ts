import { describe, expect, it } from "vitest";
import { getTcrHomeMetadata } from "../../lib/tcr-home-metadata";
import { GET } from "../../app/social/tcr-home-v1/route";
import { PNG } from "pngjs";

describe("TCR homepage social preview", () => {
  it("uses one absolute public image and canonical URL for all TCR aliases", () => {
    const metadata = getTcrHomeMetadata({ organization: { slug: "tcr-ingressos" }, isPlatformHost: false });
    expect(metadata.alternates?.canonical).toBe("https://www.tcringressos.com.br/");
    expect(metadata.openGraph?.images).toEqual([expect.objectContaining({ url: "https://www.tcringressos.com.br/social/tcr-home-v1", width: 1200, height: 630, type: "image/png" })]);
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", images: metadata.openGraph?.images });
  });

  it("does not replace other tenants or platform metadata", () => {
    expect(getTcrHomeMetadata({ organization: { slug: "a2-imergidos" }, isPlatformHost: false })).toEqual({});
    expect(getTcrHomeMetadata({ organization: { slug: "tcr-ingressos" }, isPlatformHost: true })).toEqual({});
  });

  it("renders a fully opaque PNG with a dark background and visible light brand", async () => {
    const response = await GET();
    expect(response.headers.get("content-type")).toContain("image/png");
    const png = PNG.sync.read(Buffer.from(await response.arrayBuffer()));
    expect([png.width, png.height]).toEqual([1200, 630]);
    let lightPixels = 0;
    let transparentPixels = 0;
    for (let i = 0; i < png.data.length; i += 4) {
      if (png.data[i + 3] !== 255) transparentPixels++;
      if (png.data[i] > 200 && png.data[i + 1] > 200 && png.data[i + 2] > 200) lightPixels++;
    }
    expect(transparentPixels).toBe(0);
    expect(lightPixels).toBeGreaterThan(10000);
    expect([...png.data.subarray((20 * 1200 + 20) * 4, (20 * 1200 + 20) * 4 + 4)]).toEqual([8, 75, 54, 255]);
  });
});
