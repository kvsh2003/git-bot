import { test, expect } from "@playwright/test";

test.describe("Kaishi AI DevOps Smoke E2E", () => {
  test("redirects unauthenticated dashboard access to login", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("Kaishi AI DevOps")).toBeVisible();
  });

  test("renders login and blocks public setup route", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByText("Administrator Sign In")).toBeVisible();
    await page.goto("/setup");
    await expect(page).toHaveURL(/\/login/);
  });

  test("exposes structured health check JSON endpoint", async ({ request }) => {
    const res = await request.get("/api/health");
    expect([200, 503]).toContain(res.status());
    const json = await res.json();
    expect(json).toHaveProperty("success", true);
    expect(json.data).toHaveProperty("integrations");
  });
});

