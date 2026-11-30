// Invented mail. Addresses use the reserved example.com / example.org domains.
export interface Message {
  id: string;
  from: string;
  fromAddress: string;
  subject: string;
  date: string;
  body: string[];
}

export const MESSAGES: Message[] = [
  { id: 'm-1005', from: 'Lena Fischer', fromAddress: 'lena.fischer@example.com', subject: 'Printer on floor 3 keeps jamming',
    date: 'Nov 27, 2026',
    body: [
      'Hi team,',
      'The shared printer next to the kitchen on floor 3 (asset tag PR-3301) has jammed on every print job since Monday morning. Paper gets stuck in tray 2 and the display shows error E-204.',
      'About 15 people rely on it, so this is fairly urgent. Could someone from IT take a look today?',
      'Thanks, Lena',
    ] },
  { id: 'm-1004', from: 'Demo Portal', fromAddress: 'no-reply@example.org', subject: 'Your October statement is ready',
    date: 'Nov 26, 2026', body: ['Your statement for October 2026 is now available in Demo Portal under Statements.'] },
  { id: 'm-1003', from: 'Omar Haddad', fromAddress: 'omar.haddad@example.com', subject: 'Team lunch on Thursday',
    date: 'Nov 25, 2026', body: ['Hi all,', 'Lunch is booked for 12:30 on Thursday at the noodle place on Elm Street.', 'Omar'] },
  { id: 'm-1002', from: 'Facilities', fromAddress: 'facilities@example.org', subject: 'Office closed on Friday',
    date: 'Nov 24, 2026', body: ['The office will be closed on Friday for floor maintenance. Please work from home.'] },
  { id: 'm-1001', from: 'Priya Nair', fromAddress: 'priya.nair@example.com', subject: 'Slides for the review',
    date: 'Nov 23, 2026', body: ['Here are the slides for next week. Comments welcome before Wednesday.', 'Priya'] },
];

export const messageById = (id: string): Message | undefined => MESSAGES.find((m) => m.id === id);
