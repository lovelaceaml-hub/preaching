import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const route = "/rooms-unification-preview";

test("public view stays generic and requires sign-in before access request", async ({ page }) => {
  await page.goto(`${route}?mode=public&state=availability`);
  await expect(page.locator("[data-unification-screen='availability']")).toBeVisible();
  await expect(page.locator("header.sticky")).toHaveCount(0);
  await expect(page.locator("nav.fixed")).toHaveCount(0);
  await expect(page.getByText("Open", { exact: true }).first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("E. M.");
  await expect(page.locator("body")).not.toContainText("Contact");
  await page.locator("[data-contract-action='unification-start']").first().click();
  await expect(page.locator("[data-unification-screen='signin-required']")).toBeVisible();
  await expect(page.locator("[data-unification-screen='signin-required']")).toContainText("username or email");
  await expect(page.locator("[data-unification-screen='signin-required']")).toContainText("password");
  await page.getByRole("button", { name: /Continue as signed-in preview/ }).click();
  await expect(page.locator("[data-unification-screen='access-request']")).toBeVisible();
  await expect(page.getByText("Signed in as J. E.")).toBeVisible();
  await page.getByRole("button", { name: /Send request/ }).click();
  await expect(page.locator("[data-unification-screen='access-submitted']")).toContainText("coordinator");

  await page.goto(`${route}?mode=public&state=availability`);
  await page.getByRole("button", { name: /Sign in to book/ }).click();
  await expect(page.locator("[data-unification-screen='signin-required']")).toBeVisible();

  await page.goto(`${route}?mode=access-request&state=availability`);
  await page.locator("[data-contract-action='unification-start']").first().click();
  await expect(page.locator("[data-unification-screen='access-request']")).toBeVisible();
  await expect(page.locator("[data-unification-screen='ending']")).toHaveCount(0);
});

test("direct preview URLs enforce actor boundaries", async ({ page }) => {
  const cases = [
    { mode: "public", state: "mine", forbidden: ["Your spans, in one place.", "PRIVATE SUMMARY"] },
    { mode: "public", state: "coordinator", forbidden: ["See the whole day at once.", "PRIVATE SUMMARY"] },
    { mode: "access-request", state: "mine", forbidden: ["Your spans, in one place.", "See the whole day at once."] },
    { mode: "member", state: "coordinator", forbidden: ["See the whole day at once.", "PRIVATE SUMMARY"] },
  ] as const;

  for (const item of cases) {
    await page.goto(`${route}?mode=${item.mode}&state=${item.state}`);
    await expect(page.locator("[data-unification-screen='availability']")).toBeVisible();
    for (const text of item.forbidden) await expect(page.locator("body")).not.toContainText(text);
  }
});

test("full-day timeline exposes service bands, sticky axes, selected unit/date, and accurate booking", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=availability`);
  const timeline = page.locator("[data-testid='rooms-unified-timeline']");
  await expect(timeline.locator("[data-timeline-header]")).toBeVisible();
  await expect(timeline.locator("[data-time-axis]").first()).toBeVisible();
  await expect(timeline).toContainText("3:00–4:00 PM");
  await expect(timeline).toContainText("8:00–9:00 PM");
  await page.getByRole("button", { name: /TUE.*11.*August/i }).click();
  await expect(page.locator("[data-schedule-intro]")).toContainText("Tuesday, August 11");
  const firstOpen = page.locator("[data-contract-action='unification-start']").first();
  await expect(firstOpen).toHaveAttribute("aria-label", /Study Room 1/);
  await firstOpen.click();
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("Study Room 1");
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("Tuesday, August 11");
  await page.locator("[data-contract-action='unification-ending']").nth(2).click();
  await expect(page.locator("[data-unification-screen='details']")).toContainText("TUESDAY, AUGUST 11");
  await expect(page.locator("[data-unification-screen='details']")).toContainText("Study Room 1");
  await page.getByRole("button", { name: "New Member" }).click();
  await page.getByRole("button", { name: /Review reservation/ }).click();
  await expect(page.locator("[data-unification-screen='confirmation']")).toContainText("Tuesday, August 11");
  await expect(page.locator("[data-unification-screen='confirmation']")).toContainText("Study Room 1");
  await page.locator("[data-contract-action='unification-confirm-final']").click();
  await expect(page.locator("[data-unification-screen='booking-success']")).toContainText(/confirmed/i);
  await expect(page.locator("[data-unification-screen='booking-success']")).toContainText("Tuesday, August 11");
  await page.locator("[data-contract-action='unification-open-mine']").click();
  await expect(page.locator("[data-unification-screen='mine']")).toContainText("Study Room 1");
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remind me" })).toBeVisible();
  await page.getByRole("button", { name: "I’m here" }).click();
  await expect(page.getByRole("button", { name: /Checked in/ })).toBeVisible();
});

test("service blocks stop endings at the Saturday 3 PM block and Tuesday 8 PM block is visible", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=availability`);
  await page.getByRole("button", { name: /Choose 2:30 PM; Study Room 1/ }).click();
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("3:00 PM");
  await expect(page.locator("[data-unification-screen='ending']")).not.toContainText("3:30 PM");
  await page.getByRole("button", { name: /Choose a different start/ }).click();
  await page.getByRole("button", { name: /Choose 7:30 PM; Study Room 1/ }).click();
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("8:00 PM");
  await expect(page.locator("[data-unification-screen='ending']")).not.toContainText("8:30 PM");
  await page.getByRole("button", { name: /Choose a different start/ }).click();
  await page.getByRole("button", { name: /TUE.*11.*August/i }).click();
  await expect(page.locator("[data-testid='rooms-unified-timeline']")).toContainText("8:00–9:00 PM");
  await page.getByRole("button", { name: /Choose 7:30 PM; Study Room 1/ }).click();
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("8:00 PM");
  await expect(page.locator("[data-unification-screen='ending']")).not.toContainText("8:30 PM");
});

