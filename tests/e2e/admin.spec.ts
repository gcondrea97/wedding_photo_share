import { expect, test } from '@playwright/test';

test('admin entry is independent of the guest invitation and fails closed without credentials', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Administrare' })).toBeVisible();
  await expect(page.getByText('Autentificarea cu Google nu este încă configurată.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deconectare' })).toHaveCount(0);
});

test('the admin page displays the session and requests logout with the CSRF header', async ({ page }) => {
  let active = true;
  await page.route('**/api/admin/session', route => route.fulfill(active
    ? { json: { email: 'admin@example.com' } }
    : { status: 401, json: { configured: true } }));
  await page.route('**/api/auth/logout', route => {
    const request = route.request();
    active = request.method() !== 'POST' || request.headers()['x-admin-request'] !== '1';
    return route.fulfill({ status: active ? 403 : 204 });
  });
  await page.goto('/admin');
  await expect(page.getByText('admin@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Deconectare' }).click();
  await expect(page.getByRole('link', { name: 'Continuă cu Google' })).toHaveAttribute('href', '/api/auth/google');
});
