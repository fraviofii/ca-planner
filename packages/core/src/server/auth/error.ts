/** Erro que pode ser mostrado a quem chamou. */
export class AccountError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}
