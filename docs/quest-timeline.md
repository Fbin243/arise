# Quest timeline

Quest Details combines step history and agent logs in one chronological timeline.
Agent nodes use the same configured animal and color as the agents list and chat,
with the shared stable fallback for agents without stored avatars. Unidentified
agents use the bot icon. Status is shown separately so a resumed agent keeps the
same avatar. The registry is read once for the timeline, not once per turn.
Non-agent steps use solid diamonds aligned on the same compact rail. Select an agent heading
to expand its logs, or focus it and press Enter. Live turns expand automatically.

Each transition into running starts a separate displayed run, including retries,
loops, reruns and resumes. Pending and ready transitions end the previous interval
without counting idle time. Step times come from recorded transitions. Conversation
turns remain separate even when they reuse a session; each heading shows the
session ID, turn number and trigger.

The transcript does not carry a historical step-run foreign key. A turn is linked
to a step only when its agent and start time match exactly one recorded interval.
Unmatched or ambiguous turns remain visible under their agent name rather than
being assigned to an arbitrary concurrent step. Conversation ranges use their own
start and last recorded log timestamps, labeled last log rather than claiming a
recorded finish. Step-only ranges use recorded transitions.

The existing transcript reader still owns refresh, live polling, runtime
questions, background-job tracking, tool and reasoning expansion, page search,
bounded log windows, reading-position retention and Jump to latest. Collapsed
agent nodes do not mount their log entries. The cost beside the section title is
the recorded total across all runs, not an estimated cost for an individual turn.
Selecting a step in Progress filters the timeline, recorded cost and log sessions
alongside Events. Show all restores the full quest without replacing the shared
transcript cache. Steps without agent sessions still show their execution history
and an explanation of why no session log is available.

The Events section remains separate and reveals earlier events with Show more.
