import { DOCUMENT } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, Observable, of, timeout } from 'rxjs';
import type { components, operations } from '@core/api/bff.generated';
import { BFF_BASE_URL } from '@core/config/bff-base-url';
import { CsrfBootstrapService } from '@core/http/csrf-bootstrap.service';
import { LOGIN_TIMING } from './auth.service';

type Schemas = components['schemas'];
export type Passkey = Schemas['Passkey'];
export type PasskeyList = Schemas['PasskeyList'];
type Configuration =
  operations['passkeyConfiguration']['responses'][200]['content']['application/json'];

const HOSTS = ['quipu.tarimatwasi.com', 'quipu-dev.tarimatwasi.com'];

@Injectable({ providedIn: 'root' })
export class PasskeysService {
  private readonly http = inject(HttpClient);
  private readonly csrf = inject(CsrfBootstrapService);
  private readonly timing = inject(LOGIN_TIMING);
  private readonly base = `${inject(BFF_BASE_URL)}/bff/auth/passkeys`;
  private readonly location = inject(DOCUMENT).location;

  readonly enabled = toSignal(this.availability(), { initialValue: false });

  beginLogin(): Observable<Schemas['PasskeyRequestOptions']> {
    return this.post('/login/options', null);
  }

  beginRegistration(
    body: Schemas['PasskeyRegistrationRequest'],
  ): Observable<Schemas['PasskeyCreationOptions']> {
    return this.post('/registration/options', body);
  }

  finishRegistration(body: Schemas['PasskeyRegistrationVerification']): Observable<Passkey> {
    return this.post('/registration/verify', body);
  }

  list(): Observable<PasskeyList> {
    return this.http.get<PasskeyList>(this.base).pipe(timeout({ first: this.timing.timeoutMs }));
  }

  revoke(id: string, body: Schemas['PasskeyPassword']): Observable<null> {
    return this.post(`/${encodeURIComponent(id)}/revoke`, body);
  }

  private availability(): Observable<boolean> {
    if (this.location.protocol !== 'https:' || !HOSTS.includes(this.location.host))
      return of(false);
    return this.http.get<Configuration>(`${this.base}/config`).pipe(
      timeout({ first: this.timing.timeoutMs }),
      map((settings) => settings.enabled && settings.origin === this.location.origin),
      catchError(() => of(false)),
    );
  }

  private post<T>(path: string, body: unknown): Observable<T> {
    return this.csrf
      .protect(() => this.http.post<T>(this.base + path, body))
      .pipe(timeout({ first: this.timing.timeoutMs }));
  }
}
