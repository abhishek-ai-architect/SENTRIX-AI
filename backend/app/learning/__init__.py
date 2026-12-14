"""Threat-pattern learning: turn trained knowledge into live detection logic.

``extractor``  reads a document like a detection engineer and drafts patterns
``validation`` tests every regex for safety and against known-good traffic
``store``      persists patterns per document and applies analyst feedback
``matcher``    evaluates active patterns against live log records and events
"""
