import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PremiumButton } from '../src/components/ui/PremiumButton';
import { SeverityBadge } from '../src/components/ui/SeverityBadge';
import { StatusBadge } from '../src/components/ui/StatusBadge';

describe('UI Primitives & Badges', () => {
  it('renders PremiumButton with children and handles variant classes', () => {
    render(<PremiumButton variant="danger">Quarantine Host</PremiumButton>);
    const button = screen.getByRole('button', { name: /quarantine host/i });
    expect(button).toBeInTheDocument();
    expect(button.className).toContain('bg-red-950');
  });

  it('renders SeverityBadge for CRITICAL severity with correct text and no emojis', () => {
    render(<SeverityBadge severity="CRITICAL" />);
    expect(screen.getByText(/critical/i)).toBeInTheDocument();
    // Verify no emoji in badge
    const badge = screen.getByText(/critical/i).parentElement;
    expect(badge?.textContent).not.toMatch(/[\uD800-\uDBFF][\uDC00-\uDFFF]/);
  });

  it('renders StatusBadge for INVESTIGATING status correctly', () => {
    render(<StatusBadge status="INVESTIGATING" />);
    expect(screen.getByText(/investigating/i)).toBeInTheDocument();
  });
});

