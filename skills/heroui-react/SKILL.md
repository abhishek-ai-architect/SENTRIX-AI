---
name: heroui-react
description: "Guidelines and patterns for integrating and wrapping HeroUI / NextUI components cleanly in modern React applications."
---

# HeroUI React Component Guidelines

## 1. Unified Theme Extension
- Configure HeroUI provider at application root with custom dark/light theme definitions.
- Map custom design tokens (`background`, `surface`, `border`, `content`, `accent`) directly to HeroUI color scales.

## 2. Reusable Component Layer
- Build an enterprise wrapper layer around HeroUI primitives:
  - `PremiumButton`: handles loading spinners, variants (primary, secondary, danger, ghost), icons, and keyboard focus.
  - `PremiumCard`: consistent subtle borders, backdrop blur, header/body/footer divisions, and hover highlights.
  - `PremiumModal`: keyboard escape handling, focus traps, backdrop blur, animated entrance/exit.
  - `ConfirmDialog`: typed destructive/warning action confirmations with explicit danger messaging.
  - `StatusBadge` & `SeverityBadge`: semantic chip styling with matching icon and colored dot indicator.
  - `DataTable`: TanStack Table integration with HeroUI pagination and cell rendering.

## 3. Safe Fallbacks and Peer Dependencies
- Wrap third-party primitives cleanly so application code is decoupled from low-level API changes.
- Ensure strict TypeScript typing on all component props.

