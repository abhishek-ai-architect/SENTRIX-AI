---
name: web-design-guidelines
description: "Universal web design guidelines for contrast, typography, touch targets, keyboard navigation, and usability."
---

# Web Design Guidelines

## 1. Contrast & Readability
- All text meets WCAG AA standard (4.5:1 for body copy, 3:1 for large text).
- Muted secondary text uses calibrated opacity tokens (`text-neutral-400` on dark `#090A0F`, never unreadable dark gray).

## 2. Hit Targets & Keyboard Ergonomics
- Minimum interactive click/tap target size: 36x36px (or 44x44px for primary mobile touchpoints).
- Logical tab order matching visual flow across tables, modal dialogs, and navigation drawers.
- Dialogs trap focus on open and restore previous focus upon closing.

## 3. Feedback and System Visibility
- Immediate visual acknowledgement for all user actions (hover states, active press scales, loading spinners in buttons).
- Never hide progress: show determinate or indeterminate progress bars during AI agent analysis or batch ingestion.
- Maintain accurate connection status indications: distinguish strictly between "Live", "Reconnecting", and "Offline".

