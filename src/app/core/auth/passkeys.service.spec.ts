import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { LOGIN_TIMING } from './auth.service';
import { PasskeysService } from './passkeys.service';

const CONFIG_URL = `${environment.bffBaseUrl}/bff/auth/passkeys/config`;

function setup() {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: LOGIN_TIMING, useValue: { slowHintAfterMs: 1000, timeoutMs: 10000 } },
    ],
  });
  return {
    service: TestBed.inject(PasskeysService),
    controller: TestBed.inject(HttpTestingController),
  };
}

describe('PasskeysService availability', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it('is enabled when the BFF is configured for the origin being served', () => {
    const { service, controller } = setup();

    controller.expectOne(CONFIG_URL).flush({ enabled: true, origin: window.location.origin });

    expect(service.enabled()).toBe(true);
  });

  it('is disabled when the BFF is configured for another origin', () => {
    const { service, controller } = setup();

    controller.expectOne(CONFIG_URL).flush({ enabled: true, origin: 'https://otro.example.test' });

    expect(service.enabled()).toBe(false);
  });

  it('is disabled when the BFF has passkeys off', () => {
    const { service, controller } = setup();

    controller.expectOne(CONFIG_URL).flush({ enabled: false, origin: null });

    expect(service.enabled()).toBe(false);
  });

  it('is disabled when the configuration cannot be read', () => {
    const { service, controller } = setup();

    controller.expectOne(CONFIG_URL).error(new ProgressEvent('error'));

    expect(service.enabled()).toBe(false);
  });
});
