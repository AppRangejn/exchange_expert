import { diffBooks } from '../src/live-book/book-delta';

const level = (price: string, quantity: string) => ({ price, quantity });

describe('changes between two books', () => {
  const before = {
    seq: 5,
    bids: [level('99.00', '1'), level('98.00', '2')],
    asks: [level('101.00', '3')],
  };

  it('carries only new, changed and gone levels', () => {
    const after = {
      seq: 6,
      bids: [level('99.00', '1'), level('97.00', '4')],
      asks: [level('101.00', '1')],
    };
    expect(diffBooks(before, after)).toEqual({
      prevSeq: 5,
      seq: 6,
      bids: [level('97.00', '4'), level('98.00', '0')],
      asks: [level('101.00', '1')],
    });
  });

  it('is empty when nothing changed', () => {
    expect(diffBooks(before, { ...before, seq: 6 })).toMatchObject({ bids: [], asks: [] });
  });
});
