# Cold-start evidence, release 1 (September 3, 2026)

Deployment: dpl_5Cy1ynYnp6cz1j7f5RhxUteF2fHj (production, https://lvzion.vercel.app), measured by the coordinator at 13:28 PDT within the first minutes after the deployment became Ready, using curl timing from the Mac (network path included).

| Sample | Path | Status | Time to first byte |
| --- | --- | --- | --- |
| 1 | /api/partner/me (no session) | 401 | 177 ms |
| 2 | /api/partner/me (no session) | 401 | 207 ms |
| 3 | /api/partner/me (no session) | 401 | 1043 ms |
| 4 | /worship (signed out) | 200 | 282 ms |

Observed p95 over these samples: 1043 ms, inside the 1500 ms budget. Limitation: three API samples from one client; a provider-side cold-start chart should replace this file when available.
