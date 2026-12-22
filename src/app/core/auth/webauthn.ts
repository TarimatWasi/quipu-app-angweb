import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';

function decode(encoded: string): Uint8Array<ArrayBuffer> {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function encode(value: ArrayBuffer): string {
  const binary = Array.from(new Uint8Array(value), (byte) => String.fromCharCode(byte)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function descriptors(
  entries: PublicKeyCredentialDescriptorJSON[] | undefined,
): PublicKeyCredentialDescriptor[] | undefined {
  return entries?.map(({ id }) => ({ id: decode(id), type: 'public-key' }));
}

function creationOptions(
  options: PublicKeyCredentialCreationOptionsJSON,
): PublicKeyCredentialCreationOptions {
  return {
    rp: options.rp,
    user: { ...options.user, id: decode(options.user.id) },
    challenge: decode(options.challenge),
    pubKeyCredParams: options.pubKeyCredParams,
    timeout: options.timeout,
    excludeCredentials: descriptors(options.excludeCredentials),
    authenticatorSelection: { ...options.authenticatorSelection, requireResidentKey: true },
    attestation: 'none',
  };
}

function requestOptions(
  options: PublicKeyCredentialRequestOptionsJSON,
): PublicKeyCredentialRequestOptions {
  return {
    challenge: decode(options.challenge),
    rpId: options.rpId,
    timeout: options.timeout,
    allowCredentials: descriptors(options.allowCredentials),
    userVerification: 'required',
  };
}

export function isPasskeyCancelled(error: unknown): boolean {
  return error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name);
}

@Injectable({ providedIn: 'root' })
export class WebAuthn {
  private readonly browser = inject(DOCUMENT).defaultView;

  supported(): boolean {
    return Boolean(
      this.browser?.isSecureContext &&
      typeof PublicKeyCredential !== 'undefined' &&
      this.browser.navigator.credentials,
    );
  }

  async create(
    options: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<
    Pick<RegistrationResponseJSON, 'id' | 'rawId' | 'type' | 'clientExtensionResults'> & {
      response: Pick<
        AuthenticatorAttestationResponseJSON,
        'clientDataJSON' | 'attestationObject' | 'transports'
      >;
    }
  > {
    const credentials = this.browser?.navigator.credentials;
    if (!credentials) throw new Error('WebAuthn unavailable');
    const wire = options as unknown as PublicKeyCredentialCreationOptionsJSON;
    const publicKey =
      typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function'
        ? PublicKeyCredential.parseCreationOptionsFromJSON(wire)
        : creationOptions(wire);
    const credential = await credentials.create({ publicKey, signal });
    if (
      !(credential instanceof PublicKeyCredential) ||
      !(credential.response instanceof AuthenticatorAttestationResponse)
    ) {
      throw new DOMException('Passkey cancelled', 'NotAllowedError');
    }
    const response = credential.response;
    return {
      ...this.common(credential),
      response: {
        clientDataJSON: encode(response.clientDataJSON),
        attestationObject: encode(response.attestationObject),
        transports: response.getTransports(),
      },
    };
  }

  async get(
    options: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<AuthenticationResponseJSON> {
    const credentials = this.browser?.navigator.credentials;
    if (!credentials) throw new Error('WebAuthn unavailable');
    const wire = options as unknown as PublicKeyCredentialRequestOptionsJSON;
    const publicKey =
      typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function'
        ? PublicKeyCredential.parseRequestOptionsFromJSON(wire)
        : requestOptions(wire);
    const credential = await credentials.get({ publicKey, signal });
    if (
      !(credential instanceof PublicKeyCredential) ||
      !(credential.response instanceof AuthenticatorAssertionResponse)
    ) {
      throw new DOMException('Passkey cancelled', 'NotAllowedError');
    }
    const response = credential.response;
    return {
      ...this.common(credential),
      response: {
        clientDataJSON: encode(response.clientDataJSON),
        authenticatorData: encode(response.authenticatorData),
        signature: encode(response.signature),
        ...(response.userHandle && { userHandle: encode(response.userHandle) }),
      },
    };
  }

  private common(credential: PublicKeyCredential) {
    return {
      id: credential.id,
      rawId: encode(credential.rawId),
      type: credential.type,
      clientExtensionResults: {},
    };
  }
}
