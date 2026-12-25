import { openPrivacyGate } from "./harness/flows";
/**
 * Issue #84 correction journey witness (handoff §7 writer/corrector row).
 *
 * Spec §5 line 55 closure: changing the active policy from the direct Result
 * (D-024) invalidates the review/result authorization; the stranded operator
 * sees the truthful reason (professional Spanish) and a domain-gated way back
 * to Review — gated by the existing `isStepAccessible` backward authority, never
 * a new ad-hoc enable rule (PRODUCT_FIDELITY_GATES_V1 Gate 2) — where the review
 * can be redone under the new policy, with no stale Safe download surface.
 *
 * Witnessed at 375×800 and 1280×800 (acceptance I: task-prominent, no
 * horizontal obstruction). All content is synthetic; no PHI. The auto
 * no-network fixture from ./harness/fixtures applies to every test.
 */
import { expect, test } from "./harness/fixtures";
import { assertNoHorizontalOverflow } from "./harness/viewport";
import { completeReview, gotoReviewWithDetections, openDetailedReview } from "./harness/flows";

for (const [width, height] of [
  [375, 800],
  [1280, 800],
] as const) {
  test(`policy change from the stranded Result keeps the truthful way back to Review at ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });

    // Text job → Review (auto-started once) → every decision resolved.
    await gotoReviewWithDetections(page);
    await completeReview(page);

    // D-024: the direct Result from Review, without a mandatory Gate stop.
    await page.getByRole("button", { name: "Ver resultado" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Tu información preparada" })
    ).toBeVisible();

    // REAL policy change from the Result: the session-dependent authorization
    // is invalidated; the stale Result and every download affordance vanish.
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toContain("invalida la revisión");
      await dialog.dismiss();
    });
    await page.getByLabel("Política de privacidad:").selectOption("strict");
    await expect(page.getByLabel("Política de privacidad:")).toHaveValue("standard");
    await expect(page.locator("[data-result-state]")).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByLabel("Política de privacidad:").selectOption("strict");
    // I84-C1: `Export` is now the Spanish `Resultado`, which collides with the
    // real Result step heading by name; the fail-closed intent is asserted on
    // the established `data-result-state` seam instead (App.test.tsx does the
    // same for the shell's generic unavailable step).
    await expect(page.locator("[data-result-state]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Descargar/ })).toHaveCount(0);

    // The truthful reason is visible, in professional Spanish (acceptance I).
    await expect(page.getByText(/Este paso no está disponible/i)).toBeVisible();

    // The domain-gated way back to Review is visible and operable at both
    // viewports, with no horizontal obstruction.
    const back = page.getByRole("button", { name: "Volver a la revisión" });
    await expect(back).toBeVisible();
    await expect(back).toBeEnabled();
    await assertNoHorizontalOverflow(page, `stranded Result @${width}×${height}`);
    await back.click();

    // The review can be redone under the new policy: a fresh session with
    // every mandatory decision pending again (no stale output).
    await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();
    // The fresh D026 review lands on the categories panel; the C1 detail hosts
    // the factual progress status (D026_C1_DISENO_TEXTO.md approved composition).
    await openDetailedReview(page);
    await expect(page.getByRole("status", { name: "Progreso de la revisión" })).toContainText(
      /Pendientes: [1-9]/
    );

    // CORA-84-02: the visited Result is backward-navigation history, not a
    // currently valid action — with mandatory pending decisions the Review
    // surface offers no premature «Ver resultado» CTA.
    await expect(page.getByRole("button", { name: "Ver resultado" })).toHaveCount(0);

    await openPrivacyGate(page);

    await expect(page.getByRole("button", { name: "Ir al resultado" })).toBeDisabled();

    await page
      .getByRole("button", {
        name: "Volver a la revisión",
      })
      .click();

    await expect(page.getByRole("button", { name: "Ver resultado" })).toHaveCount(0);
  });
}
