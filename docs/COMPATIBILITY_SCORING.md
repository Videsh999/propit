# Compatibility scoring

The current score combines 70% weighted anchor fit, 20% budget fit and 10% property-type fit. An anchor contributes a linearly declining score with distance, reaching zero at its limit. The budget component decreases outside the range. The type component is 1 for a match or no preference and 0.35 for other types. Without anchors, the weighting is 68% budget and 32% type.

The score is a ranking based on stated preferences. Keep the breakdown and units visible, and test exact boundary, multiple anchor, and out-of-budget cases. Travel minutes are explanatory estimates and the current anchor score uses distance.
