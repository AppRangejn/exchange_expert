import type { EngineStatus } from '@/lib/status/types';

interface EngineCardProps {
  engine: EngineStatus | null;
  number: number; // shown instead of the name when the server does not answer
}

// one matching engine and the instruments it works with
export function EngineCard({ engine, number }: EngineCardProps) {
  return (
    <section className="card">
      <h3>
        Сервер {engine?.instance ?? number}: {engine ? 'працює' : 'не відповідає'}
      </h3>
      {engine &&
        (engine.books.length === 0 ? (
          <p>Не веде жодного інструмента</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Інструмент</th>
                <th className="num">Рівнів купівлі</th>
                <th className="num">Рівнів продажу</th>
                <th className="num">Найкраща купівля</th>
                <th className="num">Найкращий продаж</th>
              </tr>
            </thead>
            <tbody>
              {engine.books.map((b) => (
                <tr key={b.instrument}>
                  <td>{b.instrument}</td>
                  <td className="num">{b.bidLevels}</td>
                  <td className="num">{b.askLevels}</td>
                  <td className="num">{b.bestBid ?? '—'}</td>
                  <td className="num">{b.bestAsk ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </section>
  );
}
