---
name: vercel-react-best-practices
description: "Vercel Engineering performance, composition, and architecture rules for React applications."
---

# Vercel React Best Practices

## 1. Eliminate Waterfalls (Critical)
- Fetch parallel data dependencies with `Promise.all` or independent TanStack Query hooks.
- Colocate data requirements with components to prevent parent bloat while avoiding cascade delays.
- Prefetch route assets and common query caches on hover or navigation intent.

## 2. Bundle Optimization (Critical)
- Avoid importing entire barrel files when specific submodule imports reduce tree-shaking overhead.
- Utilize React Router lazy loading (`React.lazy` with Suspense boundaries) for all non-critical route views.
- Isolate heavy charting (Apache ECharts) into dynamic or deferred render phases.

## 3. Client State & Re-render Optimization (Medium-High)
- Derive state during rendering rather than syncing state into extra `useEffect` blocks.
- Keep Zustand stores atomic or use granular selectors: `useStore(state => state.activeItem)`.
- Use memoization (`useMemo`, `useCallback`) strictly around expensive calculations or reference-sensitive context providers.

## 4. Layout Stability & Accessibility
- Prevent layout shift by specifying explicit skeleton heights for cards, metric blocks, and table headers.
- Ensure all interactive elements have visible focus rings (`focus-visible:ring-2 focus-visible:ring-indigo-500`).
- Ensure aria labels, roles, and keyboard navigation (`Enter`, `Space`, `ArrowKeys`, `Escape`) function reliably.

