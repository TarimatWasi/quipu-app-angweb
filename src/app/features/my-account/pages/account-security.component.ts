import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { form, FormField, FormRoot, maxLength, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '@core/auth/auth.service';
import { Passkey, PasskeyList, PasskeysService } from '@core/auth/passkeys.service';
import { isPasskeyCancelled, WebAuthn } from '@core/auth/webauthn';
import { toBffError } from '@core/http/bff-error';
import { firstError, focusWhenInvalid } from '@shared/forms/form-feedback';
import { FieldControlDirective } from '@shared/ui/form-field/field-control.directive';
import { FormFieldComponent } from '@shared/ui/form-field/form-field.component';
import { PageHeaderComponent } from '@shared/ui/page-header/page-header.component';
import { PageNoticeComponent } from '@shared/ui/page-notice/page-notice.component';

type Operation = { kind: 'add' } | { kind: 'revoke'; passkey: Passkey };
const EMPTY_FORM = { name: '', currentPassword: '' };

@Component({
  selector: 'app-account-security',
  imports: [
    DatePipe,
    FieldControlDirective,
    FormField,
    FormFieldComponent,
    FormRoot,
    PageHeaderComponent,
    PageNoticeComponent,
    RouterLink,
  ],
  templateUrl: './account-security.component.html',
  styleUrl: './account-security.component.scss',
})
export class AccountSecurityComponent {
  private readonly auth = inject(AuthService);
  private readonly passkeys = inject(PasskeysService);
  private readonly webAuthn = inject(WebAuthn);
  private readonly destroy = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly abort = new AbortController();
  private readonly model = signal(EMPTY_FORM);

  protected readonly loading = signal(false);
  protected readonly data = signal<PasskeyList | null>(null);
  protected readonly operation = signal<Operation | null>(null);
  protected readonly readError = signal('');
  protected readonly formError = signal('');
  protected readonly notice = signal('');
  protected readonly supported = this.webAuthn.supported();
  protected readonly profileLink = computed(() => {
    const session = this.auth.session();
    if (session?.role !== 'GUEST') return null;
    return session.guestType === 'TEMPORARY' ? '/temporary-guest/profile' : '/guest/profile';
  });

  protected readonly confirmation = form(
    this.model,
    (path) => {
      required(path.name, {
        when: () => this.operation()?.kind === 'add',
        message: 'Ingresa un nombre',
      });
      maxLength(path.name, 80, { message: 'Usa como máximo 80 caracteres' });
      required(path.currentPassword, { message: 'Ingresa tu contraseña actual' });
      maxLength(path.currentPassword, 128, { message: 'Usa como máximo 128 caracteres' });
    },
    {
      submission: {
        action: () => this.submit(),
        onInvalid: focusWhenInvalid(this.host, this.injector, 'passkey-form-error'),
      },
    },
  );

  protected readonly nameError = computed(() => firstError(this.confirmation.name));
  protected readonly passwordError = computed(() => firstError(this.confirmation.currentPassword));

  constructor() {
    this.destroy.onDestroy(() => {
      this.abort.abort();
    });
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.readError.set('');
    try {
      const response = await firstValueFrom(this.passkeys.list());
      if (!this.destroy.destroyed) this.data.set(response);
    } catch (error: unknown) {
      if (!this.destroy.destroyed) {
        this.readError.set(toBffError(error).message);
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected begin(operation: Operation): void {
    this.model.set(EMPTY_FORM);
    this.formError.set('');
    this.notice.set('');
    this.operation.set(operation);
    this.focus(operation.kind === 'add' ? '#passkey-name' : '#passkey-password');
  }

  protected cancel(): void {
    const operation = this.operation();
    this.operation.set(null);
    this.model.set(EMPTY_FORM);
    this.formError.set('');
    this.focus(operation?.kind === 'revoke' ? `#revoke-${operation.passkey.id}` : '#add-passkey');
  }

  private async submit(): Promise<void> {
    const operation = this.operation();
    if (!operation) return;
    this.formError.set('');
    this.notice.set('');
    const { name, currentPassword } = this.model();
    this.model.update((value) => ({ ...value, currentPassword: '' }));
    try {
      if (operation.kind === 'add') {
        await this.register(name.trim(), currentPassword);
      } else {
        await firstValueFrom(this.passkeys.revoke(operation.passkey.id, { currentPassword }));
      }
      if (this.destroy.destroyed) return;
      this.operation.set(null);
      this.model.set(EMPTY_FORM);
      this.notice.set(operation.kind === 'add' ? 'Passkey agregada.' : 'Passkey quitada.');
      await this.load();
      this.focus('#passkey-status');
    } catch (error: unknown) {
      if (this.destroy.destroyed) return;
      if (isPasskeyCancelled(error)) {
        this.notice.set('Puedes volver a intentar agregar la passkey.');
        this.focus('#passkey-password');
      } else {
        const problem = toBffError(error);
        this.formError.set(problem.message);
        this.focus('#passkey-form-error');
      }
    }
  }

  private async register(name: string, currentPassword: string): Promise<void> {
    const { ceremonyId, publicKey } = await firstValueFrom(
      this.passkeys.beginRegistration({ name, currentPassword }),
    );
    this.abort.signal.throwIfAborted();
    const credential = await this.webAuthn.create(publicKey, this.abort.signal);
    this.abort.signal.throwIfAborted();
    await firstValueFrom(
      this.passkeys.finishRegistration({ ceremonyId, credential: { ...credential } }),
    );
  }

  private focus(selector: string): void {
    if (this.destroy.destroyed) return;
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
