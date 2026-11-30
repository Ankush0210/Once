// Invented statements for Demo Portal. Latest first.
export interface Statement {
  id: string;
  period: string;
  issued: string;
  amount: number;
  lines: { date: string; description: string; amount: number }[];
}

export const STATEMENTS: Statement[] = [
  { id: 'st-2026-10', period: 'October 2026', issued: '2026-11-01', amount: 142.18,
    lines: [{ date: '2026-10-03', description: 'Service plan', amount: 99 }, { date: '2026-10-17', description: 'Extra storage', amount: 30 }, { date: '2026-10-31', description: 'Tax', amount: 13.18 }] },
  { id: 'st-2026-09', period: 'September 2026', issued: '2026-10-01', amount: 128.7,
    lines: [{ date: '2026-09-03', description: 'Service plan', amount: 99 }, { date: '2026-09-21', description: 'Support call', amount: 18 }, { date: '2026-09-30', description: 'Tax', amount: 11.7 }] },
  { id: 'st-2026-08', period: 'August 2026', issued: '2026-09-01', amount: 108.9,
    lines: [{ date: '2026-08-03', description: 'Service plan', amount: 99 }, { date: '2026-08-31', description: 'Tax', amount: 9.9 }] },
];

export const TICKET_CATEGORIES = ['Hardware', 'Software', 'Access', 'Other'] as const;
export const TICKET_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'] as const;

export function statementCsv(s: Statement): string {
  const rows = s.lines.map((l) => `${l.date},${l.description},${l.amount.toFixed(2)}`);
  return ['date,description,amount', ...rows, `${s.issued},Total,${s.amount.toFixed(2)}`].join('\n') + '\n';
}

export const statementCsvHref = (s: Statement): string => `data:text/csv;charset=utf-8,${encodeURIComponent(statementCsv(s))}`;
