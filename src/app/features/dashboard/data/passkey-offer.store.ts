import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PasskeysService } from '@core/auth/passkeys.service';
import { isPasskeyCancelled, WebAuthn } from '@core/auth/webauthn';
import { toBffError } from '@core/http/bff-error';
import type { PasskeyOfferView } from '../model/passkey-offer.model';

/**
 * The optional passkey offer on the home, for an account without passkeys. The first registration
 * right after activation does not ask the current password; once that offer is declined or used,
 * the BFF asks for it, so the form asks for it only when the BFF says so.
 *
 * «Ahora no» declines the first offer on the server. It is remembered in memory only, not in the
 * browser: the card comes back on a new visit until a passkey exists or it is set up in Seguridad.
 */
@Injectable()
export class PasskeyOfferStore {
  private readonly passkeys = inject(PasskeysService);
  private readonly webAuthn = inject(WebAuthn);
  private readonly destroy = inject(DestroyRef);
  private readonly abort = new AbortController();
  private readonly supported = this.webAuthn.supported();
  private loaded = false;

  private readonly offered = signal(false);
  private readonly dismissed = signal(false);
  private readonly done = signal(false);
  private readonly adding = signal(false);
  private readonly askPassword = signal(false);
  private readonly busy = signal(false);
  private readonly name = signal('Mi dispositivo');
  private readonly password = signal('');
  private readonly message = signal('');

  protected readonly visible = computed(
    () =>
      this.passkeys.enabled() &&
      this.supported &&
      this.offered() &&
      !this.dismissed() &&
      !this.done(),
  );

  readonly view = computed<PasskeyOfferView>(() => ({
    visible: this.visible(),
    adding: this.adding(),
    askPassword: this.askPassword(),
    busy: this.busy(),
    name: this.name(),
    password: this.password(),
    message: this.message(),
  }));

  constructor() {
    this.destroy.onDestroy(() => {
      this.abort.abort();
    });
    effect(() => {
      if (this.passkeys.enabled() && this.supported && !this.loaded) {
        this.loaded = true;
        void this.load();
      }
    });
  }

  start(): void {
    this.message.set('');
    this.adding.set(true);
  }

  cancelAdding(): void {
    this.adding.set(false);
    this.message.set('');
  }

  setName(value: string): void {
    this.name.set(value);
  }

  setPassword(value: string): void {
    this.password.set(value);
  }

  async later(): Promise<void> {
    this.busy.set(true);
    this.message.set('');
    try {
      await firstValueFrom(this.passkeys.declineFirstOffer());
      this.dismissed.set(true);
    } catch (error: unknown) {
      this.message.set(toBffError(error).message);
    } finally {
      this.busy.set(false);
    }
  }

  async submit(): Promise<void> {
    const name = this.name().trim();
    if (!name) {
      this.message.set('Ingresa un nombre para la passkey');
      return;
    }
    this.busy.set(true);
    this.message.set('');
    try {
      const body = this.askPassword() ? { name, currentPassword: this.password() } : { name };
      const { ceremonyId, publicKey } = await firstValueFrom(this.passkeys.beginRegistration(body));
      const credential = await this.webAuthn.create(publicKey, this.abort.signal);
      await firstValueFrom(
        this.passkeys.finishRegistration({ ceremonyId, credential: { ...credential } }),
      );
      this.done.set(true);
    } catch (error: unknown) {
      if (isPasskeyCancelled(error)) {
        this.message.set('Puedes volver a intentar agregar la passkey.');
      } else {
        const problem = toBffError(error);
        if (problem.field === 'currentPassword' && !this.askPassword()) {
          this.askPassword.set(true);
          this.message.set('Confirma tu contraseña actual para agregar la passkey.');
        } else {
          this.message.set(problem.message);
        }
      }
    } finally {
      this.password.set('');
      this.busy.set(false);
    }
  }

  private async load(): Promise<void> {
    try {
      const list = await firstValueFrom(this.passkeys.list());
      this.offered.set(list.registrationAllowed && list.credentials.length === 0);
    } catch {
      this.offered.set(false);
    }
  }
}