test("My Reservations controls update visible local state and tool results", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=mine`);
  await page.getByRole("button", { name: "I’m here" }).click();
  await expect(page.getByRole("button", { name: /Checked in/ })).toBeVisible();
  await page.getByRole("button", { name: /Extend 30 minutes/ }).click();
  await expect(page.locator("[data-unification-screen='mine']")).toContainText("12:30 PM");
  await page.getByRole("button", { name: "Remind me" }).click();
  await expect(page.getByRole("button", { name: /Reminder on/ })).toBeVisible();

  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(page.getByText("Add this reservation to your calendar.")).toBeVisible();
  await page.getByRole("checkbox", { name: /Include my purpose/ }).check();
  await page.getByRole("button", { name: /Create calendar file/ }).click();
  await expect(page.locator("[data-tool-result='calendar']")).toContainText(/Purpose included/i);
  await page.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Transfer" }).click();
  await page.getByRole("button", { name: /Send transfer request/ }).click();
  await expect(page.getByText(/Pending acceptance/)).toBeVisible();
  await page.getByRole("button", { name: /Accept transfer/ }).click();
  await expect(page.locator("[data-tool-result='transfer']")).toContainText("Ownership is updated");
  await page.getByRole("button", { name: "Close transfer" }).click();

  await page.getByRole("button", { name: "Report issue" }).click();
  await page.getByLabel("Issue description").fill("The display cable is not working.");
  await page.getByRole("button", { name: /Submit issue report/ }).click();
  await expect(page.locator("[data-tool-result='issue']")).toContainText(/submitted/i);
  await expect(page.locator("[data-tool-result='issue']")).toContainText(/awaiting coordinator acknowledgement/i);
  await expect(page.locator("[data-tool-result='issue']")).toContainText(/availability unchanged/i);
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("[data-unification-screen='mine']")).toContainText(/reservation is cancelled/i);

  await page.goto(`${route}?mode=member&state=mine`);
  await page.getByRole("button", { name: /End early/ }).click();
  await expect(page.locator("[data-unification-screen='mine']")).toContainText(/ended early/i);
});

test("extension stops at the next service block and end early releases a shorter span", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=mine`);
  for (let click = 0; click < 6; click += 1) {
    await page.getByRole("button", { name: "Extend 30 minutes" }).click();
  }
  const extension = page.getByRole("button", { name: /Extension unavailable/ });
  await expect(extension).toBeDisabled();
  await expect(page.locator("[data-unification-screen='mine']")).toContainText("3:00 PM");

  await page.goto(`${route}?mode=member&state=mine`);
  await page.getByRole("button", { name: /End early/ }).click();
  await expect(page.locator("[data-unification-screen='mine']")).toContainText(/ended early at 11:30 AM/i);
});

