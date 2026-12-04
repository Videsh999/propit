# Data source strategy

Record source identity, license or authorization, source reference, received/published time, last checked time, verification scope and the field or record to which it applies. Preserve conflicts for review. Public access to a site is not evidence of a right to republish its data.

| Source | Candidate use | Activation requirement |
| --- | --- | --- |
| [TG RERA](https://rera.telangana.gov.in/) | Registration references, disclosed milestones and filings | Confirm permitted access, retention and identity matching before import |
| Registration and land authorities | Guideline values, official references and authorized transactions | Establish an authorized feed and distinguish price types |
| Planning and transport agencies | Proposed and confirmed development records | Record publication date, status and geographic coverage |
| Approved builders and owners | Current availability, asking prices, plans and modifications | Signed submission or authorized feed plus explicit review |
| [OpenStreetMap attribution](https://www.openstreetmap.org/copyright) and routing contracts | Basemaps, points of interest and road graphs | Keep attribution and use provider-appropriate limits |
| Licensed imagery and research | Project media and market context | Obtain usage terms, freshness and origin before publication |

Start with the approved snapshot pathway. Provide small, auditable imports with staging, validation, deduplication, publication and rollback. Before normalizing individual source fields, use the published snapshot's source name and recorded creation time as coarse provenance. Preserve the distinction between developer claims, observed approval, price estimates, missing facts and demo data.
