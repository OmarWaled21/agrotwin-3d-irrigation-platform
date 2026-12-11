import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'AgroTwin 3D | Precision Irrigation & Fertigation Digital Twin',
  description:
    'Interactive 3D Smart Farm Digital Twin with 14-state Hydraulic Safety FSM, 2D P&ID CAD Schematic, and FAO-56 Penman-Monteith ET0 telemetry.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#060a12] text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
