import { describe, expect, it } from 'vitest';
import { toCsv } from './csv';

describe('CSV export safety', () => {
  it('neutralizes spreadsheet formulas in untrusted text', () => {
    expect(toCsv([['=1+1'], ['+CMD'], ['-1+1'], ['@SUM(A1:A2)']])).toBe(
      "'=1+1\r\n'+CMD\r\n'-1+1\r\n'@SUM(A1:A2)\r\n",
    );
  });

  it('preserves numeric cells and RFC 4180 escaping', () => {
    expect(toCsv([[-1.5, '-2.50', '+3.5', '1e-3'], ['A, B', 'say "hello"']])).toBe(
      '-1.5,-2.50,+3.5,1e-3\r\n"A, B","say ""hello"""\r\n',
    );
  });
});
