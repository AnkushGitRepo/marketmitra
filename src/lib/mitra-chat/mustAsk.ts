// When the question card must be shown (#574). Models often ask "which holding?" in plain text although `ask_user` is offered,
// so the one unambiguous case is decided here and the tool call is forced. Deliberately narrow: English phrasing, first turn.

const UNNAMED_HOLDING =
  /\b(add(?:ing)?(?: more)? to|sell(?:ing)?|trim(?:ming)?|exit(?:ing)?|average(?: down| up)?(?: on| in)?|hold(?:ing)? on to|book(?:ing)? profits? (?:on|in|from))\s+(?:my|the)\s+(?:position|holding|stock|share|investment)s?\b(?!\s+(?:in|on|of)\b)/i;

export function asksAboutUnnamedHolding(text: string): boolean {
  return UNNAMED_HOLDING.test(text);
}

export interface MustAskInput {
  readonly text: string;
  /** User messages in the conversation, this one included. Later turns have context the model can use. */
  readonly userTurns: number;
  readonly holdings: number;
}

export function mustAskWhichHolding({ text, userTurns, holdings }: MustAskInput): boolean {
  return userTurns === 1 && holdings > 1 && asksAboutUnnamedHolding(text);
}
