import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { PasskeysService } from '@core/auth/passkeys.service';
import { WebAuthn } from '@core/auth/webauthn';
import { PasskeyOfferStore } from './passkey-offer.store';

const NO_PASSKEYS = { credentials: [], registrationAllowed: true, reason: null };
const CREDENTIAL = {
  id: 'c',
  rawId: 'c',
  type: 'public-key',
  clientExtensionResults: {},
  response: {},
};

function passkeysService(enabled: boolean) {
  return {
    enabled: signal(enabled),
    list: vi.fn(() => of(NO_PASSKEYS)),
    declineFirstOffer: vi.fn(() => of(null)),
    beginRegistration: vi.fn(() => of({ ceremonyId: 'ceremony', publicKey: {} })),
    finishRegistration: vi.fn(() => of({})),
  };
}

function setup(passkeys = passkeysService(true)) {
  const webAuthn = { supported: () => true, create: vi.fn(() => Promise.resolve(CREDENTIAL)) };
  TestBed.configureTestingModule({
    providers: [
      PasskeyOfferStore,
      { provide: PasskeysService, useValue: passkeys },
      { provide: WebAuthn, useValue: webAuthn },
    ],
  });
  const store = TestBed.inject(PasskeyOfferStore);
  TestBed.tick();
  return { store, passkeys, webAuthn };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  TestBed.tick();
}

describe('PasskeyOfferStore', () => {
  it('offers a passkey to an account without one when passkeys are on', async () => {
    const { store } = setup();
    await settle();

    expect(store.view().visible).toBe(true);
  });

  it('stays out of the way when passkeys are off', async () => {
    const { store, passkeys } = setup(passkeysService(false));
    await settle();

    expect(store.view().visible).toBe(false);
    expect(passkeys.list).not.toHaveBeenCalled();
  });

  it('«Ahora no» declines the first offer on the server and hides the card', async () => {
    const { store, passkeys } = setup();
    await settle();

    await store.later();

    expect(passkeys.declineFirstOffer).toHaveBeenCalledOnce();
    expect(store.view().visible).toBe(false);
  });

  it('keeps the card when the decline fails', async () => {
    const passkeys = passkeysService(true);
    passkeys.declineFirstOffer.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    const { store } = setup(passkeys);
    await settle();

    await store.later();

    expect(store.view().visible).toBe(true);
    expect(store.view().message).not.toBe('');
  });

  it('registers without the current password while the first offer is open', async () => {
    const { store, passkeys, webAuthn } = setup();
    await settle();
    store.start();

    await store.submit();

    expect(passkeys.beginRegistration).toHaveBeenCalledWith({ name: 'Mi dispositivo' });
    expect(webAuthn.create).toHaveBeenCalledOnce();
    expect(passkeys.finishRegistration).toHaveBeenCalledOnce();
    expect(store.view().visible).toBe(false);
  });

  it('asks for the current password when the BFF says it is needed, then registers with it', async () => {
    const passkeys = passkeysService(true);
    passkeys.beginRegistration
      .mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 403,
              error: {
                code: 'AUTH_INVALID_CREDENTIALS',
                message: 'Tu contraseña actual no es correcta',
                field: 'currentPassword',
              },
            }),
        ),
      )
      .mockReturnValueOnce(of({ ceremonyId: 'ceremony', publicKey: {} }));
    const { store } = setup(passkeys);
    await settle();
    store.start();

    await store.submit();
    expect(store.view().askPassword).toBe(true);

    store.setPassword('clave-actual');
    await store.submit();

    expect(passkeys.beginRegistration).toHaveBeenLastCalledWith({
      name: 'Mi dispositivo',
      currentPassword: 'clave-actual',
    });
  });
});
