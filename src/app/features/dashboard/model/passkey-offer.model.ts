/** What the passkey offer card shows; the page builds it from the store and the card only draws it. */
export interface PasskeyOfferView {
  readonly visible: boolean;
  readonly adding: boolean;
  readonly askPassword: boolean;
  readonly busy: boolean;
  readonly name: string;
  readonly password: string;
  readonly message: string;
}
