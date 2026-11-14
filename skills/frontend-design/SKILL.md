---
name: frontend-design
description: "Expert guidelines for building distinctive, production-grade, Apple/macOS-inspired user interfaces with intentional typography, restrained palettes, and high information density."
---

# Frontend Design Guidelines — Apple & Enterprise SOC Standard

## 1. Visual Philosophy & Tone
- **Aesthetic**: Premium, dark graphite default with immaculate light mode. Think macOS Sonoma/Sequoia system utilities meets Bloomberg/Palantir precision.
- **Surface Elevation**: Layered neutral surfaces (`#090A0F`, `#12151D`, `#191D28`, `#232838`). Never use flat black or blown-out white.
- **Borders & Dividers**: Sub-pixel thin borders (`border-white/[0.08]` in dark mode, `border-black/[0.08]` in light mode).
- **Accents**: Restrained, semantic palette. One primary accent (Deep Indigo / Electric Azure), with strict semantic status tokens:
  - Critical: Crimson Red (`#EF4444` / dark surface `#450A0A` with 1px border `#7F1D1D`)
  - High: Deep Orange (`#F97316`)
  - Medium: Amber (`#F59E0B`)
  - Low / Info: Sky/Cyan (`#0EA5E9`)
  - Success / Safe: Emerald (`#10B981`)
- **Strict Prohibition**: Absolutely zero emojis or smileys in the UI. All visual representations must use SVG iconography (Lucide React) or crisp data visualizations.

## 2. Information Density & Typography
- **Font Stack**: Clean, proportional sans-serif (`Inter`, `system-ui`, `-apple-system`, `BlinkMacSystemFont`, `SF Pro Display`, `sans-serif`).
- **Data Tables**: High density, legible contrast, tabular figures (`font-mono` / `tabular-nums` for timestamps, IP addresses, hashes, and metrics).
- **Visual Hierarchy**: 
  - Primary metric numbers: bold 24px-32px with subtle tracking.
  - Page titles: 20px-24px medium/semibold.
  - Section headers: 13px uppercase tracking-wider text-neutral-400.
  - Table rows: 12px-13px compact padding (py-2 px-3).

## 3. Motion & Micro-interactions
- Use Motion for React (`framer-motion`) with calibrated spring curves (`type: "spring", damping: 25, stiffness: 300`).
- Every animation must communicate state change, data arrival, or spatial context.
- Respect `prefers-reduced-motion` at all times.

