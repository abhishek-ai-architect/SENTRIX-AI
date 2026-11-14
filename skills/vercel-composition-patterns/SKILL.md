---
name: vercel-composition-patterns
description: "Advanced component composition patterns: compound components, slot patterns, and headless separation."
---

# Vercel Composition Patterns

## 1. Compound Components
- Build complex UI elements as compound components sharing context (e.g., `DataTable.Root`, `DataTable.Header`, `DataTable.Body`, `DataTable.Pagination`).
- Expose clear subcomponents rather than passing 20+ arbitrary boolean props to a monolithic element.

## 2. Inversion of Control & Slots
- Allow consumers to pass custom render slots for actions, icons, status badges, and cell formatters.
- Separate headless behavioral logic (custom hooks like `useIncidentStream`, `usePagination`, `useDebounce`) from visual presentation.

## 3. Polymorphic and Accessible Primitives
- Ensure components render semantic HTML elements or support `asChild` / polymorphism where custom wrappers are required.
- Maintain consistent aria bindings between labels, descriptions, and input controls.

