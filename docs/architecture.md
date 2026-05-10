# Architecture — Chrysalis Vault 0.2

## Purpose

0.2 is the stripped emergence baseline.

The goal is not to demonstrate a desired pattern. The goal is to remove seeded answers and observe what the projective asymptotic float produces.

## One primitive

```text
unfold → fold/compress
```

The arrow is causal return pressure. Return is not a separate mode.

## What was removed from 0.1

- angular `a * 3` birth prior
- radial `sin(r * n)` ring prior
- fixed square-grid median / left-right-up-down neighbor structure
- active graph-vault re-entry
- graph overlay by default
- triadic phase labels

## Internal substrate

The internal state is an irregular relation cloud:

- samples have view-chart `x/y`, phase, relation, memory, crystal, intensity, pressure
- edges connect samples dynamically by phase/relation/memory affinity
- x/y are rendering coordinates, not the ontology
- edges are not left/right/up/down grid neighbors

## Compression

When the fold side of the breathing cycle peaks, the engine compresses the current relational state into a passive graph-vault entry.

The vault records but does not act in 0.2.

## Diagnostics

- `coherence`: phase concentration
- `pressure`: return pressure from unfolded relation differences
- `continuityDebt`: how much relation must be carried forward to avoid discontinuity
- `cancellationDebt`: likely numerical cancellation / under-resolution events
- `compression`: quality of passive moment-graph capture
