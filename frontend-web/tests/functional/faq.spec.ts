import { test, expect } from '@playwright/test';
import { dismissCookieConsent } from '../support/settle';

// Phase 6 functional testing: FAQ page — Tabs (General/Artists/Buyers) and
// an Accordion of Q&A items nested inside each tab panel.

test('FAQ tabs switch selection and actually swap the visible content', async ({ page }) => {
  await dismissCookieConsent(page);
  await page.goto('/faq');

  // The public page shows General and Buyers only; artist answers are behind sign-in (client, 18 Oct 2026).
  await expect(page.getByRole('tab', { name: 'Artists' })).toHaveCount(0);
  const generalTab = page.getByRole('tab', { name: 'General' });
  const buyersTab = page.getByRole('tab', { name: 'Buyers' });
  await expect(generalTab).toHaveAttribute('aria-selected', 'true');
  await expect(buyersTab).toHaveAttribute('aria-selected', 'false');

  const generalPanelText = await page.getByRole('tabpanel').textContent();

  await buyersTab.click();
  await expect(buyersTab).toHaveAttribute('aria-selected', 'true');
  await expect(generalTab).toHaveAttribute('aria-selected', 'false');

  const buyersPanelText = await page.getByRole('tabpanel').textContent();
  expect(buyersPanelText).not.toBe(generalPanelText);
  await expect(page.getByText('What rights do I get when I buy a piece?')).toBeVisible();
});

test('FAQ accordion item expands to reveal its answer and collapses again', async ({ page }) => {
  await dismissCookieConsent(page);
  await page.goto('/faq');

  const question = page.getByRole('button', { name: 'What is GalleryZone?' });
  await expect(question).toHaveAttribute('aria-expanded', 'false');

  await question.click();
  await expect(question).toHaveAttribute('aria-expanded', 'true');

  await question.click();
  await expect(question).toHaveAttribute('aria-expanded', 'false');
});
