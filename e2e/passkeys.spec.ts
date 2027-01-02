import { expect, test } from '@playwright/test';

const ORIGIN = 'https://quipu-dev.tarimatwasi.com';
const ASSETS = 'http://127.0.0.1:4321';
const RP = 'quipu-dev.tarimatwasi.com';
const SESSIONS = [
  { role: 'ADMIN', name: 'Cuenta piloto', mustChangePassword: false },
  {
    role: 'GUEST',
    name: 'Cuenta piloto',
    mustChangePassword: false,
    guestType: 'TEMPORARY',
    guestStatus: 'ACTIVE',
  },
];
const ID = 'ec3db395-2fec-4f48-b3a9-c79321db9ed6';
const CHALLENGE = 'MgQnfHNV2IRkrU6frG0Jg_W8lC1pdLlPLsY1Et8FUW0';
const HANDLE = 'Kc-4QNU_UG8gMxssbl9RjCqmbiKObe3ZZsGSltNZnYU';
const PASSWORD = 'Mi-contraseña-actual';

for (const session of SESSIONS) {
  test(`${session.role}: registers a virtual passkey, signs in without a document and restores the session`, async ({
    page,
    context,
  }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });

    let signedIn = true;
    let registeredId: string | null = null;
    let restoreCount = 0;
    await page.route(`${ORIGIN}/**`, async (route) => {
      const request = route.request();
      const { pathname, search } = new URL(request.url());
      if (!pathname.startsWith('/bff/')) {
        const response = await route.fetch({ url: `${ASSETS}${pathname}${search}` });
        await route.fulfill({ response });
        return;
      }
      if (request.method() === 'POST') {
        expect(request.headers()['x-xsrf-token']).toBe('e2e-token');
      }
      switch (pathname) {
        case '/bff/auth/me':
          restoreCount++;
          await route.fulfill(signedIn ? { json: session } : { status: 401 });
          return;
        case '/bff/auth/csrf':
          await route.fulfill({
            status: 204,
            headers: { 'set-cookie': 'XSRF-TOKEN=e2e-token; Path=/; Secure; SameSite=Lax' },
          });
          return;
        case '/bff/auth/passkeys/config':
          await route.fulfill({ json: { enabled: true, origin: ORIGIN } });
          return;
        case '/bff/auth/passkeys':
          await route.fulfill({
            json: {
              credentials: registeredId
                ? [
                    {
                      id: ID,
                      name: 'Mi equipo',
                      createdAt: '2026-12-01T12:00:00Z',
                      lastUsedAt: null,
                    },
                  ]
                : [],
              registrationAllowed: true,
              reason: null,
            },
          });
          return;
        case '/bff/auth/passkeys/registration/options':
          expect(request.postDataJSON()).toEqual({ currentPassword: PASSWORD, name: 'Mi equipo' });
          await route.fulfill({
            json: {
              ceremonyId: ID,
              publicKey: {
                rp: { id: RP, name: 'Quipu' },
                user: { id: HANDLE, name: 'Cuenta piloto', displayName: 'Cuenta piloto' },
                challenge: CHALLENGE,
                pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
                authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
                attestation: 'none',
              },
            },
          });
          return;
        case '/bff/auth/passkeys/registration/verify': {
          const body = request.postDataJSON() as {
            ceremonyId: string;
            credential: { rawId: string; response: { attestationObject: string } };
          };
          expect(body.ceremonyId).toBe(ID);
          expect(body.credential.response.attestationObject).toBeTruthy();
          registeredId = body.credential.rawId;
          await route.fulfill({
            status: 201,
            json: {
              id: ID,
              name: 'Mi equipo',
              createdAt: '2026-12-01T12:00:00Z',
              lastUsedAt: null,
            },
          });
          return;
        }
        case '/bff/auth/passkeys/login/options':
          expect(request.postData()).toBeNull();
          await route.fulfill({
            json: {
              ceremonyId: ID,
              publicKey: { rpId: RP, challenge: CHALLENGE, userVerification: 'required' },
            },
          });
          return;
        case '/bff/auth/passkeys/login/verify': {
          const body = request.postDataJSON() as {
            ceremonyId: string;
            credential: { rawId: string; response: { userHandle: string; signature: string } };
          };
          expect(body.ceremonyId).toBe(ID);
          expect(body.credential.rawId).toBe(registeredId);
          expect(body.credential.response.userHandle).toBe(HANDLE);
          expect(body.credential.response.signature).toBeTruthy();
          signedIn = true;
          await route.fulfill({ json: session });
          return;
        }
        case `/bff/auth/passkeys/${ID}/revoke`:
          expect(request.postDataJSON()).toEqual({ currentPassword: PASSWORD });
          registeredId = null;
          await route.fulfill({ status: 204 });
          return;
        default:
          await route.fulfill({
            status: 404,
            json: { message: 'Ruta no disponible en la prueba' },
          });
      }
    });

    await page.goto(`${ORIGIN}/account/security`);
    const add = page.getByRole('button', { name: 'Agregar passkey' });
    await add.focus();
    await page.keyboard.press('Enter');
    const label = page.getByRole('textbox', { name: 'Nombre de la passkey' });
    await expect(label).toBeFocused();
    await label.fill('Mi equipo');
    await page.getByLabel('Contraseña actual').fill(PASSWORD);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByRole('heading', { name: 'Mi equipo' })).toBeVisible();
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    expect(credentials).toMatchObject([{ rpId: RP, isResidentCredential: true }]);

    signedIn = false;
    await page.goto(`${ORIGIN}/login`);
    await page.getByRole('button', { name: 'Entrar con passkey' }).click();
    await expect(page).toHaveURL(`${ORIGIN}/home`);

    const beforeReload = restoreCount;
    await page.reload();
    await expect.poll(() => restoreCount).toBeGreaterThan(beforeReload);
    await expect(page).toHaveURL(`${ORIGIN}/home`);

    await page
      .getByRole('button', { name: 'Tu cuenta: Cuenta piloto' })
      .or(page.getByRole('button', { name: 'Menú', exact: true }))
      .click();
    await page.getByRole('link', { name: 'Seguridad' }).click();
    await expect(page).toHaveURL(`${ORIGIN}/account/security`);
    await page.getByRole('button', { name: 'Quitar Mi equipo' }).click();
    await expect(page.getByLabel('Contraseña actual')).toBeFocused();
    await page.getByLabel('Contraseña actual').fill(PASSWORD);
    await page.getByRole('button', { name: 'Confirmar y quitar' }).click();
    await expect(page.getByText('Aún no tienes passkeys registradas.')).toBeVisible();
  });
}
