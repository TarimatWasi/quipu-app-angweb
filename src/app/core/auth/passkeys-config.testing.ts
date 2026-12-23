import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

const CONFIG_PATH = '/bff/auth/passkeys/config';

/**
 * The shell and the login ask the BFF whether passkeys are on. A spec that is not about them answers
 * «off» before it verifies that no request is left open.
 */
export function answerPasskeysOff(): void {
  const http = TestBed.inject(HttpTestingController);
  for (const request of http.match((req) => req.url.endsWith(CONFIG_PATH))) {
    if (!request.cancelled) request.flush({ enabled: false, origin: null });
  }
}
