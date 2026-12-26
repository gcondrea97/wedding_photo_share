import { expect, test } from '@playwright/test';

test('a guest can leave an anonymous note and sees a Romanian confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/w/browser-test-only');
  await page.getByRole('link', { name: 'Lasă-ne un mesaj' }).click();
  const message = page.getByRole('textbox', { name: 'Mesajul tău' });
  await message.fill('   ');
  await page.getByRole('button', { name: 'Trimite mesajul' }).click();
  await expect(page.getByRole('alert')).toHaveText('Scrie un mesaj înainte de a-l trimite.');
  await message.fill('Casă de piatră!');
  await page.getByRole('button', { name: 'Trimite mesajul' }).click();
  await expect(page).toHaveURL('/success');
  await expect(page.getByRole('heading', { name: 'Mulțumim pentru amintiri!' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Mesajul tău a fost primit.');
  await page.getByRole('link', { name: 'Înapoi la pagina principală' }).click();
  await expect(page).toHaveURL('/');
});
