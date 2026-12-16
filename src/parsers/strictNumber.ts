/**
 * Strict decimal number parsing for the CCSDS text parsers.
 *
 * `parseFloat` accepts trailing garbage ("1.5abc" gives 1.5); this accepts only a whole decimal
 * literal: optional sign, digits with an optional fractional part (or a leading dot), and an
 * optional exponent, with surrounding whitespace ignored.
 */
const STRICT_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u;

/**
 * Parse a whole decimal literal.
 * @param text The text to parse.
 * @returns The number, or NaN when the text is not entirely a valid number.
 */
export const parseStrictFloat = (text: string): number => {
  const trimmed = text.trim();

  return STRICT_NUMBER.test(trimmed) ? Number(trimmed) : NaN;
};
