import { expect, test } from "@playwright/test";

test("local and staging defaults keep documents and sitemaps out of indexing", async ({
  request,
}) => {
  test.setTimeout(60_000);
  const robots = await request.get("/robots.txt");
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toContain("Disallow: /");
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  expect(await sitemap.text()).not.toContain("<loc>");
  for (const path of ["/", "/search", "/admin/login"]) {
    const response = await request.get(path);
    expect(response.ok()).toBe(true);
    const document = await response.text();
    expect(document).toMatch(/<meta name="robots" content="noindex[^"]*"/);
    expect(document).not.toContain('rel="canonical"');
  }
});
