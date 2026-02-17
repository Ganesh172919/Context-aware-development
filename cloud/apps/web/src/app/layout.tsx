import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ContextOS Cloud',
  description: 'Paid Cloud sync + dashboard for ContextOS (cad).'
};

export default function RootLayout(props: { children: React.ReactNode }): React.ReactNode {
  return (
    <html lang="en">
      <body>{props.children}</body>
    </html>
  );
}
