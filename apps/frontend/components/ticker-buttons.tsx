import { TICKERS } from '@/lib/instruments';

interface TickerButtonsProps {
  selected: string;
  onPick: (ticker: string) => void;
}

// quick choice of a demo instrument, the selected one is highlighted
export function TickerButtons({ selected, onPick }: TickerButtonsProps) {
  return (
    <>
      {TICKERS.map((t) => (
        // type="button": inside a form it must not send the form
        <button key={t} type="button" aria-pressed={t === selected} onClick={() => onPick(t)}>
          {t}
        </button>
      ))}
    </>
  );
}
