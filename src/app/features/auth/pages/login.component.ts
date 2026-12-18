import { LatestRequest } from '@shared/data/latest-request';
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
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  disabled,
  FieldTree,
  form,
  FormField,
  FormRoot,
  required,
  validate,
} from '@angular/forms/signals';
import type { MatDialogRef } from '@angular/material/dialog';
import { ActivatedRoute, convertToParamMap, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthShellComponent } from '@shared/auth-shell/auth-shell.component';
import { PageNoticeComponent } from '@shared/ui/page-notice/page-notice.component';
import { firstError, focusFirstProblem, focusWhenInvalid } from '@shared/forms/form-feedback';
import { FORM_PAGE_STYLES } from '@shared/forms/form-page.styles';
import { PasskeysService } from '@core/auth/passkeys.service';
import { isPasskeyCancelled, WebAuthn } from '@core/auth/webauthn';
import { AuthService, DocumentType, LOGIN_TIMING } from '@core/auth/auth.service';
import { AccountLock, BffError, toBffError } from '@core/http/bff-error';
import type { AccountLockedDialogComponent } from '../components/account-locked-dialog.component';
import { LockCountdown } from '../components/lock-countdown';
import { FieldControlDirective } from '@shared/ui/form-field/field-control.directive';
import { FormFieldComponent } from '@shared/ui/form-field/form-field.component';
import { safeReturnUrl } from '../model/return-url';

interface LoginModel {
  documentType: DocumentType;
  documentNumber: string;
  password: string;
}

/** What the login has to say about how the person got here; only one is shown at a time. */
type ArrivalNotice = 'expired' | 'signedOut' | 'updated';

const DOCUMENT_TYPES: readonly { readonly value: DocumentType; readonly label: string }[] = [
  { value: 'DNI', label: 'DNI' },
  { value: 'CE', label: 'Carné de extranjería' },
  { value: 'PASSPORT', label: 'Pasaporte' },
];

