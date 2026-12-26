/**
 * Uma regra recusou o pedido. A mensagem pode ser mostrada a quem pediu, e `status` é o HTTP
 * correspondente; quem não fala HTTP usa só a mensagem.
 */
export class OperationError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}
