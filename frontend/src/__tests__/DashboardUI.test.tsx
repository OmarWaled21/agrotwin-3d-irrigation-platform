import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AgroTwinDashboard } from '@/components/AgroTwinDashboard';
import { createFarmApiClient } from '@/services/farmApi';

const UNICODE_EMOJI_REGEX = /\p{Extended_Pictographic}/u;

describe('AgroTwinDashboard UI & Interaction Tests', () => {
  it('renders all 4 crop zones, 3 fertigation tanks, and zero Unicode emojis in DOM', async () => {
    const client = createFarmApiClient({ preferOffline: true });
    render(<AgroTwinDashboard client={client} />);

    expect(await screen.findByTestId('zone-card-ZONE-A')).toBeInTheDocument();
    expect(screen.getByTestId('zone-card-ZONE-B')).toBeInTheDocument();
    expect(screen.getByTestId('zone-card-ZONE-C')).toBeInTheDocument();
    expect(screen.getByTestId('zone-card-ZONE-D')).toBeInTheDocument();

    expect(screen.getByTestId('tank-card-TANK-EC-1')).toBeInTheDocument();
    expect(screen.getByTestId('tank-card-TANK-EC-2')).toBeInTheDocument();
    expect(screen.getByTestId('tank-card-TANK-PH-1')).toBeInTheDocument();

    // Wait for async dynamic 3D canvas load to settle before inspecting DOM
    await screen.findByTestId('farm-3d-canvas', {}, { timeout: 10000 });

    // Verify strict no-emoji rule across the entire rendered text tree
    const domText = document.body.textContent ?? '';
    expect(UNICODE_EMOJI_REGEX.test(domText)).toBe(false);
  }, 15000);

  it('toggles between 3D Digital Twin and 2D Hydraulic CAD views', async () => {
    const user = userEvent.setup();
    const client = createFarmApiClient({ preferOffline: true });
    render(<AgroTwinDashboard client={client} />);

    // Default view is 3D Digital Twin (loaded via next/dynamic)
    expect(
      await screen.findByTestId('farm-3d-canvas', {}, { timeout: 10000 }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('hydraulic-cad-view')).not.toBeInTheDocument();

    // Switch to 2D Hydraulic CAD view
    await user.click(screen.getByRole('tab', { name: /2D Hydraulic CAD/i }));
    expect(screen.getByTestId('hydraulic-cad-view')).toBeInTheDocument();
    expect(screen.getByText('MV-01')).toBeInTheDocument();
    expect(screen.getByText('SV-01')).toBeInTheDocument();
    expect(screen.getByText('SV-10')).toBeInTheDocument();
    expect(screen.getByText('PUMP-VFD-01')).toBeInTheDocument();

    // Switch back to 3D Digital Twin
    await user.click(screen.getByRole('tab', { name: /3D Digital Twin/i }));
    expect(await screen.findByTestId('farm-3d-canvas')).toBeInTheDocument();
  }, 15000);

  it('triggers zone irrigation and reflects active hydraulic state and zone status', async () => {
    const user = userEvent.setup();
    const client = createFarmApiClient({ preferOffline: true });
    render(<AgroTwinDashboard client={client} />);

    // Pause automatic tick loop for deterministic manual step verification
    await user.click(screen.getByRole('button', { name: /Pause/i }));

    expect(screen.getByTestId('zone-status-ZONE-A')).toHaveTextContent('STANDBY');
    expect(screen.getByTestId('fsm-active-state')).toHaveTextContent('IDLE');

    await user.click(screen.getByRole('button', { name: /Irrigate ZONE-A/i }));

    await waitFor(() => {
      expect(screen.getByTestId('zone-status-ZONE-A')).toHaveTextContent('IRRIGATING');
      expect(screen.getByTestId('fsm-active-state')).toHaveTextContent('PRE_CHECK');
    });

    // Step simulation deterministically through opening main valves -> opening sub valves
    const stepBtn = screen.getByRole('button', { name: /Step/i });
    await user.click(stepBtn);
    await waitFor(() => {
      expect(screen.getByTestId('fsm-active-state')).toHaveTextContent('OPENING_MAIN_VALVES');
    });
  }, 10000);

  it('triggers E-STOP, shows SAFE_STOP/E-STOP banner, and recovers on Reset Safety', async () => {
    const user = userEvent.setup();
    const client = createFarmApiClient({ preferOffline: true });
    render(<AgroTwinDashboard client={client} />);

    await user.click(screen.getByRole('button', { name: /Pause/i }));
    await user.click(screen.getByRole('button', { name: /Irrigate ZONE-B/i }));
    await waitFor(() => {
      expect(screen.getByTestId('zone-status-ZONE-B')).toHaveTextContent('IRRIGATING');
    });

    await user.click(screen.getByRole('button', { name: /^E-STOP$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('fsm-active-state')).toHaveTextContent('SAFE_STOP');
      expect(screen.getByTestId('safety-estop-banner')).toHaveTextContent(
        /SAFE_STOP \/ E-STOP ENGAGED/i,
      );
      expect(screen.getByTestId('zone-status-ZONE-B')).toHaveTextContent('STANDBY');
    });

    // Reset Safety restores IDLE and clears banner
    await user.click(screen.getByRole('button', { name: /Reset Safety/i }));

    await waitFor(() => {
      expect(screen.getByTestId('fsm-active-state')).toHaveTextContent('IDLE');
      expect(screen.queryByTestId('safety-estop-banner')).not.toBeInTheDocument();
    });
  }, 10000);

  it('switches fertigation recipe and updates target EC/pH and NPK profile', async () => {
    const user = userEvent.setup();
    const client = createFarmApiClient({ preferOffline: true });
    render(<AgroTwinDashboard client={client} />);

    await user.click(screen.getByRole('button', { name: /Pause/i }));
    expect(screen.getByText(/Target EC 1\.85 mS\/cm/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Fruiting/i }));

    await waitFor(() => {
      expect(screen.getByText(/Target EC 2\.45 mS\/cm/i)).toBeInTheDocument();
      expect(screen.getByText(/Target pH 6\.2/i)).toBeInTheDocument();
      expect(screen.getByText(/NPK 12-12-36 \+ Ca/i)).toBeInTheDocument();
    });

    // Re-check zero emojis after state transitions
    const domText = document.body.textContent ?? '';
    expect(UNICODE_EMOJI_REGEX.test(domText)).toBe(false);
  }, 10000);
});