@Component({
  selector: 'app-login',
  imports: [
    FieldControlDirective,
    FormFieldComponent,
    AuthShellComponent,
    FormRoot,
    FormField,
    PageNoticeComponent,
    RouterLink,
  ],
  templateUrl: './login.component.html',
  // The layout is the one of every access form; here only how the lock notice lays out its icon.
  styles: [
    FORM_PAGE_STYLES,
    `
      .lock {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 0.875rem;
      }
      .lock svg {
        margin-top: 2px;
      }
      .lock div {
        display: grid;
        gap: 0.375rem;
      }
      .lock p {
        margin: 0;
      }
      .lock-title {
        font-weight: 700;
      }
      .lock a {
        color: inherit;
      }
      .time {
        font-size: var(--quipu-texto-intro-size);
        font-variant-numeric: tabular-nums;
      }
    `,
  ],
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly passkeys = inject(PasskeysService);
  private readonly webAuthn = inject(WebAuthn);
  private readonly passkeyAbort = new AbortController();
  private readonly router = inject(Router);
  private readonly timing = inject(LOGIN_TIMING);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly documentTypes = DOCUMENT_TYPES;
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, {
    initialValue: convertToParamMap({}),
  });
  /**
   * Why the person is here (TAR-245): `?expired=1` from the session-expired interceptor, `?signedOut=1`
   * from «Salir», `?updated=1` from the recovery flow once the password is saved. The lock of the
   * account says more than any of them, so while it shows (or its end does) none is shown.
   */
  protected readonly arrivalNotice = computed<ArrivalNotice | null>(() => {
    if (this.countdown.active() || this.unlocked()) {
      return null;
    }
    const params = this.params();
    const notices: readonly ArrivalNotice[] = ['expired', 'signedOut', 'updated'];
    return notices.find((notice) => params.get(notice) === '1') ?? null;
  });
  protected readonly passkeyAvailable = computed(
    () => this.passkeys.enabled() && this.webAuthn.supported(),
  );
  protected readonly passkeyPending = signal(false);
  protected readonly passkeyStatus = signal('');
  protected readonly serverError = signal<string | null>(null);
  /** True when the server is taking long enough to explain why (free hosting wakes up slowly). */
  protected readonly slow = signal(false);
  /** The lock of the account (TAR-131): the banner, the disabled form and what is read aloud. */
  protected readonly countdown = new LockCountdown();
  /** Shown from the moment the lock ends until the next attempt. */
  protected readonly unlocked = signal(false);
  private lockDialog: MatDialogRef<AccountLockedDialogComponent> | undefined;
  private readonly lockRequest = new LatestRequest();
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.countdown.stop();
      this.passkeyAbort.abort();
    });
  }

  private readonly model = signal<LoginModel>({
    documentType: 'DNI',
    documentNumber: '',
    password: '',
  });

  protected readonly loginForm = form(
    this.model,
    (path) => {
      // A locked account cannot try: the fields stay as they were and the form is closed.
      disabled(path, { when: () => this.countdown.active() });
      required(path.documentNumber, { message: 'Ingresa tu número de documento' });
      // Spaces only: passes required (not empty) but is not a document number.
      validate(path.documentNumber, ({ value }) =>
        value() !== '' && value().trim() === ''
          ? { kind: 'blank', message: 'Ingresa tu número de documento' }
          : undefined,
      );
      required(path.password, { message: 'Ingresa tu contraseña' });
    },
    {
      submission: {
        action: () => this.login(),
        onInvalid: focusWhenInvalid(this.host, this.injector, 'login-error'),
      },
    },
  );

  protected readonly documentTypeError = computed(() => firstError(this.loginForm.documentType));
  protected readonly documentNumberError = computed(() =>
    firstError(this.loginForm.documentNumber),
  );
  protected readonly passwordError = computed(() => firstError(this.loginForm.password));

  /** Runs when the form is valid. A failure comes back as errors, so the form stays editable. */
  private async login() {
    if (this.countdown.active() || this.passkeyPending()) {
      return undefined;
    }
    this.serverError.set(null);
    this.passkeyStatus.set('');
    this.unlocked.set(false);
    const hint = setTimeout(() => {
      this.slow.set(true);
    }, this.timing.slowHintAfterMs);
    try {
      const { documentType, documentNumber, password } = this.model();
      await firstValueFrom(
        this.auth.login({ documentType, documentNumber: documentNumber.trim(), password }),
      );
    } catch (error: unknown) {
      return this.failure(toBffError(error));
    } finally {
      clearTimeout(hint);
      this.slow.set(false);
    }
    await this.enter();
    return undefined;
  }

  protected async loginWithPasskey(): Promise<void> {
    if (this.passkeyPending() || this.loginForm().submitting()) return;
    this.passkeyPending.set(true);
    this.serverError.set(null);
    this.passkeyStatus.set('Preparando el acceso con passkey…');
    const signal = this.passkeyAbort.signal;
    try {
      const { ceremonyId, publicKey } = await firstValueFrom(this.passkeys.beginLogin());
      signal.throwIfAborted();
      const credential = await this.webAuthn.get(publicKey, signal);
      signal.throwIfAborted();
      await firstValueFrom(
        this.auth.loginWithPasskey({ ceremonyId, credential: { ...credential } }),
      );
      signal.throwIfAborted();
      await this.enter();
    } catch (error: unknown) {
      if (this.destroyRef.destroyed) return;
      if (isPasskeyCancelled(error)) {
        this.passkeyStatus.set('Puedes volver a intentar o ingresar con tu contraseña.');
        this.focusOnNextRender('#login-passkey');
      } else {
        this.passkeyStatus.set('');
        this.serverError.set(
          'No pudimos iniciar sesión con la passkey. Vuelve a intentarlo o usa tu contraseña.',
        );
        focusFirstProblem(this.host, this.injector, 'login-error');
      }
    } finally {
      this.passkeyPending.set(false);
    }
  }

  private enter(): Promise<boolean> {
    return this.router.navigateByUrl(safeReturnUrl(this.params().get('returnUrl')) ?? '/home');
  }

  private failure({ code, message, field, lock }: BffError) {
    if (code === 'AUTH_ACCOUNT_LOCKED' && lock) {
      this.lockAccount(lock);
      return undefined;
    }
    focusFirstProblem(this.host, this.injector, 'login-error');
    const target = code === 'VALIDATION_ERROR' ? this.fieldNamed(field) : null;
    if (target) {
      return [{ fieldTree: target, kind: 'server', message }];
    }
    this.serverError.set(message);
    return undefined;
  }

  /** SRS 17, AUTH_ACCOUNT_LOCKED: a dialog the moment it happens, then a banner while it lasts. */
  private lockAccount(lock: AccountLock) {
    if (this.destroyRef.destroyed) return;
    const request = this.lockRequest.begin();
    this.countdown.start(lock, () => {
      this.unlock();
    });
    void this.showLockDialog(request);
  }

  private async showLockDialog(request: number): Promise<void> {
    try {
      const { openAccountLockedDialog } =
        await import('../components/account-locked-dialog.component');
      if (!this.lockRequest.isCurrent(request) || !this.countdown.active()) return;
      const dialog = openAccountLockedDialog(this.injector, this.countdown);
      this.lockDialog = dialog;
      dialog
        .afterClosed()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          if (this.countdown.active()) this.focusOnNextRender('#lock-banner');
        });
    } catch {
      // If the chunk cannot load, the existing banner still explains the lock and offers recovery.
      if (this.lockRequest.isCurrent(request) && this.countdown.active()) {
        this.focusOnNextRender('#lock-banner');
      }
    }
  }

  /**
   * The countdown reached zero: a dialog still open would trap the person over an enabled form, so
   * it closes; and a stale password is not worth keeping, so the form starts clean.
   */
  private unlock() {
    this.lockRequest.cancel();
    this.lockDialog?.close();
    this.lockDialog = undefined;
    this.model.update((value) => ({ ...value, password: '' }));
    this.unlocked.set(true);
    this.focusOnNextRender('#password');
  }

  private focusOnNextRender(selector: string) {
    afterNextRender(
      () => {
        this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
      },
      { injector: this.injector },
    );
  }

  private fieldNamed(name: string | undefined): FieldTree<string> | null {
    switch (name) {
      case 'documentType':
        return this.loginForm.documentType;
      case 'documentNumber':
        return this.loginForm.documentNumber;
      case 'password':
        return this.loginForm.password;
      default:
        return null;
    }
  }
}
