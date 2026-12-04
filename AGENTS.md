Shared defaults: `~/.claude/INSTRUCTIONS.md`

<!-- BEGIN:nextjs-agent-rules -->

## Owner direction, 2026-09-03: fewer reviews, no waiting, cheapest pools first

- Review tier: optional controller review per unit on a non-Claude pool (Gemini 3.1 Pro or the Antigravity Claude Sonnet 4.6 pool) or Claude Sonnet 5; if a reviewer is unavailable, skip it and continue.
- Implementation: Gemini 3.8 Flash or 3.1 Pro first, Codex when its pools have headroom, Claude Sonnet or Haiku when a pool is capped or for authorization-critical work.
- Release: Section 9B runs under the August 30 authorization directly; owner-only evidence (VoiceOver, TalkBack) is recorded as unmeasured rather than holding up release.