test("priority override requires alternatives and both reasons, then exposes recovery", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=override-alternatives`);
  await expect(page.getByText("Study Room 3")).toBeVisible();
  await page.getByRole("button", { name: /Study Room 3/ }).click();
  await expect(page.locator("[data-unification-screen='details']")).toContainText("Study Room 3");
  await expect(page.locator("[data-unification-screen='details']")).toContainText("10:30 AM–12:00 PM");
  await expect(page.getByLabel("Preferred numbered unit")).toHaveValue("3");
  await page.goto(`${route}?mode=member&state=override-alternatives`);
  await page.getByRole("button", { name: /11:00 AM–12:30 PM/ }).click();
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("11:00 AM START");
  await expect(page.locator("[data-unification-screen='ending']")).toContainText("12:30 PM");
  await page.goto(`${route}?mode=member&state=override-alternatives`);
  await page.getByRole("button", { name: /Request priority review/ }).click();
  const submit = page.locator("[data-contract-action='unification-override-submit']");
  await expect(submit).toBeDisabled();
  await page.getByLabel("Short operational reason").fill("A scheduled contact needs this exact service-day window.");
  await expect(submit).toBeDisabled();
  await page.getByLabel("Why does the exact slot matter?").fill("The service-day timing cannot move.");
  await expect(submit).toBeDisabled();
  await page.getByRole("checkbox").check();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.locator("[data-unification-screen='override-submitted']")).toContainText(/remains confirmed/i);
  await page.goto(`${route}?mode=member&state=displaced`);
  await expect(page.locator("[data-unification-screen='displaced']")).toContainText("J. R.");
  await page.getByRole("button", { name: /equivalent replacement/i }).click();
  await expect(page.locator("[data-unification-screen='recovery']")).toBeVisible();
  await page.getByRole("button", { name: /Study Room 3/ }).click();
  await expect(page.locator("[data-unification-screen='recovery-success']")).toContainText("Study Room 3");
});

test("priority waitlist joins, offers, and claims", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=waitlist`);
  await page.getByRole("button", { name: /Join waitlist/ }).click();
  await expect(page.locator("[data-unification-screen='waitlist-offer']")).toContainText(/15 minutes/i);
  await page.getByRole("button", { name: /Claim opening/ }).click();
  await expect(page.locator("[data-unification-screen='waitlist-claimed']")).toContainText(/confirmed/i);
});

