
## Internal route

`POST /internal/workbench/compose` composes a cited answer for the Five-Source Workbench through StoryGame, the citation check in Enforcement and the existing LLM call. Only ws-b calls it. The gateway forwards `/agentic/*` only, so this route is not reachable from outside. `/agentic/*` behaviour is unchanged.
