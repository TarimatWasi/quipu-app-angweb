import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { PasskeyOfferView } from '../model/passkey-offer.model';

/** The optional passkey offer on the home. It draws what the page gives it and reports the clicks. */
@Component({
  selector: 'app-passkey-offer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view().visible) {
      <section class="passkey-offer" aria-labelledby="passkey-offer-title">
        <h2 id="passkey-offer-title">¿Entrar también con tu dispositivo?</h2>
        @if (!view().adding) {
          <p>
            Puedes entrar sin contraseña con la huella o el PIN de este dispositivo. Es opcional:
            puedes activarlo después desde Seguridad.
          </p>
          <div class="actions">
            <button class="quipu-button quipu-button--primary" type="button" (click)="start.emit()">
              Agregar passkey
            </button>
            <button
              class="quipu-button"
              type="button"
              [disabled]="view().busy"
              (click)="later.emit()"
            >
              Ahora no
            </button>
          </div>
        } @else {
          <form novalidate (submit)="$event.preventDefault(); submitted.emit()">
            <label for="offer-name">Nombre de la passkey</label>
            <input
              id="offer-name"
              class="quipu-input"
              maxlength="80"
              [value]="view().name"
              (input)="nameChange.emit(valueOf($event))"
            />
            @if (view().askPassword) {
              <label for="offer-password">Contraseña actual</label>
              <input
                id="offer-password"
                class="quipu-input"
                type="password"
                autocomplete="current-password"
                maxlength="128"
                [value]="view().password"
                (input)="passwordChange.emit(valueOf($event))"
              />
            }
            @if (view().message; as text) {
              <p class="quipu-alert" role="alert">{{ text }}</p>
            }
            <div class="actions">
              <button
                class="quipu-button quipu-button--primary"
                type="submit"
                [disabled]="view().busy"
              >
                Agregar
              </button>
              <button
                class="quipu-button"
                type="button"
                [disabled]="view().busy"
                (click)="dismissForm.emit()"
              >
                Cancelar
              </button>
            </div>
          </form>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .passkey-offer {
      margin: 1rem 0;
      padding: 1rem;
      border: 1px solid currentColor;
      border-radius: 0.5rem;
    }
    .actions {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      margin-top: 0.75rem;
    }
    input {
      display: block;
      margin: 0.25rem 0 0.75rem;
    }
  `,
})
export class PasskeyOfferComponent {
  readonly view = input.required<PasskeyOfferView>();
  readonly start = output();
  readonly later = output();
  readonly dismissForm = output();
  readonly submitted = output();
  readonly nameChange = output<string>();
  readonly passwordChange = output<string>();

  protected valueOf(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