test("coordinator map exposes every queue, private detail actions, and issue acknowledgement boundary", async ({ page }) => {
  const queues = ["Access requests", "Priority overrides", "Appeals", "Waitlist offers", "Transfers", "Resource issues", "Push failures"];
  await page.goto(`${route}?mode=coordinator&state=coordinator`);
  await expect(page.locator("[data-coordinator-header]")).toBeVisible();
  await expect(page.locator("[data-coordinator-timeline]")).toHaveAttribute("tabindex", "0");
  await expect(page.locator("[data-coordinator-timeline]")).toHaveAttribute("role", "region");
  await expect(page.locator("[data-coordinator-timeline]")).toHaveAttribute("aria-label", "Coordinator Study Rooms timeline for Saturday, August 15");
  await expect(page.locator("[data-coordinator-time-axis]")).toHaveCount(26);
  await expect(page.getByText("Study Room 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Study Room 4", { exact: true })).toBeVisible();
  await expect(page.locator("[data-unification-screen='coordinator']")).toContainText("PRIVATE SUMMARY");
  for (const label of queues) {
    await page.getByRole("button", { name: new RegExp(label) }).click();
    await expect(page.locator("[data-unification-screen='coordinator-queue']")).toBeVisible();
    await expect(page.locator("[data-unification-screen='coordinator-queue']")).toContainText(new RegExp(label, "i"));
    await page.getByRole("button", { name: /Back to operations/ }).click();
    await expect(page.locator("[data-unification-screen='coordinator']")).toBeVisible();
  }
  await page.getByRole("button", { name: /Access requests/ }).click();
  await page.getByRole("button", { name: /Approve Rooms access/ }).click();
  await expect(page.locator("[data-unification-screen='success']")).toContainText(/approved/i);
  await page.goto(`${route}?mode=coordinator&state=coordinator`);
  await page.getByRole("button", { name: /Resource issues/ }).click();
  await expect(page.locator("[data-unification-screen='coordinator-queue']")).toContainText(/does not alter availability/i);
  await page.getByRole("button", { name: /Acknowledge only/ }).click();
  await expect(page.locator("[data-unification-screen='success']")).toContainText(/no hold/i);

  await page.goto(`${route}?mode=coordinator&state=coordinator`);
  await page.getByRole("button", { name: /Direct add reservation/ }).click();
  await expect(page.getByRole("heading", { name: /Add a fictional reservation/ })).toBeVisible();
  await page.getByLabel("Coordinator resource").selectOption("room:2");
  await page.getByLabel("Coordinator time").selectOption({ label: "11:00 AM–11:30 AM" });
  await page.getByRole("button", { name: /Save reservation/ }).click();
  await expect(page.locator("[data-coordinator-error]")).toContainText(/already reserved/i);
  await expect(page.locator("[data-tool-result='direct-add']")).toHaveCount(0);
  await page.getByLabel("Coordinator resource").selectOption("room:1");
  await page.getByLabel("Coordinator time").selectOption({ label: "4:00 PM–4:30 PM" });
  await page.getByRole("button", { name: /Save reservation/ }).click();
  await expect(page.locator("[data-tool-result='direct-add']")).toContainText(/saved/i);
  await page.getByRole("button", { name: /Back to operations/ }).click();
  await expect(page.locator("[data-coordinator-allocation='reservation']")).toContainText(/Direct add/);

  await page.goto(`${route}?mode=coordinator&state=coordinator`);
  await page.getByRole("button", { name: /Direct add reservation/ }).click();
  await page.getByLabel("Coordinator resource").selectOption("whiteboard:3");
  await page.getByLabel("Coordinator time").selectOption({ label: "10:00 AM–10:30 AM" });
  await page.getByRole("button", { name: /Save reservation/ }).click();
  await expect(page.locator("[data-tool-result='direct-add']")).toContainText(/saved/i);
  await page.getByRole("button", { name: /Back to operations/ }).click();
  await expect(page.getByRole("button", { name: /Whiteboards.*5 numbered units/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-coordinator-map-resource='whiteboard']")).toBeVisible();
  await expect(page.locator("[data-coordinator-allocation='reservation']")).toContainText(/Whiteboard 3/);

  await page.goto(`${route}?mode=coordinator&state=coordinator`);
  await page.getByRole("button", { name: /Resource issues/ }).click();
  await page.getByRole("button", { name: /Open separate hold editor/ }).click();
  await expect(page.getByRole("heading", { name: /Create a separate resource hold/ })).toBeVisible();
  await page.getByRole("button", { name: /Create manual hold/ }).click();
  await expect(page.locator("[data-tool-result='hold']")).toContainText(/Manual hold created/i);
  await page.getByRole("button", { name: /Back to operations/ }).click();
  await expect(page.locator("[data-coordinator-allocation='hold']")).toContainText(/Manual hold/);
});

test("all direct states and review control are reachable", async ({ page }) => {
  for (const state of ["empty", "loading", "error", "success", "confirmation", "override-submitted", "waitlist-offer", "recovery-success"] as const) {
    await page.goto(`${route}?mode=member&state=${state}`);
    await expect(page.locator(`[data-unification-screen='${state}']`)).toBeVisible();
  }
  await page.goto(`${route}?mode=public&state=signin-required`);
  await expect(page.locator("[data-unification-screen='signin-required']")).toBeVisible();
  await page.goto(`${route}?mode=access-request&state=access-submitted`);
  await expect(page.locator("[data-unification-screen='access-submitted']")).toBeVisible();
  await page.goto(`${route}?mode=coordinator&state=coordinator-queue`);
  await expect(page.locator("[data-unification-screen='coordinator-queue']")).toBeVisible();
  await page.goto(`${route}?mode=member&state=availability`);
  await expect(page.locator("[data-review-control]")).toBeVisible();
  await page.goto(`${route}?mode=member&state=availability&capture=1`);
  await expect(page.locator("[data-review-control]")).toBeHidden();
});

test("keyboard transition focuses the main landmark and serious axe checks pass", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=availability`);
  const firstOpen = page.locator("[data-contract-action='unification-start']").first();
  await expect.poll(async () => {
    await firstOpen.focus();
    return await firstOpen.evaluate((element) => document.activeElement === element);
  }).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-unification-screen='ending']")).toBeVisible();
  await expect(page.locator("main#rooms-unified-main")).toBeFocused();
  for (const target of [
    `${route}?mode=member&state=availability`,
    `${route}?mode=member&state=mine`,
    `${route}?mode=coordinator&state=coordinator`,
  ]) {
    await page.goto(target);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations.filter((item) => ["critical", "serious"].includes(item.impact ?? ""))).toEqual([]);
  }
});

test("day, resource, ending, and purpose controls expose pressed state", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=availability`);
  await expect(page.getByRole("button", { name: /SAT.*15.*August/i })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /TUE.*11.*August/i })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: /Study rooms.*Four numbered rooms/ })).toHaveAttribute("aria-pressed", "true");
  const firstOpen = page.locator("[data-contract-action='unification-start']").first();
  await firstOpen.click();
  await expect(page.locator("[data-contract-action='unification-ending']").first()).toHaveAttribute("aria-pressed", "false");
  await page.locator("[data-contract-action='unification-ending']").first().click();
  await expect(page.getByRole("button", { name: "Contact" })).toHaveAttribute("aria-pressed", "true");
});

test("recoverable error switches the selected eligible day", async ({ page }) => {
  await page.goto(`${route}?mode=member&state=error`);
  await page.getByRole("button", { name: /Open other day/ }).click();
  await expect(page.locator("[data-schedule-intro]")).toContainText("Tuesday, August 11");
});

test("phone and desktop routes do not overflow the page", async ({ page }) => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 640 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    for (const state of ["availability", "mine", "coordinator"] as const) {
      await page.goto(`${route}?mode=${state === "coordinator" ? "coordinator" : "member"}&state=${state}`);
      const dimensions = await page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
      expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
    }
  }
});
