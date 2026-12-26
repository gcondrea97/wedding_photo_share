import QRCode from 'qrcode';
import { expect, test } from '@playwright/test';

test('admin entry is independent of the guest invitation and fails closed without credentials', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Administrare' })).toBeVisible();
  await expect(page.getByText('Autentificarea cu Google nu este încă configurată.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deconectare' })).toHaveCount(0);
});

test('the admin page displays the session and requests logout with the CSRF header', async ({ page }) => {
  let active = true;
  await page.route('**/api/admin/stats', route => route.fulfill({ json: { jobs: [] } }));
  await page.route('**/api/admin/storage', route => route.fulfill({ json: { status: 'local' } }));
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

test('couple manages the event on mobile and prints only the QR sign', async ({ page }, testInfo) => {
  const stats = { photos: 1, videos: 0, messages: 1, jobs: [], galleryEnabled: true, uploadsEnabled: true,
    hasInvitation: true, weddingDate: '2027-06-05', coupleNames: 'Mădălina & George' };
  const entry = { id: 'media', hidden: 0, name: 'portrait.jpg', status: 'ready', kind: 'photo' };
  const svg = await QRCode.toString('https://example.com/w/test-invitation', { type: 'svg', errorCorrectionLevel: 'Q' });
  await page.route('**/api/admin/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'PATCH') {
      if (req.headers()['x-admin-request'] !== '1') return route.fulfill({ status: 403 });
      Object.assign(url.pathname.endsWith('settings') ? stats : entry, req.postDataJSON());
      return route.fulfill({ status: 204 });
    }
    switch (url.pathname.split('/').pop()) {
      case 'session': return route.fulfill({ json: { email: 'admin@example.com' } });
      case 'stats': return route.fulfill({ json: stats });
      case 'storage': return route.fulfill({ json: { status: 'connected', remaining: 12e9 } });
      case 'media': return route.fulfill({ json: { items: [entry] } });
      case 'messages': return route.fulfill({ json: { items: [{ id: 'note', name: 'Ana', message: 'Casă de piatră!', createdAt: '2027-06-05' }] } });
      case 'thumbnail': return route.fulfill({ path: 'public/wedding-garden.webp' });
      case 'qr': return route.fulfill({ body: svg, contentType: 'image/svg+xml' });
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/admin');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(page.getByText('12 GB disponibili în Google Drive.')).toBeVisible();
  const gallery = page.getByRole('checkbox', { name: 'Arată galeria invitaților' });
  await gallery.click();
  await expect(gallery).not.toBeChecked();
  await button('Fișiere').click();
  await button('Ascunde din galerie').click();
  await expect(button('Arată în galerie')).toBeVisible();
  await button('Mesaje').click();
  await expect(page.getByText('Casă de piatră!')).toBeVisible();
  await button('Cod QR').click();
  await expect(button('Tipărește A5')).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('admin@example.com')).not.toBeVisible();
  await expect(page.getByText('5 iunie 2027')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: testInfo.outputPath('sign.pdf'), preferCSSPageSize: true, printBackground: true });
});

test('local administration shows backup warnings and controls manual Drive transfers', async ({page}) => {
  let logged = false;
  let state = 'idle';
  await page.route('**/api/auth/password', route => {
    logged = route.request().postDataJSON().password === 'test only';
    return route.fulfill({ status: logged ? 204 : 401 });
  });
  await page.route('**/api/admin/**', route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    switch (name) {
      case 'session': return route.fulfill(logged ? { json: { local:true,email:'Administrator',driveConnected:true } }
        : { status:401,json:{configured:true,local:true} });
      case 'stats': return route.fulfill({ json:{jobs:[],photos:1,videos:0,messages:0} });
      case 'storage': return route.fulfill({ json:{status:'local'} });
      case 'transfer': return route.fulfill({json:{state,files:1,bytes:1024,copied:0,done:0,remaining:12e9,lastBackup:0}});
      case 'start': case 'pause': case 'resume':
        state = name === 'pause' ? 'paused' : 'running';
        return route.fulfill({ status:204 });
      default: return route.fulfill({ status:404 });
    }
  });
  await page.goto('/admin');
  await page.getByLabel('Parola de administrare').fill('test only');
  await page.getByRole('button',{name:'Intră în cont'}).click();
  await expect(page.getByText(/Nu există o copie/)).toBeVisible();
  for (const name of ['Copiază în Drive','Pauză','Reia transferul']) {
    await page.getByRole('button',{name,exact:true}).click();
  }
  await expect(page.getByText('Transfer în curs')).toBeVisible();
});
