# Phase 3 test report

## Phase 1 dependency checks

The local SQL regression suite exercised staff authorization and MFA requirements, private records, listing review, audit records, and inventory publication rules. The connected Supabase identity was denied schema inspection for the hosted PropIT project. Hosted schema parity and authenticated staff workflows require an isolated staging run.

## Phase 2 regression checks

The local production build passed the existing preview smoke suite. Checks covered discovery filters and natural-language search, map markers and Livable Zones, catalogue and detail pages, comparison, saved project lookups, demo assistant responses and source links, and rent-versus-buy calculations. Preview used sample inventory and local routing behavior.

## Phase 3 Decision Lab

- ESLint with zero warnings, TypeScript, and the production build passed. All 41 automated tests passed, including the reference EMI example, zero interest, no loan principal, and an invalid combined interest rate.
- Browser testing opened Decision Lab from the finance hub. The reference inputs yielded ₹1,17,156 baseline and ₹1,34,781 scenario EMI. Adding ₹5,000 in monthly scenario expenses raised the displayed monthly difference from ₹17,625 to ₹22,625. An invalid rate displayed feedback and suppressed the result.
- At a 390 px viewport, the page fit horizontally and all seven labeled assumptions were present in the browser. A full accessibility and performance audit remains pending.

These checks verify the deterministic scenario locally. Staging validation, provider evaluations, real transaction coverage, document-processing validation, and Phase 3 security acceptance remain open.
